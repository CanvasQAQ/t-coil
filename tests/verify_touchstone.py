"""Independent NumPy check of loaded responses and extraction. Run from any directory.

python3 tests/verify_touchstone.py --generate  # rebuild the synthetic fixtures
python3 tests/verify_touchstone.py             # verify the checked-in fixtures
"""
import json
from pathlib import Path
import subprocess
import sys

import numpy as np


ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT / "examples/layout-demo.s3p"
RAILS = ROOT / "examples/rails-demo.s5p"
FREQ = np.r_[np.geomspace(.01, 10, 41)[:-1], np.arange(10, 100.25, .25)]
RAIL_FREQ = FREQ
Z0 = np.full(3, 50.)
MODEL = dict(l=350, split=60, k=.38, r=5, linked=False, rsplit=54,
             cp=48, cb=7.5, hf=8, pole=16)
INCIDENCE = np.array([[1., 0.], [-1., 1.], [0., -1.]])
BRIDGE = np.array([1., 0., -1.])


def admittance(f):
    """Currents through both inductors run from input toward output."""
    s = 2j * np.pi * f * 1e9
    m = .38 * np.sqrt(210. * 140.)
    inductance = 1e-12 * np.array([[210., m], [m, 140.]])
    loss = 8. * s / (s + 2 * np.pi * 16e9)
    winding = s * inductance + np.diag([2.7 + .54*loss, 2.3 + .46*loss])
    internal = np.diag([12., 24., 12.]) + 7.5 * np.outer(BRIDGE, BRIDGE)
    return INCIDENCE @ np.linalg.solve(winding, INCIDENCE.T) + s * 1e-15 * internal


def rail_admittance(f):
    """Move Cp to two explicit return ports, leaving no direct shunt to ground."""
    y = np.zeros((5, 5), complex)
    y[:3, :3] = admittance(f)
    c = np.array([[9., 3.], [8., 16.], [3., 9.]])
    s = 2j * np.pi * f * 1e-6
    y[3:, :3] = -s * c.T
    y[:3, 3:] = -s * c
    # Cross-coupling vanishes for two shorts but matters for nonideal returns.
    y[3:, 3:] = s * (np.diag(c.sum(axis=0)) + np.array([[20., -20.], [-20., 20.]]))
    return y


def scattering(y, z0=Z0):
    """Build real-reference power-wave data without inverting floating Y."""
    normalized = np.sqrt(np.outer(z0, z0)) * y
    eye = np.eye(len(y))
    return np.linalg.solve(eye + normalized, eye - normalized)


def fixture(freq, ports, matrix):
    lines = [
        "! Synthetic T-coil demo, not layout-extracted or measured data.",
        "! Bare device. No external source, termination or load capacitance included.",
        *(f"! Port[{i}] = {name}" for i, name in enumerate(ports, start=1)),
        "! L1=210 pH, L2=140 pH, k=0.38, R1=2.7 ohm, R2=2.3 ohm",
        "! Cp=48 fF (12/24/12), Cb=7.5 fF, Rh=8 ohm, fp=16 GHz",
    ]
    if len(ports) == 5:
        lines.append("! Cp to VSS=9/8/3 fF, to VDD=3/16/9 fF, VSS to VDD=20 fF.")
    lines.append("# GHz S RI R 50")
    for f in freq:
        for i, row in enumerate(scattering(matrix(f), np.full(len(ports), 50.))):
            for start in range(0, len(ports), 4):
                prefix = f"{f:.15g}" if i == 0 and start == 0 else " "
                values = " ".join(f"{v.real:.14e} {v.imag:.14e}" for v in row[start:start+4])
                lines.append(prefix + " " + values)
    return "\n".join(lines) + "\n"


def single_rail(f):
    """Short VDD and expose a reordered four-port with VSS between OUT and IN."""
    order = [1, 2, 3, 0]
    return rail_admittance(f)[np.ix_(order, order)]


def db(v):
    return 20 * np.log10(abs(v))


def loaded(f, p, rterm):
    """Direct node solve, with ideal voltage source, source resistance and external loads."""
    y = admittance(f)
    z = np.linalg.solve(y[:2, :2], [1., 0.])[0]  # ground OUT, no external loads
    s = 2j * np.pi * f * 1e-6
    y += np.diag([1/p["rs"], s*p["cm"], s*p["co"]])
    tap = 1 if p["term"] == "mid" else 2
    y[tap, tap] += 1/rterm
    vin, _, vout = np.linalg.solve(y, [1/p["rs"], 0., 0.])
    direct = 1 / (1 + p["rs"] * (1/p["rl"] + s*(p["cm"] + p["co"])))
    return [db(vout), db(vout/vin), abs(vout-vin), db(vout/direct), abs(z), z.imag/(2*np.pi*f*1e-3),
            z.real, z.imag/z.real]


def terminated_rails(f, loads):
    """Hold shorted rails at zero voltage and eliminate the rest via KCL."""
    y = rail_admittance(f)
    keep = []
    for i, load in enumerate(loads, 3):
        if load != "short":
            keep.append(i)
            if load != "open":
                y[i, i] += 1/load
    core = y[:3, :3]
    if keep:
        core = core - y[:3, keep] @ np.linalg.solve(y[np.ix_(keep, keep)], y[keep, :3])
    return scattering(core)


def reordered_fixture():
    """Touchstone 2.0, MID / OUT / IN order, real unequal reference impedances."""
    z0 = np.array([75., 33., 62.5])
    lines = ["[Version] 2.0", "# GHz S RI R 50", "[Number of Ports] 3",
             f"[Number of Frequencies] {len(RAIL_FREQ)}", "[Reference] 33 62.5 75",
             "[Network Data]"]
    for f in RAIL_FREQ:
        s = scattering(admittance(f), z0)[np.ix_([1, 2, 0], [1, 2, 0])]
        lines.append(f"{f:.15g} " + " ".join(f"{v.real:.15g} {v.imag:.15g}" for v in s.flat))
    return "\n".join(lines + ["[End]", ""])


JS = """
const C = require('./circuit');
const E = require('./extraction');
const T = require('./touchstone');
const N = require('./network');
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const demo = T.parse(input.demo, 3);
const rails = T.parse(input.rails, 5);
const single = T.parse(input.single, 4);
const reordered = T.mapPorts(T.parse(input.reordered, 3), [2, 0, 1]);
const reduced = input.loads.map(loads =>
  N.reducePorts(rails, [0,1,2], ['short','short','short',...loads]).rows);
reduced.push(N.reducePorts(single, N.suggestedOrder(single), ['short','short',12,'short']).rows);
const estimate = E.estimateR1(demo);
const fit = E.extract(demo);
const fields = ['gain','transfer','difference','improve','z','l','r','q'];
function read(data, options) {
  const p = {...C.example, ...options};
  const rt = C.termination(p, estimate.value);
  const rows = data.rows.map(({f}) => {
    const point = T.point(data, p, f, rt);
    return [f, fields.map(field => point[field])];
  });
  return {p, rt, rows};
}
const responses = [read(demo, {}), read(demo, {calibrated:true}),
  read(demo, {term:'out',rs:45,rl:63,cm:72,co:55}),
  read(reordered,{rs:77,rl:38,cm:91,co:83})];
console.log(JSON.stringify({estimate, fit, responses, reduced}));
"""


def verify():
    loads = [['short', 'short'], ['open', 'open'], ['short', 'open'],
             ['open', 50], [4.7, 122]]
    payload = dict(demo=DEMO.read_text(), rails=RAILS.read_text(),
                   single=fixture(RAIL_FREQ, ["MID", "OUT", "VSS", "IN"], single_rail),
                   reordered=reordered_fixture(), loads=loads)
    result = json.loads(subprocess.check_output(["node", "-e", JS], cwd=ROOT,
                                                input=json.dumps(payload), text=True))
    estimate = result["estimate"]
    assert estimate["estimated"] and estimate["f"] == .01, estimate
    np.testing.assert_allclose(estimate["value"], 2.7, atol=1e-4)
    count = 0
    for i, report in enumerate(result["responses"]):
        p, rt, rows = report["p"], report["rt"], report["rows"]
        np.testing.assert_allclose(rt, [50., 47.3, 63., 38.][i], atol=1e-4)
        np.testing.assert_allclose([f for f, _ in rows], FREQ if i < 3 else RAIL_FREQ)
        values = np.array([values for _, values in rows])
        expected = np.array([loaded(f, p, rt) for f, _ in rows])
        np.testing.assert_allclose(values, expected, atol=1e-8, rtol=1e-8)
        count += values.size
    print(f"{count} loaded and device values verified. Low-frequency R1 estimate: "
          f"{estimate['value']:.6f} ohm")
    loads.append([12, 'short'])  # the reordered four-port
    assert len(loads) == len(result["reduced"])
    for pair, rows in zip(loads, result["reduced"]):
        np.testing.assert_allclose([row["f"] for row in rows], RAIL_FREQ)
        re_im = np.array([row["s"] for row in rows]).reshape(-1, 3, 3, 2)
        expected = np.array([terminated_rails(f, pair) for f in RAIL_FREQ])
        np.testing.assert_allclose(re_im[..., 0] + 1j*re_im[..., 1], expected,
                                   atol=1e-10, rtol=1e-9)
    print(f"{len(loads)} rail configurations verified across {len(RAIL_FREQ)} frequencies")
    fit = result["fit"]
    for key, value in MODEL.items():
        np.testing.assert_allclose(fit["params"][key], value, atol=1e-5, rtol=.002,
                                   err_msg=key)
    assert fit["rms"] < 1e-4, fit
    print(f"Equivalent parameters verified. Complex S RMS: {fit['rms']:.2e}")


if __name__ == "__main__":
    if sys.argv[1:] == ["--generate"]:
        ports = ["IN", "MID", "OUT"]
        RAILS.parent.mkdir(parents=True, exist_ok=True)
        DEMO.write_text(fixture(FREQ, ports, admittance), encoding="ascii")
        RAILS.write_text(fixture(RAIL_FREQ, ports + ["VSS", "VDD"], rail_admittance),
                         encoding="ascii")
    else:
        verify()
