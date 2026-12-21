'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const T = require('../touchstone');
const C = require('../circuit');

function close(actual,expected,tolerance=1e-9) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual-expected)<tolerance*Math.max(1,Math.abs(expected)),
    `${actual} ≠ ${expected}`);
}

const zeros = Array(18).fill(0).join(' ');
const raw = Array.from({length:18},(_,i)=>i+1);
const v2 = `[Version] 2.0
# MHz S RI R 55
[Number of Ports] 3
[Number of Frequencies] 1
[Reference]
 25 35 ! reference impedances
 75
[Matrix Format] Full
[Network Data]
123.4 ${raw.join(' ')}
[End]`;

test('S3P row order, exponent notation, port names, alternate units and v1.1 references',()=>{
  const file = `\ufeff! Port[1] = IN
! Port 2: out
! port[3] = "MID"
# s Ri kHz R 35 40 60
0 ${zeros}
4.25D+6 +1e0 2 3 4 5 6 ! S11 S12 S13
 7 8 9 10 11 12
 13 14 15 16 17 18`.replaceAll('\n','\r\n');
  const data=T.parse(file);
  assert.equal(data.rows[0].f,0);
  assert.equal(data.rows[1].f,4.25);
  assert.deepEqual(data.names,['IN','out','MID']);
  assert.deepEqual(data.z0,[35,40,60]);
  assert.deepEqual(data.rows[1].s,raw);
  const mapped=T.mapPorts(data,[0,2,1]);
  assert.deepEqual(mapped.z0,[35,60,40]);
  assert.deepEqual(mapped.names,['IN','MID','out']);
  assert.deepEqual(mapped.rows[1].s,[1,2,5,6,3,4, 13,14,17,18,15,16, 7,8,11,12,9,10]);
  assert.deepEqual(T.mapPorts(mapped,[0,2,1]),data);
  for(const order of [[0,0,1],[1,2,3],[2,1]]) assert.throws(()=>T.mapPorts(data,order),/端口/);
});

test('MA and DB in degrees, defaults, true zero and interpolation through phase wrap',()=>{
  const matrix=(a,b)=>Array(9).fill(a+' '+b).join(' ');
  const defaults=T.parse('#\n1 '+matrix(.5,-90));
  assert.equal(defaults.format,'MA');
  assert.deepEqual(defaults.z0,[50,50,50]);
  close(defaults.rows[0].s[0],0);
  close(defaults.rows[0].s[1],-.5);
  const db=T.parse('# DB Hz S\n1E9 '+matrix(-20,90)+'\n2E9 '+matrix('-Inf',0));
  close(db.rows[0].s[1],.1);
  assert.equal(db.rows[1].s[0],0);
  const phase=angle=>Array.from({length:9},(_,i)=>i===6?'1 '+angle:'0 0').join(' ');
  const data=T.parse('#\n1 '+phase(170)+'\n3 '+phase(-170));
  const p={...C.example,cm:0,co:0,rs:50};
  // With matched source and a nonreflecting IN, Vout / Vin = 2 S31.
  close(T.point(data,p,2).transfer,20*Math.log10(2*Math.cos(Math.PI/18)));
  assert.equal(T.point(data,p,.99),null);
  assert.equal(T.point(data,p,3.01),null);
});

test('v2 full, lower and upper matrices use row-major order and preserve per-port references',()=>{
  const data=T.parse(v2);
  assert.deepEqual(data.z0,[25,35,75]);
  assert.deepEqual(data.rows[0],{f:.1234,s:raw});
  const triangular='1 2 3 4 5\n6 7 8 9 10 11 12';
  const reduced=layout=>T.parse(v2.replace('Full',layout).replace(raw.join(' '),triangular)).rows[0].s;
  assert.deepEqual(reduced('Lower'),[1,2,3,4,7,8, 3,4,5,6,9,10, 7,8,9,10,11,12]);
  assert.deepEqual(reduced('Upper'),[1,2,3,4,5,6, 3,4,7,8,9,10, 5,6,9,10,11,12]);
});

test('four- and five-port files require external port termination before evaluation',()=>{
  for (const n of [4,5]) {
    const matrix=Array.from({length:n*n*2},(_,i)=>i);
    const file='# GHz S RI\n1 '+matrix.join(' ');
    const parsed=T.parse(file,n);
    assert.deepEqual(parsed.rows[0].s,matrix);
    assert.equal(parsed.names.length,n);
    assert.equal(parsed.z0.length,n);
    const ts='[Version] 2.1\n# GHz S RI\n[Number of Ports] '+n+
      '\n[Number of Frequencies] 1\n[Network Data]\n1 '+matrix.join(' ')+'\n[End]';
    assert.deepEqual(T.parse(ts),parsed);
    assert.throws(()=>T.parse(ts,3),/端口数/);
    assert.throws(()=>T.point(parsed,C.example,1),/端接/);
  }
});

test('invalid and unsupported files fail explicitly',()=>{
  for(const text of ['', '1 '+zeros, '#\n', '# GHz Z RI\n1 '+zeros,'# GHz S BAD\n1 '+zeros,
    '# R 0\n1 '+zeros,'# R 10 20\n1 '+zeros,'#\n-1 '+zeros,'#\n1 '+zeros+' 0',
    '#\n1 '+zeros+'\n1 '+zeros,'#\n1 '+zeros+'\n0 '+zeros,'#\n1 '+zeros.slice(2),
    '#\n1 '+zeros.replace('0','NaN'), '#\n1 '+zeros.replace('0','-1'),
    v2.replace('Ports] 3','Ports] 2'),v2.replace('Frequencies] 1','Frequencies] 2'),
    v2.replace('Full','Partial'),v2.replace('25 35','25'),v2.replace('[End]',''),
    v2.replace('[Network Data]','[Mixed-Mode Order] S1 S2 S3\n[Network Data]')]) {
    assert.throws(()=>T.parse(text),/[\u4e00-\u9fff]/);
  }
});

test('an ideal junction with unequal references has the analytic loaded response, even at DC',()=>{
  const z0=[35,90,120], sum=z0.reduce((total,z)=>total+1/z,0);
  // Three directly shorted ports. I-S has a zero eigenvalue.
  const s=z0.flatMap((a,i)=>z0.flatMap((b,j)=>[2/(sum*Math.sqrt(a*b))-(i===j?1:0),0]));
  const data={z0,rows:[{f:0,s},{f:100,s}]};
  for(const term of ['mid','out']) {
    const p={...C.example,term,rs:27,rl:81};
    for(const f of [0,.1,15,60,100]) {
      const pt=T.point(data,p,f);
      close(pt.gain,C.gains(p,f)[0]);
      close(pt.transfer,0);
      close(pt.difference,0);
      close(pt.improve,0);
      close(pt.z,0);
      assert.equal(pt.q,null);
    }
  }
});

test('DC voltage difference includes only the winding resistance carrying current',()=>{
  for(const [term,calibrated,series,rt] of [['mid',false,2,50],['mid',true,2,48],['out',false,4,50]]) {
    const p={...C.example,term,calibrated,rs:75};
    const [ideal,lossy]=C.difference(p,0);
    close(ideal,0);
    close(lossy,series/(p.rs+series+rt));
  }
});

test('voltage difference preserves phase and uses a 1 V source before Rs',()=>{
  // Matched 50 Ω ports, S31 = j. Vout = j Vin despite equal magnitudes.
  const s=Array(18).fill(0);
  s[13]=1;
  const data={z0:[50,50,50],rows:[{f:1,s},{f:2,s}]};
  for (const rs of [50,100]) {
    const p={...C.example,term:'out',rs,cm:0,co:0};
    const expected=Math.SQRT2*50/(rs+50);
    close(T.point(data,p,1.5).difference,expected);
    for (const row of T.sweep(data,p)) close(row.difference,expected);
  }
});

test('IHP EM port voltages agree with a node-admittance solve after complex S interpolation',()=>{
  const source=readFileSync(join(__dirname,'../examples/ihp/ind_ct_n2_d82_w4_s4_ihp-sg13g2.s3p'),'utf8');
  const data=T.mapPorts(T.parse(source),[0,2,1]);
  // Y = inv(I+S)(I−S)/50, add external shunts, then inject 1/50 A at IN.
  close(T.point(data,C.example,32).difference,1.0860190037002633);
  close(T.point(data,C.example,60).difference,1.7523173965816463);
});

test('a completely isolated open MID does not make an IN to OUT thru singular',()=>{
  const data=T.parse('# S RI\n1 0 0 0 0 1 0 0 0 1 0 0 0 1 0 0 0 0 0');
  const pt=T.point(data,{...C.example,term:'out',cm:0,co:0},1);
  close(pt.z,0);
  close(pt.transfer,0);
  close(pt.gain,20*Math.log10(.5));
});

test('sweep preserves measured frequencies, clips to overlap and applies physical Rterm separately',()=>{
  const source=readFileSync(join(__dirname,'../examples/layout-demo.s3p'),'utf8');
  const data=T.parse(source);
  const p={...C.example,l:350,split:60,k:.38,r:5,linked:false,rsplit:54,
    cp:48,cb:7.5,hf:8,pole:16,rs:53,rl:50,calibrated:true,end:61.33};
  const rows=T.sweep(data,p,47.3);
  assert.equal(rows[0].f,.01);
  assert.equal(rows.at(-1).f,p.end);
  const frequencies=new Set(rows.map(row=>row.f));
  assert.ok(data.rows.every(row=>row.f>p.end || frequencies.has(row.f)));
  assert.ok(rows.every((row,i)=>i===0 || row.f>rows[i-1].f));
  assert.ok(rows.length<=data.rows.length+1602);
  for(const f of [.01,10,32,60,100]){
    const values=T.point(data,p,f,47.3);
    const gains=C.gains(p,f);
    close(values.gain,gains[2]);
    close(values.improve,gains[2]-gains[0]);
    close(values.transfer,C.transfer(p,f)[1]);
    close(values.difference,C.difference(p,f)[1]);
    for(const key of ['z','l','r','q']) close(values[key],C.device(p,f)[key][1]);
    const unavailable=T.point(data,p,f,null);
    assert.equal(unavailable.gain,null);
    assert.equal(unavailable.difference,null);
    assert.equal(unavailable.z,values.z);
  }
});
