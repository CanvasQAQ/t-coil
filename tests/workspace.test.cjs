const {test} = require('node:test');
const assert = require('node:assert/strict');
const W = require('../workspace');
const C = require('../circuit');
const P = require('../plot');

test('zoom stays logarithmic, bounded, and includes the target after restore', () => {
  const s = W.initial();
  assert.deepEqual(W.range(s),[10,100]);
  for (const end of W.ends) {
    s.p.end = end;
    for (const zoom of [1,2,4,8,16,32]) {
      W.zoomAt(s,zoom);
      for (const f of [0,.01,1,32,95,240]) {
        W.target(s,f);
        assert.equal(s.p.target,Math.max(.01,Math.min(end,f)));
        for (const left of [s.left,-1,.15000555,.74,1]) {
          W.pan(s,left);
          const [low,high] = W.range(s);
          assert.ok(low>=.01 && high<=end && low<=s.p.target && s.p.target<=high);
          assert.ok(Math.abs(Math.log(high/low)*zoom-Math.log(end/.01))<1e-12);
          assert.deepEqual(W.parse(W.serialize(s)),s);
        }
      }
    }
  }
});

test('total resistance tracking and branch allocation are independent', () => {
  const s=W.initial();
  W.changeParameter(s,'l',200);
  assert.equal(s.p.r,4);
  s.scaleR=true;
  W.changeParameter(s,'l',180);
  assert.equal(s.p.r,3.6);
  s.p.linked=false;
  s.p.rsplit=75;
  s.p.split=65;
  W.changeParameter(s,'r',8);
  W.changeParameter(s,'l',90);
  assert.equal(C.branches(s.p).r1,3);
  W.changeParameter(s,'r',11);
  const before=structuredClone(s);
  assert.throws(()=>W.changeParameter(s,'l',5000),/500 Ω/);
  assert.deepEqual(s,before);
});

test('peaking preview restores custom view and locked reference across restarts', () => {
  const s=W.initial();
  s.p.cm=173;
  s.scaleR=true;
  s.tab='device';
  s.device='l';
  W.zoomAt(s,8);
  W.pan(s,.45);
  s.reference={...s.p};
  const preview = W.preview(s);
  assert.equal(W.metric(preview),'transfer');
  assert.equal(P.delta(P.sweep(preview.p).peaks[1].transfer),'+9.90');
  preview.p.cm=0;
  assert.deepEqual(W.parse(W.serialize(preview)).previous,s);
  const midpoint = W.preview(preview,'midpoint');
  assert.equal(midpoint.p.term,'out');
  assert.equal(midpoint.p.cm,0);
  assert.equal(midpoint.reference.cm,80);
  assert.deepEqual(W.parse(W.serialize(midpoint)).previous,s);
});

test('port views retain the selected voltage curve across save and preview',()=>{
  const s={...W.initial(),tab:'transfer'};
  assert.equal(W.metric(W.parse(W.serialize(s))),'transfer');
  s.difference=true;
  assert.equal(W.metric(W.parse(W.serialize(s))),'difference');
  const preview=W.parse(W.serialize(W.preview(s)));
  assert.equal(W.metric(preview),'transfer');
  assert.deepEqual(preview.previous,s);
  s.tab='gain';
  assert.equal(W.metric(s),'gain');
});

test('v1 imports keep the output termination, including references and return state',()=>{
  const s=W.initial();
  s.reference={...s.p};
  const file=JSON.parse(W.serialize(W.preview(s)));
  file.version=1;
  for(const view of [file.workspace,file.workspace.previous]){
    delete view.p.term;
    delete view.reference.term;
    view.normalized=true;
  }
  const restored=W.parse(JSON.stringify(file));
  assert.equal(restored.p.term,'out');
  assert.equal(restored.reference.term,'out');
  assert.equal(restored.previous.p.term,'out');
  assert.equal(restored.previous.reference.term,'out');
  assert.equal(W.metric(restored),'transfer');
  assert.doesNotMatch(W.serialize(restored),/normalized/);
});

test('reject invalid versions, untrusted values and nested preview data', () => {
  for (const mutate of [
    f=>f.version=5, f=>f.workspace.p.term='other', f=>f.workspace.p.cm='0', f=>f.workspace.p.end=33,
    f=>f.workspace.p.target=200, f=>f.workspace.p.k=1, f=>f.workspace.p.linked=0,
    f=>f.workspace.zoom=0, f=>f.workspace.left=.99, f=>f.workspace.device='__proto__',
    f=>f.workspace.difference='false', f=>f.workspace.reference={}, f=>f.workspace.previous=W.preview(W.initial())
  ]) {
    const file=JSON.parse(W.serialize(W.initial()));
    mutate(file);
    assert.throws(()=>W.parse(JSON.stringify(file)));
  }
});
