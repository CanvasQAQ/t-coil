// Local identifiability of the physical T-coil parameters. The worker only
// needs Extraction.scattering and the frequencies used for the fit.
(function (root) {
  'use strict';
  const node=typeof module==='object';
  const E=node?require('./extraction'):root.Extraction;
  const correlationThreshold=.9;
  const rankTolerance=1e-6; // on unit-length Jacobian columns

  function parameters(p) {
    const l1=p.l*p.split/100, r1=p.r*p.rsplit/100;
    const values={l1,l2:p.l-l1,k:p.k,r1,r2:p.r-r1,hf:p.hf,pole:p.pole};
    for(const key of p.independent ? ['cin','ctap','cout','c12','c23','c13'] : ['cp','cb']) {
      values[key]=p[key];
    }
    return values;
  }

  // Perturb one branch without moving the other. Keep k fixed when L changes.
  function perturb(p,values,key,delta) {
    if (key==='l1' || key==='l2') {
      const l=p.l+delta, l1=values.l1+(key==='l1'?delta:0);
      return {...p,l,split:100*l1/l};
    }
    if (key==='r1' || key==='r2') {
      const r=p.r+delta, r1=values.r1+(key==='r1'?delta:0);
      return {...p,r,rsplit:r>0?100*r1/r:p.rsplit};
    }
    return {...p,[key]:values[key]+delta};
  }

  function dot(a,b) {
    let sum=0;
    for(let i=0;i<a.length;i++) sum+=a[i]*b[i];
    return sum;
  }
  function normalize(v) {
    const length=Math.sqrt(dot(v,v));
    if (length>0) for(let i=0;i<v.length;i++) v[i]/=length;
    return length;
  }
  function removeComponent(v,q) {
    const a=dot(v,q);
    for(let i=0;i<v.length;i++) v[i]-=a*q[i];
  }

  // Project a column off the span of every other free column. Reorthogonalize
  // to retain accuracy near a linear dependence, without forming J^T J.
  function uniquePart(columns,key) {
    const basis=[];
    for (const [other,column] of columns) {
      if (other===key) continue;
      const v=column.slice();
      for(let pass=0;pass<2;pass++) for(const q of basis) removeComponent(v,q);
      if (normalize(v)>rankTolerance) basis.push(v);
    }
    const v=columns.get(key).slice();
    for(let pass=0;pass<2;pass++) for(const q of basis) removeComponent(v,q);
    return {direction:v,fraction:Math.min(1,normalize(v))};
  }

  function analyze(data,fit,locks={}) {
    const {rows,z0}=data;
    const count=Math.min(96,rows.length);
    if (!count || z0.length!==3) throw Error('参数诊断需要三端口扫频数据。');
    const samples=count===rows.length?rows:Array.from({length:count},(_,i)=>rows[Math.round(i*(rows.length-1)/(count-1))]);
    const p={...fit.params,linked:false};
    if (fit.params.linked) p.rsplit=p.split;
    const values=parameters(p);
    // At zero total R a free high-frequency partition can still compensate
    // other parameters. Keep the fitter's smooth nuisance coordinates in
    // the projection without exposing them as physical branch resistances.
    if (p.r===0 && p.hf>0) {
      const r1=Object.hasOwn(locks,'r1'), r2=Object.hasOwn(locks,'r2');
      if (!r1 && !r2) values.r=0;
      if (r1===r2) values.rsplit=p.rsplit;
    }
    const items={}, pairs=[], columns=new Map(), directions=new Map();
    let largest=0;
    for(const [key,value] of Object.entries(values)) {
      if(Object.hasOwn(locks,key)) continue;
      // 1% of the value, using a minimum reference of 1 pH, Ω, GHz or fF
      // (0.1 for dimensionless k). The derivative uses a much smaller step.
      const step=.01*Math.max(Math.abs(value),key==='k'?.1:1);
      const branch=key==='r1'||key==='r2';
      if (branch && p.r===0 && p.hf>0) {
        // R1/(R1+R2) sets the split of the HF loss. At the origin this is
        // discontinuous, so neither branch has a well-defined derivative.
        items[key]={step,sensitivity:null,unique:null,weak:true,degenerate:true,unavailable:true};
        continue;
      }
      const h=branch && p.hf>0 ? Math.min(step/100,p.r*1e-4) : step/100;
      const forward=key!=='k' && value<h;
      const a=perturb(p,values,key,h), b=perturb(p,values,key,forward?2*h:-h);
      const column=new Float64Array(count*18);
      let offset=0;
      for (const {f} of samples) {
        const x=E.scattering(a,f,z0), y=E.scattering(b,f,z0);
        const base=forward?E.scattering(p,f,z0):null;
        for (let i=0;i<18;i++) {
          // Second-order one-sided difference at a nonnegative boundary.
          const diff=forward?4*(x[i]-base[i])-(y[i]-base[i]):x[i]-y[i];
          column[offset++]=diff*step/(2*h);
        }
      }
      const sensitivity=normalize(column)/Math.sqrt(9*count);
      if (!Number.isFinite(sensitivity)) throw Error('无法计算局部灵敏度，请核对拟合值。');
      if (sensitivity>1e-10) columns.set(key,column);
      if (key==='r' || key==='rsplit') continue;
      items[key]={step,sensitivity,unique:0,weak:true,degenerate:true};
      largest=Math.max(largest,sensitivity);
    }

    // Weakness is a screening heuristic on the remaining RMS, not a confidence
    // interval. Null directions do not have an identifiable correlation.
    const threshold=Math.max(1e-6,.01*largest);
    for(const key of columns.keys()) {
      if (!items[key]) continue;
      const {direction,fraction}=uniquePart(columns,key);
      if (fraction<=rankTolerance) continue;
      const item=items[key];
      item.degenerate=false;
      item.unique=item.sensitivity*fraction;
      item.weak=item.unique<threshold;
      // The normalized residual directions are normalized rows of the
      // Jacobian pseudoinverse. Their dot products give the local parameter
      // correlations under equal, uncorrelated real/imaginary errors.
      for(const [other,v] of directions) {
        const correlation=Math.max(-1,Math.min(1,dot(v,direction)));
        if(Math.abs(correlation)>=correlationThreshold) pairs.push({a:other,b:key,correlation});
      }
      directions.set(key,direction);
    }
    pairs.sort((a,b)=>Math.abs(b.correlation)-Math.abs(a.correlation));
    return {items,pairs,count,threshold,correlationThreshold};
  }

  const api={analyze};
  if(node) module.exports=api;
  else root.FitDiagnostics=api;
})(globalThis);
