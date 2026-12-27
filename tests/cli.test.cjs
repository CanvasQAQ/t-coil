'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {extract,extractFile}=require('../cli/tcoil-fit.cjs');

const example=name=>join(__dirname,'../examples',name);
const cli=join(__dirname,'../cli/tcoil-fit.cjs');
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
const near=(actual,expected,tolerance=1e-6)=>
  assert.ok(Math.abs(actual-expected)<tolerance,`${actual} vs ${expected}`);

test('CLI emits the same bare-coil JSON as the file API, with units and mutual inductance',()=>{
  const path=example('layout-demo.s3p');
  const {status,stdout,stderr}=run(path);
  assert.equal(status,0,stderr);
  const result=JSON.parse(stdout);
  assert.deepEqual(result,extractFile(path));
  assert.deepEqual(result.ports,[1,2,3]);
  near(result.ideal.l1_pH,210);
  near(result.ideal.l2_pH,140);
  near(result.ideal.k,.38);
  near(result.ideal.m_pH,.38*Math.sqrt(210*140));
  near(result.loss.r1_ohm,2.7);
  near(result.loss.r2_ohm,2.3);
  near(result.loss.rh_ohm,8);
  near(result.loss.fp_GHz,16);
  near(result.capacitance_fF.cp,48);
  near(result.capacitance_fF.cb,7.5);
  assert.ok(result.fit.rms<1e-9);
  assert.deepEqual(result.warnings,[]);
});

test('unnamed IHP ports require explicit IN, MID, OUT mapping',()=>{
  const path=example('ihp/ind_ct_n2_d82_w4_s4_ihp-sg13g2.s3p');
  const missing=run(path);
  assert.notEqual(missing.status,0);
  assert.equal(missing.stdout,'');
  assert.match(missing.stderr,/--ports/);
  const {status,stdout,stderr}=run(path,'--ports','1,3,2');
  assert.equal(status,0,stderr);
  const result=JSON.parse(stdout);
  assert.deepEqual(result.ports,[1,3,2]);
  near(result.ideal.k,.384905,1e-5);
  near(result.fit.rms,.004504);
});

test('SKY130 CLI forwards independent capacitances, locks, auxiliary load and GHz band',()=>{
  const path=example('sky130/sky130-from-spice.s4p');
  const {status,stdout,stderr}=run(path,'--independent','--band','0:5',
    '--lock','r1=1.906','--lock','r2=2.245','--load','4=short');
  assert.equal(status,0,stderr);
  const result=JSON.parse(stdout);
  assert.deepEqual(result.ports,[1,3,2]);
  assert.deepEqual(result.loads,{4:'short'});
  near(result.loss.r1_ohm,1.906,1e-12);
  near(result.loss.r2_ohm,2.245,1e-12);
  near(result.capacitance_fF.c13,49,.01);
  assert.equal(result.fit.points,102);
  assert.ok(result.fit.rms<.00005 && result.fit.fullRms>result.fit.rms);
  assert.ok(result.warnings.length);
});

test('text API handles reversed windings and rejects invalid mappings and loads',()=>{
  const name='rails-demo.s5p', text=readFileSync(example(name),'utf8');
  assert.throws(()=>extract(name,text.replace('= VSS','= MID')),/--ports/);
  const result=extract(name,text,{ports:[3,2,1]});
  assert.deepEqual(result.loads,{4:'short',5:'short'});
  near(result.ideal.l1_pH,140);
  near(result.loss.r1_ohm,2.3);
  for(const options of [{ports:[0,1,2]},{ports:[1,1,3]},{loads:{1:'open'}},{loads:{4:-1}}]) {
    assert.throws(()=>extract(name,text,options));
  }
});

test('Touchstone 2 input does not expose a placeholder pole when loss is disabled',()=>{
  const text=readFileSync(example('layout-demo.s3p'),'utf8');
  const file='[Version] 2.0\n'+text.replace('# GHz S RI R 50',
    '# GHz S RI R 50\n[Number of Ports] 3\n[Number of Frequencies] 401\n[Network Data]')+'\n[End]';
  const result=extract('coil.ts',file,{locks:{hf:0}});
  assert.equal(result.loss.fp_GHz,null);
  assert.ok(result.fit.weak.includes('pole'));
  assert.ok(result.warnings.length);
});

test('invalid CLI options fail without emitting partial JSON or a stack trace',()=>{
  for(const args of [['--band','5:0'],['--band','0:10','--band','0:20'],['--lock','r1='],['--unknown']]) {
    const {status,stdout,stderr}=run(example('layout-demo.s3p'),...args);
    assert.notEqual(status,0);
    assert.equal(stdout,'');
    assert.ok(stderr.trim());
    assert.doesNotMatch(stderr,/\n\s+at /);
  }
});
