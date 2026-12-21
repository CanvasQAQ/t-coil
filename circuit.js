// Engineering units at the UI boundary: GHz, pH, fF, Ω.
(function (root) {
  'use strict';
  const example = Object.freeze({
    rs: 50, rl: 50, term: 'mid', calibrated:false, cm: 180, co: 40, l: 400, split: 50, k: 0.45,
    r: 4, linked: true, rsplit: 50, cp: 40, cb: 10, hf: 10, pole: 20, target: 32, end: 100
  });

  const peaking = Object.freeze({
    ...example, l:100, cm:80, co:60, r:2, hf:4, cp:20, cb:5
  });

  function branches(p) {
    const q = p.split / 100, h = p.linked ? q : p.rsplit / 100;
    const l1 = p.l * q, l2 = p.l - l1;
    return { l1, l2, m: p.k * Math.sqrt(l1 * l2), r1: p.r * h, r2: p.r * (1 - h) };
  }

  // Only the winding's internal capacitances (fF). The external Cmid and
  // Cout loads belong to the measurement, including in the ideal case.
  function parasitics(p) {
    if (p.independent===true) {
      const {cin,ctap,cout,c12,c23,c13}=p;
      return {cin,ctap,cout,c12,c23,c13};
    }
    return {cin:p.cp/4, ctap:p.cp/2, cout:p.cp/4, c12:0, c23:0, c13:p.cb};
  }
  const noParasitics = parasitics({cp:0,cb:0});

  // Rs is outside the IN → MID → ground calibration path. Only DC copper
  // resistance counts here. Ideal and direct models have zero copper loss.
  function termination(p, r1) {
    if (p.term!=='mid' || !p.calibrated) return p.rl;
    if (r1===undefined) r1=branches(p).r1;
    // Recovering a branch from a total and percentage can lose a few ulps.
    const rt=p.rl-r1;
    return Number.isFinite(r1) && r1>=0 && rt>8*Number.EPSILON*p.rl ? rt : null;
  }

  // Complex Gaussian elimination with partial pivoting. Five unknowns and
  // one RHS, real/imaginary pairs. Return only the last unknown.
  function solve(a) {
    const norm = i => a[i] ** 2 + a[i+1] ** 2;
    for (let col = 0; col < 5; col++) {
      const start = 14 * col;
      let pivot = start;
      for (let i = start + 12; i < 60; i += 12)
        if (norm(i) > norm(pivot)) pivot = i;
      // An exactly lossless resonance may have no finite solution at a
      // single frequency. Leave a gap there, without losing the whole sweep.
      if (!norm(pivot)) return [NaN, NaN];
      if (pivot !== start) {
        for (let j = 0; j < 12 - 2 * col; j++) {
          const t = a[start+j]; a[start+j] = a[pivot+j]; a[pivot+j] = t;
        }
      }
      const d = norm(start);
      for (let i = start + 12; i < 60; i += 12) {
        const re = (a[i]*a[start] + a[i+1]*a[start+1]) / d;
        const im = (a[i+1]*a[start] - a[i]*a[start+1]) / d;
        for (let j = 2; j < 12 - 2 * col; j += 2) {
          a[i+j] -= re*a[start+j] - im*a[start+j+1];
          a[i+j+1] -= im*a[start+j] + re*a[start+j+1];
        }
      }
    }
    const d = norm(56);
    return [(a[58]*a[56]+a[59]*a[57])/d, (a[59]*a[56]-a[58]*a[57])/d];
  }

  // A passive parallel R-L branch in series with each winding. The total
  // added impedance is Rhf * jf / (fp + jf). Split it like the DC resistance.
  function winding(p, ghz) {
    const t = ghz / p.pole, a = p.hf * t / (1 + t*t);
    return {r:p.r + a*t, x:a};
  }

  function network(p, ghz, lossy, mode='gain') {
    const device = mode==='device';
    const {l1, l2, m} = branches(p);
    const wL = 2 * Math.PI * ghz * 1e-3, wC = wL * 1e-3;
    const c = lossy ? parasitics(p) : noParasitics;
    // Each inter-node capacitor adds +jωC to two diagonal entries and
    // −jωC to the corresponding pair of off-diagonal entries.
    const b12 = wC*c.c12, b23 = wC*c.c23, b13 = wC*c.c13;
    const bin = wC*c.cin + b12 + b13;
    const bmid = wC*c.ctap + b12 + b23 + (device ? 0 : wC*p.cm);
    const bout = (device ? 0 : wC*p.co) + wC*c.cout + b13 + b23;
    const h = (p.linked ? p.split : p.rsplit) / 100;
    const {r,x} = lossy ? winding(p,ghz) : {r:0,x:0};
    // A single shunt termination. The bare-device test has neither load.
    const rt = termination(p,lossy ? p.r*h : 0);
    if (!device && rt===null) throw Error('校准目标必须大于 IN 到 MID 的直流电阻。');
    const gs = 1 / p.rs, gl = device ? 0 : 1 / rt;
    const gmid = p.term === 'mid' ? gl : 0, gout = gl - gmid;
    // Unknowns: Vin, Vmid, I1, I2, Vout. Currents flow left to right.
    // Loaded measurement: Vs=1. Device: inject 1 A, ground Vout,
    // leave the tap externally open and remove all external shunts.
    const matrix = new Float64Array([
      device?0:gs,bin,  0,-b12,      1,0,             0,0,                     0,-b13,     device?1:gs,0,
      0,-b12,           gmid,bmid,  -1,0,             1,0,                     0,-b23,     0,0,
      0,-b13,           0,-b23,      0,0,            -1,0,                     gout,bout,  0,0,
      1,0,             -1,0,        -r*h,-wL*l1-x*h,  0,-wL*m,                0,0,        0,0,
      0,0,              1,0,         0,-wL*m,        -r*(1-h),-wL*l2-x*(1-h),-1,0,        0,0
    ]);
    if (mode==='transfer') {
      // By linearity, enforce Vin=1 after Rs to obtain Vout/Vin directly.
      // Keep the midpoint, load and all internal parasitics unchanged.
      matrix.fill(0,0,12);
      matrix[0]=matrix[10]=1;
    } else if (mode==='difference') {
      // Substitute Vout = Vin + ΔV. The last unknown is now the complex
      // voltage difference, with Vs = 1 V and the original source resistance.
      for (let i=0; i<60; i+=12) {
        matrix[i] += matrix[i+8];
        matrix[i+1] += matrix[i+9];
      }
    } else if (device) {
      matrix.fill(0,24,36);
      matrix[32] = 1;
      // Move Vin to the last column so solve() returns the port impedance.
      for (let i=0; i<60; i+=12) {
        for (let j=i; j<i+2; j++) {
          const v=matrix[j]; matrix[j]=matrix[j+8]; matrix[j+8]=v;
        }
      }
    }
    return solve(matrix);
  }

  function response(p, ghz) {
    const gs = 1 / p.rs, gl = 1 / p.rl;
    const g = gs + gl, b = 2*Math.PI*ghz*1e-6 * (p.cm + p.co);
    const direct = [gs*g/(g*g+b*b), -gs*b/(g*g+b*b)];
    return [direct, network(p,ghz,false), network(p,ghz,true)];
  }
  function gains(p, ghz) {
    return response(p, ghz).map(([re, im]) => 20 * Math.log10(Math.hypot(re, im)));
  }
  function transfer(p,ghz) {
    return [false,true].map(lossy=>20*Math.log10(Math.hypot(...network(p,ghz,lossy,'transfer'))));
  }
  function difference(p,ghz) {
    return [false,true].map(lossy=>Math.hypot(...network(p,ghz,lossy,'difference')));
  }
  function device(p,ghz) {
    const w = 2*Math.PI*ghz*1e-3;
    const [r,x] = network(p,ghz,true,'device');
    const l = p.l + 2*branches(p).m;
    return {z:[w*l,Math.hypot(r,x)], l:[l,x/w], r:[0,r], q:[null,r>0 ? x/r : null], x};
  }
  const api = { example, peaking, branches, parasitics, termination, winding, response, gains, transfer, difference, device };
  if (typeof module === 'object') module.exports = api;
  else root.Circuit = api;
})(globalThis);
