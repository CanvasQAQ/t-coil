// Bare 3-port, ordered IN, MID, OUT. GHz, pH, fF, ohms, real per-port Z0.
// No DOM or Node dependencies: the fit can run in an isolated worker.
(function (root) {
  'use strict';
  const add = ([a,b],[c,d]) => [a+c,b+d];
  const sub = ([a,b],[c,d]) => [a-c,b-d];
  const mul = ([a,b],[c,d]) => [a*c-b*d,a*d+b*c];
  const scale = ([a,b],t) => [a*t,b*t];
  const div = ([a,b],[c,d]) => [(a*c+b*d)/(c*c+d*d),(b*c-a*d)/(c*c+d*d)];
  const dot = ([a,b],[c,d]) => a*c+b*d;
  const norm = z => dot(z,z);
  const median = a => a.sort((x,y)=>x-y)[a.length>>1];
  const bounded = (x,l,h) => Math.max(l,Math.min(h,x));
  const wL = f => 2*Math.PI*f*1e-3;
  const wC = f => wL(f)*1e-3;
  const difference = (a,b) => a.map((v,i)=>sub(v,b[i]));
  const determinant = (a,b,c) => add(
    sub(mul(a[0],sub(mul(b[1],c[2]),mul(b[2],c[1]))),
        mul(a[1],sub(mul(b[0],c[2]),mul(b[2],c[0])))),
    mul(a[2],sub(mul(b[0],c[1]),mul(b[1],c[0]))));

  // Each column represents one unit incident wave. A balanced test drives
  // opposite currents into two pins, leaving the other terminal open.
  function terminals({f,s},z0) {
    const v=[], i=[];
    for(let j=0;j<3;j++) {
      const d=Math.sqrt(z0[j]);
      v.push([]); i.push([]);
      for(let k=0;k<3;k++) {
        const n=6*j+2*k, a=+(j===k);
        v[j].push([(a+s[n])*d,s[n+1]*d]);
        i[j].push([(a-s[n])/d,-s[n+1]/d]);
      }
    }
    const total=i[0].map((z,k)=>add(z,add(i[1][k],i[2][k])));
    return {f,v,i,total};
  }

  // Determine the 2×2 impedance seen by the branch excitations [1,-1,0]
  // and [0,1,-1]. A floating network makes I−S singular. In that case
  // total current is identically zero and Vmid can serve as the gauge.
  function differential({v,i,total}) {
    const a=i[0], b=i[2].map(z=>scale(z,-1));
    const length = row=>Math.sqrt(row.reduce((sum,z)=>sum+norm(z),0));
    const c=length(total)<1e-6*(length(a)+length(b)) ? v[1] : total;
    const det=determinant(a,b,c);
    if (!(Math.sqrt(norm(det))>1e-9*length(a)*length(b)*length(c))) return null;
    const x=difference(v[0],v[1]), y=difference(v[1],v[2]);
    // Row-major branch Z: voltage x or y, excited by current a or b.
    return [div(determinant(x,b,c),det),div(determinant(a,x,c),det),
            div(determinant(y,b,c),det),div(determinant(a,y,c),det)];
  }

  function estimateR1(data) {
    const row=data.rows[0];
    if (!row || data.z0.length!==3 || row.s.length!==18) return null;
    const value=differential(terminals(row,data.z0))?.[0][0];
    if (!Number.isFinite(value) || value < -1e-6) return null;
    return {value:Math.max(0,value), f:row.f, estimated:row.f>0};
  }

  function windings(p,f) {
    const t=f/p.pole, q=p.split/100, h=p.linked?q:p.rsplit/100;
    const loss=p.hf*t/(1+t*t), re=p.r+loss*t, wl=wL(f)*p.l;
    const z1=[h*re,q*wl+h*loss], z2=[(1-h)*re,(1-q)*wl+(1-h)*loss];
    const zm=[0,wl*p.k*Math.sqrt(q*(1-q))];
    return [z1,z2,zm];
  }

  // S = 2 (I + D Y D)^−1 − I, D = diag(sqrt(Z0)).
  // First invert the capacitive part, then apply the winding currents as a
  // rank-two update. No inverse of the winding impedance at DC or R = 0.
  function scattering(p,f,z0) {
    const [x,y,z]=z0, w=wC(f), sx=Math.sqrt(x), sy=Math.sqrt(y), sz=Math.sqrt(z);
    let shunt,U,left,right,off;
    const [z1,z2,zm]=windings(p,f);
    if (p.independent) {
      // Symmetric complex 3×3 inverse via its six cofactors.
      const a=[1,w*x*(p.cin+p.c12+p.c13)], b=[1,w*y*(p.ctap+p.c12+p.c23)];
      const c=[1,w*z*(p.cout+p.c13+p.c23)];
      const u=[0,-w*sx*sy*p.c12], v=[0,-w*sy*sz*p.c23], t=[0,-w*sx*sz*p.c13];
      const m=sub(mul(b,c),mul(v,v)), n=sub(mul(t,v),mul(u,c)), o=sub(mul(u,v),mul(t,b));
      const d=add(mul(a,m),add(mul(u,n),mul(t,o)));
      const A=div(m,d), B=div(sub(mul(a,c),mul(t,t)),d), C=div(sub(mul(a,b),mul(u,u)),d);
      const F=div(n,d), G=div(sub(mul(u,t),mul(a,v)),d), H=div(o,d);
      shunt=[[A,F,H],[F,B,G],[H,G,C]];
      U=shunt.map(([i,j,k])=>[sub(scale(i,sx),scale(j,sy)),sub(scale(j,sy),scale(k,sz))]);
      left=add(z1,sub(scale(U[0][0],sx),scale(U[1][0],sy)));
      right=add(z2,sub(scale(U[1][1],sy),scale(U[2][1],sz)));
      off=add(zm,sub(scale(U[0][1],sx),scale(U[1][1],sy)));
    } else {
      // With no IN–MID or MID–OUT capacitors the inverse splits into 2+1.
      const cp=w*p.cp/4, cb=w*p.cb;
      const a=[1,x*(cp+cb)], c=[1,z*(cp+cb)], b=[0,-cb*Math.sqrt(x*z)];
      const det=sub(mul(a,c),mul(b,b));
      const A=div(c,det), B=div(scale(b,-1),det), C=div(a,det);
      const E=div([1,0],[1,2*y*cp]), zero=[0,0];
      shunt=[[A,zero,B],[zero,E,zero],[B,zero,C]];
      U=[[scale(A,sx),scale(B,-sz)],[scale(E,-sy),scale(E,sy)],[scale(B,sx),scale(C,-sz)]];
      left=add(z1,add(scale(A,x),scale(E,y)));
      right=add(z2,add(scale(C,z),scale(E,y)));
      off=sub(zm,add(scale(E,y),scale(B,Math.sqrt(x*z))));
    }
    const d=sub(mul(left,right),mul(off,off));
    const s=new Float64Array(18);
    for (let j=0;j<3;j++) {
      const [u,v]=U[j];
      const lu=div(sub(mul(u,right),mul(v,off)),d);
      const lv=div(sub(mul(v,left),mul(u,off)),d);
      for (let k=j;k<3;k++) {
        const [r,i]=sub(shunt[j][k],add(mul(lu,U[k][0]),mul(lv,U[k][1])));
        s[6*j+2*k]=s[6*k+2*j]=2*r-(j===k);
        s[6*j+2*k+1]=s[6*k+2*j+1]=2*i;
      }
    }
    return s;
  }

  const caps=['cin','ctap','cout','c12','c23','c13'];
  // Keep the editor's sum/split coordinates unless a branch is fixed. Then
  // use physical branch values with the feasible interval of its partner.
  // Locked columns never participate in the Jacobian or the LM step.
  function domain({independent=false,locks={}}) {
    const names=['l1','l2','k','r1','r2','hf','pole',...(independent?caps:['cp','cb'])];
    const limits=[[1,5000],[1,99],[-.99,.99],[0,500],[0,100],[0,500],[.01,1000],
      ...names.slice(7).map(()=>[0,5000])];
    if (!locks || typeof locks!=='object' || Array.isArray(locks) ||
        Object.entries(locks).some(([k,v])=>!names.includes(k) || !Number.isFinite(v))) {
      throw Error('请检查锁定参数名称和数值。');
    }
    const L=locks.l1!=null || locks.l2!=null;
    const R=locks.r1!=null || locks.r2!=null;
    const zeroR=locks.r1===0 && locks.r2===0;
    const fixed=names.map(key=>locks[key]);
    if (L) {
      // 1 ≤ L₁+L₂ ≤ 5000 and 1/99 ≤ L₁/L₂ ≤ 99.
      const allowed=v=>v==null ? [.01,4950] : [Math.max(1-v,v/99),Math.min(5000-v,99*v)];
      limits[0]=allowed(locks.l2);
      limits[1]=allowed(locks.l1);
    }
    if (zeroR) {
      fixed[4]=undefined; // Rₕ still has a partition when Rdc = 0.
    } else if (R) {
      limits[3]=[0,500-(locks.r2??0)];
      limits[4]=[0,500-(locks.r1??0)];
    }
    const free=[];
    limits.forEach(([lo,hi],i)=>{
      if (fixed[i]!=null) {
        // A paired bound may be off by one rounding step (1 − 0.99).
        const tol=(i<2 && locks.l1!=null && locks.l2!=null ||
                   (i===3 || i===4) && locks.r1!=null && locks.r2!=null) ? 1e-12 : 0;
        if ((lo>=0 && fixed[i]<0) || fixed[i]<lo-tol || fixed[i]>hi+tol) {
          throw Error('锁定的参数组合超出模型范围。');
        }
      } else if (lo<hi) free.push(i);
    });
    function clamp(v,i) { return fixed[i] ?? bounded(v,...limits[i]); }
    function seed(x) {
      if (L) [x[0],x[1]]=[x[0]*x[1]/100,x[0]*(1-x[1]/100)];
      if (R && !zeroR) [x[3],x[4]]=[x[3]*x[4]/100,x[3]*(1-x[4]/100)];
      return x.map(clamp);
    }
    function unpack(x) {
      let [l,split,k,r,rsplit,hf,pole]=x;
      if (L) {
        l=bounded(x[0]+x[1],1,5000);
        split=bounded(100*x[0]/l,1,99);
      }
      if (R && !zeroR) {
        r=bounded(x[3]+x[4],0,500);
        rsplit=r ? bounded(100*x[3]/r,0,100) : split;
      }
      const p={l,split,k,r,rsplit,hf,pole,linked:false};
      if (independent) p.independent=true;
      for(let i=7;i<names.length;i++) p[names[i]]=x[i];
      return p;
    }
    return {free,limits,clamp,seed,unpack,independent,locks};
  }

  function initial(rows,z0,fraction,model) {
    // The sum of the three port currents sees only the shunts to ground:
    // sum I = jω Cp (Vin + 2 Vmid + Vout) / 4.
    const ports=rows.map(row=>terminals(row,z0));
    let numerator=0, denominator=0;
    for (const {f,v,total} of ports) {
      total.forEach((current,k)=>{
        const [r,i]=scale(add(add(v[0][k],v[2][k]),scale(v[1][k],2)),wC(f)/4);
        numerator+=dot(current,[-i,r]);
        denominator+=r*r+i*i;
      });
    }
    const cp=denominator>0 ? numerator/denominator : 0;
    const hi=rows.at(-1).f, low=rows.find(row=>row.f>0).f;
    const seeds=ports.filter(row=>row.f>=Math.min(1,hi/8) && row.f>0).slice(0,5)
      .map(row=>({f:row.f,z:differential(row)})).filter(a=>a.z);
    if (!seeds.length) throw Error('无法求取绕组差分阻抗，请核对端口顺序和网络连接。');
    const dc=differential(ports[0]) || seeds[0].z;
    const r1=Math.max(0,dc[0][0]), r2=Math.max(0,dc[3][0]);
    const r=r1+r2, h=r>1e-5?r1/r:.5;
    const estimate = index=>median(seeds.map(({f,z})=>z[index][1]/wL(f)));
    const l1=estimate(0), l2=estimate(3), m=(estimate(1)+estimate(2))/2;
    // The dispersive loss contributes extra low-frequency inductance.
    const pole=bounded(Math.max(low,hi*.18),.1,25);
    const extra=Math.max(0,(l1+l2)*fraction);
    const a=Math.max(1,l1-extra*h), b=Math.max(1,l2-extra*(1-h));
    const base=[a+b,100*a/(a+b),m/Math.sqrt(a*b),r,100*h,extra*wL(pole),pole];
    if (!model.independent) return model.seed([...base,cp,5]);
    const ground=capacitances(ports,null,[cp/4,cp/2,cp/4]);
    const x=model.seed([...base,...ground,0,0,5]);
    const bridge=capacitances(ports,model.unpack(x),[0,0,5]);
    return model.seed([...base,...ground,...bridge]);
  }

  // Real least squares with complex observations. First use total terminal
  // current to isolate the three shunts. Then subtract winding and shunt
  // currents at IN and OUT to estimate the three bridge capacitors.
  function capacitances(ports,p,fallback) {
    const A=Array.from({length:3},()=>[0,0,0]), b=[0,0,0], zero=[0,0];
    function observe(x,y) {
      for (let j=0;j<3;j++) {
        b[j]+=dot(x[j],y);
        for(let k=0;k<3;k++) A[j][k]+=dot(x[j],x[k]);
      }
    }
    for (const {f,v,i,total} of ports) {
      if (!f) continue;
      const jwc=([a,b])=>[-wC(f)*b,wC(f)*a];
      if (!p) {
        total.forEach((curr,k)=>observe(v.map(row=>jwc(row[k])),curr));
        continue;
      }
      const [z1,z2,m]=windings(p,f), d=sub(mul(z1,z2),mul(m,m));
      for(let k=0;k<3;k++) {
        const u=sub(v[0][k],v[1][k]), t=sub(v[1][k],v[2][k]), w=jwc(add(u,t));
        const i1=div(sub(mul(z2,u),mul(m,t)),d), i2=div(sub(mul(z1,t),mul(m,u)),d);
        observe([jwc(u),zero,w],sub(sub(i[0][k],scale(jwc(v[0][k]),p.cin)),i1));
        observe([zero,jwc(t),w],sub(sub(scale(jwc(v[2][k]),p.cout),i[2][k]),i2));
      }
    }
    const result=solve(A,b);
    return result?.every(Number.isFinite) ? result : fallback;
  }

  function solve(A,b) {
    const n=b.length;
    for (let j=0;j<n;j++) {
      let k=j;
      for(let i=j+1;i<n;i++) if (Math.abs(A[i][j])>Math.abs(A[k][j])) k=i;
      [A[k],A[j]]=[A[j],A[k]];
      [b[k],b[j]]=[b[j],b[k]];
      if (!(Math.abs(A[j][j])>1e-15)) return null;
      for(let i=j+1;i<n;i++) {
        const t=A[i][j]/A[j][j];
        for(let l=j;l<n;l++) A[i][l]-=t*A[j][l];
        b[i]-=t*b[j];
      }
    }
    for(let i=n-1;i>=0;i--) {
      for(let j=i+1;j<n;j++) b[i]-=A[i][j]*b[j];
      b[i]/=A[i][i];
    }
    return b;
  }

  function inner(a,b) {
    let v=0;
    for(let i=0;i<a.length;i++) v+=a[i]*b[i];
    return v;
  }

  // Bounded Levenberg–Marquardt on real and imaginary residuals of all 9
  // entries. LM regularization also accommodates an unobservable loss pole.
  function fit(rows,z0,seed,{free,clamp,unpack,limits,independent,locks}) {
    const constrained=independent || Object.keys(locks).length>0;
    function residual(x) {
      const p=unpack(x), r=new Float64Array(rows.length*18);
      let index=0;
      for (const {f,s} of rows) {
        const model=scattering(p,f,z0);
        for(let i=0;i<18;i++) r[index++]=model[i]-s[i];
      }
      return r;
    }
    let x=seed, r=residual(x), cost=inner(r,r), damping=.01;
    for(let step=0;free.length && step<55 && cost>1e-19;step++) {
      const J=free.map(j=>{
        const v=x[j];
        const y=x.slice(), h=Math.max(1,Math.abs(v))*1e-6;
        y[j]+=h;
        const col=residual(y);
        for(let n=0;n<col.length;n++) col[n]=(col[n]-r[n])/h;
        return col;
      });
      const scales=J.map(col=>Math.max(Math.sqrt(inner(col,col)),1e-9));
      const A=J.map((a,j)=>J.map((b,k)=>inner(a,b)/scales[j]/scales[k]));
      const b=J.map((a,j)=>-inner(a,r)/scales[j]);
      // Hold a parameter against its bound while the gradient points out.
      // Otherwise a negative trial capacitance gets clipped after the solve
      // while the correlated winding parameters keep compensating for it.
      if (constrained) free.forEach((i,j)=>{
        const [lo,hi]=limits[i];
        if ((x[i]===lo && b[j]<0) || (x[i]===hi && b[j]>0)) {
          A[j].fill(0);
          for(const row of A) row[j]=0;
          A[j][j]=1;
          b[j]=0;
        }
      });
      let accepted=false;
      for(let retry=0;retry<9;retry++) {
        const matrix=A.map((row,j)=>row.map((v,k)=>v+(j===k?damping:0)));
        const dx=solve(matrix,b.slice());
        if (!dx) break;
        const y=x.slice();
        free.forEach((i,j)=>{y[i]=clamp(x[i]+dx[j]/scales[j],i);});
        const next=residual(y), score=inner(next,next);
        if(score<cost) {
          if(cost-score<1e-11*cost) return {x:y,cost:score};
          x=y; r=next; cost=score;
          damping=Math.max(1e-9,damping/3);
          accepted=true;
          break;
        }
        damping*=8;
      }
      if (!accepted) break;
    }
    return {x,cost};
  }

  function residual({rows,z0},params) {
    let total=0,maxError=0,worstFrequency=0;
    for (const {f,s} of rows) {
      const model=scattering(params,f,z0);
      for(let j=0;j<18;j+=2) {
        const error=(model[j]-s[j])**2+(model[j+1]-s[j+1])**2;
        total+=error;
        if (error>maxError) {
          maxError=error;
          worstFrequency=f;
        }
      }
    }
    return {rms:Math.sqrt(total/(rows.length*9)),maxError:Math.sqrt(maxError),worstFrequency};
  }

  function extract(data,current,options={}) {
    const {rows,z0}=data;
    if (z0.length!==3 || !z0.every(v=>Number.isFinite(v) && v>0) ||
        rows.some(({f,s},j)=>!Number.isFinite(f) || f<0 || (j && f<=rows[j-1].f) ||
          s.length!==18 || !s.every(Number.isFinite))) {
      throw Error('请先确认 IN、MID、OUT 三个端口及扫频数据。');
    }
    const positive=rows.filter(row=>row.f>0);
    if (positive.length<2) throw Error('参数拟合至少需要两个不同的正频率点。');
    const lo=positive[0].f, hi=positive.at(-1).f;
    if (hi/lo<1.05) throw Error('频率跨度不足，无法可靠区分电感、损耗和寄生。');
    const samples=rows.length<=96?rows:Array.from({length:96},(_,i)=>rows[Math.round(i*(rows.length-1)/95)]);
    function optimize(model) {
      if (!model.free.length) {
        const x=model.seed(Array(model.limits.length).fill(0));
        return {...fit(samples,z0,x,model),model};
      }
      const attempt=fraction=>fit(samples,z0,initial(samples,z0,fraction,model),model);
      let result=attempt(.25);
      if (result.cost>1e-14) {
        const second=attempt(0);
        if (second.cost<result.cost) result=second;
      }
      return {...result,model};
    }
    let best=optimize(domain(options));
    const {locks}=best.model;
    // At Rdc = 0 the loss partition can be arbitrary. A single zero branch
    // lock otherwise forces it to 0 or 100% even as the other R tends to 0.
    if (best.cost>1e-14 && ((locks.r1===0 && locks.r2==null) || (locks.r2===0 && locks.r1==null))) {
      const zero=optimize(domain({...options,locks:{...locks,r1:0,r2:0}}));
      if (zero.cost<best.cost) best=zero;
    }
    const {model}=best, {free,limits}=model;
    const values=best.x.slice();
    free.forEach(i=>{values[i]=model.clamp(Math.abs(values[i])<1e-10?0:+values[i].toPrecision(11),i);});
    const params=model.unpack(values);
    const warnings=[];
    if (params.hf<1e-5) {
      params.hf=locks.hf ?? 0;
      params.pole=locks.pole ?? current?.pole ?? 20;
      warnings.push('高频附加损耗接近零，转折频率无法确定。');
      if(!params.r) params.rsplit=params.split;
    } else if (lo>params.pole/2 || hi<params.pole*2) {
      warnings.push('扫频未充分覆盖转折频率，直流与高频损耗可能无法分离。');
    }
    if (params.r===0 && params.hf>0) {
      warnings.push('直流电阻为零，高频损耗按拟合比例 '+params.rsplit.toFixed(2)+'% / '+(100-params.rsplit).toFixed(2)+'% 分配。');
    }
    if (positive.length<10 || hi/lo<5) warnings.push('频点少或频带偏窄，拟合参数可能不唯一。');
    if (free.some(i=>values[i]===limits[i][1] || (values[i]===limits[i][0] && limits[i][0]!==0))) {
      warnings.push('部分参数达到模型边界，请核对端口映射和频率范围。');
    }
    const {rms,maxError,worstFrequency}=residual(data,params);
    const locked=Object.keys(locks).length>0;
    if (!Number.isFinite(rms) || (rms>.2 && !locked)) throw Error('三端口模型拟合失败，请检查 IN、MID、OUT 顺序及文件是否包含外部负载。');
    if (rms>.02 || maxError>.1) warnings.push(locked?
      '模型与文件存在明显偏差，请检查锁定值、端口顺序和外部负载。':
      '模型与文件存在明显偏差，请检查端口顺序、外部负载和寄生分布。');
    const original=current?residual(data,current):null;
    if (original && rms>original.rms*1.01+1e-6) warnings.push('当前模型误差更小，建议保留原参数或调整拟合频段。');
    return {params,rms,maxError,worstFrequency,original,count:rows.length,warnings};
  }

  const api={extract,estimateR1,scattering};
  if (typeof module==='object') module.exports=api;
  else root.Extraction=api;
})(globalThis);
