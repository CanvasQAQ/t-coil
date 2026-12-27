// A port map is always in physical IN, MID, OUT order. Other ports are
// terminated before either calculating the loaded response or fitting a coil.
(function(root) {
  'use strict';
  const node=typeof module==='object';
  const C=node?require('./circuit'):root.Circuit;
  const T=node?require('./touchstone'):root.Touchstone;
  const E=node?require('./extraction'):root.Extraction;
  const limit=16*1024*1024;
  const cached=new WeakMap();
  const fmt=x=>Number.isFinite(x)?String(+x.toPrecision(5)):'—';
  const frequency=f=>f===0?'DC':f<1?fmt(f*1000)+' MHz':fmt(f)+' GHz';

  // The native file reader supplies the byte count before decoding UTF-8.
  function parseFile(name,text,bytes) {
    const ext=typeof name==='string' && name.match(/\.(s([345])p|ts)$/i);
    if (!ext || name.length>512) throw Error('请选择 .s3p、.s4p、.s5p 或 .ts 文件。');
    if (typeof text!=='string' || text.length>limit || (bytes??new TextEncoder().encode(text).length)>limit) throw Error('S 参数文件不能超过 16 MB。');
    const data=T.parse(text,ext[2]?Number(ext[2]):undefined);
    if (data.rows.length<2 || data.rows.at(-1).f<=.01 || data.rows[0].f>=200) {
      throw Error('至少需要两个频点，且数据须覆盖 10 MHz 至 200 GHz 内的一段频带。');
    }
    return data;
  }
  function suggestedOrder(data,{requireNames=false}={}) {
    const matches=[/^(in|vin|input|inp)$/, /^(mid|middle|tap|vmid|ct|center)$/, /^(out|vout|output)$/]
      .map(pattern=>data.names.flatMap((name,i)=>pattern.test((name||'').trim().toLowerCase())?[i]:[]));
    // Only the interactive importer can ask the user to review a guess.
    if (requireNames && matches.some(ports=>ports.length!==1)) return null;
    const indices=matches.map(ports=>ports[0]??-1);
    const used=new Set(indices);
    const rest=data.z0.map((_,i)=>i).filter(i=>!used.has(i));
    rest.sort((a,b)=>Number(/vdd|vss|gnd/i.test(data.names[a]))-Number(/vdd|vss|gnd/i.test(data.names[b])));
    return indices.map(i=>i===-1?rest.shift():i);
  }

  function reducePorts(data,order,loads) {
    const n=data.z0.length;
    if (!Array.isArray(order) || order.length!==3 || new Set(order).size!==3 ||
        !order.every(i=>Number.isInteger(i) && i>=0 && i<n)) throw Error('IN、MID、OUT 需分别选择不同的端口。');
    if (!Array.isArray(loads) || loads.length!==n ||
        !loads.every(v=>v==='short'||v==='open'||(Number.isFinite(v)&&v>0&&v<=1e9))) {
      throw Error('请确认端口接法，接地电阻需大于 0 且不超过 1 GΩ。');
    }
    if (n===3) return T.mapPorts(data,order);
    const aux=data.z0.map((_,i)=>i).filter(i=>!order.includes(i));
    const gamma=aux.map(i=>{
      const v=loads[i];
      if (v==='short') return -1;
      if (v==='open') return 1;
      return (v-data.z0[i])/(v+data.z0[i]);
    });
    const idx=(i,j)=>2*(i*n+j);
    const rows=data.rows.map(({f,s:source})=>{
      const s=source.slice();
      // a_k = Γ_k b_k. Eliminate one terminated port at a time via its
      // complex Schur complement, keeping all interactions between rails.
      for (let u=0;u<aux.length;u++) {
        const k=aux[u], g=gamma[u], kk=idx(k,k);
        if (g===0) continue;
        const re=1-g*s[kk], im=-g*s[kk+1], den=re*re+im*im;
        if (den<1e-24) {
          const isolated=data.z0.every((_,i)=>i===k || Math.hypot(s[idx(i,k)],s[idx(i,k)+1],s[idx(k,i)],s[idx(k,i)+1])<1e-12);
          if (isolated) continue;
          throw Error(frequency(f)+' 的附加端口端接奇异，请检查端口映射和交流接地条件。');
        }
        const ar=g*re/den, ai=-g*im/den;
        for (let i=0;i<n;i++) if(i!==k) {
          const ik=idx(i,k);
          const r=s[ik]*ar-s[ik+1]*ai, t=s[ik]*ai+s[ik+1]*ar;
          for(let j=0;j<n;j++) if(j!==k) {
            const ij=idx(i,j), kj=idx(k,j);
            s[ij]+=r*s[kj]-t*s[kj+1];
            s[ij+1]+=r*s[kj+1]+t*s[kj];
          }
        }
      }
      const values=[];
      for(const i of order) for(const j of order) {
        const ij=idx(i,j);
        values.push(s[ij],s[ij+1]);
      }
      if (!values.every(Number.isFinite)) throw Error('附加端口降维后有无效数值。');
      return {f,s:values};
    });
    return {rows,z0:order.map(i=>data.z0[i]),names:order.map(i=>data.names[i]),format:data.format};
  }

  function prepare(spec,source) {
    if(cached.has(spec)) return cached.get(spec);
    const raw=source||parseFile(spec.name,spec.text);
    if(spec.r1!==null && !(Number.isFinite(spec.r1) && spec.r1>=0 && spec.r1<=1e5)) throw Error('请检查 IN 至 MID 的直流电阻。');
    const data=reducePorts(raw,spec.order,spec.loads);
    const estimate=E.estimateR1(data);
    const file={raw,data,estimate,r1:spec.r1??estimate?.value??null};
    cached.set(spec,file);
    return file;
  }

  function peak(rows,key) {
    let best=-1;
    rows.forEach((v,i)=>{
      if(Number.isFinite(v[key]) && (best<0 || v[key]>rows[best][key])) best=i;
    });
    if (best<=0 || best===rows.length-1) return null;
    // An ideal junction can leave only roundoff when subtracting its port voltages.
    if (key==='difference' && rows[best][key]<32*Number.EPSILON) return null;
    return rows[best];
  }
  // DC is required for comparison with the model's DC-referenced bandwidth.
  function bandwidth(data,rows,point) {
    if (data.rows[0].f!==0 || !rows.length) return null;
    const dc=point(0).gain;
    if (!Number.isFinite(dc)) return null;
    let low=0;
    const level=dc-3;
    const first=data.rows.filter(row=>row.f>0 && row.f<rows[0].f)
      .map(({f})=>({f,gain:point(f).gain}));
    for (const {f,gain} of first.concat(rows)) {
      if (!Number.isFinite(gain)) return null;
      if (gain<=level) {
        let high=f;
        for(let i=0;i<35;i++) {
          const mid=(low+high)/2, value=point(mid).gain;
          if (!Number.isFinite(value)) return null;
          if (value>level) low=mid;
          else high=mid;
        }
        return frequency((low+high)/2);
      }
      low=f;
    }
    return '>'+frequency(low);
  }
  function overlay(spec,p) {
    if(!spec) return null;
    const file=prepare(spec);
    const rt=C.termination(p,file.r1);
    const signature=[p.rs,p.rl,p.cm,p.co,p.term,p.end,rt].join('|');
    if (file.last?.signature===signature) return file.last;
    const params={...p};
    const rows=T.sweep(file.data,params,rt);
    const point=f=>T.point(file.data,params,f,rt);
    const peaks={gain:peak(rows,'gain'),transfer:peak(rows,'transfer'),difference:peak(rows,'difference')};
    const result={name:spec.name,signature,rt,rows,point,peaks,bw:bandwidth(file.data,rows,point)};
    file.last=result;
    return result;
  }
  function fitParams(fit,locks={}) {
    const p=fit.params;
    const caps=p.independent?['cin','ctap','cout','c12','c23','c13']:['cp','cb'];
    const fields=['l','split','k','r','rsplit','hf','pole',...caps];
    // Keep the exact branch sums and fractions when a branch value is known.
    const keep=new Set(Object.keys(locks));
    if ('l1' in locks || 'l2' in locks) { keep.add('l'); keep.add('split'); }
    if ('r1' in locks || 'r2' in locks) { keep.add('r'); keep.add('rsplit'); }
    const values=Object.fromEntries(fields.map(k=>[k,keep.has(k)?p[k]:+p[k].toPrecision(8)]));
    if(p.independent) values.independent=true;
    if(!values.hf && !keep.has('pole')) delete values.pole;
    return {...values,linked:false};
  }
  const api={limit,parseFile,suggestedOrder,reducePorts,prepare,overlay,fitParams,frequency,fmt};
  if(node) module.exports=api;
  else root.Network=api;
})(globalThis);
