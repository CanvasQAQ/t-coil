(function (root) {
  'use strict';
  const C = typeof module === 'object' ? require('./circuit') : root.Circuit;
  const series = [
    {name:'直通', color:'#88909E', dash:'6 5'},
    {name:'理想 T-coil', color:'#138278'},
    {name:'含损耗与寄生', color:'#4459D5'}
  ];
  const referenceColor = '#B4782A';
  const layoutColor = '#bb456a';
  const metrics = {gain:'Vout / Vs · dB',transfer:'Vout / Vin · dB',difference:'|Vout − Vin| · V',improve:'较直通改善 · dB',z:'端口阻抗 |Z| · Ω',l:'有效电感 Lₑff · pH',r:'端口电阻 Re(Z) · Ω',q:'电抗电阻比 Q · 带符号'};
  const num = n => +n.toFixed(4);
  const db = n => Number.isFinite(n) ? n.toFixed(2).replace('-', '−') : '—';
  const delta = n => Number.isFinite(n) ? (n >= 0.005 ? '+' : '') + db(Math.abs(n)<0.005 ? 0 : n) : '—';
  const freq = f => f<1 ? num(f*1000)+' MHz' : num(f)+' GHz';
  const unit = {transfer:' dB',difference:' V',gain:' dB',improve:' dB',z:' Ω',l:' pH',r:' Ω',q:''};
  const calibrated = p => p.term==='mid' && p.calibrated;
  const ohms = value => Number.isFinite(value) ? +value.toPrecision(6)+' Ω' : '—';
  const termination = p => calibrated(p) ?
    'IN → MID → 地总阻 '+ohms(p.rl)+'，模型 Rterm '+ohms(C.termination(p)) :
    (p.term==='mid'?'中点':'输出端')+'经 '+p.rl+' Ω 接地';
  function format(v,key,signed=false) {
    if (!Number.isFinite(v)) return '—';
    if (key!=='difference') return signed ? delta(v) : db(v);
    const volts = Math.abs(v)<1e-12 ? 0 : v;
    const text = volts && Math.abs(volts)<0.01 ? String(+volts.toPrecision(3)) : volts.toFixed(3);
    return (signed && volts>0?'+':'')+text.replace('-', '−');
  }
  const reading = (v,key,signed=false) => Number.isFinite(v) ? format(v,key,signed)+unit[key] : '—';
  const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif";
  const escapeText = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const label = (x,y,s,attr='') => `<text x="${x}" y="${y}" ${attr}>${escapeText(s)}</text>`;
  const start = 0.01;
  const frequency = (t,end) => start*(end/start)**t;
  const bounds = width => [width<450?42:54,width-(width<450?24:34)];

  function crossing(rows, value, evaluate) {
    const i = rows.findIndex((row,j) => j && value(rows[j-1])>0 && value(row)<=0);
    if (i<0) return null;
    let lo = rows[i-1].f, hi = rows[i].f;
    for (let j=0; j<38; j++) {
      const mid = (lo+hi)/2;
      if (evaluate(mid)>0) lo=mid;
      else hi=mid;
    }
    return (lo+hi)/2;
  }
  // Refine the largest sampled response inside its local bracket. A maximum
  // at the sweep boundary does not establish a resonant peak.
  function peak(p,rows,key,j) {
    const evaluate = {gain:C.gains,transfer:C.transfer,difference:C.difference}[key];
    const i=rows.reduce((best,row,k)=>row[key][j]>rows[best][key][j]?k:best,0);
    if (i===0 || i===rows.length-1 || !Number.isFinite(rows[i][key][j])) return null;
    let a=rows[i-1].f,b=rows[i+1].f;
    for(let n=0;n<34;n++) {
      const x=a+(b-a)/3,y=b-(b-a)/3;
      if(evaluate(p,x)[j]<evaluate(p,y)[j]) a=x;
      else b=y;
    }
    const f=(a+b)/2;
    return {f,[key]:evaluate(p,f)[j]};
  }
  function sweep(p) {
    const count = 1600;
    const rows = Array.from({length:count+1}, (_,i) => {
      const f = frequency(i/count,p.end);
      const gain=C.gains(p,f);
      const transfer=C.transfer(p,f);
      return {f,gain,transfer,difference:C.difference(p,f),improve:gain.slice(1).map(v=>v-gain[0]),...C.device(p,f)};
    });
    const srf = crossing(rows,row=>row.x,f=>C.device(p,f).x);
    const dc = C.gains(p,0);
    const bw = dc.map((v,i) => {
      const level = v-3;
      const width = rows[0].gain[i]<=level ?
        crossing([{f:0,gain:dc},rows[0]],row=>row.gain[i]-level,f=>C.gains(p,f)[i]-level) :
        crossing(rows,row=>row.gain[i]-level,f=>C.gains(p,f)[i]-level);
      return width==null ? '>'+freq(p.end) : freq(+width.toPrecision(4));
    });
    const peaks=[0,1].map(j=>peak(p,rows,'transfer',j));
    const differencePeaks=[0,1].map(j=>peak(p,rows,'difference',j));
    const gainPeaks=[null,peak(p,rows,'gain',1),peak(p,rows,'gain',2)];
    return {rows,srf,bw,peaks,gainPeaks,differencePeaks};
  }
  function point(p,key) {
    if (key==='transfer') return C.transfer(p,p.target);
    if (key==='difference') return C.difference(p,p.target);
    if (key==='gain') return C.gains(p,p.target);
    if (key==='improve') {
      const gain=C.gains(p,p.target);
      return gain.slice(1).map(v=>v-gain[0]);
    }
    return C.device(p,p.target)[key];
  }
  const peakField={gain:'gainPeaks',transfer:'peaks',difference:'differencePeaks'};
  function traces(p,data,key,[low,high],reference,layout) {
    const styles = key==='gain' ? series : series.slice(1);
    const values = point(p,key);
    const lines = styles.map((style,i)=>({...style, index:i, value:values[i], width:i===styles.length-1?2.8:1.9}));
    if (reference) {
      const value=point({...reference.p,target:p.target},key).at(-1);
      lines.push({name:'参考',color:referenceColor,dash:'7 4',index:styles.length-1,value,width:2,reference:true});
    }
    if (layout) {
      lines.push({name:'S 参数',color:layoutColor,value:layout.point(p.target)?.[key],width:2.25,layout:true});
    }
    const peakSet=peakField[key];
    if (peakSet) {
      for (const line of lines) {
        const sweep=line.reference ? reference.data : data;
        const peaks=sweep[peakSet];
        const peak=line.layout ? layout.peaks?.[key] : peaks[line.index];
        if (peak && peak.f>=low && peak.f<=high && Number.isFinite(peak[key])) line.peak=peak;
      }
    }
    return lines;
  }

  // A zoom boundary, cursor or refined peak may fall between samples. Evaluate
  // those frequencies exactly, leaving the cached sweep unchanged.
  function visibleRows(p,data,key,low,high,target) {
    const rows=data.rows.filter(row=>row.f>low && row.f<high);
    const at=f=>({f,[key]:point({...p,target:f},key)});
    rows.unshift(at(low));
    rows.push(at(high));
    function insert(f) {
      if (!(f>low && f<high)) return;
      const i=rows.findIndex(row=>row.f>=f);
      if (rows[i].f!==f) rows.splice(i,0,at(f));
    }
    insert(target);
    for (const peak of data[peakField[key]] || []) if (peak) insert(peak.f);
    return rows;
  }

  // Stay inside the imported band. Interpolate the network only at the
  // boundary and cursor, and keep extrema in frequency order in dense files.
  function layoutRows(layout,key,low,high,target,x,scaled) {
    const source=layout.rows;
    if (!source.length) return [];
    low=Math.max(low,source[0].f);
    high=Math.min(high,source.at(-1).f);
    if (low>high) return [];
    const at=f=>({f,[key]:layout.point(f)?.[key]});
    const rows=[at(low)];
    let i=0,end=source.length;
    while (i<end) {
      const mid=(i+end)>>1;
      if (source[mid].f<=low) i=mid+1;
      else end=mid;
    }
    const dense=source.length>4*(x(high)-x(low));
    while (i<source.length && source[i].f<high) {
      if (!dense) {
        rows.push(source[i++]);
        continue;
      }
      const first=source[i], pixel=Math.floor(x(first.f));
      let min,max,gap;
      do {
        const row=source[i++];
        if (scaled(row[key])==null) gap=row;
        else {
          if (!min || row[key]<min[key]) min=row;
          if (!max || row[key]>max[key]) max=row;
        }
      } while (i<source.length && source[i].f<high && Math.floor(x(source[i].f))===pixel);
      const samples=[first,min,max,gap,source[i-1]].filter(Boolean).sort((a,b)=>a.f-b.f);
      for (const sample of samples) if (sample!==rows.at(-1)) rows.push(sample);
    }
    if (high>low) rows.push(at(high));
    if (target>low && target<high) {
      const j=rows.findIndex(row=>row.f>=target);
      if (rows[j].f!==target) rows.splice(j,0,at(target));
    }
    return rows;
  }

  function niceStep(raw) {
    const scale = 10 ** Math.floor(Math.log10(raw));
    return ([1,2,2.5,5,10].find(n=>n*scale>=raw) || 10)*scale;
  }

  function frequencyGrid(low,high,x,width,top,bottom) {
    const small=width<450, span=Math.log(high/low);
    const ticks=[];
    let svg='';
    if (span<1.5) {
      // Use round frequency labels even at high magnification.
      const step=niceStep((high-low)/Math.max(2,(x(high)-x(low))/(small?58:76)));
      for (let i=Math.ceil(low/step); i<=Math.floor(high/step); i++) ticks.push(i*step);
    } else {
      for (const decade of [.01,.1,1,10,100]) {
        for (let n=1; n<=9; n++) {
          const f=decade*n;
          if (f<low || f>high) continue;
          if (n===1 || span<3) ticks.push(f);
          else svg+=`<path d="M${x(f)} ${top}V${bottom}" stroke="#F2F3F6"/>`;
        }
      }
    }
    if (!ticks.length || x(ticks[0])-x(low)>65) ticks.unshift(low);
    if (x(high)-x(ticks.at(-1))>65) ticks.push(high);
    const labels=ticks.map(f=>{
      const text=freq(+f.toPrecision(4)).replace(' ',small?'':' ');
      const half=text.length*(small?3.3:3.65);
      const center=Math.max(half+1,Math.min(width-half-1,x(f)));
      return {text,center,from:center-half,to:center+half};
    });
    let last=-Infinity;
    ticks.forEach((f,i)=>{
      const {text,center,from,to}=labels[i];
      const show=from>last+5 && (i===ticks.length-1 || to+5<labels.at(-1).from);
      svg+=`<path d="M${x(f)} ${top}V${bottom}" stroke="${show?'#E2E5EB':'#F2F3F6'}"/>`;
      if (show) {
        svg+=label(center,bottom+19,text,'text-anchor="middle"');
        last=to;
      }
    });
    return svg;
  }

  function tickLabel(a) {
    const abs=Math.abs(a);
    if (abs<1e-12) return '0';
    const s=abs>=1e6 || abs<0.001 ? Number(a.toPrecision(4)).toExponential().replace('e+','e') :
      abs>=1e3 ? +a.toPrecision(7)/1000+'k' : String(+a.toPrecision(7));
    return s.replace('-', '−');
  }

  function chart(p, data, width, height, key='gain', range=[start,p.end], reference=null, layout=null) {
    const [low,high]=range;
    if (width<120 || height<90 || !(low>0 && high>low)) return '';
    const [left,right]=bounds(width), top=28, bottom=height-27;
    const xScale=(right-left)/Math.log(high/low);
    const x=f=>left+xScale*Math.log(f/low);
    const log=key==='z', device=['z','r','l','q'].includes(key);
    const scaled=v=>Number.isFinite(v) && (!log || v>0) ? (log?Math.log10(v):v) : null;
    const rows=visibleRows(p,data,key,low,high,p.target);
    const refRows=reference && visibleRows(reference.p,reference.data,key,low,high,p.target);
    const measured=layout && layoutRows(layout,key,low,high,p.target,x,scaled);
    const lines=traces(p,data,key,range,reference,layout);
    const rowsFor=line=>line.layout ? measured : line.reference ? refRows : rows;
    const valueAt=(line,row)=>scaled(line.layout ? row[key] : row[key][line.index]);
    let lo=Infinity,hi=-Infinity;
    function include(value) {
      if (value==null) return;
      lo=Math.min(lo,value);
      hi=Math.max(hi,value);
    }
    for (const line of lines) {
      for (const row of rowsFor(line)) include(valueAt(line,row));
      if (line.peak) include(line.peak[key]);
    }
    const empty=lo===Infinity;
    if (empty) { lo=0; hi=1; }
    const divisions=Math.max(1,Math.min(8,(bottom-top-10)/34));
    const raw=Math.max(key==='difference'?1e-5:0.1,hi-lo)/divisions;
    const step=log ? Math.ceil(raw) : niceStep(raw);
    const min=Math.floor(lo/step)*step;
    const max=Math.max(min+step,Math.ceil(hi/step)*step);
    const y=v=>bottom-5-(v-min)/(max-min)*(bottom-top-10);

    let svg=`<g font-size="${width<450?11:12}" fill="#677180">`;
    const axisTitle=key==='q'?'Q':unit[key].trim();
    if (Math.abs(x(p.target)-left+12)>freq(p.target).length*4+20) {
      svg+=label(left-7,16,axisTitle,'text-anchor="end" font-weight="500"');
    }
    svg+=frequencyGrid(low,high,x,width,top,bottom);
    let last=Infinity;
    for (let i=0; i<=Math.round((max-min)/step); i++) {
      const v=min+i*step, t=y(v);
      const tick=tickLabel(log?10**v:v);
      const size=Math.min(width<450?11:12,(left-8)/(tick.length*0.63));
      svg+=`<path d="M${left} ${t}H${right}" stroke="${!log && Math.abs(v)<1e-9?'#BDC4CF':'#E8EAF0'}"/>`;
      if (last-t>=17) {
        svg+=label(left-7,t+4,tick,`text-anchor="end" font-size="${size}"`);
        last=t;
      }
    }

    const visible=p.target>=low*(1-1e-5) && p.target<=high*(1+1e-5);
    const u=x(Math.max(low,Math.min(high,p.target))), title=freq(p.target), half=title.length*3.6+8;
    const marker=Math.max(half+1,Math.min(width-half-1,u));
    if (device && data.srf>=low && data.srf<=high) {
      const a=x(data.srf);
      svg+=`<path d="M${a} ${top}V${bottom}" stroke="#9D6322" stroke-dasharray="3 4"/>`;
      if (!visible || Math.abs(a-marker)>half+20) svg+=label(a,16,'SRF','text-anchor="middle" fill="#93591A"');
    }
    if (visible) {
      svg+=`<path d="M${u} 23V${bottom}" stroke="#7B8492" stroke-dasharray="3 3"/>`;
      svg+=`<rect x="${marker-half}" y="1" width="${2*half}" height="22" rx="5" fill="#313844"/>`;
      svg+=label(marker,16,title,'text-anchor="middle" font-weight="600" fill="white"');
    }
    for (const line of lines) {
      let d='', command='M';
      for (const row of rowsFor(line)) {
        const value=valueAt(line,row);
        if (value==null) { command='M'; continue; }
        d+=command+x(row.f).toFixed(2)+' '+y(value).toFixed(2);
        command='L';
      }
      if (d) svg+=`<path d="${d}" fill="none" stroke="${line.color}" stroke-width="${line.width}" stroke-linejoin="round" stroke-dasharray="${line.dash||'none'}" data-series="${line.color}"/>`;
    }
    for (const line of lines) {
      const v=scaled(line.value);
      if (visible && v!=null) svg+=`<circle cx="${u}" cy="${y(v)}" r="4.5" fill="${line.color}" stroke="white" stroke-width="1.6"/>`;
    }
    for (const {peak,color,name} of lines) {
      if (!peak) continue;
      const position=`translate(${x(peak.f)} ${y(peak[key])})`;
      svg+=`<g data-peak="${+peak.f.toPrecision(6)}"><title>${name} · ${freq(+peak.f.toPrecision(4))} · ${reading(peak[key],key,key!=='difference')}</title>
        <circle transform="${position}" r="11" fill="transparent"/>
        <path transform="${position}" d="M0 -5L5 0 0 5 -5 0Z" stroke="${color}" stroke-width="2" fill="#fff"/></g>`;
    }
    if (empty) svg+=label((left+right)/2,(top+bottom)/2,key==='q'?'无损时 Q 无定义':'该频段无有效数据','text-anchor="middle"');
    return svg+'</g>';
  }
  function srfText(data) {
    return data.srf ? '首次自谐振 '+freq(+data.srf.toPrecision(4)) : '扫频内未见自谐振';
  }
  function exportView(p,data,key='gain',range=[start,p.end],reference=null,layout=null) {
    const lines=traces(p,data,key,range,reference,layout);
    const small='font-size="13" fill="#576376"';
    const legend=lines.map(({name,color,dash,value,peak},i)=>{
      const x=264+i*900/lines.length;
      const text=key==='improve' && Number.isFinite(value) ? delta(value)+' dB' : reading(value,key);
      const size=Math.min(24,Math.floor((900/lines.length-10)/(text.length*0.61)));
      const peakInfo=peak ? label(x,688,freq(+peak.f.toPrecision(4))+' · '+reading(peak[key],key),small) : '';
      return `<path d="M${x} 616h27" stroke="${color}" stroke-width="3" stroke-dasharray="${dash||'none'}"/>`+
        label(x+37,622,name)+label(x,663,text,`font-size="${size}" font-weight="600"`)+peakInfo;
    }).join('');
    const note = {
      gain:'带载增益，源电压取自 Rs 之前',
      improve:'带载增益相对同频直通的差值',
      transfer:'端口传输，输入电压取自 Rs 之后',
      difference:'端口电压差，Vs = 1 V，Rs = '+ohms(p.rs)+'，Vin 取自 Rs 之后'
    }[key];
    const conditions = note ? note+'　·　'+termination(p)
      : '独立器件，输出接地，中点外部开路　·　'+srfText(data);
    const refNote=note && reference ? label(48,109,'参考　·　'+(key==='difference'?'Rs = '+ohms(reference.p.rs)+'　·　':'')+termination(reference.p)) : '';
    let layoutNote='';
    if (layout) {
      const chars=Array.from((layout.name||'').replace(/\p{C}/gu,''));
      const file=chars.length>28 ? chars.slice(0,19).join('')+'…'+chars.slice(-8).join('') : chars.join('');
      const rt=note && calibrated(p) ? '　·　Rterm '+ohms(layout.rt) : '';
      layoutNote=label(1152,109,'S 参数　'+file+rt,'text-anchor="end"');
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="710" viewBox="0 0 1200 710" font-family="${font}" font-size="17" fill="#192132">
<rect width="100%" height="100%" fill="#fff"/>
${label(48,54,'T-coil　'+metrics[key],'font-size="27" font-weight="600"')}
${label(1152,53,'对数频率　'+range.map(f=>freq(+f.toPrecision(5))).join(' – '),'text-anchor="end"')}
<g font-size="15" fill="#576376">
${label(48,87,conditions)}${label(1152,87,'集总模型，未经实测校准','text-anchor="end"')}
${refNote}${layoutNote}
</g>
<g transform="translate(34 116)">${chart(p,data,1132,438,key,range,reference,layout)}</g>
<path d="M48 580H1152" stroke="#DDE1E8"/>
${label(48,622,'目标频率','fill="#576376"')}
${label(48,663,freq(p.target),'font-size="24" font-weight="600"')}
${lines.some(line=>line.peak)?label(48,688,'峰值',small):''}
${legend}
</svg>`;
  }
  function capText(p) {
    if (!p.independent) return `Cp = ${p.cp} fF（对地 1∶2∶1）　 Cb = ${p.cb} fF（跨接）`;
    const str=values=>values.map(v=>+v.toPrecision(6)).join(' / ');
    return '独立寄生　C₁g / C₂g / C₃g = '+str([p.cin,p.ctap,p.cout])+' fF　 C₁₂ / C₂₃ / C₁₃ = '+str([p.c12,p.c23,p.c13])+' fF';
  }
  function exportSvg(p) {
    const vals=C.gains(p,p.target), b=C.branches(p), data=sweep(p), d=C.device(p,p.target);
    const load=calibrated(p) ? '模型 Rterm = '+ohms(C.termination(p)) : 'RL = '+p.rl+' Ω';
    const example = !p.independent && Object.keys(C.example).every(k=>p[k]===C.example[k]);
    const sub='font-size="15" fill="#576376"', bold='font-size="19" font-weight="600"';
    const right='text-anchor="end"';
    const plot=(y,h,key)=>`<g transform="translate(42 ${y})">${chart(p,data,1116,h,key)}</g>`;
    const gains=series.map(({name,color},j)=>{
      const x=55+j*375;
      return label(x,442,name,`fill="${color}" font-weight="600"`)+
        label(x,479,db(vals[j])+' dB','font-size="26" font-weight="600"')+
        label(x+157,477,j?'较直通 '+delta(vals[j]-vals[0])+' dB':'基准',sub)+
        label(x,505,'−3 dB 带宽　'+data.bw[j],sub);
    }).join('');
    const panels=['z','l','r','q'].map((key,i)=>{
      const y=624+i*220;
      return label(55,y,metrics[key],bold)+
        label(805,y,'理想　'+reading(d[key][0],key),right+` fill="${series[1].color}"`)+
        label(1145,y,'含损耗与寄生　'+reading(d[key][1],key),right+` fill="${series[2].color}"`)+
        plot(y+9,184,key);
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1650" viewBox="0 0 1200 1650" font-family="${font}" font-size="17" fill="#192132">
<rect width="100%" height="100%" fill="#fff"/>
${label(54,51,'T-coil 带载频响与器件特性','font-size="27" font-weight="600"')}
${label(1145,51,(example?'示例参数':'自定义参数')+'　·　'+freq(p.target)+'　·　集总模型，未经实测校准',right)}
${label(55,98,'带载增益　20 log₁₀ |Vout / Vs| · dB',bold)}
${label(1145,98,termination(p)+'　·　对数频率　·　带宽以各自直流增益为参考',sub+' '+right)}
${plot(114,294,'gain')}
${gains}
<path d="M55 532H1145 M55 1495H1145" stroke="#d8dee7"/>
${label(55,570,'独立器件　输入端注入电流，输出接地，中点外部开路，移除所有外接负载',sub)}
${label(1145,570,srfText(data),right+' fill="#93591a" font-weight="600"')}
${panels}
<g font-size="15" fill="#465366">
${label(55,1527,'Lₑff = Im(Z) / ω　·　Q = Im(Z) / Re(Z)，负值表示容性，理想无损时不定义　·　棕色虚线为首次感性转容性')}
${label(55,1559,`Rs = ${p.rs} Ω　 ${load}　 Cmid = ${p.cm} fF　 Cout = ${p.co} fF　 L₁ / L₂ = ${num(b.l1)} / ${num(b.l2)} pH　 k = ${p.k}`)}
${label(55,1591,`直流 R₁ / R₂ = ${num(b.r1)} / ${num(b.r2)} Ω　 高频附加阻抗 = ${p.hf} Ω × jf / (${p.pole} GHz + jf)`)}
${label(55,1623,capText(p))}
</g></svg>`;
  }
  const api={point,series,referenceColor,layoutColor,metrics,num,db,delta,freq,reading,format,unit,start,bounds,frequency,sweep,chart,srfText,termination,capText,exportView,exportSvg};
  if (typeof module==='object') {
    module.exports=api;
    if (require.main===module) require('node:fs').writeFileSync(__dirname+'/preview-log.svg',exportSvg(C.example));
  } else root.Plot=api;
})(globalThis);
