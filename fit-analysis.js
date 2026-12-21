// Common entry for the Electron worker and the offline browser fallback.
(function(root) {
  'use strict';
  const node=typeof module==='object';
  const E=node?require('./extraction'):root.Extraction;
  const D=node?require('./fit-diagnostics'):root.FitDiagnostics;
  function score(data,params) {
    let total=0;
    for (const {f,s} of data.rows) {
      const model=E.scattering(params,f,data.z0);
      for (let i=0;i<18;i++) total+=(s[i]-model[i])**2;
    }
    return Math.sqrt(total/(data.rows.length*9));
  }
  function analyze({data,model,bands,options}) {
    return bands.map(([low,high],i)=>{
      const subset={z0:data.z0,rows:data.rows.filter(v=>v.f>=low && v.f<=high)};
      try {
        const fit=E.extract(subset,model,options);
        fit.diagnostics=D.analyze(subset,fit,options.locks);
        // Compare A and B over the same original frequencies even if the
        // optimizers saw different bands.
        fit.fullRms=subset.rows.length===data.rows.length?fit.rms:score(data,fit.params);
        return fit;
      } catch (error) {
        throw Error((bands.length>1?'频段 '+(i?'B':'A')+' · ':'')+error.message);
      }
    });
  }
  if(node) module.exports={analyze};
  else root.FitAnalysis={analyze};
})(globalThis);
