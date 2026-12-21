(async function (desktop) {
  'use strict';

  const $ = id => document.getElementById(id);
  const W = Workspace;
  if (desktop?.platform === 'darwin') document.body.classList.add('mac');
  const preview = new URLSearchParams(location.search).get('preset') === 'peak';
  const draftKey = 't-coil.workspace.v1';
  const past = [], future = [];
  let state = W.initial();
  let noticeTimer;
  function notify(message) {
    clearTimeout(noticeTimer);
    const host = document.querySelector('dialog[open]') || document.body;
    if ($('notice').parentElement!==host) host.append($('notice'));
    $('notice').textContent = message;
    $('notice').hidden = false;
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 3800);
  }

  const drafts=Drafts.create(draftKey,notify);
  if (preview) state=W.preview(state);
  else {
    const draft=await drafts.load();
    if (draft) {
      const {current,undo,version}=draft;
      state=current;
      // Only switch an untouched first-run draft to the new default.
      if (!undo && version===1 && !state.reference && !state.previous &&
          Object.keys(Circuit.example).every(k => k==='term' || state.p[k]===Circuit.example[k])) {
        state.p.term='mid';
      }
      if (undo) past.push(undo);
    }
    if (location.hash==='#transfer' || location.hash==='#difference') {
      state.tab='transfer';
      if (location.hash==='#difference') state.difference=true;
      else delete state.difference;
    }
  }
  const sourceUI=NetworkUI.init({desktop,current:()=>state,notify,commit(next) {
    remember();
    state=next;
    render();
  }});

  // A continuous slider drag or one number-field edit is one undo step.
  let editing = null;
  function remember(field = null) {
    if (field && editing === field) return;
    editing = field;
    past.push({...structuredClone({...state,network:null}),network:state.network});
    if (past.length > 80) past.shift();
    future.length = 0;
    syncHistory();
  }
  function syncHistory() {
    $('undo').disabled = !past.length;
    $('redo').disabled = !future.length;
  }
  function travel(from, to) {
    if (!from.length) return;
    editing = null;
    to.push(state);
    state = from.pop();
    syncHistory();
    render();
  }
  $('undo').onclick = () => travel(past,future);
  $('redo').onclick = () => travel(future,past);

  for (const group of document.querySelectorAll('[data-fields]')) {
    for (const id of group.dataset.fields.split(' ')) {
      const [name,unit,min,max,step] = W.fields[id];
      group.insertAdjacentHTML('beforeend',`
        <div class="parameter">
          <label class="field">${name}<span class="box"><input type="number" required id="${id}" min="${min}" max="${max}" step="any" aria-label="${name}">${unit}</span></label>
          ${step ? `<input type="range" id="${id}Slider" aria-label="${name}滑块" min="${min}" max="${max}" step="${step}">` : ''}
        </div>`);
    }
  }
  for (const end of W.ends) $('end').add(new Option('10 MHz – '+end+' GHz',end));

  // Keep fitted precision in the model and reveal it when editing a narrow field.
  function fieldValue(id) {
    const value=state.p[id];
    return id==='target' || String(value).length<=7 ? value : Network.fmt(value);
  }
  function syncForm() {
    const {p,scaleR} = state;
    $('end').value = p.end;
    $('target').max = p.end;
    $('linked').checked = p.linked;
    $('scaleR').checked = scaleR;
    for (const button of document.querySelectorAll('[data-term]')) {
      button.setAttribute('aria-pressed',button.dataset.term===p.term);
    }
    $('resistance').hidden = p.linked;
    $('simpleCaps').hidden=!!p.independent;
    $('independentCaps').hidden=!p.independent;
    for (const button of document.querySelectorAll('[data-caps]')) {
      button.setAttribute('aria-pressed',button.dataset.caps===(p.independent?'independent':'simple'));
    }
    if (p.independent) $('capSum').textContent='对地合计 '+Network.fmt(p.cin+p.ctap+p.cout)+' fF';
    for (const id of ['target',...W.activeFields(p)]) {
      const input=$(id);
      if (document.activeElement!==input) input.value=fieldValue(id);
      else if (editing!==input) input.value=p[id];
      input.title=String(p[id]);
      const slider = $(id+'Slider');
      if (!slider) continue;
      slider.value = p[id];
      slider.style.setProperty('--fill',100*(slider.value-slider.min)/(slider.max-slider.min)+'%');
    }
    const b = Circuit.branches(p);
    $('tap').setAttribute('transform',p.term==='mid'?'translate(132 0)':'translate(259 0)');
    $('coilSummary').textContent = Network.fmt(p.l)+' pH · k '+Network.fmt(p.k);
    $('loadSummary').textContent = (p.term==='mid'?'中点':'输出')+' · '+Network.fmt(Circuit.termination(p))+' Ω';
    $('lossSummary').textContent = '直流 '+Network.fmt(p.r)+' Ω';
    $('capSummary').textContent = p.independent?'独立 · 6 个电容':'Cp '+Network.fmt(p.cp)+' · Cb '+Network.fmt(p.cb)+' fF';
    for (const [id,letter,v1,v2,unit] of [['inductances','L',b.l1,b.l2,'pH'],['resistors','R',b.r1,b.r2,'Ω']]) {
      $(id).innerHTML = `<span>${letter}₁ = ${Plot.num(v1)} ${unit}</span><span>${letter}₂ = ${Plot.num(v2)} ${unit}</span>`;
    }
    $('acLoss').textContent = `${Plot.freq(p.target)} 绕组总电阻 ${Plot.db(Circuit.winding(p,p.target).r)} Ω`;
    sourceUI.sync(layout);
    const matches = model => !p.independent && p.calibrated===model.calibrated && p.term===model.term && W.activeFields(p).every(id=>p[id]===model[id] || (id==='rsplit' && p.linked)) && p.linked===model.linked;
    $('status').textContent = matches(Circuit.example)?'基础示例':matches(Circuit.peaking)?'峰化示例':'自定义参数';
    $('preset').hidden = !!state.previous;
    $('returnPreset').hidden = !state.previous;
    $('sImport').hidden = !!state.network;
  }

  let samples, reference, layout;
  function calculate() {
    samples = Plot.sweep(state.p);
    layout = Network.overlay(state.network,state.p);
    if (!state.reference) reference = null;
    else if (reference?.source !== state.reference || reference.p.end !== state.p.end) {
      const p = {...state.reference, end:state.p.end, target:state.p.target};
      reference = {source:state.reference, p, data:Plot.sweep(p)};
    }
  }
  const descriptions = {
    gain:['−3 dB 带宽相对各自的直流增益','20 log₁₀ |Vout / Vs|。Vs 是源电阻之前的开路电压。直通保留相同的负载和外接电容。'],
    improve:['同频率下各模型相对直通的增益差','用各模型的带载增益减去直通增益，正值表示输出提高。'],
    transfer:['Vin 取自源阻 Rs 之后','20 log₁₀ |Vout / Vin|。耦合电感与负载电容可能产生局部电压峰化。Vout / Vs 还包含 Vin / Vs 分压，两张图未必同时抬升。局部电压升高不代表功率增益。'],
    difference:['Vs = 1 V，Vin 取自源阻 Rs 之后','将输出与输入的复电压相减后取幅值，保留相位差和 Rs 分压的影响。Rs 两端的电压为 Vs − Vin。'],
    z:['输出接地，中点外部开路，|Z| 为对数纵轴','移除外部负载，保留内部寄生。棕色竖虚线标出首次感性转容性的位置。'],
    l:['有效 L = Im(Z) / ω','移除外部负载，输出接地，中点外部开路。有效电感升高可能源于寄生谐振，负值表示容性。'],
    r:['端口 R = Re(Z)','移除外部负载，输出接地，中点外部开路。端口电阻含寄生网络的阻抗变换，和绕组串联电阻不同。'],
    q:['Q = Im(Z) / Re(Z)，负值表示容性','输出接地，中点外部开路。无损时 Q 不定义，以横线表示。']
  };
  // Both the schematic and its values lead to the same parameter fields.
  function renderComponents(p) {
    const {l1,l2,m,r1,r2}=Circuit.branches(p);
    const item=(label,id,value,unit=W.fields[id][1])=>
      `<button data-field="${id}" title="编辑${W.fields[id][0]}"><span>${label}</span><strong>${Network.fmt(value)} ${unit}</strong></button>`;
    const branch=p.linked?'r':'rsplit';
    const groups=[
      ['耦合线圈', item('L₁','l',l1), item('L₂','split',l2,'pH'), item('k','k',p.k), item('M','k',m,'pH')],
      ['外接负载', item('Rs','rs',p.rs),item('Rterm','rl',Circuit.termination(p)),item('Cmid','cm',p.cm),item('Cout','co',p.co)],
      ['绕组损耗', item('R₁','r',r1),item('R₂',branch,r2,'Ω'),item('Rₕ','hf',p.hf),item('fₚ','pole',p.pole)],
      ['内部寄生',...(p.independent?W.caps:W.simple).map((id,i)=>item(
        (p.independent?['C₁g','C₂g','C₃g','C₁₂','C₂₃','C₁₃']:['Cp','Cb'])[i],id,p[id]))]
    ];
    $('nodes').innerHTML=`<p>${Plot.termination(p)}</p>`+
      groups.map(([label,...items])=>`<div><h3>${label}</h3>${items.join('')}</div>`).join('');
    const fields={Rs:'rs',Rterm:'rl',Cmid:'cm',Cout:'co','L₁':'l','L₂':'split',k:'k','R₁':'r','R₂':branch,
      Cb:'cb','Cp/4':'cp','Cp/2':'cp','C₁g':'cin','C₂g':'ctap','C₃g':'cout','C₁₂':'c12','C₂₃':'c23','C₁₃':'c13'};
    for (const text of $('schematic').querySelectorAll('text')) {
      const field=fields[text.textContent];
      if (field) text.dataset.field=field;
    }
  }
  function syncView() {
    const {tab,p,zoom} = state;
    const key = W.metric(state);
    for (const button of document.querySelectorAll('button[data-tab]')) {
      button.setAttribute('aria-pressed',button.dataset.tab===tab);
    }
    $('model').hidden = tab!=='model';
    $('analysis').hidden = tab==='model';
    $('modelTitle').hidden = tab!=='model';
    for (const el of [$('probe'),$('target').closest('label'),$('pin'),$('expand')]) el.hidden = tab==='model';
    $('exportView').disabled = tab==='model';
    if (tab==='model') {
      const mid = p.term==='mid';
      $('termBranch').setAttribute('transform',mid?'translate(390 0)':'translate(777 0)');
      $('outGround').setAttribute('display',mid?'none':'inline');
      $('schematic').setAttribute('viewBox',p.independent?'0 -58 870 218':'0 -14 870 174');
      $('extraBridges').setAttribute('display',p.independent?'inline':'none');
      $('tapLabel').setAttribute('x',p.independent?361:390);
      const names=p.independent?['C₁₃','C₁g','C₂g','C₃g']:['Cb','Cp/4','Cp/2','Cp/4'];
      Array.from($('capLabels').children).forEach((el,i)=>{el.textContent=names[i];});
      $('schematic').setAttribute('aria-label','有损 T-coil，'+Plot.termination(p)+'。'+Plot.capText(p)+'。中点和输出分别外接 Cmid 和 Cout。');
      renderComponents(p);
      return;
    }
    $('formula').textContent = '有损模型 · '+Plot.metrics[key].split(' · ')[0];
    $('measurement').textContent = '';
    $('note').textContent = (tab==='device'?'':Plot.termination(p)+'。')+descriptions[key].join('。');
    $('srf').hidden = tab!=='device';
    $('srf').textContent = Plot.srfText(samples);
    $('zoom').textContent = zoom+'×';
    $('full').disabled = $('zoomOut').disabled = zoom===1;
    $('zoomIn').disabled = zoom===32;
    $('pin').setAttribute('aria-pressed',!!reference);
    $('pin').querySelector('span').textContent = reference?'清除参考':'固定参考';
    $('pin').title = reference?'移除参考曲线':'保留当前含损耗与寄生的曲线，以便调参时对照';
  }

  // Keep the metric controls mounted while the cursor, values or selected column change.
  function renderColumns(tab,key) {
    const table=$('readings').querySelector('table');
    if (table.dataset.tab!==tab) {
      const columns = {
        gain:[['带载增益','gain'],['较直通','improve'],['−3 dB 带宽'],['增益峰值']],
        transfer:[['Vout / Vin','transfer'],['|Vout − Vin|','difference'],['峰值']],
        device:[['阻抗 |Z|','z'],['有效 L','l'],['端口 R','r'],['Q','q']]
      }[tab];
      table.dataset.tab=tab;
      table.tHead.innerHTML='<tr><th scope="col">模型</th>'+columns.map(([title,id])=>{
        const content=id ? `<button data-key="${id}" title="显示${title}曲线"><svg aria-hidden="true"><use href="#i-wave"/></svg>${title}</button>` : title;
        return `<th scope="col">${content}</th>`;
      }).join('')+'</tr>';
    }
    table.dataset.metric=key;
    if (tab==='transfer') table.tHead.rows[0].cells[3].textContent=key==='difference'?'压差峰值':'传输峰值';
    for (const button of table.tHead.querySelectorAll('[data-key]')) {
      button.setAttribute('aria-pressed',button.dataset.key===key);
    }
    return table.tBodies[0];
  }

  function renderReadings() {
    const {p,tab} = state, key = W.metric(state);
    const models = key==='gain' ? [...Plot.series] : Plot.series.slice(1);
    const values = Plot.point(p,key);
    const current = values.at(-1);
    const value = Plot.format(current,key,key==='improve'||key==='transfer');
    $('reading').innerHTML = `${value}<span>${Plot.unit[key].trim()}</span>`;
    if (key==='difference') $('reading').insertAdjacentHTML('beforeend','<small>Vs = 1 V</small>');
    if (reference) {
      models.push({name:'参考',color:Plot.referenceColor,dash:true});
      values.push(Plot.point({...reference.p,target:p.target},key).at(-1));
    }
    function name(model) {
      const label=model===Plot.series[2]?'有损模型':model.name;
      return `<div class="name${model.dash?' dashed':''}" title="${model.name}" style="--series:${model.color}">${label}</div>`;
    }
    function difference(a,b) {
      if (!Number.isFinite(a) || !Number.isFinite(b)) return '—';
      return Plot.reading(a-b,key,true);
    }
    function peakButton(peak) {
      if (!peak) return '—';
      const metric=tab==='gain'?'gain':key;
      return `<button class="jump" data-peak="${+peak.f.toPrecision(6)}" title="定位峰值">${Plot.freq(+peak.f.toPrecision(4))} · ${Plot.reading(peak[metric],metric,metric!=='difference')}</button>`;
    }
    const gains = tab==='gain' ? Circuit.gains(p,p.target) : null;
    const device = tab==='device' ? Circuit.device(p,p.target) : null;
    function portCells(transfer,voltage,peak) {
      return [Plot.reading(transfer,'transfer',true),Plot.reading(voltage,'difference'),peakButton(peak)];
    }
    const otherKey=key==='difference'?'transfer':'difference';
    const other=tab==='transfer'?Plot.point(p,otherKey):null;
    function row(model,cells) {
      const active = tab==='device'?W.devices.indexOf(key):+(key==='improve'||key==='difference');
      return `<tr data-series="${model.color}"><th scope="row">${name(model)}</th>${cells.map((text,n)=>`<td${n===active?' class="active"':''}>${text}</td>`).join('')}</tr>`;
    }
    const rows=models.map((model,i)=>{
      const ref = reference && i===models.length-1;
      const d = ref ? reference.data : samples;
      const j = ref ? 1 : i;
      let cells;
      if (tab==='device') {
        const v = ref ? Circuit.device(reference.p,p.target) : device;
        cells = W.devices.map(id=>Plot.reading(v[id][j],id));
      } else if (tab==='gain') {
        const index = ref ? 2 : key==='gain'?i:i+1;
        const g = ref ? Circuit.gains(reference.p,p.target) : gains;
        cells = [Plot.reading(g[index],'gain'),index?difference(g[index],g[0]):'—',d.bw[index]];
        cells.push(peakButton(d.gainPeaks[index]));
      } else {
        const second=ref ? Plot.point({...reference.p,target:p.target},otherKey)[j] : other[j];
        cells = key==='difference' ? portCells(second,values[i],d.differencePeaks[j])
                                  : portCells(values[i],second,d.peaks[j]);
      }
      return row(model,cells);
    });
    const source=layout?.point(p.target);
    if (layout) {
      let cells;
      if (tab==='device') cells=W.devices.map(id=>Plot.reading(source?.[id],id));
      else if (tab==='gain') {
        cells=[Plot.reading(source?.gain,'gain'),difference(source?.gain,gains[0]),layout.bw??'—'];
        cells.push(peakButton(layout.peaks.gain));
      } else cells=portCells(source?.transfer,source?.difference,layout.peaks[key]);
      rows.push(row({name:'S 参数',color:Plot.layoutColor},cells));
    }
    renderColumns(tab,key).innerHTML=rows.join('');
    if (reference) {
      const expanded=p.independent || reference.p.independent;
      const before=expanded?{...reference.p,...Circuit.parasitics(reference.p)}:reference.p;
      const after=expanded?{...p,...Circuit.parasitics(p)}:p;
      const changes = W.activeFields({independent:expanded}).filter(id=>id!=='rsplit' && before[id]!==after[id])
        .map(id=>`${W.fields[id][0]} ${Network.fmt(before[id])} → ${Network.fmt(after[id])} ${W.fields[id][1]}`);
      if (!!reference.p.independent!==!!p.independent) changes.push(p.independent?'简化寄生 → 独立寄生':'独立寄生 → 简化寄生');
      const ratio = model=>model.linked ? model.split : model.rsplit;
      if (reference.p.term!==p.term) changes.push(p.term==='mid'?'输出端接 → 中点端接':'中点端接 → 输出端接');
      if (reference.p.calibrated!==p.calibrated) changes.push(p.calibrated?'启用总阻校准':'关闭总阻校准');
      if ((!reference.p.linked || !p.linked) && ratio(reference.p)!==ratio(p)) {
        changes.push(`R₁ 占比 ${ratio(reference.p)} → ${ratio(p)} %`);
      }
      const summary = changes.length===1 ? changes[0] : changes.length ? `${changes.length} 项参数变化` : '';
      $('measurement').textContent = '有损模型较参考 '+difference(current,values.at(-1))+(summary?'　·　'+summary:'');
      $('measurement').title = changes.join('\n');
    } else $('measurement').removeAttribute('title');
    if (layout) {
      let message='S 参数较有损模型 '+difference(source?.[key],current);
      if (reference) message+='　·　有损模型较参考 '+difference(current,values.at(-1));
      if (!source) message='目标频率超出 S 参数频段，请在文件频段内选择频率。';
      else if (!Number.isFinite(source[key])) message='该频点没有有效的 S 参数读数。';
      if (tab!=='device' && layout.rt===null) message='S 参数无法校准，请在端口设置中核对 R₁ 和目标总阻。';
      $('measurement').textContent=message;
      if (key==='gain') $('note').textContent+=' S 参数仅在含 DC 点时计算带宽。';
    }
    if (Number.isNaN(current)) $('measurement').textContent = '该频率下电路无有限解，请移动游标或调整损耗。';
  }

  function draw() {
    if (state.tab==='model') return;
    const chart = $('chart');
    const width = chart.clientWidth, height = chart.clientHeight;
    if (!width || !height) return;
    const {p} = state;
    const key = W.metric(state);
    chart.setAttribute('viewBox',`0 0 ${width} ${height}`);
    chart.setAttribute('aria-label',Plot.metrics[key]+'，目标频率');
    chart.setAttribute('aria-valuenow',p.target);
    chart.setAttribute('aria-valuetext',Plot.freq(p.target));
    chart.setAttribute('aria-valuemax',p.end);
    chart.innerHTML = Plot.chart(p,samples,width,height,key,W.range(state),reference,layout);
    drawOverview(key);
  }

  // The overview always shows the lossy model over the entire logarithmic sweep.
  function drawOverview(key) {
    const el = $('navigator');
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    const {p,zoom,left} = state;
    const [a,b] = overviewBounds(w);
    const x = t => a+t*(b-a);
    const curve = samples.rows.filter((_,i)=>i%4===0).map(({[key]:v})=>{
      const n = v.at(-1);
      return n==null?null:key==='z'?Math.log10(n):n;
    });
    const finite = curve.filter(Number.isFinite);
    const min = Math.min(...finite), max = Math.max(...finite);
    let d = '', pen = false;
    for (let i=0;i<curve.length;i++) {
      if (!Number.isFinite(curve[i])) { pen=false; continue; }
      const y = 6+(max-curve[i])/Math.max(1e-12,max-min)*(h-31);
      d += (pen?'L':'M')+x(i/(curve.length-1)).toFixed(1)+' '+y.toFixed(1);
      pen=true;
    }
    const pos = f=>x(W.position(p,f));
    const ticks = [0.01,0.1,1,10,100].filter(f=>f<p.end && b-pos(f)>54 && (f===W.start || w>350));
    ticks.push(p.end);
    const labels = ticks.map(f=>`<text x="${pos(f)}" y="${h-4}" text-anchor="middle">${Plot.freq(f)}</text>`).join('');
    const start=x(left), end=x(left+1/zoom);
    el.setAttribute('viewBox',`0 0 ${w} ${h}`);
    el.setAttribute('aria-valuetext',W.range(state).map(Plot.freq).join(' – '));
    el.setAttribute('aria-valuemin',0);
    el.setAttribute('aria-valuemax',1-1/zoom);
    el.setAttribute('aria-valuenow',left);
    el.tabIndex=zoom===1?-1:0;
    el.innerHTML = `<rect x="${a}" y="1" width="${b-a}" height="${h-21}" rx="5" fill="#f2f3f6"/>
      <path d="${d}" fill="none" stroke="#969fb3" stroke-width="1.3"/>
      <rect x="${start}" y="1" width="${end-start}" height="${h-21}" rx="4" stroke="#7c88df" fill="#6879ee" fill-opacity=".1"/>
      <path d="M${pos(p.target)} 2V${h-21}" stroke="#5362d8" stroke-width="1.5"/>${labels}`;
  }
  function overviewBounds(width) { return [23,width-23]; }

  function render(recalculate=true) {
    if (recalculate || !samples) calculate();
    syncForm();
    syncView();
    if (state.tab!=='model') renderReadings();
    draw();
    if (!preview) drafts.save(state,past.at(-1)??null);
  }

  for (const id of ['target',...Object.keys(W.fields)]) {
    const field = $(id);
    const slider = $(id+'Slider');
    function change(input) {
      input.setCustomValidity('');
      if (!input.validity.valid) return;
      const value = input.valueAsNumber;
      if (state.p[id] === value) return;
      const next = {...state,p:{...state.p}};
      try {
        if (id==='target') W.target(next,value);
        else W.changeParameter(next,id,value);
        if (Circuit.termination(next.p)===null) throw Error(NetworkUI.warning);
      } catch (error) {
        if(input===field) {
          input.setCustomValidity(error.message);
          return;
        }
        input.value = state.p[id];
        notify(error.message);
        return;
      }
      remember(input);
      state = next;
      render(id!=='target');
    }
    field.onfocus = () => {field.value=state.p[id];};
    field.oninput = () => change(field);
    field.onkeydown = event => {
      if (event.key==='Enter') field.blur();
    };
    field.onblur = () => {
      if (!field.validity.valid) notify(field.validity.customError?field.validationMessage:`请输入 ${field.min} 至 ${field.max} 之间的数值，已保留上次有效值。`);
      field.setCustomValidity('');
      field.value = fieldValue(id);
      editing = null;
    };
    if (slider) {
      slider.oninput = () => change(slider);
      slider.onchange = slider.onblur = () => { editing=null; };
    }
  }
  function changeCircuit(changes) {
    const p={...state.p,...changes};
    if (Circuit.termination(p)===null) {
      notify(NetworkUI.warning);
      syncForm();
      return;
    }
    remember();
    state.p=p;
    render();
  };
  $('calibrated').onchange = e => changeCircuit({calibrated:e.target.checked});
  $('linked').onchange = e => changeCircuit(e.target.checked?{linked:true}:{linked:false,rsplit:state.p.split});
  for (const button of document.querySelectorAll('[data-caps]')) {
    button.onclick=()=>{
      const independent=button.dataset.caps==='independent';
      if (independent!==!!state.p.independent) changeCircuit(W.topology(state.p,independent));
    };
  }
  $('scaleR').onchange = e => {
    remember();
    state.scaleR = e.target.checked;
    render(false);
  };
  for (const button of document.querySelectorAll('[data-term]')) {
    button.onclick = () => {
      if (button.dataset.term===state.p.term) return;
      changeCircuit({term:button.dataset.term,calibrated:false});
    };
  }
  $('end').onchange = e => {
    remember();
    state.p.end = Number(e.target.value);
    state.p.target = Math.min(state.p.end,state.p.target);
    W.zoomAt(state,1);
    render();
  };
  function closeExamples() {
    $('exampleOptions').hidePopover();
    if ($('drawer').open) $('drawer').close();
    focusChart(false);
  }
  $('reset').onclick = () => {
    closeExamples();
    remember();
    state = {...W.initial(),network:state.network};
    render();
    notify('已恢复基础示例，可撤销。');
  };
  function showExample(mode) {
    closeExamples();
    remember();
    state = W.preview(state,mode);
    render();
  }
  for (const button of document.querySelectorAll('[data-example]')) {
    button.onclick=()=>showExample(button.dataset.example);
  }
  $('returnPreset').onclick = () => {
    closeExamples();
    remember();
    state = {...state.previous,network:state.network,fit:state.fit};
    render();
  };
  $('pin').onclick = () => {
    remember();
    state.reference = state.reference ? null : {...state.p};
    render();
  };
  for (const button of document.querySelectorAll('button[data-tab]')) {
    button.onclick = () => {
      state.tab = button.dataset.tab;
      if (state.tab==='model') focusChart(false);
      render(false);
    };
  }
  $('readings').onclick = e => {
    let button=e.target.closest('button');
    const cell=e.target.closest('td');
    if (!button && cell && window.getSelection().isCollapsed) {
      button=cell.closest('table').tHead.rows[0].cells[cell.cellIndex].querySelector('[data-key]');
    }
    if (!button) return;
    const {key,peak}=button.dataset;
    if (key) {
      if (state.tab==='device') state.device=key;
      if (state.tab==='gain') state.improve=key==='improve';
      if (state.tab==='transfer') {
        if (key==='difference') state.difference=true;
        else delete state.difference;
      }
      render(false);
    } else if (peak) {
      W.target(state,Number(peak));
      render(false);
      $('chart').focus();
    }
  };
  function highlightSeries(target) {
    const color=target?.closest('tr[data-series]')?.dataset.series;
    for (const path of $('chart').querySelectorAll('path[data-series]')) {
      path.style.opacity=color && path.dataset.series!==color ? '.25' : '';
    }
  }
  $('readings').onpointerover=$('readings').onfocusin=e=>highlightSeries(e.target);
  $('readings').onpointerleave=$('readings').onfocusout=()=>highlightSeries(null);
  function zoom(level) {
    W.zoomAt(state,level);
    render(false);
  }
  $('zoomIn').onclick = () => zoom(state.zoom*2);
  $('zoomOut').onclick = () => zoom(state.zoom/2);
  $('full').onclick = () => zoom(1);

  function bindCursor(el,overview) {
    let offset;
    function move(e) {
      const rect=el.getBoundingClientRect();
      const [a,b]=overview ? overviewBounds(rect.width) : Plot.bounds(rect.width);
      const t=Math.max(0,Math.min(1,(e.clientX-rect.left-a)/(b-a)));
      if (overview) {
        if (e.type==='pointerdown') {
          offset=t>=state.left && t<=state.left+1/state.zoom ? t-state.left : .5/state.zoom;
        }
        W.pan(state,t-offset);
      } else {
        const [low,high]=W.range(state);
        const f=+(low*(high/low)**t).toPrecision(6);
        state.p.target=Math.min(high,Math.max(low,f));
      }
      render(false);
    }
    el.onpointerdown = e => {
      if (e.button!==0 || (overview && state.zoom===1)) return;
      el.setPointerCapture(e.pointerId);
      const peak=e.target.closest('[data-peak]');
      if (peak) {
        W.target(state,Number(peak.dataset.peak));
        render(false);
      } else move(e);
    };
    el.onpointermove = e => { if (el.hasPointerCapture(e.pointerId)) move(e); };
    el.onkeydown = e => {
      const dir = {ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1}[e.key];
      if (!dir) return;
      e.preventDefault();
      if (overview) W.pan(state,state.left+dir*0.1/state.zoom);
      else {
        const f = state.p.target*(state.p.end/W.start)**(dir/(state.zoom*(e.shiftKey?20:200)));
        W.target(state,+f.toPrecision(6));
      }
      render(false);
    };
  }
  bindCursor($('chart'),false);
  bindCursor($('navigator'),true);

  const small = matchMedia('(max-width: 820px)');
  let collapsed = false, focused = false;
  function syncPanels() {
    const show = small.matches ? $('drawer').open : !collapsed;
    document.body.classList.toggle('collapsed',collapsed);
    document.body.classList.toggle('focused',focused);
    $('panel').setAttribute('aria-expanded',show);
    $('panel').setAttribute('aria-label',$('panel').title=show?'收起参数':'显示参数');
    $('expand').setAttribute('aria-label',$('expand').title=focused?'还原图表':'放大图表');
    $('expand').querySelector('use').setAttribute('href',focused?'#i-shrink':'#i-expand');
  }
  let wasCollapsed;
  function focusChart(on) {
    if (on===focused) return;
    if (on) wasCollapsed=collapsed;
    collapsed = on || wasCollapsed;
    focused=on;
    syncPanels();
  }
  $('expand').onclick = () => focusChart(!focused);
  $('panel').onclick = () => {
    if (small.matches) {
      $('drawer').append($('inspector'));
      $('drawer').showModal();
    } else collapsed = !collapsed;
    syncPanels();
  };
  $('closePanel').onclick = () => $('drawer').close();
  $('model').onclick = e => {
    const id=e.target.closest('[data-field]')?.dataset.field;
    if (!id) return;
    if (small.matches || collapsed) $('panel').click();
    const field=$(id);
    field.closest('details').open=true;
    field.focus();
    field.select();
    field.scrollIntoView({block:'nearest'});
  };
  for (const section of $('inspector').querySelectorAll('details')) {
    section.ontoggle=e=>{
      if (section.open && e.oldState==='closed' && section.matches(':focus-within')) {
        section.scrollIntoView({block:'nearest'});
      }
    };
  }
  $('drawer').onclose = () => {
    document.querySelector('.layout').prepend($('inspector'));
    syncPanels();
  };
  $('drawer').onclick = e => {
    if (e.clientX > $('drawer').getBoundingClientRect().right) $('drawer').close();
  };
  small.onchange = () => {
    if (!small.matches) $('drawer').close();
    syncPanels();
  };

  function download(text,type,filename) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text],{type}));
    link.download = filename;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  }
  function openText(text) {
    const next = W.parse(text);
    remember();
    state=next;
    focusChart(false);
    render();
    notify('已打开方案，可撤销。');
  }
  async function openProjectFile(file) {
    if (!file) return;
    if (file.size>40*1024*1024) return notify('请选择不超过 40 MB 的方案文件。');
    try { openText(await file.text()); }
    catch { notify('无法打开方案，请检查版本和参数。当前参数已保留。'); }
  }
  $('importFile').onchange = e => {
    openProjectFile(e.target.files[0]);
    e.target.value = '';
  };
  document.addEventListener('dragover',e=>{
    if (e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  document.addEventListener('drop',e=>{
    const file=e.dataTransfer.files[0];
    if (!file) return;
    e.preventDefault();
    if ($('drawer').open || $('fitDialog').open) return;
    if (!$('sDialog').open && /\.json$/i.test(file.name)) openProjectFile(file);
    else sourceUI.importFile(file);
  });
  async function fileAction(action) {
    $('exportOptions').hidePopover();
    try {
      if (action==='open') {
        if (!desktop) return $('importFile').click();
        const text = await desktop.openProject();
        if (text!==null) openText(text);
        return;
      }
      if (action==='save') {
        const text = W.serialize(state);
        if (!desktop) return download(text,'application/json','T-coil.json');
        if (await desktop.saveProject(text)) notify('已保存方案。');
        return;
      }
      const report=action==='report'||state.tab==='model';
      const svg=report ? Plot.exportSvg(state.p)
        : Plot.exportView(state.p,samples,W.metric(state),W.range(state),reference,layout);
      const name=`T-coil-${report?'report':W.metric(state)}-${state.p.target}GHz.svg`;
      if (!desktop) return download(svg,'image/svg+xml;charset=utf-8',name);
      if (await desktop.saveSvg(svg,name)) notify('已导出 SVG。');
    } catch (error) {
      notify(action==='open'?'无法打开方案，请检查文件、版本和参数。当前参数已保留。':
        '保存失败，请检查文件扩展名、权限和可用空间。');
    }
  }
  $('open').onclick = () => fileAction('open');
  $('save').onclick = () => fileAction('save');
  $('exportView').onclick = () => fileAction('export');
  $('exportReport').onclick = () => fileAction('report');
  desktop?.onAction(action => {
    if ($('sDialog').open || $('fitDialog').open) return;
    if (action==='network') return sourceUI.open();
    if (action==='demo') return sourceUI.importFile(null);
    if (action==='ihp' || action==='sky130') {
      return desktop.exampleProject(action).then(openText).catch(()=>notify('无法打开示例，已保留当前方案。'));
    }
    if (action==='reset') return $('reset').click();
    if (['peak','midpoint','termination'].includes(action)) return showExample(action);
    fileAction(action);
  });
  document.addEventListener('keydown',e=>{
    if ($('sDialog').open || $('fitDialog').open) return;
    if (e.key==='Escape' && focused && !$('drawer').open && !document.querySelector(':popover-open')) focusChart(false);
    if (!e.metaKey && !e.ctrlKey) return;
    const key = e.key.toLowerCase();
    if (key==='z' && !e.target.matches('input[type=number]')) {
      e.preventDefault();
      $(e.shiftKey?'redo':'undo').click();
    }
    if (!desktop && key==='i') { e.preventDefault(); sourceUI.open(); }
    if (!desktop && (key==='s'||key==='o'||(key==='e' && e.shiftKey))) {
      e.preventDefault();
      fileAction({s:'save',o:'open',e:'export'}[key]);
    }
  });
  syncPanels();
  syncHistory();
  render();
  new ResizeObserver(draw).observe($('chart'));
})(window.desktop);
