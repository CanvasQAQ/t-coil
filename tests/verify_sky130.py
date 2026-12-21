"""Build and check a derived four-port from the public SKY130 T-coil SPICE model.
This is an AC evaluation of the netlist, not an original openEMS export.
Run with --generate to rebuild the file. No network access or SPICE execution.
"""
from pathlib import Path
import hashlib
import json
import subprocess
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "examples/sky130/hs_tcoil_m5m4_em.spice"
FILE = SRC.with_name("sky130-from-spice.s4p")
FREQ = np.r_[0., .01, np.arange(1, 201)/20]
assert hashlib.sha256(SRC.read_bytes()).hexdigest() == "751d463981befa1b3f2baf9fe8563431c8ffe3915b95426005e06264cee9f755"

# The element names and connections in this specific netlist are fixed.
# Validate its identity above and take the values from it, keeping cb_mim=40 fF.
values = {line.split()[0]: line.split()[-1] for line in SRC.read_text().splitlines()
          if line and line[0] not in '*.'}
cb_mim = next(line.split('cb_mim=')[1] for line in SRC.read_text().splitlines()
              if line.startswith('.subckt'))
def number(token):
    scale = {'n': 1e-9, 'f': 1e-15}
    return float(token[:-1])*scale[token[-1]] if token[-1] in scale else float(token)

parts = {k: number(cb_mim if v == '{cb_mim}' else v) for k, v in values.items()}
ra, rb, la, lb, k = [parts[key] for key in ('Ra','Rb','La','Lb','K_ab')]
bridge = parts['Cab_par'] + parts['Cb_ext']
mutual = k * np.sqrt(la*lb)
# Original SPICE terminal order PAD, CORE, TAP, SUB. The two winding
# currents and mutual dot orientation are PAD->TAP and TAP->CORE.
A = np.array([[1,0,-1,0], [0,-1,1,0]])
def winding(s):
    return np.diag([ra,rb]) + s*np.array([[la, mutual],[mutual, lb]])

def shunts(s):
    return np.array([s*parts['Csub_'+t]/(1+s*parts['Csub_'+t]*parts['Rsub_'+t])
                     for t in 'pct'])

def scattering(f):
    s = 2j*np.pi*f*1e9
    y = A.T @ np.linalg.solve(winding(s), A)
    for i, adm in enumerate(shunts(s)):
        branch = np.eye(4)[i] - np.eye(4)[3]
        y += adm*np.outer(branch, branch)
    across = np.array([1., -1., 0., 0.])
    y += s*bridge*np.outer(across, across)
    eye = np.eye(4)
    return np.linalg.solve(eye + 50*y, eye - 50*y)

def generate():
    lines = [
        "! Derived from hs_tcoil_m5m4_em.spice (MIT, whitedeerpro-arch), default 40 fF MIM.",
        "! AC model response, not a raw EM simulation or silicon measurement.",
        "! Port[1] = IN", "! Port[2] = OUT", "! Port[3] = MID", "! Port[4] = VSS",
        "# GHz S RI R 50"]
    for f in FREQ:
        for i,row in enumerate(scattering(f)):
            lines.append((f"{f:g} " if i==0 else "  ") +
                         " ".join(f"{v.real:.15e} {v.imag:.15e}" for v in row))
    FILE.write_text('\n'.join(lines)+'\n',encoding='ascii')

def loaded(f,rt):
    # Independently solve three node voltages and both winding currents
    # with SUB at AC ground, without going via S or a port termination.
    s = 2j*np.pi*f*1e9
    m = np.zeros((5,5),complex)
    m[:3,:3] = np.diag(shunts(s)+[1/50, s*40e-15, 1/rt + s*180e-15])
    m[:2,:2] += s*bridge*np.array([[1,-1],[-1,1]])
    m[:3,3:] = [[1,0],[0,-1],[-1,1]]
    m[3:,:3] = m[:3,3:].T
    m[3:,3:] = -winding(s)
    vin,vout = np.linalg.solve(m,[1/50,0,0,0,0])[:2]
    return 20*np.log10(abs(np.array([vout,vout/vin])))

JS = """
const fs=require('fs'),N=require('./network'),E=require('./extraction'),C=require('./circuit');
const text=fs.readFileSync(0,'utf8'),name='sky130-from-spice.s4p';
const spec={name,text,order:N.suggestedOrder(N.parseFile(name,text)),loads:Array(4).fill('short'),r1:null};
const {data,r1}=N.prepare(spec);
const fit=E.extract(data,C.example);
console.log(JSON.stringify({r1,fit,rows:[false,true].map(calibrated=>{
  const p={...C.example,...N.fitParams(fit),calibrated};
  const layout=N.overlay(spec,p);
  return data.rows.map(({f})=>{
    const {gain,transfer}=layout.point(f);
    return [f,gain,transfer,C.gains(p,f)[2],C.transfer(p,f)[1]];
  });
})}));
"""

if __name__=='__main__':
    if sys.argv[1:]==['--generate']:
        generate()
    app=json.loads(subprocess.check_output(['node','-e',JS],cwd=ROOT,input=FILE.read_bytes()))
    np.testing.assert_allclose(app['r1'],ra,atol=1e-10)
    print('SKY130 SPICE, R1',app['r1'],'complex S RMS',app['fit']['rms'],app['fit']['params'])
    for rt,rows in zip([50,50-ra],app['rows']):
        x=np.array(rows)
        np.testing.assert_allclose(x[:,0],FREQ,atol=1e-12)
        np.testing.assert_allclose(x[:,1:3],[loaded(f,rt) for f in FREQ],atol=1e-9,rtol=1e-10)
        band=x[x[:,0]>=.5]
        diff=band[:,1:3]-band[:,3:5]
        print('Rterm',rt,'at 5GHz',x[FREQ==5],'0.5-10GHz RMS',np.sqrt((diff**2).mean(axis=0)),
              'max', abs(diff).max(axis=0))
