const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const C = require('../circuit');
const Network = require('../network');
const Plot = require('../plot');

const p=C.example, data=Plot.sweep(p);
const reference={p:{...C.peaking,target:5},data:Plot.sweep(C.peaking)};
const invalid=/NaN|Infinity|undefined|null/;
const paths = svg => [...svg.matchAll(/<path d="([^"]+)" fill="none" stroke="([^"]+)"[^>]*>/g)];

test('only the one selected node is terminated and the device stays isolated',()=>{
  const old = {...p,term:'out'};
  assert.deepEqual(Plot.point(old,'gain').map(Plot.db),['−9.49','−6.16','−7.38']);
  assert.deepEqual(Plot.sweep(old).bw,['28.87 GHz','79.93 GHz','85.87 GHz']);
  assert.equal(p.term,'mid');
  assert.deepEqual(Plot.point(p,'gain').map(Plot.db),['−9.49','−2.46','−2.22']);
  assert.equal(Plot.delta(Plot.point(p,'improve')[1]),'+7.27');
  assert.deepEqual(data.bw,['28.87 GHz','>100 GHz','>100 GHz']);
  assert.deepEqual(C.device(old,32),C.device(p,32));
  assert.ok(Math.abs(C.response(p,0)[2][0]-50/102)<1e-12);
  assert.equal(Plot.db(data.gainPeaks[2].f),'38.66');
  assert.equal(Plot.db(data.gainPeaks[2].gain),'−1.98');
  assert.equal(Plot.srfText(data),'首次自谐振 40.78 GHz');
  assert.equal(Plot.reading(Plot.point(p,'z')[1],'z'),'312.25 Ω');
  const peak=reference.data.peaks[1];
  assert.equal(Plot.db(peak.f),'42.05');
  assert.equal(Plot.delta(peak.transfer),'+9.90');
  assert.deepEqual(Object.keys(peak),['f','transfer']);
  const report=Plot.exportSvg(p);
  assert.match(report,/中点经 50 Ω 接地/);
  assert.match(Plot.exportView(old,Plot.sweep(old),'transfer'),/输出端经 50 Ω 接地/);
  assert.match(report,/−3 dB 带宽/);
  assert.match(report,/312\.25 Ω/);
  assert.doesNotMatch(report,invalid);
});

test('port voltage difference keeps the source divider, absolute volts and its own peaks',()=>{
  const higherRs={...p,rs:100};
  const volts=Plot.point(p,'difference');
  assert.deepEqual(volts.map(v=>Plot.reading(v,'difference')),['1.262 V','1.526 V']);
  assert.equal(Plot.reading(Plot.point(higherRs,'difference')[1],'difference'),'1.105 V');
  assert.deepEqual(Plot.point(higherRs,'transfer'),Plot.point(p,'transfer'));
  assert.deepEqual(data.rows[400].difference,C.difference(p,data.rows[400].f));
  const peak=data.differencePeaks[1];
  assert.equal(peak.f.toFixed(2),'39.45');
  assert.equal(Plot.reading(peak.difference,'difference'),'1.678 V');
  const view=Plot.exportView(p,data,'difference',[10,100],{p:higherRs,data:Plot.sweep(higherRs)});
  assert.match(view,/Vs = 1 V，Rs = 50 Ω，Vin 取自 Rs 之后/);
  assert.match(view,/参考.*Rs = 100 Ω/);
  assert.match(view,/39\.45 GHz · 1\.678 V/);
  assert.match(view,/1\.105 V/);
  assert.doesNotMatch(view,/dB|独立器件/);
  assert.doesNotMatch(view,invalid);
});

test('a narrow voltage resonance is drawn through its refined peak, even off the cursor',()=>{
  const sharp={...p,r:0,hf:0,cp:0,cb:0,cm:0,k:0,co:180,rl:10000,rs:0.1};
  const sweep=Plot.sweep(sharp);
  const svg=Plot.chart(sharp,sweep,940,449,'difference',[10,100]);
  const [,x,y]=svg.match(/<path transform="translate\(([\d.]+) ([\d.]+)\)" [^>]+stroke="#4459D5"/);
  assert.ok(sweep.differencePeaks[1].difference>300);
  assert.ok(paths(svg).at(-1)[1].includes('L'+(+x).toFixed(2)+' '+(+y).toFixed(2)));
});

test('small voltage differences have distinguishable axis labels at high zoom',()=>{
  const tiny={...p,r:0,hf:0,cp:0,cb:0,target:0.06};
  const zoom=10000**(1/64);
  const svg=Plot.chart(tiny,Plot.sweep(tiny),940,449,'difference',[tiny.target/zoom,tiny.target*zoom]);
  const ticks=[...svg.matchAll(/text-anchor="end" font-size="[^"]+">([^<]+)/g)].map(m=>m[1]);
  assert.ok(ticks.length>2);
  assert.equal(ticks.length,new Set(ticks).size);
});

test('all metrics overlay exactly one lossy reference at the current cursor',()=>{
  for (const key of Object.keys(Plot.metrics)) {
    const range=[27.123,38.456];
    const without=Plot.chart(p,data,755,300,key,range);
    const svg=Plot.chart(p,data,755,300,key,range,reference);
    const curves=paths(svg);
    assert.equal(curves.length,paths(without).length+1,key);
    assert.equal(curves.at(-1)[2],Plot.referenceColor);
    assert.match(curves.at(-1)[0],/stroke-dasharray="\d+/);
    for (const [,path] of curves) {
      // Both endpoints lie between sampled frequencies.
      assert.match(path,/^M54\.00 /);
      assert.match(path,/L721\.00 [\d.]+$/);
      for (const [,y] of path.matchAll(/[ML][\d.]+ ([\d.]+)/g)) assert.ok(+y>0 && +y<300);
    }
    const view=Plot.exportView(p,data,key,range,reference);
    const expected=Plot.point({...reference.p,target:p.target},key).at(-1);
    const text=key==='improve' ? Plot.delta(expected)+' dB' : Plot.reading(expected,key);
    assert.ok(view.includes(Plot.metrics[key]),key);
    assert.match(view,/27\.123 GHz – 38\.456 GHz/);
    assert.match(view,/目标频率.*32 GHz/s);
    assert.ok(view.split('>参考</text>').at(1).includes('>'+text+'</text>'),key);
    assert.doesNotMatch(view,invalid);
    assert.doesNotMatch(svg,invalid);
  }
  assert.equal(reference.p.target,5);
  assert.equal(reference.data.rows.length,1601);
});

test('lossless Q and discontinuous log values leave gaps instead of invalid SVG',()=>{
  const lossless={...p,r:0,hf:0};
  const empty=Plot.chart(lossless,Plot.sweep(lossless),340,168,'q');
  assert.equal(paths(empty).length,0);
  assert.doesNotMatch(empty,invalid);
  const rows=data.rows.slice();
  for (const [i,value] of [0,null,Infinity,NaN].entries()) {
    const index=(i+1)*100;
    rows[index]={...rows[index],z:[1,value]};
  }
  const svg=Plot.chart(p,{...data,rows},320,170,'z');
  assert.equal(paths(svg).at(-1)[1].split('M').length-1,5);
  assert.doesNotMatch(svg,invalid);
});

test('log decades are labelled and edge cursor boxes remain inside narrow charts',()=>{
  const svg=Plot.chart(p,data,850,260);
  for (const text of ['10 MHz','100 MHz','1 GHz','10 GHz','100 GHz']) {
    assert.ok(svg.includes('>'+text+'</text>'));
  }
  for (const target of [27.12345,38.45678]) {
    const narrow=Plot.chart({...p,target},data,260,130,'gain',[27.12345,38.45678]);
    const [,x,width]=narrow.match(/<rect x="([\d.]+)"[^>]* width="([\d.]+)"/);
    assert.ok(+x>=0 && +x + +width<=260);
    assert.ok(narrow.includes(Plot.freq(target)));
    assert.doesNotMatch(narrow,invalid);
  }
});

test('an exact lossless pole is a missing point, not a failed sweep',()=>{
  const p={...C.example,l:50,k:0,r:0,hf:0,cp:0,cb:2251.5818587186177,target:15};
  const values=Plot.point(p,'z');
  assert.equal(Plot.reading(values[1],'z'),'—');
  assert.ok(Number.isFinite(C.device(p,14.999).z[1]));
  assert.doesNotMatch(Plot.exportView(p,Plot.sweep(p),'z'),invalid);
});

test('calibrated S data, model and reference share the cursor, zoom and export for every metric',()=>{
  const p={...C.example,calibrated:true,target:32.123};
  const data=Plot.sweep(p), range=[27.123,81.456];
  const layout=Network.overlay({
    name:'<script>&coil.s3p',text:fs.readFileSync(require.resolve('../examples/layout-demo.s3p'),'utf8'),
    order:[0,1,2],loads:['short','short','short'],r1:2.7
  },p);
  const report=Plot.exportSvg(p);
  assert.match(report,/IN → MID → 地总阻 50 Ω，模型 Rterm 48 Ω/);
  assert.match(report,/模型 Rterm = 48 Ω/);
  assert.doesNotMatch(report,/RL = 50 Ω|S 参数/);
  assert.equal(Plot.termination({...p,term:'out'}),'输出端经 50 Ω 接地');
  assert.equal(Plot.layoutColor,'#bb456a');
  for (const key of Object.keys(Plot.metrics)) {
    const chart=Plot.chart(p,data,755,300,key,range,reference,layout);
    const lines=paths(chart);
    assert.equal(lines.length,key==='gain'?5:key==='q'?3:4,key);
    assert.equal(lines.at(-2)[2],Plot.referenceColor);
    assert.equal(lines.at(-1)[2],Plot.layoutColor);
    assert.match(lines.at(-1)[1],/^M54\.00 .*L721\.00 [\d.]+$/);
    const [,u,v]=chart.match(/<circle cx="([\d.]+)" cy="([\d.]+)" [^>]+fill="#bb456a"/);
    assert.ok(lines.at(-1)[1].includes('L'+(+u).toFixed(2)+' '+(+v).toFixed(2)),key);
    const peak=chart.match(/<path transform="translate\(([\d.]+) [\d.]+\)" [^>]+stroke="#bb456a"/);
    assert.equal(!!peak,['gain','transfer','difference'].includes(key),key);
    if (peak) {
      const t=Math.log(layout.peaks[key].f/range[0])/Math.log(range[1]/range[0]);
      assert.ok(Math.abs(+peak[1]-54-667*t)<1e-6);
    }
    const view=Plot.exportView(p,data,key,range,reference,layout);
    const value=layout.point(p.target)[key];
    const reading=key==='improve' ? Plot.delta(value)+' dB' : Plot.reading(value,key);
    const legend=view.split('>S 参数</text>').at(1);
    assert.ok(legend.includes('>'+reading+'</text>'),key);
    if (peak) {
      const v=layout.peaks[key];
      assert.ok(legend.includes(Plot.freq(v.f)+' · '+Plot.reading(v[key],key)),key);
    } else assert.doesNotMatch(view,/>峰值</);
    assert.match(view,/&lt;script&gt;&amp;coil\.s3p/);
    if (['gain','transfer','difference','improve'].includes(key)) {
      assert.match(view,/模型 Rterm 48 Ω/);
      assert.match(view,/Rterm 47\.3 Ω/);
    } else assert.doesNotMatch(view,/Rterm/);
    assert.doesNotMatch(view,/<script>|NaN|Infinity|undefined|null/);
  }
});

test('partial bands leave the rest of the plot and out-of-band cursor blank',()=>{
  const rows=[{f:20,gain:-4},{f:30,gain:-1},{f:40,gain:-3}];
  const layout={rows,point:f=>rows.find(row=>row.f===f) || null,peaks:{gain:rows[1]}};
  const settings={...p,target:50};
  const chart=Plot.chart(settings,data,688,250,'gain',[10,80],null,layout);
  assert.match(paths(chart).at(-1)[1],/^M254\.00 [\d.]+L[\d.]+ [\d.]+L454\.00 [\d.]+$/);
  assert.doesNotMatch(chart,/fill="#bb456a"/);
  const view=Plot.exportView(settings,data,'gain',[10,80],null,layout);
  assert.match(view,/>S 参数<\/text><text [^>]*>—<\/text>/);
  const outside=Plot.chart(settings,data,688,250,'gain',[44,76],null,layout);
  assert.doesNotMatch(outside,/#bb456a/);
  assert.doesNotMatch(view,invalid);
});

test('dense files retain both narrow extrema and missing points at bounded SVG size',()=>{
  const rows=Array.from({length:150001},(_,i)=>({f:20+i/5000,gain:-10}));
  rows[12345].gain=80;
  rows[12346].gain=-80;
  rows[70123].gain=null;
  const layout={rows,point:()=>({gain:-10})};
  const chart=Plot.chart(p,data,640,300,'gain',[20,50],null,layout);
  const path=paths(chart).at(-1)[1];
  const ys=[...path.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map(m=>+m[1]);
  assert.ok(ys.length<640*5);
  assert.ok(Math.min(...ys)<100 && Math.max(...ys)>215);
  assert.equal(path.split('M').length-1,2);
  assert.doesNotMatch(chart,invalid);
});
