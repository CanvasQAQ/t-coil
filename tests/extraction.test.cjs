'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../touchstone');
const E = require('../extraction');
const C = require('../circuit');
const N = require('../network');

const example=T.parse(fs.readFileSync(path.resolve(__dirname,'../examples/layout-demo.s3p'),'utf8'),3);
const expected={l:350,split:60,k:.38,r:5,rsplit:54,cp:48,cb:7.5,hf:8,pole:16};

test('fit absolute complex S of an independently generated three-port',()=>{
  const fit=E.extract(example);
  for(const [name,value] of Object.entries(expected))
    assert.ok(Math.abs(fit.params[name]-value)<1e-6,name);
  assert.equal(fit.params.linked,false);
  assert.equal(fit.count,example.rows.length);
  assert.ok(fit.rms<1e-9 && fit.maxError<1e-8);
  assert.deepEqual(fit.warnings,[]);
  const r1=E.estimateR1(example);
  assert.equal(r1.estimated,true);
  assert.equal(r1.f,.01);
  assert.ok(Math.abs(r1.value-2.7)<1e-4);
});

test('reversing the coil swaps both independent branch partitions and R1',()=>{
  const reverse=T.mapPorts(example,[2,1,0]);
  const {params}=E.extract(reverse);
  assert.ok(Math.abs(params.split-40)<1e-5);
  assert.ok(Math.abs(params.rsplit-46)<1e-5);
  assert.ok(Math.abs(params.k-.38)<1e-6);
  assert.ok(Math.abs(E.estimateR1(reverse).value-2.3)<1e-4);
});

test('a floating DC network permits a differential resistance measurement',()=>{
  // For two 5 Ω series resistors and 50 Ω reference the inverse of I+50Y is
  // this matrix divided by 341. The common-mode eigenvalue of S is 1.
  const s=[131,110,100,110,121,110,100,110,131].flatMap((v,i)=>[2*v/341-+(i%4===0),0]);
  const estimate=E.estimateR1({z0:[50,50,50],rows:[{f:0,s}]});
  assert.equal(estimate.estimated,false);
  assert.equal(estimate.f,0);
  assert.ok(Math.abs(estimate.value-5)<1e-10);
  const open=Array.from({length:18},(_,i)=>+(i%8===0));
  assert.equal(E.estimateR1({z0:[50,50,50],rows:[{f:0,s:open}]}),null);
});

test('RMS includes every original sample, even when the fit used a subset',()=>{
  const noisy=structuredClone(example);
  noisy.rows[1].s[0]+=.01;
  const {rms,maxError,worstFrequency,original}=E.extract(noisy,{...expected,linked:true});
  assert.equal(worstFrequency,noisy.rows[1].f);
  // The isolated error at sample 1 can partially cancel a model error.
  // RMS over the band must still expose the incorrect resistance split.
  assert.ok(original.rms>rms && original.maxError>=original.rms);
  assert.ok(Math.abs(maxError-.01)<1e-8);
  assert.ok(Math.abs(rms-.01/Math.sqrt(9*noisy.rows.length))<1e-9);
});

test('reject invalid data and flag uncertain fits on narrow spans',()=>{
  assert.throws(()=>E.extract({...example,rows:example.rows.slice(0,1)}),/频率点/);
  assert.throws(()=>E.extract({...example,rows:example.rows.slice(-3)}),/跨度/);
  assert.throws(()=>E.extract({...example,z0:[50,50,50,50]}),/三个端口/);
  assert.throws(()=>E.extract({...example,rows:example.rows.slice().reverse()}),/扫频数据/);
  const high={...example,rows:example.rows.filter(({f})=>f>=30)};
  assert.match(E.extract(high).warnings.join(' '),/偏窄/);
});

const coil={independent:true,l:375,split:56,k:.39,r:4.5,rsplit:44,hf:8.25,pole:17,
  cin:9,ctap:23,cout:13,c12:5.5,c23:2.8,c13:6.75};
function sweep(p) {
  const z0=[44,67,50];
  const rows=Array.from({length:65},(_,i)=>{
    const f=i ? .01*10000**(i/64) : 0;
    return {f,s:E.scattering(p,f,z0)};
  });
  return {z0,rows};
}
function checkParams(params,values,tolerance) {
  const actual={...params,...C.branches(params)};
  for(const [k,v] of Object.entries(values)) {
    assert.ok(Math.abs(actual[k]-v)<=tolerance,`${k}: ${actual[k]} vs ${v}`);
  }
}

test('six capacitors reproduce the independent demo and include linked loss partition',()=>{
  const p={...expected,independent:true,cp:0,cb:0,cin:12,ctap:24,cout:12,c12:0,c23:0,c13:7.5};
  for(const {f,s} of example.rows) {
    const model=E.scattering(p,f,example.z0);
    assert.ok(s.every((v,j)=>Math.abs(v-model[j])<1e-10));
  }
  const fit=E.extract(example,p,{independent:true});
  assert.ok(fit.rms<1e-9 && fit.original.rms<1e-10);
  assert.equal(fit.params.independent,true);
  assert.equal('cp' in fit.params || 'cb' in fit.params,false);
  assert.deepEqual(E.scattering({...p,linked:true},32,example.z0),
    E.scattering({...p,rsplit:p.split},32,example.z0));
});

test('recover unequal capacitances with mixed Z0, both orientations, and physical locks',()=>{
  const data=sweep(coil);
  const all={l1:210,l2:165,r1:1.98,r2:2.52,k:.39,hf:8.25,pole:17,
    cin:9,ctap:23,cout:13,c12:5.5,c23:2.8,c13:6.75};
  for (const locks of [{},{l1:210,r2:2.52,c12:5.5,cin:9},{l2:165,r1:1.98,k:.39,pole:17},all]) {
    const fit=E.extract(data,C.example,{independent:true,locks});
    assert.ok(fit.rms<1e-9 && fit.original.rms>.01);
    checkParams(fit.params,all,1e-6);
    checkParams(fit.params,locks,1e-12);
  }
  const reversed=E.extract(T.mapPorts(data,[2,1,0]),null,{independent:true});
  checkParams(reversed.params,{l1:165,l2:210,r1:2.52,r2:1.98,cin:13,ctap:23,cout:9,c12:2.8,c23:5.5,c13:6.75},1e-6);
});

test('hard locks survive a contradictory file, including zero and high precision values',()=>{
  const locks={l1:224.123456789012,r2:2.1111111111111,cp:50.000000000099,cb:0,hf:0,pole:71.23456789012};
  const fit=E.extract(example,coil,{locks});
  checkParams(fit.params,locks,1e-12);
  assert.equal(fit.params.pole,locks.pole);
  assert.equal(fit.params.cp,locks.cp);
  assert.ok(fit.rms>.001 && Number.isFinite(fit.original.rms));
  assert.match(fit.warnings.join(' '),/转折频率/);
  const fixed={l1:210,l2:165,r1:1.98,r2:2.52,k:.39,hf:8.25,pole:17,
    cin:0,ctap:25,cout:18,c12:0,c23:2,c13:9};
  const all=E.extract(sweep(coil),null,{independent:true,locks:fixed});
  checkParams(all.params,fixed,1e-12);
  assert.ok(all.rms>.001);
});

test('zero copper resistance does not eliminate the AC loss partition',()=>{
  const data=sweep({...coil,r:0});
  for(const locks of [{r1:0},{r2:0},{r1:0,r2:0}]) {
    const fit=E.extract(data,null,{independent:true,locks});
    assert.ok(fit.rms<1e-8);
    checkParams(fit.params,{r:0,rsplit:44,hf:8.25},1e-6);
    assert.match(fit.warnings.join(' '),/高频损耗按拟合比例 44.00%/);
  }
  const lossless=sweep({...coil,r:0,hf:0,cin:0,ctap:0,cout:0,c12:0,c23:0,c13:0});
  const fit=E.extract(lossless,C.example,{independent:true,locks:{r1:0,r2:0,hf:0}});
  assert.ok(fit.rms<1e-8);
  assert.equal(fit.params.pole,C.example.pole);
  assert.match(fit.warnings.join(' '),/转折频率/);
});

test('locked pairs respect total and split bounds, rejecting incompatible inputs',()=>{
  const base={l1:.01,l2:.99,r1:500,r2:0,k:-.99,hf:0,pole:.01,cp:5000,cb:0};
  const fit=E.extract(example,null,{locks:base});
  checkParams(fit.params,base,1e-12);
  for(const change of [{l1:0},{l2:3},{l1:2500,l2:2600},{r2:1},{cp:5001},{cb:-1},
                        {hf:NaN},{pole:Infinity},{cin:20},{split:30}]) {
    assert.throws(()=>E.extract(example,null,{locks:{...base,...change}}),/锁定/);
  }
  assert.throws(()=>E.extract(example,null,{independent:true,locks:{ctap:5001}}),/锁定/);
});

test('SKY130 four-port with SUB grounded resolves separate shunts and bridge',()=>{
  const file=fs.readFileSync(path.resolve(__dirname,'../examples/sky130/sky130-from-spice.s4p'),'utf8');
  const data=N.reducePorts(T.parse(file,4),[0,2,1],Array(4).fill('short'));
  const simple=E.extract(data);
  const fit=E.extract(data,simple.params,{independent:true});
  assert.ok(fit.rms<.0002 && fit.rms<.8*simple.rms);
  checkParams(fit.params,{cin:6.08,ctap:3.04,cout:6.08,c12:0,c23:0,c13:49},.1);
  assert.match(fit.warnings.join(' '),/转折频率/);
  const locks={l1:233.4,l2:250,k:.5655,r1:1.906,r2:2.245,hf:0,c13:49};
  const locked=E.extract(data,null,{independent:true,locks});
  assert.ok(locked.rms<.00021);
  checkParams(locked.params,locks,1e-12);
  checkParams(locked.params,{cin:6.08,ctap:3.04,cout:6.08,c12:0,c23:0},.1);
});
