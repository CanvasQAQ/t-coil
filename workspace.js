// Save parameters, view choices and optional source data. Recompute results locally.
(function (root) {
  'use strict';
  const C = typeof module === 'object' ? require('./circuit') : root.Circuit;
  const fields = {
    l:      ['自感和 L₁ + L₂', 'pH', 1, 5000, 1],
    split:  ['L₁ 占比', '%', 1, 99, 1],
    k:      ['耦合系数 k', '', -0.99, 0.99, 0.01],
    rs:     ['源阻 Rs', 'Ω', 0.1, 10000],
    rl:     ['终端 Rterm', 'Ω', 0.1, 10000],
    cm:     ['中点 Cmid', 'fF', 0, 1000, 1],
    co:     ['输出 Cout', 'fF', 0, 1000, 1],
    r:      ['直流电阻 R₁ + R₂', 'Ω', 0, 500],
    rsplit: ['R₁ 占比', '%', 0, 100, 1],
    hf:     ['高频附加 Rₕ', 'Ω', 0, 500],
    pole:   ['转折频率 fₚ', 'GHz', 0.01, 1000],
    cp:     ['对地 Cp', 'fF', 0, 5000],
    cb:     ['跨接 Cb', 'fF', 0, 5000],
    cin:    ['IN 对地', 'fF', 0, 5000],
    ctap:   ['MID 对地', 'fF', 0, 5000],
    cout:   ['OUT 对地', 'fF', 0, 5000],
    c12:    ['IN–MID', 'fF', 0, 5000],
    c23:    ['MID–OUT', 'fF', 0, 5000],
    c13:    ['IN–OUT', 'fF', 0, 5000]
  };
  const caps=['cin','ctap','cout','c12','c23','c13'];
  const simple=['cp','cb'];
  const fitFields={
    l1:['L₁','pH',.01,4950], l2:['L₂','pH',.01,4950], k:fields.k,
    r1:['R₁','Ω',0,500], r2:['R₂','Ω',0,500],
    hf:fields.hf, pole:fields.pole,
    ...Object.fromEntries([...simple,...caps].map(k=>[k,fields[k]]))
  };
  function activeFields(p) {
    return Object.keys(fields).filter(key=>!(p.independent?simple:caps).includes(key));
  }
  // Initialize the six values once. Both sets stay editable without losing
  // changes when switching between model topologies.
  function topology(p,independent) {
    if (Boolean(p.independent)===independent) return {...p};
    if (independent && p.cin===undefined) return {...p,...C.parasitics(p),independent};
    return {...p,independent};
  }
  const ends = [10,20,40,60,80,100,120,200];
  const devices = ['z','l','r','q'];
  const start = 0.01;
  const levels = [1,2,4,8,16,32];
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));

  // Use a fractional position on the log sweep. The cursor can move within
  // the visible window without moving the window itself.
  function position(p, f) { return Math.log(f/start)/Math.log(p.end/start); }
  function frequency(p, t) { return start * (p.end/start)**clamp(t,0,1); }
  function zoomAt(s, zoom) {
    s.zoom = zoom;
    s.left = clamp(position(s.p,s.p.target)-0.5/zoom,0,1-1/zoom);
  }
  function range(s) {
    return [frequency(s.p,s.left),frequency(s.p,s.left+1/s.zoom)];
  }
  function target(s, value) {
    s.p.target = clamp(value,start,s.p.end);
    const pos = position(s.p,s.p.target);
    if (pos < s.left-1e-9 || pos > s.left+1/s.zoom+1e-9) zoomAt(s,s.zoom);
  }
  function pan(s, left) {
    const offset = position(s.p,s.p.target)-s.left;
    s.left = clamp(left,0,1-1/s.zoom);
    s.p.target = clamp(+frequency(s.p,s.left+offset).toPrecision(6),...range(s));
  }
  function initial(peak=false) {
    const s = {
      p:{...(peak ? C.peaking : C.example)}, scaleR:false,
      tab:peak?'transfer':'gain', improve:false, device:'z',
      reference:null, previous:null, network:null
    };
    zoomAt(s,4);
    return s;
  }
  function preview(s, mode='peak') {
    const next = initial(mode!=='termination');
    next.network = s.network;
    if (s.fit) next.fit=s.fit;
    const {fit,...original}=s;
    next.previous = s.previous ?? {...original,network:null};
    next.reference = next.previous.reference;
    if (mode==='termination') {
      next.reference = {...next.p, term:'out'};
    } else if (mode==='midpoint') {
      // The original open-tap experiment has its resistor at the output.
      next.p.term = 'out';
      next.reference = {...next.p};
      next.p.cm = 0;
    }
    return next;
  }
  function metric(s) {
    if (s.tab==='device') return s.device;
    if (s.tab==='transfer') return s.difference?'difference':'transfer';
    return s.improve?'improve':'gain';
  }
  function changeParameter(s, id, value) {
    if (id==='l' && s.scaleR) {
      const newR = +(s.p.r * value / s.p.l).toPrecision(12);
      if (newR > fields.r[3]) throw Error('联动后的直流电阻超过 500 Ω，请减小自感或关闭联动。');
      s.p.r = newR;
    }
    s.p[id] = value;
  }
  function serialize(s) {
    const extended=s.fit || [s,s.previous].some(view=>view && [view.p,view.reference].some(
      p=>p && (p.independent!==undefined || p.end===10 || p.end===60)));
    return JSON.stringify({format:'t-coil',version:extended?4:3,workspace:s},null,2);
  }
  function parse(text) {
    const file=JSON.parse(text);
    if (file?.format!=='t-coil' || ![1,2,3,4].includes(file.version)) throw Error('请选择 T-coil 导出的方案。');
    function check(test) {
      if (!test) throw Error('方案参数缺失或超出范围，请检查文件。');
    }
    function model(p) {
      check(p && typeof p.linked==='boolean' && ends.includes(p.end));
      check(Number.isFinite(p.target) && p.target>=start && p.target<=p.end);
      const term = file.version===1 ? 'out' : p.term;
      check(term==='mid' || term==='out');
      const calibrated=file.version>=3?p.calibrated:false;
      check(typeof calibrated==='boolean');
      const result = {linked:p.linked,target:p.target,end:p.end,term,calibrated};
      if (file.version>=4 && p.independent!==undefined) {
        check(typeof p.independent==='boolean');
        result.independent=p.independent;
      }
      for (const [key,[,,min,max]] of Object.entries(fields)) {
        if (caps.includes(key) && result.independent===undefined) continue;
        check(Number.isFinite(p[key]) && p[key]>=min && p[key]<=max);
        result[key]=p[key];
      }
      check(C.termination(result)!==null);
      return result;
    }
    function fitSettings(fit) {
      check(Array.isArray(fit.bands) && [1,2].includes(fit.bands.length));
      const bands=fit.bands.map(pair=>{
        check(Array.isArray(pair) && pair.length===2 && pair.every(Number.isFinite) && pair[0]>=0 && pair[1]>pair[0]);
        return pair;
      });
      check(Number.isInteger(fit.selected) && fit.selected>=0 && fit.selected<bands.length);
      check(fit.locks && typeof fit.locks==='object' && !Array.isArray(fit.locks));
      const locks={};
      for (const [key,value] of Object.entries(fit.locks)) {
        check(Object.hasOwn(fitFields,key));
        const [,,lo,hi]=fitFields[key];
        check(Number.isFinite(value) && value>=lo && value<=hi);
        locks[key]=value;
      }
      return {bands,selected:fit.selected,locks};
    }
    function read(s, allowPreview) {
      check(s && ['gain','transfer','device','model'].includes(s.tab) && devices.includes(s.device));
      check([s.improve,s.scaleR].every(v=>typeof v==='boolean'));
      check(s.difference===undefined || typeof s.difference==='boolean');
      check(levels.includes(s.zoom) && Number.isFinite(s.left) && s.left>=0 && s.left<=1-1/s.zoom);
      check(allowPreview || s.previous===null);
      const {tab,device,improve,scaleR,zoom,left}=s;
      const state = {
        p:model(s.p), tab,device,improve,scaleR,zoom,left,
        reference:s.reference===null ? null : model(s.reference),
        previous:s.previous===null ? null : read(s.previous,false),
        network:null
      };
      if (s.difference) state.difference=true;
      if (allowPreview && file.version>=3 && s.network!=null) {
        const {name,text,order,loads,r1}=s.network;
        const network={name,text,order,loads,r1};
        const N=typeof module==='object'?require('./network'):root.Network;
        N.prepare(network);
        state.network=network;
      }
      if (allowPreview && file.version>=4 && s.fit!=null) state.fit=fitSettings(s.fit);
      target(state,state.p.target);
      return state;
    }
    return read(file.workspace,true);
  }
  const api = {fields,fitFields,caps,simple,activeFields,topology,ends,devices,start,initial,preview,metric,changeParameter,
    position,frequency,zoomAt,range,target,pan,serialize,parse};
  if (typeof module==='object') module.exports=api;
  else root.Workspace=api;
})(globalThis);
