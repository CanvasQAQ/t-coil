"""Independent NumPy checks for the six internal capacitances. No files generated.

Run python3 tests/verify_independent.py with Node.js and NumPy installed.
"""
import json
from pathlib import Path
import subprocess

import numpy as np


ROOT = Path(__file__).resolve().parents[1]
FREQ = np.r_[np.geomspace(.01, 10, 32)[:-1], np.arange(10., 100.5, .5)]
MODEL = dict(l=375, split=56, k=.39, r=4.5, rsplit=44, hf=8.25, pole=17,
             cin=9, ctap=23, cout=13, c12=5.5, c23=2.8, c13=6.75)
R1, R2 = 1.98, 2.52
RS, RT, CMID, COUT = 41., 50., 136e-15, 42e-15
Z0 = [43., 50., 62.]
COIL = np.array([[1., 0.], [-1., 1.], [0., -1.]])
BRIDGE = np.array([1., 0., -1.])
MUTUAL = .39*np.sqrt(210.*165.)
L = 1e-12*np.array([[210., MUTUAL], [MUTUAL, 165.]])
# Build the capacitor network from independent two-terminal components.
FULL = np.diag([9., 23., 13.]) + COIL @ np.diag([5.5, 2.8]) @ COIL.T + 6.75*np.outer(BRIDGE, BRIDGE)
SIMPLE = np.diag([14., 28., 14.]) + 8.*np.outer(BRIDGE, BRIDGE)


def admittance(f, caps):
    jw = 2j*np.pi*f*1e9
    winding = jw*L
    if caps is not None:
        skin = 8.25*jw/(jw + 2*np.pi*17e9)
        winding += np.diag([R1+.44*skin, R2+.56*skin])
    y = COIL @ np.linalg.solve(winding, COIL.T)
    return y if caps is None else y + jw*1e-15*caps


def scattering():
    rows = []
    for f in FREQ:
        y = np.sqrt(np.outer(Z0, Z0))*admittance(f, FULL)
        s = np.linalg.solve(np.eye(3) + y, np.eye(3) - y)
        pairs = np.stack([s.real, s.imag], axis=-1).ravel().tolist()
        rows.append(dict(f=f, s=pairs))
    return dict(rows=rows, z0=Z0, names=["IN", "MID", "OUT"], format="RI")


def reference(f, caps, tap, calibrated):
    """Three complex voltage ratios, two transfers and four bare-device metrics."""
    w = 2*np.pi*f*1e9
    direct = 1/(1 + RS/RT + 1j*w*RS*(CMID+COUT))
    values = [direct.real, direct.imag]
    for network in (None, caps):
        y = admittance(f, network)
        rt = RT-R1 if calibrated and tap == 1 and network is not None else RT
        load = np.diag([1/RS, 1j*w*CMID, 1j*w*COUT])
        load[tap, tap] += 1/rt
        vin, _, vout = np.linalg.solve(y + load, [1/RS, 0, 0])
        z = np.linalg.solve(y[:2, :2], [1, 0])[0]
        values.extend([vout.real, vout.imag, 20*np.log10(abs(vout/vin)),
                       abs(z), z.imag*1e12/w, z.real])
    values.append(z.imag/z.real)
    return values


JS = """
const assert = require('node:assert/strict');
const C = require('./circuit');
const T = require('./touchstone');
const E = require('./extraction');
const {truth,data,locks} = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const base = {...C.example, ...truth, linked:false, cp:56, cb:8, rs:41, rl:50, cm:136, co:42};
assert.deepEqual(C.parasitics(base),{cin:14,ctap:28,cout:14,c12:0,c23:0,c13:8});
const independentModel = {...base, independent:true};
assert.deepEqual(C.parasitics(independentModel),{cin:9,ctap:23,cout:13,c12:5.5,c23:2.8,c13:6.75});
for(const {f,s} of data.rows) {
  const predicted = E.scattering(independentModel,f,data.z0);
  assert.ok(s.every((x,i)=>Math.abs(predicted[i]-x)<1e-12),f+' GHz, complex S');
}
function run(independent,term,calibrated) {
  const p = {...base, independent, term, calibrated};
  const rt = C.termination(p);
  const dc = C.response(p,0)[2][0];
  const expected = rt/(p.rs+rt+(term==='mid'?locks.r1:locks.r1+locks.r2));
  assert.ok(Math.abs(dc-expected)<1e-12);
  return data.rows.map(({f})=>{
    const response = C.response(p,f), transfer = C.transfer(p,f), device = C.device(p,f);
    const same = independent ? {...p,cp:900,cb:600} : {...p,...C.parasitics(p),independent:true};
    assert.deepEqual(response,C.response(same,f));
    assert.deepEqual(transfer,C.transfer(same,f));
    assert.deepEqual(device,C.device(same,f));
    const values = [...response[0]];
    for(let i=0;i<2;i++) values.push(...response[i+1],transfer[i],device.z[i],device.l[i],device.r[i]);
    assert.equal(device.q[0],null);
    values.push(device.q[1]);
    if (independent) {
      const v = T.point(data,p,f,rt);
      const check = [C.gains(p,f)[2],transfer[1],device.z[1],device.l[1],device.r[1],device.q[1]];
      [v.gain,v.transfer,v.z,v.l,v.r,v.q].forEach((x,i)=>{
        assert.ok(Number.isFinite(x) && Math.abs(x-check[i])<1e-7*Math.max(1,Math.abs(x)),f+' GHz');
      });
    }
    return values;
  });
}
const cases = [false,true].flatMap(flag=>[
  run(flag,'mid',false),run(flag,'mid',true),run(flag,'out',true)
]);
const fits = [locks,{}].map(locks=>E.extract(data,C.example,{independent:true,locks}));
// A small deliberate mismatch proves that neither lock is silently ignored.
const offset = {r1:locks.r1+.1, r2:locks.r2-.1};
const constrained = E.extract(data,C.example,{independent:true,locks:offset});
const {r1,r2} = C.branches(constrained.params);
assert.ok(Math.abs(r1-offset.r1)<1e-8 && Math.abs(r2-offset.r2)<1e-8);
assert.ok(constrained.rms>fits[0].rms);
console.log(JSON.stringify({cases,fits}));
"""


def verify():
    payload = dict(truth=MODEL, data=scattering(), locks=dict(r1=R1, r2=R2))
    app = json.loads(subprocess.check_output(["node", "-e", JS], input=json.dumps(payload),
                                             cwd=ROOT, text=True))
    count = 0
    for i, caps in enumerate((SIMPLE, FULL)):
        for j, (tap, calibrated) in enumerate(((1, False), (1, True), (2, True))):
            expected = np.array([reference(f, caps, tap, calibrated) for f in FREQ])
            np.testing.assert_allclose(app["cases"][3*i+j], expected, atol=1e-8, rtol=1e-8)
            count += expected.size
    print(f"{count} readings verified across {len(FREQ)} frequencies and 6 configurations")
    for label, fit in zip(("R1 and R2 locked", "unlocked"), app["fits"]):
        p = fit["params"]
        assert p["independent"] and not p["linked"]
        for key, value in MODEL.items():
            np.testing.assert_allclose(p[key], value, atol=1e-5, rtol=1e-5, err_msg=label+" "+key)
        assert fit["rms"] < 1e-7, fit
        print(f"{label}: recovered {len(MODEL)} parameters, complex S RMS {fit['rms']:.3g}")


if __name__ == "__main__":
    verify()
