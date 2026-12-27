// Shared by the Node.js, JavaScriptCore and QuickJS hosts.
(function(root) {
  'use strict';
  const node=typeof module==='object';
  const Network=node?require('../network'):root.Network;
  const Circuit=node?require('../circuit'):root.Circuit;
  const {analyze}=node?require('../fit-analysis'):root.FitAnalysis;

  // Public port numbers match the Touchstone file. Only the core uses zero-based indices.
  function prepare(raw,ports,loads) {
    if (ports===undefined) {
      const order=Network.suggestedOrder(raw,{requireNames:true});
      if (!order) throw Error('端口名缺失或不明确。请按 IN,MID,OUT 指定 --ports，例如 --ports 1,3,2。');
      ports=order.map(i=>i+1);
    }
    if (!Array.isArray(ports) || ports.length!==3 || !ports.every(Number.isInteger)) {
      throw Error('--ports 需要三个端口号，顺序为 IN,MID,OUT。');
    }
    const aux={};
    raw.z0.forEach((_,i)=>{ if (!ports.includes(i+1)) aux[i+1]='short'; });
    if (!loads || typeof loads!=='object' || Array.isArray(loads)) throw Error('loads 应按端口号指定接法。');
    for (const [key,value] of Object.entries(loads)) {
      if (!Object.hasOwn(aux,key)) throw Error('--load 只能指定附加端口，请检查 P'+key+'。');
      aux[key]=value;
    }
    const data=Network.reducePorts(raw,ports.map(n=>n-1),
      raw.z0.map((_,i)=>ports.includes(i+1)?'short':aux[i+1]));
    return {data,ports:[...ports],loads:aux};
  }

  function extract({name,text,bytes},options={}) {
    const {ports,loads={},band,independent=false,locks={},...unknown}=options;
    if (Object.keys(unknown).length) throw Error('未知提取选项 '+Object.keys(unknown).join(', '));
    if (typeof independent!=='boolean') throw Error('independent 需为布尔值。');
    const raw=Network.parseFile(name,text,bytes);
    const prepared=prepare(raw,ports,loads);
    const {data}=prepared;
    const range=band===undefined?[data.rows[0].f,data.rows.at(-1).f]:band;
    if (!Array.isArray(range) || range.length!==2 || !range.every(Number.isFinite) ||
        range[0]<0 || range[1]<=range[0]) throw Error('--band 需要非负且递增的 GHz 频段，例如 0:30。');

    // Fit losses and parasitics jointly, then report the ideal coupled windings separately.
    const [fit]=analyze({data,bands:[range],options:{independent,locks}});
    const p=fit.params;
    const {l1,l2,m,r1,r2}=Circuit.branches(p);
    const {items,pairs}=fit.diagnostics;
    return {
      schemaVersion:1,
      ideal:{l1_pH:l1,l2_pH:l2,k:p.k,m_pH:m},
      loss:{r1_ohm:r1,r2_ohm:r2,rh_ohm:p.hf,rh1_percent:p.rsplit,
        fp_GHz:!p.hf && !Object.hasOwn(locks,'pole') ? null : p.pole},
      capacitance_fF:independent?Circuit.parasitics(p):{cp:p.cp,cb:p.cb},
      ports:prepared.ports,loads:prepared.loads,
      fit:{
        model:independent?'independent':'simple',band_GHz:[...range],locks:{...locks},
        points:fit.count,rms:fit.rms,fullRms:fit.fullRms,
        maxError:fit.maxError,worstFrequency_GHz:fit.worstFrequency,
        weak:Object.keys(items).filter(key=>items[key].weak),correlations:pairs
      },
      warnings:fit.warnings
    };
  }

  const help=program=>`用法  ${program} <裸线圈.s3p|.s4p|.s5p|.ts> [选项]
  输出  JSON，ideal 包含 L1、L2、M（pH）和耦合系数 k

    --ports 1,3,2    IN,MID,OUT 的文件端口号，从 1 开始。名称明确时可省略
    --load 4=short   附加端口接法，默认 short，可设 open 或电阻值（Ω），可重复
    --band 0:30      拟合频段（GHz），默认全文件
    --independent    独立拟合六个寄生电容，默认拟合 cp、cb
    --lock r1=1.906  锁定参数，可重复。l1,l2（pH），k，r1,r2,hf（Ω），pole（GHz）
                     电容（fF）用 cp,cb，独立模式用 cin,ctap,cout,c12,c23,c13
    -h, --help       显示帮助`;

  function numeric(value) {
    if (!value.trim() || !Number.isFinite(Number(value))) throw Error('数值无效，请检查命令行参数。');
    return Number(value);
  }
  function assignments(args,flag) {
    const result=Object.create(null);
    for (const arg of args) {
      const pair=arg.split('=');
      const [key,value]=pair;
      if (pair.length!==2 || !key || Object.hasOwn(result,key)) throw Error(flag+' 参数无效或重复 '+arg);
      result[key]=flag==='--load' && ['open','short'].includes(value)?value:numeric(value);
    }
    return result;
  }
  function run(args,readFile,program) {
    const values={load:[],lock:[]}, paths=[];
    for (let i=0;i<args.length;i++) {
      const arg=args[i];
      if (arg==='-h' || arg==='--help') return help(program);
      if (arg==='--') { paths.push(...args.slice(i+1)); break; }
      if (arg==='--independent') { values.independent=true; continue; }
      if (!arg.startsWith('-')) { paths.push(arg); continue; }
      const match=arg.match(/^--(ports|band|load|lock)(?:=(.*))?$/);
      if (!match) throw Error('未知选项 '+arg);
      const [,key,inline]=match;
      const value=inline??args[++i];
      if (!value || value.startsWith('--')) throw Error('--'+key+' 缺少参数。');
      if (key==='load' || key==='lock') values[key].push(value);
      else if (Object.hasOwn(values,key)) throw Error('--'+key+' 只能指定一次。');
      else values[key]=value;
    }
    if (paths.length!==1) throw Error('请指定一个 S 参数文件。用 --help 查看示例。');
    const options={
      ports:values.ports?.split(',').map(numeric),
      band:values.band?.split(':').map(numeric),
      independent:values.independent,
      loads:assignments(values.load,'--load'),
      locks:assignments(values.lock,'--lock')
    };
    return JSON.stringify(extract(readFile(paths[0],Network.limit),options),null,2);
  }

  const api={extract,run};
  if (node) module.exports=api;
  else root.FitCommand=api;
})(globalThis);
