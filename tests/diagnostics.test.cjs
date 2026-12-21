'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const D=require('../fit-diagnostics');
const E=require('../extraction');

const params={l:350,split:60,k:.38,r:5,rsplit:54,cp:48,cb:7.5,hf:8,pole:16};
const band=freq=>({z0:[35,50,80],rows:freq.map(f=>({f}))});
const wide=band([0,.1,1,5,10,20,32,50,75,100]);
const close=(x,y,tol=1e-9)=>assert.ok(Number.isFinite(x) && Math.abs(x-y)<tol,`${x} vs ${y}`);

test('sensitivity is RMS per complex S element, with only the named branch perturbed',()=>{
  const fit={params:{...params,linked:true}};
  const result=D.analyze(wide,fit);
  const s=result.items;
  close(s.l1.step,2.1);
  close(s.l2.step,1.4);
  close(s.r1.step,.03);
  close(s.r2.step,.02);
  const perturb=h=>({...params,l:350+h,split:100*(210+h)/(350+h),rsplit:60});
  // Evaluate both ends of an actual 1% interval about L1 = 210 pH.
  let sum=0;
  for (const {f} of wide.rows) {
    const left=E.scattering(perturb(-1.05),f,wide.z0);
    const right=E.scattering(perturb(1.05),f,wide.z0);
    for(let i=0;i<18;i++) sum+=(right[i]-left[i])**2;
  }
  close(s.l1.sensitivity,Math.sqrt(sum/(9*wide.rows.length)),1e-7);
  assert.deepEqual(result,D.analyze(wide,{params:perturb(0)}));
  assert.deepEqual(fit.params,{...params,linked:true});
  for(const item of Object.values(s)) {
    assert.ok(item.unique>=0 && item.unique<=item.sensitivity);
    assert.equal(item.weak,item.unique<result.threshold);
  }
});

test('independent mode uses six capacitances, with a finite scale at zero and physical locks',()=>{
  const fit={params:{...params,independent:true,cin:12,ctap:24,cout:12,c12:0,c23:0,c13:7.5}};
  const data=band(Array.from({length:401},(_,i)=>i/4));
  const r=D.analyze(data,fit,{c23:0,l1:210});
  assert.equal(r.count,96);
  assert.deepEqual(Object.keys(r.items).sort(),
    ['l2','k','r1','r2','hf','pole','cin','ctap','cout','c12','c13'].sort());
  assert.equal(r.items.c12.step,.01);
  assert.ok(r.items.c12.sensitivity>0);
  assert.ok(r.pairs.every(({a,b})=>a in r.items && b in r.items));
  const locked=D.analyze(data,fit,{...Object.fromEntries(Object.keys(r.items).map(k=>[k,1])),c23:0,l1:210});
  assert.deepEqual(locked.items,{});
  assert.deepEqual(locked.pairs,[]);
});

test('a narrow fit band hides otherwise visible combinations of physical values',()=>{
  const narrow=band([1,1.5,2]);
  const d=D.analyze(narrow,{params});
  assert.ok(d.items.l1.weak && d.items.l1.sensitivity>d.threshold);
  assert.equal(D.analyze(wide,{params}).items.l1.weak,false);
  assert.ok(d.pairs.some(({a,b,correlation})=>a==='l1' && b==='l2' && correlation>.99));
  for (const [i,{correlation:c}] of d.pairs.entries()) {
    assert.ok(Math.abs(c)>=d.correlationThreshold && Math.abs(c)<=1);
    if(i) assert.ok(Math.abs(c)<=Math.abs(d.pairs[i-1].correlation));
  }
});

test('an absent loss pole and an undefined HF loss split never generate spurious pairs',()=>{
  const flat=D.analyze(wide,{params:{...params,hf:0}});
  assert.equal(flat.items.pole.sensitivity,0);
  assert.ok(flat.items.pole.degenerate && flat.items.pole.weak);
  assert.ok(flat.pairs.every(p=>p.a!=='pole' && p.b!=='pole'));
  const loss=D.analyze(wide,{params:{...params,r:0}});
  assert.ok(!('r' in loss.items) && !('rsplit' in loss.items));
  for(const key of ['r1','r2']) {
    assert.ok(loss.items[key].unavailable);
    assert.equal(loss.items[key].sensitivity,null);
  }
  const ideal=D.analyze(wide,{params:{...params,r:0,hf:0,k:0}});
  assert.ok(ideal.items.r1.sensitivity>0 && ideal.items.r2.sensitivity>0);
  close(ideal.items.k.step,.001);
});

// Worker global, no CommonJS or Circuit. Three nonzero derivative columns
// are (1,0,0), (0,1,0), (1,1,t). Cp and Cb affect disjoint samples but can
// vary together when the nuisance parameter Rh is also allowed to change.
function linearModel(t) {
  const worker={Extraction:{scattering:({cp,cb,hf})=>{
    const s=new Float64Array(18);
    s.set([cp+hf,cb+hf,t*hf]);
    return s;
  }}};
  runInNewContext(readFileSync(join(__dirname,'../fit-diagnostics.js'),'utf8'),worker);
  return worker.FitDiagnostics;
}

test('parameter correlation includes all free columns and vanishes after locking the nuisance',()=>{
  const m=linearModel(.1), fit={params};
  const result=m.analyze(wide,fit);
  const pair=(a,b)=>result.pairs.find(p=>p.a===a && p.b===b).correlation;
  close(pair('cp','cb'),1/1.01);
  close(pair('hf','cp'),-1/Math.sqrt(1.01));
  const locked=m.analyze(wide,fit,{hf:params.hf});
  assert.equal(locked.pairs.length,0);
  close(locked.items.cp.unique,locked.items.cp.sensitivity);
  close(locked.items.cp.sensitivity,.48/3);
});

test('a singular or numerically indistinguishable combination has no finite correlation estimate',()=>{
  for(const t of [0,1e-9]) {
    const r=linearModel(t).analyze(wide,{params});
    assert.equal(r.pairs.length,0);
    for(const key of ['cp','cb','hf']) {
      const info=r.items[key];
      assert.ok(info.sensitivity>0 && info.weak && info.degenerate);
      assert.equal(info.unique,0);
    }
  }
});
