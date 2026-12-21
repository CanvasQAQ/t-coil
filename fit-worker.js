'use strict';
importScripts('extraction.js','fit-diagnostics.js','fit-analysis.js');
self.onmessage=({data})=>{
  try { self.postMessage({results:FitAnalysis.analyze(data)}); }
  catch(error) { self.postMessage({error:error.message}); }
};
