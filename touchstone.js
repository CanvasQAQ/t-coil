// Single-ended Touchstone. Internally f is in GHz and S is a row-major array
// of interleaved real and imaginary parts. All reference resistances are real.
(function (root) {
  'use strict';

  const units = {HZ:-9, KHZ:-6, MHZ:-3, GHZ:0};
  const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[ed][+-]?\d+)?$/i;
  const portError = '请导入 3、4 或 5 端口的单端 S 参数文件。';
  // Even a full five-port record uses just 51 fields. Keep one extra for
  // rejecting malformed lines without splitting arbitrarily large strings.
  const words = s => s.trim() ? s.trim().split(/\s+/,52) : [];

  function requireValid(ok, message) {
    if (!ok) throw Error(message);
  }
  function number(word,shift=0) {
    requireValid(decimal.test(word),'数值无效，请检查 S 参数的数字格式。');
    // Adjust decimal exponents before conversion so endpoints expressed in
    // MHz still compare exactly to the same decimal frequency given in GHz.
    if (shift) {
      const [mantissa,exponent='0']=word.split(/[de]/i);
      word=mantissa+'e'+(Number(exponent)+shift);
    }
    const value = Number(word.replace(/d/i,'e'));
    requireValid(Number.isFinite(value),'数值无效，请检查 S 参数的数字格式。');
    return value;
  }
  function resistance(word) {
    const value = number(word);
    requireValid(value>0,'参考阻抗必须为正实数。');
    return value;
  }

  function options(line) {
    // Omitted fields have the standard defaults GHz, S, MA, R 50.
    const args = words(line.slice(1).toUpperCase());
    let unit, format, z0, parameter;
    for (let i=0; i<args.length; i++) {
      const token=args[i];
      if (Object.hasOwn(units,token) && !unit) unit=token;
      else if (['RI','MA','DB'].includes(token) && !format) format=token;
      else if (token==='S' && !parameter) parameter=token;
      else if (token==='R' && !z0) {
        z0=[resistance(args[++i])];
        // Touchstone 1.1 permits a separate real reference for each port.
        while (decimal.test(args[i+1])) z0.push(resistance(args[++i]));
      } else if (['Z','Y','H','G'].includes(token)) {
        throw Error('文件不是 S 参数，请重新导出单端 S 参数。');
      } else throw Error('选项行包含未知或重复的字段，请检查频率单位、参数格式和参考阻抗。');
    }
    return {shift:units[unit || 'GHZ'], format:format || 'MA', z0:z0 || [50]};
  }

  function matrix(tokens,n,layout,format) {
    const s = new Array(2*n*n);
    let k = 1;
    for (let i=0;i<n;i++) {
      for (let j=0;j<n;j++) {
        if ((layout==='LOWER' && j>i) || (layout==='UPPER' && j<i)) continue;
        const a=tokens[k++], b=number(tokens[k++]);
        let re,im;
        if (format==='RI') {
          re=number(a);
          im=b;
        } else {
          const mag=format==='MA' ? number(a) : /^-inf(?:inity)?$/i.test(a) ? 0 : 10**(number(a)/20);
          requireValid(mag>=0 && Number.isFinite(mag),'幅值必须是有限非负数。');
          const rad=(b%360)*Math.PI/180;
          re=mag*Math.cos(rad);
          im=mag*Math.sin(rad);
        }
        const index=2*(i*n+j);
        s[index]=re;
        s[index+1]=im;
        if (layout!=='FULL' && i!==j) {
          const mirror=2*(j*n+i);
          s[mirror]=re;
          s[mirror+1]=im;
        }
      }
    }
    return s;
  }

  function parse(text, ports) {
    requireValid(typeof text==='string','无法读取 Touchstone 文件。');
    if (ports!=null) requireValid([3,4,5].includes(ports),portError);
    const rows=[], names=[], seen=new Set();
    let n=ports ?? 3, header, v2=false, count, layout='FULL', refs;
    let inData=false, inInfo=false, ended=false, tokens=[];
    const lines=text.split(/\r\n?|\n/);
    for (let lineNo=0; lineNo<lines.length; lineNo++) {
      try {
        const raw=lines[lineNo], bang=raw.indexOf('!');
        const line=(bang<0 ? raw : raw.slice(0,bang)).trim();
        if (bang>=0) {
          const port=raw.slice(bang+1).match(/^\s*port\s*(?:\[\s*([1-5])\s*\]|([1-5]))\s*(?:=|:)\s*(.+)$/i);
          if (port) names[Number(port[1]||port[2])-1]=port[3].trim().replace(/^(['"])(.*)\1$/,'$2');
        }
        if (!line) continue;
        requireValid(!ended,'[End] 后仍有数据。');
        if (inInfo) {
          if (/^\[end information\]$/i.test(line)) inInfo=false;
          continue;
        }
        if (line.startsWith('#')) {
          requireValid(!header,'文件包含多个选项行，请仅导入一组网络数据。');
          header=options(line);
          if (v2) requireValid(header.z0.length===1,'请在 [Reference] 中逐个指定端口阻抗。');
          else requireValid(header.z0.length===1 || header.z0.length===n,'参考阻抗数量与端口数不一致。');
          inData=!v2;
          continue;
        }
        if (line.startsWith('[')) {
          const match=line.match(/^\[([^\]]+)\]\s*(.*)$/);
          requireValid(match,'无法识别 Touchstone 关键字。');
          const key=match[1].toUpperCase(), arg=match[2];
          requireValid(!seen.has(key),'文件包含重复的关键字。');
          seen.add(key);
          if (key==='VERSION') {
            requireValid(!header && /^(1|2)\.[01]$/.test(arg),'请检查 Touchstone 版本及其位置。');
            v2=arg.startsWith('2.');
            continue;
          }
          requireValid(v2 && header,'缺少 [Version] 或 # 选项行。');
          if (key==='END') {
            requireValid(inData && !arg,'请检查 [Network Data] 和 [End] 的位置。');
            ended=true;
            continue;
          }
          requireValid(!inData,'网络数据中出现了不支持的关键字。');
          if (key==='NUMBER OF PORTS') {
            n=number(arg);
            requireValid([3,4,5].includes(n),portError);
            requireValid(ports==null || ports===n,'文件扩展名与声明的端口数不一致。');
            continue;
          }
          requireValid(seen.has('NUMBER OF PORTS'),'缺少 [Number of Ports]。');
          switch (key) {
            case 'NUMBER OF FREQUENCIES':
              count=number(arg);
              requireValid(Number.isSafeInteger(count) && count>0,'频点数量必须是正整数。');
              break;
            case 'MATRIX FORMAT':
              layout=arg.toUpperCase();
              requireValid(['FULL','LOWER','UPPER'].includes(layout),'不支持该矩阵格式。');
              break;
            case 'REFERENCE':
              refs=words(arg).map(resistance);
              break;
            case 'BEGIN INFORMATION':
              inInfo=true;
              break;
            case 'NETWORK DATA':
              requireValid(!arg && count,'请检查 [Number of Frequencies] 和 [Network Data]。');
              requireValid(!refs || refs.length===n,'[Reference] 必须为每个端口给出一个阻抗。');
              inData=true;
              break;
            case 'MIXED-MODE ORDER': throw Error('不支持混合模数据，请导出单端 S 参数。');
            default: throw Error('不支持此 Touchstone 关键字，请导出单端 S 参数。');
          }
          continue;
        }
        if (!inData && refs && refs.length<n) {
          refs=refs.concat(words(line).map(resistance));
          continue;
        }
        requireValid(inData,'缺少 # 选项行或 [Network Data]。');
        const size=1+(layout==='FULL'?2*n*n:n*(n+1));
        tokens=tokens.concat(words(line));
        requireValid(tokens.length<=size,'每个频点的矩阵大小不符，请检查端口数和换行。');
        if (tokens.length===size) {
          const f=number(tokens[0],header.shift);
          requireValid(f>=0 && (!rows.length || f>rows.at(-1).f),'频率必须从非负值开始并严格递增，不能重复。');
          rows.push({f,s:matrix(tokens,n,layout,header.format)});
          tokens=[];
        }
      } catch (error) {
        throw Error('第 '+(lineNo+1)+' 行，'+error.message);
      }
    }
    requireValid(!tokens.length,'末尾的 S 参数矩阵不完整，请检查端口数和文件内容。');
    requireValid(rows.length,'没有可读取的 S 参数频点。');
    requireValid(!v2 || ended,'Touchstone 文件缺少 [End]。');
    requireValid(!v2 || count===rows.length,'实际频点数与 [Number of Frequencies] 不一致。');
    const z0=refs || (header.z0.length===1 ? Array(n).fill(header.z0[0]) : header.z0);
    return {rows,z0,names:Array.from({length:n},(_,i)=>names[i]||''),format:header.format};
  }

  function mapPorts(data,order) {
    requireValid(data.z0.length===3,'请先处理信号端口以外的端接。');
    requireValid(Array.isArray(order) && order.length===3 && [0,1,2].every(i=>order.includes(i)),'IN、MID 和 OUT 必须对应三个不同的端口。');
    const indices=order.flatMap(i=>order.flatMap(j=>[6*i+2*j,6*i+2*j+1]));
    const rows=data.rows.map(({f,s})=>({f,s:indices.map(k=>s[k])}));
    return {...data,rows,z0:order.map(i=>data.z0[i]),names:order.map(i=>data.names?.[i]||'')};
  }

  const add=([x,y],[u,v])=>[x+u,y+v];
  const sub=([x,y],[u,v])=>[x-u,y-v];
  const mul=([x,y],[u,v])=>[x*u-y*v,x*v+y*u];
  const scale=([x,y],a)=>[x*a,y*a];
  function div([x,y],[u,v]) {
    const d=u*u+v*v;
    return [(x*u+y*v)/d,(y*u-x*v)/d];
  }
  const one=[1,0], short=[-1,0];
  const finite=v=>Number.isFinite(v)?v:null;
  const db=ratio=>finite(20*Math.log10(Math.hypot(...ratio)));
  function reflection(z0,g,b) {
    if (g===Infinity) return short;
    return div([1-z0*g,-z0*b],[1+z0*g,z0*b]);
  }

  // Set a_IN = 1. Solve b_L = S_LI + S_LL Γ_L b_L for the other two ports,
  // then recover b_IN. No inversion of I-S, which can be singular at DC.
  function excite(s,mid,out) {
    const a=sub(one,mul([s[8],s[9]],mid)), b=mul([s[10],s[11]],out);
    const c=mul([s[14],s[15]],mid), d=sub(one,mul([s[16],s[17]],out));
    // A perfectly isolated, open tap can give the identity 0 = 0. Its
    // arbitrary wave has no effect; pin it to zero to solve the rest.
    if (!a[0] && !a[1] && !Math.hypot(s[2],s[3],s[6],s[7],s[10],s[11],s[14],s[15])) a[0]=1;
    if (!d[0] && !d[1] && !Math.hypot(s[4],s[5],s[12],s[13],s[10],s[11],s[14],s[15])) d[0]=1;
    const det=sub(mul(a,d),mul(b,c));
    const sm=[s[6],s[7]], so=[s[12],s[13]];
    const bm=div(add(mul(d,sm),mul(b,so)),det);
    const bo=div(add(mul(c,sm),mul(a,so)),det);
    const bi=add([s[0],s[1]],add(mul([s[2],s[3]],mul(mid,bm)),mul([s[4],s[5]],mul(out,bo))));
    return {bi,bo};
  }

  function evaluate(s,z0,p,f,rterm) {
    const [zi,zm,zo]=z0;
    // Device measurement: tap externally open, output shorted.
    const gamma=excite(s,one,short).bi;
    const [re,x]=scale(div(add(one,gamma),sub(one,gamma)),zi);
    const z=Math.hypot(re,x);
    const r=Math.abs(re)<1e-13*Math.max(zi,z)?0:re;
    const result={gain:null,transfer:null,difference:null,improve:null,
      z:finite(z),l:finite(x/(2*Math.PI*f*1e-3)),r:finite(r),q:r>0?finite(x/r):null};
    if (!Number.isFinite(rterm) || rterm<0) return result;

    // Real-reference power waves: V=√Z0(a+b), I=(a-b)/√Z0, Vs=Vin+Rs Iin.
    const w=2*Math.PI*f*1e-6;
    const mid=reflection(zm,p.term==='mid'?1/rterm:0,w*p.cm);
    const out=reflection(zo,p.term==='mid'?0:1/rterm,w*p.co);
    const {bi,bo}=excite(s,mid,out);
    const vin=scale(add(one,bi),Math.sqrt(zi));
    const vs=add(vin,scale(sub(one,bi),p.rs/Math.sqrt(zi)));
    const vout=scale(mul(add(one,out),bo),Math.sqrt(zo));
    result.gain=db(div(vout,vs));
    result.transfer=db(div(vout,vin));
    // Subtract phasors before taking the magnitude and normalize to Vs = 1 V.
    result.difference=finite(Math.hypot(...div(sub(vout,vin),vs)));
    const direct=-20*Math.log10(Math.hypot(1+p.rs/p.rl,w*p.rs*(p.cm+p.co)));
    if (result.gain!==null) result.improve=finite(result.gain-direct);
    return result;
  }

  function point(data,p,f,rterm=p.rl) {
    requireValid(data.z0.length===3,'请先处理信号端口以外的端接。');
    const rows=data.rows;
    if (!Number.isFinite(f) || !rows.length || f<rows[0].f || f>rows.at(-1).f) return null;
    let lo=0, hi=rows.length-1;
    while (lo<hi) {
      const i=(lo+hi)>>1;
      if (rows[i].f<f) lo=i+1;
      else hi=i;
    }
    const right=rows[lo];
    let s=right.s;
    if (f!==right.f) {
      const left=rows[lo-1], t=(f-left.f)/(right.f-left.f);
      // Interpolate S itself, never dB values or wrapped phases.
      s=left.s.map((v,k)=>v+t*(right.s[k]-v));
    }
    return evaluate(s,data.z0,p,f,rterm);
  }

  function sweep(data,p,rterm=p.rl) {
    requireValid(data.z0.length===3,'请先处理信号端口以外的端接。');
    if (!data.rows.length) return [];
    const low=Math.max(0.01,data.rows[0].f), high=Math.min(p.end,data.rows.at(-1).f);
    if (low>high) return [];
    const result=[];
    const step=Math.log(p.end/0.01)/1600;
    // Always keep original samples, with additional points only in larger gaps.
    function append(f,s) {
      const prev=result.at(-1)?.f;
      if (prev!=null) {
        const count=Math.ceil(Math.log(f/prev)/step);
        for (let j=1;j<count;j++) {
          const at=prev*(f/prev)**(j/count);
          result.push({f:at,...point(data,p,at,rterm)});
        }
      }
      result.push({f,...(s?evaluate(s,data.z0,p,f,rterm):point(data,p,f,rterm))});
    }
    append(low);
    for (const {f,s} of data.rows) {
      if (f>=high) break;
      if (f>low) append(f,s);
    }
    if (high>low) append(high);
    return result;
  }

  const api={parse,mapPorts,point,sweep};
  if (typeof module==='object') module.exports=api;
  else root.Touchstone=api;
})(globalThis);
