'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const W=require('../workspace'), N=require('../network'), C=require('../circuit');
const {analyze}=require('../fit-analysis');
const Plot=require('../plot');
const load=(id,name)=>W.parse(fs.readFileSync(path.join(__dirname,'..','examples',id,name+'.json'),'utf8'));

test('calibration rejects a locked R1 equal to the total after roundoff',()=>{
  const p={...C.example,calibrated:true,r:60,rsplit:100*50/60,linked:false};
  assert.equal(C.termination(p),null);
  assert.ok(C.termination({...p,rl:50.001})>0);
});

test('a simple model initializes equivalent six capacitors, and keeps each set when toggled',()=>{
  const s=W.initial();
  const p=W.topology(s.p,true);
  assert.deepEqual(C.parasitics(p),{cin:10,ctap:20,cout:10,c12:0,c23:0,c13:10});
  for (const f of [.01,1,32,78]) assert.deepEqual(C.gains(p,f),C.gains(s.p,f));
  p.c23=1.234;
  const simple=W.topology(p,false);
  assert.deepEqual(C.parasitics(simple),C.parasitics(s.p));
  assert.deepEqual(W.topology(simple,true),p);
  const s4={...s,p:simple,reference:p};
  assert.deepEqual(W.parse(W.serialize(s4)),s4);
  assert.match(Plot.exportSvg(p),/C₁₂.*1.234/);
});

test('v4 retains locks, both bands, the chosen model and reference across a preview',()=>{
  const s=load('ihp','compare');
  s.reference={...s.p};
  s.p=W.topology(s.p,true);
  s.p.c12=1;
  s.fit={bands:[[.01,60],[.01,30]],selected:1,locks:{r1:.7926,c13:4}};
  const view=W.preview(s);
  assert.equal(JSON.parse(W.serialize(view)).version,4);
  assert.deepEqual(W.parse(W.serialize(view)),view);
  for(const mutate of [x=>x.p.cin=null,x=>x.p.ctap=-1,x=>delete x.p.c12,
    x=>x.p.independent=1,x=>x.fit.locks.invalid=4,x=>x.fit.locks.k=10,
    x=>x.fit.bands[0]=[.1,.1],x=>x.fit.bands=[],x=>x.fit.selected=2]) {
    const bad=structuredClone(s);
    mutate(bad);
    assert.throws(()=>W.parse(W.serialize(bad)));
  }
});

for (const [id,max,locks] of [['ihp',60,{}],['sky130',10,{r1:1.906,r2:2.245}]]) {
  test(id+' public comparison preset reproduces the full fit and flags weakly determined values',()=>{
    const s=load(id,'compare');
    const data=N.prepare(s.network).data;
    const low=data.rows[0].f;
    const bands=[[low,max],[low,max/2]];
    const [a,b]=analyze({data,model:s.p,bands,options:{independent:true,locks}});
    assert.ok(a.count>b.count);
    assert.equal(a.fullRms,a.rms);
    assert.ok(a.fullRms<b.fullRms);
    assert.ok(a.rms<a.original.rms);
    assert.ok(a.diagnostics.pairs.length>0);
    assert.ok(a.diagnostics.items.c12.weak);
    if(id==='sky130') {
      assert.ok(!a.diagnostics.items.r1);
      assert.ok(Math.abs(a.params.ctap-3.04)<.1);
      assert.ok(Math.abs(a.params.cin-6.08)<.1);
      assert.ok(Math.abs(a.params.cout-6.08)<.1);
      assert.ok(Math.abs(a.params.c13-49)<.1);
    } else {
      assert.ok(a.params.c12<3 && b.params.c12>9);
      assert.ok(a.diagnostics.pairs.some(({a,b,correlation})=>
        [a,b].includes('c12') && [a,b].includes('c13') && correlation<-.94));
      const overlay=N.overlay(s.network,s.p);
      assert.ok(Math.abs(overlay.point(32).gain+3.452927)<1e-5);
      const points=data.rows.map(({f})=>[f,overlay.point(f).gain]);
      const error=p=>Math.sqrt(points.reduce((sum,[f,gain])=>
        sum+(gain-C.gains(p,f)[2])**2,0)/points.length);
      assert.ok(Math.abs(error(s.p)-.042717)<1e-5);
      assert.ok(Math.abs(error({...s.p,...N.fitParams(a)})-.027257)<1e-5);
      assert.ok(Math.abs(error({...s.p,...N.fitParams(b)})-.189557)<1e-5);
    }
    const applied=N.fitParams(a,locks);
    for(const [key,value] of Object.entries(locks)) assert.ok(Math.abs(C.branches(applied)[key]-value)<1e-10);
    s.p.end=max;
    W.zoomAt(s,4);
    s.reference={...s.p};
    s.p={...s.p,...applied};
    s.fit={bands,selected:0,locks};
    if (process.env.WRITE_INDEPENDENT_CASES==='1') {
      fs.writeFileSync(path.join(__dirname,'..','examples',id,'independent.json'),W.serialize(s)+'\n');
    }
    const fixture=load(id,'independent');
    assert.deepEqual(fixture.fit,s.fit);
    assert.deepEqual(fixture.network,s.network);
    assert.deepEqual(fixture.reference,s.reference);
    for (const key of W.activeFields(s.p)) assert.ok(Math.abs(fixture.p[key]-s.p[key])<1e-4,key);
  });
}
