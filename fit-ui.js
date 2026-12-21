// Fitting is a transaction. All edits here belong to the dialog until Apply.
(function(root) {
  'use strict';
  const $=id=>document.getElementById(id);
  const W=Workspace, C=Circuit, N=Network;
  const {fmt,frequency}=N;
  const labels={l1:'L₁',l2:'L₂',k:'k',r1:'R₁',r2:'R₂',hf:'Rₕ',pole:'fₚ',cp:'Cp',cb:'Cb',
    cin:'IN 对地',ctap:'MID 对地',cout:'OUT 对地',c12:'C₁₂ · IN–MID',c23:'C₂₃ · MID–OUT',c13:'C₁₃ · IN–OUT'};
  const base=['l1','l2','k','r1','r2','hf','pole'];
  const metric=x=>!Number.isFinite(x)?'—':x<1e-10?'< 1e−10':fmt(x);
  const lowHigh=[['fitLow','fitHigh'],['fitLowB','fitHighB']];
  function physical(p) {
    const c=C.parasitics(p);
    return {...p,...C.branches(p),...c,cp:c.cin+c.ctap+c.cout,cb:c.c13};
  }
  function init({current,commit,notify,sourceLabel,band,warning}) {
    const dialog=$('fitDialog'), apply=$('fitApply'), rerun=$('fitRun');
    let data, model, before, independent, selected, inputs, results, setup, worker, timer;
    const keys=()=>[...base,...(independent?W.caps:W.simple)];
    const comparing=()=>$('fitCompare').checked;
    const rows=new Map();
    function stop() {
      clearTimeout(timer);
      worker?.terminate();
      worker=null;
    }
    function invalidate() {
      stop();
      apply.disabled=apply.hidden=true;
      rerun.hidden=rerun.disabled=false;
      results=null;
      $('fitReport').hidden=true;
      $('fitWarning').textContent='';
      $('fitStats').textContent='设置已更改';
      $('selectFitA').disabled=$('selectFitB').disabled=true;
      $('selectFitA').removeAttribute('aria-pressed');
      $('selectFitB').removeAttribute('aria-pressed');
      delete $('fitTable').dataset.selection;
      for (const row of rows.values()) {
        for(const cell of [row.a,row.b,row.diff,row.sensitivity]) {
          cell.textContent='—';
          cell.removeAttribute('title');
          cell.className='';
        }
      }
    }
    function createRow(key) {
      const tr=document.createElement('tr');
      tr.dataset.param=key;
      const make=(tag='td')=>tr.appendChild(document.createElement(tag));
      const [name,unit,min,max]=W.fitFields[key];
      const title=make('th');
      title.scope='row';
      title.textContent=labels[key];
      title.title=name;
      const units=title.appendChild(document.createElement('span'));
      units.textContent=unit;
      const old=make();
      old.textContent=fmt(before[key]);
      old.title=String(before[key]);
      const lock=make();
      lock.className='lock-cell';
      const line=lock.appendChild(document.createElement('div'));
      const flag=line.appendChild(document.createElement('input'));
      flag.type='checkbox';
      flag.id='lock-'+key;
      flag.setAttribute('aria-label','锁定 '+labels[key]);
      flag.title='固定已知值，不参与优化';
      flag.checked=!!inputs[key]?.checked;
      const input=line.appendChild(document.createElement('input'));
      input.id='value-'+key;
      input.type='number';
      input.min=min;
      input.max=max;
      input.step='any';
      input.required=true;
      input.setAttribute('aria-label',labels[key]+' 锁定值');
      input.hidden=input.disabled=!flag.checked;
      input.value=inputs[key]?.value??+before[key].toPrecision(13);
      flag.onchange=()=>{
        input.hidden=input.disabled=!flag.checked;
        inputs[key]={checked:flag.checked,value:input.value};
        invalidate();
        if (flag.checked) { input.focus(); input.select(); }
      };
      input.oninput=()=>{
        inputs[key]={checked:true,value:input.value};
        invalidate();
      };
      rows.set(key,{input,flag,a:make(),b:make(),diff:make(),sensitivity:make()});
      return tr;
    }
    function columns() {
      const compare=comparing();
      $('otherBand').hidden=$('fitColumnB').hidden=$('selectFitA').hidden=!compare;
      $('fitSingle').hidden=compare;
      $('fitDelta').textContent=compare?'B − A':'差值';
      $('fitDelta').title=compare?'频段 B 减去频段 A':'拟合值减去当前模型';
      for(const row of rows.values()) row.b.hidden=!compare;
      if (!compare) selected=0;
      invalidate();
    }
    function table() {
      $('fitSimple').setAttribute('aria-pressed',!independent);
      $('fitIndependent').setAttribute('aria-pressed',independent);
      rows.clear();
      $('fitRows').replaceChildren(...keys().map(createRow));
      columns();
    }
    function readSettings() {
      const bands=lowHigh.slice(0,comparing()?2:1).map((ids,i)=>{
        const [lo,hi]=ids.map(id=>$(id).valueAsNumber);
        if (!(lo>=0 && hi>lo)) {
          $(ids[lo>=0?1:0]).focus();
          throw Error('频段 '+(i?'B':'A')+' 的上限须高于下限，下限不能为负。');
        }
        if (hi<data.rows[0].f || lo>data.rows.at(-1).f) {
          $(ids[hi<data.rows[0].f?1:0]).focus();
          throw Error('频段超出文件范围，请在 '+band(data)+' 内选择。');
        }
        return [lo,hi];
      });
      const locks={};
      for(const [key,{flag,input}] of rows) {
        if (!flag.checked) continue;
        if(!input.validity.valid) {
          input.focus();
          throw Error(labels[key]+' 锁定值应在 '+input.min+' 至 '+input.max+' 之间。');
        }
        locks[key]=input.valueAsNumber;
      }
      return {bands,locks};
    }
    function diagnostics({items,pairs,count,threshold,correlationThreshold}) {
      const weak=Object.keys(items).filter(key=>items[key].weak);
      const unavailable=weak.filter(key=>items[key].degenerate);
      const summary=weak.length?weak.length+' 项难以单独确定':'未发现明显低灵敏项';
      $('fitSummary').textContent=Object.keys(items).length?
        '参数诊断　'+summary+'　·　'+pairs.length+' 组强相关':'参数诊断　表内参数均已锁定';
      $('fitWeak').textContent=weak.length?'难以单独确定　'+weak.map(k=>labels[k]).join('、')+
        (unavailable.length?'。其中 '+unavailable.map(k=>labels[k]).join('、')+' 的独立变化无法分辨。':''):'';
      $('fitPairs').textContent=pairs.map(({a,b,correlation})=>labels[a]+' / '+labels[b]+'　ρ = '+correlation.toFixed(3)).join('　　 ');
      $('fitMethod').textContent='取 '+count+' 个频点，灵敏度为单项变化 1% 时复 S 的局部 RMS 变化量。基数至少取 1 个显示单位，k 至少取 0.1。其他自由参数调整后，剩余变化量低于 '+threshold.toExponential(2)+' 时标为弱。列出 |ρ| ≥ '+correlationThreshold.toFixed(2)+' 的参数对。以上为局部估计。';
    }
    function drawResults() {
      const fit=results[selected], compared=comparing();
      const params=N.fitParams(fit,setup.locks);
      const next={...W.topology(model,independent),...params};
      const values=results.map(result=>physical(result.params));
      rerun.hidden=true;
      apply.hidden=false;
      $('selectFitA').disabled=$('selectFitB').disabled=false;
      $('selectFitA').setAttribute('aria-pressed',selected===0);
      $('selectFitB').setAttribute('aria-pressed',selected===1);
      $('fitTable').dataset.selection=selected;
      apply.textContent=compared?'应用 '+(selected?'B':'A')+' 到模型':'应用到模型';
      for (const [key,row] of rows) {
        const numbers=values.map(v=>key==='pole' && !v.hf && !row.flag.checked?null:v[key]);
        row.a.textContent=fmt(numbers[0]);
        row.b.textContent=fmt(numbers[1]);
        const d=compared?numbers[1]-numbers[0]:numbers[0]-before[key];
        row.diff.textContent=numbers.some(v=>!Number.isFinite(v))?'—':
          Math.abs(d)<1e-8?'0':(d>0?'+':'')+fmt(d);
        const item=fit.diagnostics.items[key];
        const cell=row.sensitivity;
        cell.textContent=!item?'已锁定':item.unavailable?'—':item.sensitivity.toExponential(1);
        cell.className=!item?'locked':item.weak?'weak':'';
        cell.title=!item?'该参数在拟合中固定':item.unavailable?'局部导数无定义':
          '扰动 '+fmt(item.step)+' '+W.fitFields[key][1]+'，其他参数调整后残留 '+metric(item.unique);
      }
      const {l,m,cp}=values[selected];
      $('fitDerived').textContent='L₁ + L₂ '+fmt(l)+'\u00a0pH　 M\u00a0'+fmt(m)+'\u00a0pH　 对地合计 '+fmt(cp)+'\u00a0fF';
      diagnostics(fit.diagnostics);
      $('fitReport').hidden=false;
      const {count,rms,maxError,worstFrequency,original}=fit;
      const originalRms=metric(original.rms);
      const text=(compared?(selected?'B':'A')+' · ':'')+count+' 点 · 复 S 误差 RMS '+(originalRms===metric(rms)?'':originalRms+' → ')+metric(rms)+
        '　最大 '+metric(maxError)+(maxError<1e-10?'':'（'+frequency(worstFrequency)+'）');
      $('fitStats').textContent=text+(compared?'\n全文件 RMS　A '+metric(results[0].fullRms)+' / B '+metric(results[1].fullRms):'');
      const warnings=[...fit.warnings];
      apply.disabled=C.termination(next)===null;
      if(apply.disabled) warnings.push(warning+'请调整目标总阻。');
      $('fitWarning').textContent=warnings.join(' ');
      $('fitWarning').hidden=!warnings.length;
      $('fitWarning').scrollTop=0;
    }
    function show({results:output,error}) {
      stop();
      if (error) {
        rerun.disabled=false;
        $('fitStats').textContent='';
        $('fitWarning').hidden=false;
        $('fitWarning').textContent=error;
        $('fitWarning').scrollTop=0;
        return;
      }
      results=output;
      drawResults();
      // Reveal the result columns after editing a lock on a narrow screen.
      if (!document.activeElement.closest('.lock-cell')) $('fitBody').scrollLeft=0;
    }
    function run() {
      invalidate();
      try { setup=readSettings(); }
      catch (error) { return show({error:error.message}); }
      const request={data,model,bands:setup.bands,options:{independent,locks:setup.locks}};
      rerun.disabled=true;
      $('fitStats').textContent='拟合中…';
      function fallback() {
        stop();
        timer=setTimeout(()=>{
          try { show({results:FitAnalysis.analyze(request)}); }
          catch(err) { show({error:err.message}); }
        },0);
      }
      if (!window.desktop && location.protocol==='file:') return fallback();
      try {
        worker=new Worker('fit-worker.js');
        worker.onmessage=event=>{ if(event.target===worker) show(event.data); };
        worker.onerror=event=>{
          event.preventDefault();
          if(event.target===worker) fallback();
        };
        worker.postMessage(request);
      } catch { fallback(); }
    }
    $('sFit').onclick=()=>{
      const state=current(), source=state.network;
      data=N.prepare(source).data;
      model=state.p;
      before=physical(model);
      independent=!!model.independent;
      selected=state.fit?.selected??0;
      inputs=Object.fromEntries(Object.entries(state.fit?.locks??{}).map(([k,value])=>[k,{checked:true,value}]));
      $('fitSource').title=$('fitSource').textContent=sourceLabel(source);
      $('fitBand').textContent=band(data);
      const lo=data.rows[0].f, hi=data.rows.at(-1).f;
      const bands=state.fit?.bands??[[lo,hi]];
      $('fitCompare').checked=bands.length===2;
      lowHigh.forEach((ids,i)=>{
        const values=bands[i]??[lo,+(lo+(hi-lo)/2).toPrecision(6)];
        ids.forEach((id,j)=>{ $(id).value=values[j]; });
      });
      $('fitDiagnostics').open=false;
      table();
      dialog.showModal();
      $('fitBody').scrollTo(0,0);
      run();
    };
    for (const mode of [true,false]) {
      $(mode?'fitIndependent':'fitSimple').onclick=()=>{
        if (mode===independent) return;
        independent=mode;
        table();
        run();
      };
    }
    $('fitCompare').onchange=()=>{columns();run();};
    $('fitDiagnostics').ontoggle=()=>{
      if ($('fitDiagnostics').open) $('fitDiagnostics').scrollIntoView({block:'nearest'});
    };
    rerun.onclick=run;
    for(const id of lowHigh.flat()) $(id).oninput=invalidate;
    dialog.onkeydown=e=>{
      if(e.key==='Enter' && e.target.type==='number') {e.preventDefault();run();}
    };
    $('selectFitA').onclick=()=>{selected=0;drawResults();};
    $('selectFitB').onclick=()=>{selected=1;drawResults();};
    $('fitClose').onclick=()=>dialog.close();
    dialog.onclose=()=>{
      stop();
      results=inputs=setup=model=before=data=null;
      rows.clear();
      $('fitRows').replaceChildren();
    };
    apply.onclick=()=>{
      if (!results || apply.disabled) return;
      const state=current();
      const p={...W.topology(model,independent),...N.fitParams(results[selected],setup.locks)};
      commit({...state,p,fit:{...setup,selected}});
      dialog.close();
      notify('已更新模型，外接负载保持不变。可撤销。');
    };
  }
  root.FitUI={init};
})(window);
