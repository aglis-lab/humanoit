import {step} from '../../precision/solve/step.js'

const norm=v=>v.reduce((sum,n)=>sum+n*n,0)
const clip=(x,p)=>Math.max(p.lo,Math.min(p.hi,x))

// Penalize total departure from neutral when controls provide base offsets
// and per-parameter weights, preventing correlated anatomy sliders from
// exploding to opposing +/-100 extremes across multiple passes.
function priorCost(x,penalty,base,weights){
  let sum=0
  for(let i=0;i<x.length;i++){
    const v=x[i]+(base?.[i]??0)
    const w=weights?.[i]??1
    sum+=w*v*v
  }
  return penalty*sum
}

// Numerical derivatives go through the actual posed editor rig. Reusing
// columns between iterations is cheap for nearly linear face deformations.
// Re-probe the pose after large moves, where the axes themselves rotate.
export async function solve(controls,evaluate,progress){
  const {params,change,valid,probe,penalty,quantum,iterations,base,weights}=controls
  let x=new Float64Array(controls.initial??params.length)
  let state=change(x),current=evaluate(state).residual
  const start=norm(current)
  if(!Number.isFinite(start))throw Error('Invalid projected landmarks.')
  let cost=start+priorCost(x,penalty,base,weights),cols
  const refresh=controls.refresh??(probe===2?3:Infinity)
  for(let iteration=0;iteration<iterations&&params.length&&cost>.0001;iteration++){
    if(!cols||iteration%refresh===0){
      cols=[]
      for(const [i,param] of params.entries()){
        await progress(iteration,i,params.length)
        const y=x.slice()
        y[i]=clip(y[i]+(param.hi-y[i]>=probe?probe:-probe),param)
        const d=y[i]-x[i]
        if(!d){cols.push(current.map(()=>0));continue}
        const f=evaluate(change(y)).residual
        cols.push(f.map((r,k)=>(r-current[k])/d))
      }
    }
    // Include weighted absolute-prior rows in the Gauss-Newton system when
    // base offsets or custom weights are supplied.
    let solveCols=cols,solveRhs=current.map(v=>-v),solvePenalty=penalty
    if(base||weights){
      const m=current.length,n=params.length
      solveRhs=new Float64Array(m+n)
      for(let k=0;k<m;k++)solveRhs[k]=-current[k]
      solveCols=cols.map((col,i)=>{
        const ext=new Float64Array(m+n)
        ext.set(col,0)
        const sw=Math.sqrt(penalty*(weights?.[i]??1))
        ext[m+i]=sw
        solveRhs[m+i]=-sw*(x[i]+(base?.[i]??0))
        return ext
      })
      solvePenalty=1e-6
    }
    const delta=step(solveCols,solveRhs,x,params,solvePenalty)
    let accepted=false
    for(const scale of [1,.5,.25,.125,.0625]){
      const y=x.map((v,i)=>clip(Math.round((v+scale*delta[i])/quantum)*quantum,params[i]))
      if(y.every((v,i)=>v===x[i]))continue
      const next=change(y),{model,residual}=evaluate(next)
      const loss=norm(residual)+priorCost(y,penalty,base,weights)
      if(!(loss<cost-.00001)||valid&&!valid(next,model))continue
      state=next;current=residual;x=y;cost=loss
      controls.observe?.(state,model,x,norm(current))
      accepted=true
      break
    }
    if(!accepted)break
    await progress(iteration+1,0,0)
  }
  return {state,changed:x.filter(Boolean).length,start,end:norm(current),count:current.length}
}
