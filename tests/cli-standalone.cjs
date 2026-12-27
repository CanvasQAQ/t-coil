'use strict';
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {copyFileSync,mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {basename,join}=require('node:path');
const {extractFile}=require('../cli/tcoil-fit.cjs');

const source=process.argv[2] || join(__dirname,'../output/tcoil-fit');
const cwd=mkdtempSync(join(tmpdir(),'tcoil-fit-'));
const executable=join(cwd,process.platform==='win32'?'tcoil-fit.exe':'tcoil-fit');
function run(args,success=true) {
  const result=spawnSync(executable,args,{cwd,env:{PATH:''},encoding:'utf8',timeout:90000});
  if (result.error) throw result.error;
  assert.equal(result.signal,null,result.stderr);
  if (success) {
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');
    return result.stdout;
  }
  assert.notEqual(result.status,0);
  assert.equal(result.stdout,'');
  assert.ok(result.stderr.trim());
}
function near(actual,expected,key) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual-expected)<=1e-7*Math.max(1,Math.abs(expected)),
    `${key}: ${actual} vs ${expected}`);
}
function check(name,args,options) {
  const file=join(cwd,basename(name));
  copyFileSync(join(__dirname,'../examples',name),file);
  const expected=extractFile(file,options);
  const result=JSON.parse(run([basename(name),...args]));
  for (const key of ['ports','loads','warnings']) assert.deepEqual(result[key],expected[key]);
  for (const group of ['ideal','loss','capacitance_fF']) {
    for (const [key,value] of Object.entries(expected[group])) near(result[group][key],value,key);
  }
  assert.equal(result.fit.points,expected.fit.points);
  for (const key of ['rms','fullRms']) near(result.fit[key],expected.fit[key],key);
}
try {
  copyFileSync(source,executable);
  const help=run(['--help']);
  assert.match(help,/--ports/);
  assert.doesNotMatch(help,/\bnode\b|\.cjs\b/i);
  check('layout-demo.s3p',[],{});
  check('ihp/ind_ct_n2_d82_w4_s4_ihp-sg13g2.s3p',['--ports','1,3,2'],{ports:[1,3,2]});
  check('sky130/sky130-from-spice.s4p',['--independent','--band','0:5','--lock','r1=1.906','--lock','r2=2.245'],
    {independent:true,band:[0,5],locks:{r1:1.906,r2:2.245}});
  check('rails-demo.s5p',['--ports','3,2,1','--load','4=short'],{ports:[3,2,1],loads:{4:'short'}});
  run(['layout-demo.s3p','--ports','1,1,3'],false);
  run(['missing.s3p'],false);
  console.log('Standalone CLI passed with an empty PATH.');
} finally {
  rmSync(cwd,{recursive:true,force:true});
}
