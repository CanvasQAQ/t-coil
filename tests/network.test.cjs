'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const C = require('../circuit');
const N = require('../network');
const W = require('../workspace');

const railText=readFileSync(join(__dirname,'../examples/rails-demo.s5p'),'utf8');
const rails=()=>({name:'rails-demo.s5p',text:railText,order:[0,1,2],loads:Array(5).fill('short'),r1:null});
function matrixFile(freq,s=Array(18).fill(0)) {
  return '# GHz S RI\n'+freq.map(f=>f+' '+s.join(' ')).join('\n');
}
function three(freq) {
  return {name:'coil.S3P',text:matrixFile(freq),order:[0,1,2],loads:Array(3).fill('short'),r1:null};
}

test('imports require a supported extension, a bounded byte size and an overlapping band',()=>{
  const text=matrixFile([0,.02]);
  for (const name of ['layout.s2p','layout.s6p','file.ts.txt','a'.repeat(513)+'.s3p',null]) {
    assert.throws(()=>N.parseFile(name,text));
  }
  assert.throws(()=>N.parseFile('coil.s3p','电'.repeat(Math.floor(N.limit/3)+1)),/MB/);
  for (const freqs of [[1],[0,.01],[200,201]]) {
    assert.throws(()=>N.parseFile('coil.s3p',matrixFile(freqs)),/频/);
  }
  assert.equal(N.parseFile('coil.S3P',text).rows.length,2);
  const ts='[Version] 2.0\n# S RI\n[Number of Ports] 3\n[Number of Frequencies] 2\n'+
    '[Network Data]\n'+text.slice(text.indexOf('\n')+1)+'\n[End]';
  assert.deepEqual(N.parseFile('coil.TS',ts),N.parseFile('coil.S3P',text));
});

test('guess signal order from labels and give unlabeled signals priority over rails',()=>{
  const order=names=>N.suggestedOrder({names,z0:names.map(()=>50)});
  assert.deepEqual(order(['OUT','ct','VSS','IN','VDD']),[3,1,0]);
  assert.deepEqual(order(['vdd','Vout','','gnd!','Tap']),[2,4,1]);
  assert.deepEqual(order(['','','']),[0,1,2]);
  assert.deepEqual(order(['',' Vin ','VSS','']),[1,0,3]);
});

test('a single rail uses its own reference resistance and leaves raw samples intact',()=>{
  const s=Array(32).fill(0);
  // With only the first signal coupled to port 4, S11' = S11 + S14 Γ S41 / (1 - S44 Γ).
  s[0]=.1; s[6]=.4; s[24]=.25; s[30]=.5;
  const data=N.parseFile('one.s4p',matrixFile([0,32],s).replace('RI','RI R 25 50 60 75'));
  const reduced=load=>N.reducePorts(data,[2,0,1],['short','short','short',load]);
  for (const [load,g] of [['short',-1],['open',1],[75,0],[25,-.5]]) {
    const result=reduced(load);
    assert.deepEqual(result.z0,[60,25,50]);
    assert.ok(Math.abs(result.rows[0].s[8]-(.1+.1*g/(1-.5*g)))<1e-12);
    assert.deepEqual(data.rows[0].s,s);
  }
  data.rows[1].s[30]=1;
  assert.throws(()=>reduced('open'),/32 GHz/);
  data.rows[1].s[6]=data.rows[1].s[24]=0;
  assert.equal(reduced('open').rows[1].s[8],.1);
});

test('calibration subtracts only the measured or overridden IN–MID resistance',()=>{
  const spec=rails(), p={...C.example,calibrated:true};
  const file=N.prepare(spec);
  assert.ok(file.estimate.estimated && Math.abs(file.r1-2.7)<1e-4);
  const overlay=N.overlay(spec,p);
  assert.equal(overlay.rt,50-file.r1);
  assert.notEqual(overlay.rt,C.termination(p));
  const manual={...spec,r1:3};
  assert.equal(N.overlay(manual,p).rt,47);
  assert.equal(N.overlay({...spec,r1:0},p).rt,50);
  assert.equal(N.overlay(manual,{...p,term:'out'}).rt,50);
  assert.equal(N.overlay(manual,{...p,calibrated:false}).rt,50);
  const unavailable=N.overlay({...spec,r1:50},p);
  assert.equal(unavailable.rt,null);
  assert.equal(unavailable.point(32).gain,null);
  assert.equal(unavailable.peaks.gain,null);
  assert.equal(unavailable.point(32).difference,null);
  assert.equal(unavailable.peaks.difference,null);
  assert.equal(unavailable.point(32).z,overlay.point(32).z);
});

test('overlay cache tracks external loading, preserves earlier curves and ignores model edits',()=>{
  const spec=rails(), p={...C.example};
  assert.equal(N.overlay(null,p),null);
  const source=N.parseFile(spec.name,spec.text);
  const file=N.prepare(spec,source);
  assert.equal(file.raw,source);
  assert.equal(N.prepare(spec),file);
  const initial=N.overlay(spec,p), value=initial.point(32);
  assert.equal(N.overlay(spec,{...p,l:600,k:0,cp:2,target:10}),initial);
  for(const [key,next] of Object.entries({rs:65,rl:60,cm:100,co:80,term:'out',calibrated:true,end:80})) {
    const original=N.overlay(spec,p);
    const changed=N.overlay(spec,{...p,[key]:next});
    assert.notEqual(changed,original);
    if (key==='end') assert.equal(changed.rows.at(-1).f,next);
    else assert.notEqual(changed.point(32).gain,value.gain);
  }
  p.rs=90;
  assert.deepEqual(initial.point(32),value);
  const open={...spec,loads:['short','short','short','open','open']};
  assert.notEqual(N.overlay(open,C.example).point(32).gain,value.gain);
});

test('overlays respect file extent and only mark peaks inside the plotted band',()=>{
  const p={...C.example,end:20};
  const narrow=three([25,40]);
  const thru=Array(18).fill(0);
  thru[12]=.5; // S31 only. The output capacitance makes the gain decrease monotonically.
  narrow.text=matrixFile([25,40],thru);
  const empty=N.overlay(narrow,p);
  assert.deepEqual(empty.rows,[]);
  assert.equal(empty.point(20),null);
  const limited=N.overlay(narrow,C.example);
  assert.equal(limited.rows[0].f,25);
  assert.equal(limited.rows.at(-1).f,40);
  assert.equal(limited.point(41),null);
  assert.ok(limited.point(25).gain>limited.point(40).gain);
  assert.deepEqual(limited.peaks,{gain:null,transfer:null,difference:null});
  const full=N.overlay(rails(),C.example);
  for (const key of ['gain','transfer','difference']) {
    const peak=full.peaks[key];
    assert.ok(peak.f>full.rows[0].f && peak.f<full.rows.at(-1).f);
    assert.equal(peak[key],Math.max(...full.rows.map(row=>row[key])));
  }
});

test('an ideal three-way junction has no voltage difference peak from roundoff',()=>{
  const junction=three([0.01,100]);
  const s=Array.from({length:9},(_,i)=>[2/3-(i%4===0?1:0),0]).flat();
  junction.text=matrixFile([0.01,100],s);
  const full=N.overlay(junction,C.example);
  assert.ok(full.rows.every(row=>Number.isFinite(row.difference) && row.difference<1e-14));
  assert.equal(full.peaks.difference,null);
});

test('fit application copies only winding parameters and skips an unidentifiable pole',()=>{
  const fit={params:{...C.example,l:349.9999999999,k:.38,rsplit:54,rs:75,hf:0}};
  const patch=N.fitParams(fit);
  assert.deepEqual(patch,{l:350,split:50,k:.38,r:4,rsplit:54,cp:40,cb:10,hf:0,linked:false});
  fit.params.hf=3;
  assert.equal(N.fitParams(fit).pole,20);
});

test('v3 stores one network in preview mode and rebuilds computed results on restore',()=>{
  const state=W.initial();
  state.network={...rails(),r1:2.7,loads:['short','open','short',10,'open']};
  state.p.calibrated=true;
  state.reference={...state.p};
  const preview=W.preview(W.preview(state),'termination');
  assert.equal(preview.network,state.network);
  assert.equal(preview.previous.network,null);
  const expected=N.overlay(preview.network,state.p).point(32);
  const file=JSON.parse(W.serialize(preview));
  assert.equal(file.version,3);
  file.workspace.network.rows=[{f:32,gain:999}];
  file.workspace.network.estimate={value:999};
  file.workspace.previous.network={text:'stale'};
  const restored=W.parse(JSON.stringify(file));
  assert.deepEqual(restored,preview);
  assert.deepEqual(N.overlay(restored.network,restored.previous.p).point(32),expected);
});

test('v2 preserves MID and OUT in all views with calibration off and no network',()=>{
  const state=W.initial();
  state.reference={...state.p,term:'out'};
  const file=JSON.parse(W.serialize(W.preview(state,'termination')));
  file.version=2;
  for (const view of [file.workspace,file.workspace.previous]) {
    delete view.p.calibrated;
    delete view.reference.calibrated;
    view.network={text:'ignored'};
  }
  const restored=W.parse(JSON.stringify(file));
  for (const view of [restored,restored.previous]) {
    assert.equal(view.p.term,'mid');
    assert.equal(view.reference.term,'out');
    assert.equal(view.p.calibrated,false);
    assert.equal(view.reference.calibrated,false);
    assert.equal(view.network,null);
  }
});

test('workspace import rejects malformed network settings and impossible calibrated models',()=>{
  const state=W.initial();
  for (const invalid of [
    {name:'coil.s2p'}, {text:'! no data'}, {r1:-1}, {r1:1e6}, {r1:'5'}, {r1:undefined},
    {order:[0,1,1]}, {order:[0,1,3]}, {order:[1,2]}, {order:[0,1,'2']}, {order:'012'},
    {loads:[]}, {loads:[null,'short','short']}, {loads:['short','short','__proto__']}
  ]) {
    state.network={...three([0,10]),...invalid};
    assert.throws(()=>W.parse(W.serialize(state)));
  }
  for(const load of [0,-1,1e10,'50','__proto__',{}]) {
    state.network={...rails(),loads:['short','short','short','open',load]};
    assert.throws(()=>W.parse(W.serialize(state)));
  }
  for(const invalid of [{calibrated:1},{calibrated:true,rl:2,r:4,split:50}]) {
    const p={...state.p,...invalid};
    assert.throws(()=>W.parse(W.serialize({...W.initial(),p})));
    assert.throws(()=>W.parse(W.serialize({...W.initial(),reference:p})));
    assert.throws(()=>W.parse(W.serialize(W.preview({...W.initial(),p}))));
  }
});
