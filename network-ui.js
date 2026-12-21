// The editor keeps an immutable source snapshot. Only Apply replaces it.
(function(root) {
  'use strict';
  const $=id=>document.getElementById(id);
  const N=Network, W=Workspace, C=Circuit;
  const {fmt,frequency}=N;
  const band=data=>frequency(data.rows[0].f)+' – '+frequency(data.rows.at(-1).f);
  const portName=(data,i)=>'P'+(i+1)+(data.names[i]?' · '+data.names[i]:'');
  const sourceLabel=file=>file.text.startsWith('! Synthetic T-coil demo')?'合成示例 · '+file.name:file.name;
  const warning='校准目标必须大于 IN 到 MID 的直流电阻。';

  function init({desktop,current,commit,notify}) {
    const dialog=$('sDialog'), signals=[$('sIn'),$('sMid'),$('sOut')];
    let raw,draft,prepared,request=0;
    function error(message) {
      $('sError').textContent=message;
      $('sApply').disabled=true;
    }
    function updateLoad() {
      const p=current().p, input=$('sR1');
      $('sLoad').textContent='';
      if (!prepared) return;
      if (!input.validity.valid) return error('请输入有效的直流电阻，或留空自动估计。');
      draft.r1=input.value===''?null:input.valueAsNumber;
      const r1=draft.r1??prepared.estimate?.value??null;
      const rt=C.termination(p,r1);
      if (rt===null) return error(r1===null?'无法自动估计 R₁，请填写直流电阻。':warning);
      const approximate=p.term==='mid' && p.calibrated && draft.r1===null && prepared.estimate?.estimated;
      $('sLoad').textContent=(p.term==='mid'?'MID':'OUT')+' 端接 '+(approximate?'≈ ':'')+fmt(rt)+'\u00a0Ω　'+
        'Cmid\u00a0'+p.cm+'\u00a0fF　Cout\u00a0'+p.co+'\u00a0fF　Rs\u00a0'+p.rs+'\u00a0Ω';
      $('sError').textContent='';
      $('sApply').disabled=false;
    }
    function recompute() {
      prepared=null;
      $('r1Estimate').textContent=$('sLoad').textContent='';
      try {
        // Do not cache mutable dialog state under the committed source key.
        prepared=N.prepare({...draft,r1:null},raw);
        const e=prepared.estimate;
        $('r1Estimate').textContent=e?(e.estimated?frequency(e.f)+' 估算 ':'DC ')+fmt(e.value)+' Ω':'无法自动估计';
        updateLoad();
      } catch(err) { error(err.message); }
    }
    function map() {
      signals.forEach((select,i)=>{ select.value=draft.order[i]; });
      $('sRails').replaceChildren();
      $('railHelp').hidden=raw.z0.length===3;
      raw.z0.forEach((_,i)=>{
        if (draft.order.includes(i)) return;
        const row=document.createElement('div');
        row.className='rail';
        const label=document.createElement('label');
        label.textContent=portName(raw,i);
        const select=document.createElement('select');
        select.id='rail'+i;
        label.htmlFor=select.id;
        select.add(new Option('交流接地','short'));
        select.add(new Option('开路','open'));
        select.add(new Option('接地电阻','ohm'));
        const box=document.createElement('span'), input=document.createElement('input');
        box.className='box';
        input.type='number';
        input.step='any';
        input.min=0;
        input.max=1e9;
        input.required=true;
        input.setAttribute('aria-label',label.textContent+' 接地电阻');
        const resistive=typeof draft.loads[i]==='number';
        select.value=resistive?'ohm':draft.loads[i];
        input.value=resistive?draft.loads[i]:50;
        box.hidden=!resistive;
        box.append(input,'Ω');
        select.onchange=input.oninput=()=>{
          box.hidden=select.value!=='ohm';
          draft.loads[i]=box.hidden?select.value:input.valueAsNumber;
          recompute();
        };
        row.append(label,select,box);
        $('sRails').append(row);
      });
      recompute();
    }
    signals.forEach((select,i)=>{
      select.onchange=()=>{
        const index=Number(select.value), other=draft.order.indexOf(index);
        if (other>=0) draft.order[other]=draft.order[i];
        draft.order[i]=index;
        draft.loads[index]='short';
        map();
      };
    });
    function showPorts(visible) {
      $('sSource').hidden=$('sConfig').hidden=!visible;
      $('sTitle').textContent=visible?'端口设置':'导入 S 参数';
      $('sChooseText').textContent=visible?'更换文件':'选择或拖入文件';
      $('sApply').hidden=!visible;
      $('sApply').textContent=current().network?'应用设置':'叠加曲线';
      dialog.querySelector('.port-body').scrollTop=0;
    }
    function configure(source,data) {
      raw=data;
      draft={...source,order:[...source.order],loads:[...source.loads]};
      $('sName').textContent=sourceLabel(source);
      $('sSummary').textContent=band(raw)+' · '+raw.rows.length+' 点 · '+raw.format+' · Z₀ '+(new Set(raw.z0).size===1?raw.z0[0]:raw.z0.join(' / '))+' Ω';
      for (const select of signals) {
        select.replaceChildren(...raw.z0.map((_,i)=>new Option(portName(raw,i),i)));
      }
      $('sR1').value=source.r1??'';
      showPorts(true);
      map();
    }
    function open() {
      ++request;
      showPorts(false);
      error('');
      const source=current().network;
      if (source) configure(source,N.prepare(source).raw);
      if (!dialog.open) dialog.showModal();
    }
    async function read(file,rails=false) {
      const ticket=++request;
      showPorts(false);
      error('正在读取…');
      try {
        if (file?.size>N.limit) throw Error('S 参数文件不能超过 16 MB。');
        const text=await (file?file.text():desktop.demoNetwork(rails));
        if (ticket!==request || !dialog.open) return;
        const name=file?.name??(rails?'rails-demo.s5p':'layout-demo.s3p');
        const data=N.parseFile(name,text);
        configure({name,text,order:N.suggestedOrder(data),loads:data.z0.map(()=>'short'),r1:null},data);
      } catch(err) {
        if(ticket===request) error(file?err.message:'无法载入合成示例。');
      }
    }
    $('sDemo').hidden=$('sDemoRails').hidden=!desktop;
    $('sDemo').onclick=()=>read(null);
    $('sDemoRails').onclick=()=>read(null,true);
    $('sImport').onclick=$('sPorts').onclick=open;
    $('sChoose').onclick=()=>$('sFile').click();
    $('sFile').onchange=event=>{
      const file=event.target.files[0];
      event.target.value='';
      if (file) read(file);
    };
    $('sR1').oninput=updateLoad;
    $('sCancel').onclick=()=>dialog.close();
    dialog.onclose=()=>{ ++request; draft=raw=prepared=null; };
    $('sApply').onclick=()=>{
      try {
        const state=current(), p={...state.p};
        const source={...draft};
        N.prepare(source,raw);
        const next={...state,p,network:source};
        if (state.network?.text!==source.text || state.network.order.join()!==source.order.join() ||
            state.network.loads.join()!==source.loads.join()) delete next.fit;
        if (state.tab==='model') {
          next.tab='gain';
          next.improve=false;
        }
        const low=Math.max(raw.rows[0].f,W.start), high=Math.min(raw.rows.at(-1).f,200);
        if (low>=p.end) {
          p.end=W.ends.find(end=>end>=high);
          W.zoomAt(next,next.zoom);
        }
        if (p.target<low || p.target>high) W.target(next,Math.sqrt(low*Math.min(high,p.end)));
        dialog.close();
        commit(next);
      } catch(err) { error(err.message); }
    };
    $('sClear').onclick=()=>commit({...current(),network:null,fit:undefined});
    FitUI.init({current,commit,notify,sourceLabel,band,warning});
    function sync(layout) {
      const {p,network}=current();
      const cal=p.term==='mid' && p.calibrated;
      $('calibration').hidden=p.term!=='mid';
      $('calibrated').checked=p.calibrated;
      const label=cal?'目标总阻':W.fields.rl[0];
      $('rl').closest('label').firstChild.nodeValue=label;
      $('rl').setAttribute('aria-label',label);
      $('termValues').hidden=!cal;
      let detail='模型 Rterm '+fmt(C.termination(p))+' Ω';
      $('sourceBar').hidden=!network;
      if (network) {
        const {raw,estimate}=N.prepare(network);
        $('sourceName').textContent=sourceLabel(network);
        $('sourceName').title=sourceLabel(network);
        $('sourceRange').textContent=band(raw);
        const approx=network.r1===null && estimate?.estimated;
        detail+=' · S 参数 '+(layout.rt===null?'无法校准':(approx?'≈ ':'')+fmt(layout.rt)+' Ω');
      }
      $('termValues').textContent=detail;
      $('exportReport').textContent=network?'模型报告 SVG':'带载与器件报告 SVG';
    }
    return {sync,open,importFile(file){ open(); read(file); }};
  }

  root.NetworkUI={init,warning};
})(window);
