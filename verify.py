"""Run with python3 verify.py (requires NumPy and Node, only for tests)."""
import json
from pathlib import Path
import subprocess

import numpy as np


def reference(p, f):
    """Reduce the coupled branches to a 3-node admittance matrix."""
    s = 2j * np.pi * f * 1e9
    rs, rl = p["rs"], p["rl"]
    mid = p.get("term", "out") == "mid"
    cm, co = p["cm"] * 1e-15, p["co"] * 1e-15
    direct = 1 / (1 + rs * (1 / rl + s * (cm + co)))
    a = p["split"] / 100
    h = a if p["linked"] else p["rsplit"] / 100
    rt = rl - p["r"] * h if mid and p.get("calibrated") else rl
    if f == 0:
        # With a midpoint termination there is no DC current through R2.
        series = p["r"] * h if mid else p["r"]
        return [direct, direct, rt / (rs + series + rt)]
    m = p["k"] * np.sqrt(a * (1 - a))
    inductance = p["l"] * 1e-12 * np.array([[a, m], [m, 1 - a]])
    incidence = np.array([[1, 0], [-1, 1], [0, -1]])
    bridge = np.array([1, 0, -1])
    result = [direct]
    transfers = []
    differences = []
    for loss in (0, 1):
        extra = p["hf"] * s / (2*np.pi*p["pole"]*1e9 + s)
        z = s * inductance + loss * (p["r"] + extra) * np.diag([h, 1 - h])
        y = incidence @ np.linalg.inv(z) @ incidence.T

        y += loss * s * 1e-15 * (p["cp"] * np.diag([.25, .5, .25])
                                  + p["cb"] * np.outer(bridge, bridge))
        if loss:
            port_z = np.linalg.solve(y[:2, :2], [1, 0])[0]
        y += np.diag([1 / rs, s * cm, s * co])
        node = 1 if mid else 2
        y[node, node] += 1 / (rt if loss else rl)
        nodes = np.linalg.solve(y, [1 / rs, 0, 0])
        result.append(nodes[-1])
        transfers.append(20*np.log10(abs(nodes[-1]/nodes[0])))
        differences.append(abs(nodes[-1] - nodes[0]))
    result.append(port_z)
    return result + transfers + differences


def verify_peak(p, peak, key, index, sampled):
    """Check the global choice and the peak location to within 1 MHz."""
    if np.argmax(sampled) in (0, len(sampled) - 1):
        assert peak is None, (key, index, peak)
        return
    f = peak["f"]
    assert .01 < f < p["end"]

    def evaluate(freq):
        value = reference(p, freq)[index]
        return 20*np.log10(abs(value)) if key == "gain" else value

    value = evaluate(f)
    assert abs(value - peak[key]) < 1e-9
    assert value >= max(sampled) - 1e-9
    assert value > max(evaluate(f-.001), evaluate(f+.001)), (key, index, f)


def verify_sweep(p, report, expected):
    gains = 20*np.log10(abs(expected[:, :3]))
    for i, width in enumerate(report["bw"]):
        level = report["dc"][i] - 3
        if width.startswith(">"):
            assert np.all(gains[:, i] > level)
        else:
            freq, unit = width.split()
            f = float(freq) / (1000 if unit == "MHz" else 1)
            assert abs(20*np.log10(abs(reference(p, f)[i])) - level) < .002
        verify_peak(p, report["gainPeaks"][i], "gain", i, gains[:, i])
    for j, peak in enumerate(report["peaks"]):
        verify_peak(p, peak, "transfer", 4+j, expected[:, 4+j].real)
    for j, peak in enumerate(report["differencePeaks"]):
        verify_peak(p, peak, "difference", 6+j, expected[:, 6+j].real)
    srf = report["srf"]
    if srf is None:
        assert np.all(expected[:, 3].imag > 0)
    else:
        assert reference(p, srf-.001)[3].imag > 0
        assert reference(p, srf+.001)[3].imag < 0


js = """
const c = require('./circuit'), plot = require('./plot');
const profiles = {
  example:c.example, peaking:c.peaking,
  calibrated:{...c.example,calibrated:true,rs:37,split:60,linked:false,r:5,rsplit:54},
  asymmetric:{...c.example,rs:38,rl:71,split:73,k:-.38,linked:false,rsplit:19,cm:290,co:65},
  lossless:{...c.example,r:0,hf:0,cp:0,cb:0,k:0,split:15},
  unloadedCaps:{...c.example,k:.9,cm:0,co:0,split:90,r:11,cp:15,cb:31}
};
const results = [];
for (const [name, profile] of Object.entries(profiles)) {
  const variants = [profile, {...profile,term:'out'}];
  if (name==='example') variants.push({...profile,term:undefined});
  for (const p of variants) {
    const frequencies = Array.from({length:1001},(_,i) => .01*(p.end/.01)**(i/1000));
    frequencies.push(p.target); // Keep the sweep sorted for the peak checks.
    const rows = frequencies.map(f => {
      const d = c.device(p,f);
      const magnitudes = [...c.transfer(p,f), ...c.difference(p,f)];
      return [f,[...c.response(p,f),[d.r[1],d.x],...magnitudes.map(v=>[v,0])]];
    });
    const {bw,srf,peaks,gainPeaks,differencePeaks} = plot.sweep(p);
    results.push({name,p,rows,bw,srf,peaks,gainPeaks,differencePeaks,dc:c.gains(p,0)});
  }
}
console.log(JSON.stringify(results));
"""
reports = json.loads(subprocess.check_output(["node", "-e", js], cwd=Path(__file__).parent))
assert reports[0]["p"]["term"] == "mid" and reports[0]["p"]["rl"] == 50
count, error = 0, 0
for report in reports:
    p, rows = report["p"], report["rows"]
    actual = np.array([[complex(*pair) for pair in r] for _, r in rows])
    expected = np.array([reference(p, f) for f, _ in rows])
    np.testing.assert_allclose(actual, expected, atol=1e-11, rtol=1e-10)
    np.testing.assert_allclose(report["dc"], 20*np.log10(np.abs(reference(p, 0))), atol=1e-11, rtol=0)
    count += actual.size
    error = max(error, np.abs(actual - expected).max())
    if report["name"] == "lossless":
        np.testing.assert_array_equal(actual[:, 1], actual[:, 2])
    if report["name"] in ("example", "peaking") and "term" in p:
        verify_sweep(p, report, expected[:-1])
        print(report["name"], p["term"], "32 GHz, dB", 20*np.log10(abs(actual[-1, :3])),
              "lossy gain peak", report["gainPeaks"][2], "transfer peak", report["peaks"][1])
print(f"{count} complex, dB and voltage values passed, max absolute error {error:.2e}")
