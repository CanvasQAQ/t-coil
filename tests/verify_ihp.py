"""Check the IHP SG13G2 inductor3 Palace data with NumPy. Run python3 tests/verify_ihp.py.

The file's two ends are ports 1 and 2. Port 3 is the center tap.
https://github.com/VolkerMuehlhaus/lumpedmodel/tree/main/inductor_fit
"""
import json
from pathlib import Path
import subprocess

import numpy as np


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "examples/ihp/ind_ct_n2_d82_w4_s4_ihp-sg13g2.s3p"
RS, TARGET = 50., 50.
CMID, COUT = 180e-15, 40e-15
EYE = np.eye(3)


def read_em():
    """Decode GHz / dB / degrees in file order, then permute to IN, MID, OUT."""
    with SOURCE.open(encoding="ascii") as source:
        assert next(source).upper().split() == ["#", "GHZ", "S", "DB", "R", "50"]
        raw = np.loadtxt(source)
    assert raw.shape == (82, 19)
    f = raw[:, 0]
    assert f[0] == .01 and f[-1] == 60 and np.all(np.diff(f) > 0)
    s = 10**(raw[:, 1::2]/20) * np.exp(1j*np.deg2rad(raw[:, 2::2]))
    s = s.reshape(-1, 3, 3)[:, [0, 2, 1]][:, :, [0, 2, 1]]
    # Additional cursor reading, interpolated in complex S before any loading.
    i = np.searchsorted(f, 32.)
    assert f[i-1] < 32 < f[i]
    t = (32 - f[i-1]) / (f[i] - f[i-1])
    return np.r_[f, 32.], np.concatenate([s, [(1-t)*s[i-1] + t*s[i]]])


def model_y(f, p):
    """Recover the fitted model's bare three-port via the two branch currents."""
    jw = 2j*np.pi*f*1e9
    l1 = 1e-12*p["l"]*p["split"]/100
    l2 = 1e-12*p["l"] - l1
    m = p["k"] * np.sqrt(l1*l2)
    r = p["r"] + p["hf"]*jw/(jw + 2*np.pi*1e9*p["pole"])
    h = p["rsplit"]/100
    winding = jw*np.array([[l1, m], [m, l2]]) + r*np.diag([h, 1-h])
    incidence = np.array([[1, 0], [-1, 1], [0, -1]])
    bridge = np.array([1, 0, -1])
    capacitance = p["cp"]*np.diag([.25, .5, .25]) + p["cb"]*np.outer(bridge, bridge)
    return incidence @ np.linalg.solve(winding, incidence.T) + jw*1e-15*capacitance


def readings(f, y, rt):
    # Bare device: short OUT, leave MID open and inject 1 A at IN.
    z = np.linalg.solve(y[:2, :2], [1, 0])[0]
    w = 2*np.pi*f*1e9
    # Loaded response: Norton equivalent of a 1 V source with series Rs.
    loaded = y + np.diag([1/RS, 1/rt + 1j*w*CMID, 1j*w*COUT])
    vin, _, vout = np.linalg.solve(loaded, [1/RS, 0, 0])
    direct = 1/(1 + RS/TARGET + 1j*w*RS*(CMID+COUT))
    db = 20*np.log10(np.abs([vout, vout/vin, vout/direct]))
    return [*db, abs(z), z.imag*1e12/w, z.real, z.imag/z.real]


JS = """
const C = require('./circuit');
const E = require('./extraction');
const N = require('./network');
const spec = {name:process.argv[1], text:require('node:fs').readFileSync(0, 'utf8'),
  order:[0,2,1], loads:['short','short','short'], r1:null};
const {data, estimate} = N.prepare(spec);
const fit = E.extract(data);
const applied = N.fitParams(fit);
const freq = [...data.rows.map(row=>row.f), 32];
function run(calibrated) {
  const p = {...C.example, ...applied, term:'mid', rs:50, rl:50, cm:180, co:40, calibrated};
  const em = N.overlay(spec,p);
  const samples = new Map(em.rows.map(row=>[row.f,row]));
  const actual = freq.map(f=>{
    const row = f===32 ? em.point(f) : samples.get(f);
    return ['gain','transfer','improve','z','l','r','q'].map(k=>row[k]);
  });
  const model = freq.map(f=>{
    const gains = C.gains(p,f), device = C.device(p,f);
    return [gains[2], C.transfer(p,f)[1], gains[2]-gains[0],
      ...['z','l','r','q'].map(k=>device[k][1])];
  });
  return {actual, model, rt:em.rt, modelRt:C.termination(p)};
}
console.log(JSON.stringify({freq,estimate,fit,applied,fixed:run(false),total:run(true)}));
"""


def verify():
    freq, s = read_em()
    em_y = np.linalg.solve(EYE+s, EYE-s)/50
    drive = np.array([1., -1., 0.])
    r1 = (drive @ np.linalg.solve(em_y[0], drive)).real
    app = json.loads(subprocess.check_output(
        ["node", "-e", JS, SOURCE.name], cwd=ROOT, input=SOURCE.read_bytes()))
    np.testing.assert_allclose(app["freq"], freq, atol=0, rtol=0)
    assert app["estimate"]["estimated"] and app["estimate"]["f"] == .01
    np.testing.assert_allclose(app["estimate"]["value"], r1, atol=1e-10)
    fit, p = app["fit"], app["applied"]
    assert fit["count"] == 82
    fit_y = np.array([model_y(f, fit["params"]) for f in freq[:-1]])
    fit_s = np.linalg.solve(EYE+50*fit_y, EYE-50*fit_y)
    rms = np.sqrt(np.mean(abs(fit_s-s[:-1])**2))
    np.testing.assert_allclose(fit["rms"], rms, atol=1e-10)
    assert rms < .005, rms
    print(f"IHP SG13G2, P1/P3/P2. R1 at 10 MHz = {r1:.6f} ohm. Complex S RMS = {rms:.7f}")
    model = np.array([model_y(f, p) for f in freq])
    for mode in ("fixed", "total"):
        rt = TARGET if mode == "fixed" else TARGET-r1
        model_rt = TARGET if mode == "fixed" else TARGET-p["r"]*p["rsplit"]/100
        report = app[mode]
        np.testing.assert_allclose([report["rt"], report["modelRt"]], [rt, model_rt], atol=1e-10)
        actual = np.array([readings(f, y, rt) for f, y in zip(freq, em_y)])
        predicted = np.array([readings(f, y, model_rt) for f, y in zip(freq, model)])
        for key, expected in (("actual", actual), ("model", predicted)):
            np.testing.assert_allclose(report[key], expected, atol=1e-8, rtol=1e-8, err_msg=mode+" "+key)
        print(f"{mode} 50 ohm. MID Rterm EM/model = {rt:.6f}/{model_rt:.6f} ohm")
        print(f"  32 GHz EM gain {actual[-1,0]:.6f} dB, transfer {actual[-1,1]:.6f} dB")
        # Give each original sample equal weight. Exclude the extra cursor point.
        for i, metric in enumerate(("gain", "transfer")):
            error = abs(predicted[:-1, i] - actual[:-1, i])
            j = error.argmax()
            print(f"  {metric}, 82 points: RMS {np.sqrt(np.mean(error**2)):.6f} dB, "
                  f"max {error[j]:.6f} dB at {freq[j]:g} GHz")


if __name__ == "__main__":
    verify()
