import * as T from 'three'
import {simplifierReady,reduceIndices,compactGeometry,floatPositions,floatVectors,indexArray,geometryGroups,sharedGroupVertices} from './optimize.js'
import {occluderGeometry,visibleSkin} from './hidden-skin.js'
import {resolveBudget} from './budget-tiers.js'
import {reseatDecals} from './decal-seat.js'
export {triangleBudgets,budgetLimits,resolveBudget} from './budget-tiers.js'

// Shares of the budget by role, renormalized over the roles present.
// An illustrated head is its own face role. Its line work is a decal,
// drawn at the density of the budget and never simplified here.
const shares={body:.56,garment:.22,hair:.13,face:.2,eyes:.025,lashes:.02,mouth:.02,nails:.01,overlay:.01,brows:.01,other:.03,decal:0}
// Smallest useful mesh, per role, in triangles.
const floors={body:300,garment:24,hair:60,face:60,eyes:48,lashes:24,mouth:24,nails:2,overlay:8,brows:24,other:12,decal:Infinity}
// Face and hands carry likeness and gesture, so they keep more density.
const regionShares=[.42,.12,.46]
const FACE=0,HANDS=1,REST=2

export function partRole(mesh){
  if(mesh.userData?.ultrahumanGarment)return 'garment'
  const anime=mesh.userData?.ultrahumanAnime
  if(anime)return anime==='decal'?'decal':'face'
  const name=mesh.name||''
  if(name==='Fitted body')return 'body'
  if(/brow/i.test(name))return 'brows'
  if(/hair/i.test(name))return 'hair'
  if(/lash/i.test(name))return 'lashes'
  if(/eye shell|tear film|occlusion|lacrimal/i.test(name))return 'overlay'
  if(/\beyes?\b|cornea|iris/i.test(name))return 'eyes'
  if(/teeth|tongue|gum|dent|mouth/i.test(name))return 'mouth'
  if(/\bnails?\b/i.test(name))return 'nails'
  return 'other'
}

// Distribute `total` over items {cap, weight, floor}. Capped items return
// their surplus to the others in proportion to weight.
export function waterfill(items,total){
  const alloc=items.map(it=>Math.min(it.cap,it.floor))
  let remaining=total-alloc.reduce((a,b)=>a+b,0)
  let open=items.map((_,i)=>i).filter(i=>alloc[i]<items[i].cap)
  while(remaining>.5&&open.length){
    let weight=open.reduce((sum,i)=>sum+items[i].weight,0)
    const even=!(weight>0)
    if(even)weight=open.length
    let spent=0
    const next=[]
    for(const i of open){
      const give=remaining*(even?1:items[i].weight)/weight
      const room=items[i].cap-alloc[i]
      const take=Math.min(give,room)
      alloc[i]+=take
      spent+=take
      if(take<room-1e-6)next.push(i)
    }
    remaining-=spent
    if(next.length===open.length)break
    open=next
  }
  return alloc.map(Math.floor)
}

const faceBone=/head$|^FACIAL_/i
const handBone=/hand|thumb|index|middle|ring|pinky|little|metacarpal/i

// Region of each vertex from its skin: 0 face, 1 hands, 2 everything else.
export function skinRegions(geometry,bones){
  const count=geometry.attributes.position.count
  const {skinIndex,skinWeight}=geometry.attributes
  if(!skinIndex||!skinWeight||!bones?.length)return new Uint8Array(count).fill(REST)
  return jointRegions(bones.map(b=>b.name),count,skinIndex.itemSize,
    (i,j)=>skinIndex.getComponent(i,j),(i,j)=>skinWeight.getComponent(i,j))
}
// The same regions from packed influences, such as the live body's
// skinIndices and skinWeights with four influences per vertex.
export function jointRegions(names,count,size,joint,weight){
  const regions=new Uint8Array(count).fill(REST)
  const kind=names.map(n=>faceBone.test(n)?FACE:handBone.test(n)?HANDS:REST)
  for(let i=0;i<count;i++){
    let face=0,hands=0
    for(let j=0;j<size;j++){
      const w=weight(i,j),k=kind[joint(i,j)]
      if(k===FACE)face+=w
      else if(k===HANDS)hands+=w
    }
    regions[i]=face>=.5?FACE:hands>=.5?HANDS:REST
  }
  return regions
}

// Normals, UVs and expression motion steer the order of collapses. Lips,
// lids and brows move most in the expression shapes and keep their rings.
export function steering(geometry,positions){
  const count=positions.length/3,stride=6,attrs=new Float32Array(count*stride)
  const normal=geometry.attributes.normal,uv=geometry.attributes.uv
  for(let i=0;i<count;i++){
    if(normal){attrs[i*stride]=normal.getX(i);attrs[i*stride+1]=normal.getY(i);attrs[i*stride+2]=normal.getZ(i)}
    if(uv){attrs[i*stride+3]=uv.getX(i);attrs[i*stride+4]=uv.getY(i)}
  }
  const morphs=geometry.morphAttributes.position??[]
  let peak=0
  if(morphs.length){
    const motion=new Float32Array(count)
    for(const target of morphs)for(let i=0;i<count;i++){
      let dx=target.getX(i),dy=target.getY(i),dz=target.getZ(i)
      if(!geometry.morphTargetsRelative){dx-=positions[3*i];dy-=positions[3*i+1];dz-=positions[3*i+2]}
      const d=Math.hypot(dx,dy,dz)
      if(d>motion[i])motion[i]=d
    }
    for(let i=0;i<count;i++)peak=Math.max(peak,motion[i])
    if(peak>0)for(let i=0;i<count;i++)attrs[i*stride+5]=motion[i]/peak
  }
  const weights=[.25,.25,.25,normal&&uv?.5:0,uv?.5:0,peak>0?1:0]
  return {attributes:attrs,stride,weights}
}

function triangleCount(indices){return indices.length/3}

// Reduce a master copy to `target` triangles. Always start from the
// master, so repeated attempts never compound their errors.
// Seams to other parts, such as the cut where an illustrated head meets
// the body, are locked on both sides. fixed is null or a mask per vertex.
const withFixed=(lock,fixed)=>{
  if(!fixed)return lock
  if(!lock)return fixed
  for(let i=0;i<lock.length;i++)lock[i]|=fixed[i]
  return lock
}
export function reducePart(part,target){
  const {master,positions,steer,role,fixed}=part
  const options={...steer,prune:role==='hair'||role==='lashes',permissive:role==='body'||role==='garment'}
  if(target>=triangleCount(master.indices))return {indices:master.indices,groups:master.groups}
  if(master.groups.length>1){
    const lock=withFixed(sharedGroupVertices(master.indices,master.groups,positions.length/3),fixed)
    const total=triangleCount(master.indices),lists=[],groups=[]
    let start=0
    for(const g of master.groups){
      const own=master.indices.subarray(g.start,g.start+g.count)
      const share=Math.max(1,Math.round(target*(g.count/3)/total))
      const out=g.count?reduceIndices(own,positions,{...options,target:share,lock}):own
      lists.push(out)
      groups.push({start,count:out.length,materialIndex:g.materialIndex})
      start+=out.length
    }
    const indices=new Uint32Array(start)
    let at=0
    for(const list of lists){indices.set(list,at);at+=list.length}
    return {indices,groups}
  }
  if(!part.regions)return {indices:reduceIndices(master.indices,positions,{...options,lock:fixed?.slice()??null,target}),groups:master.groups}
  // Body: reduce the rest of the figure, then hands, then the face, each
  // with the other regions locked. The face is reduced last and least.
  const {regions}=part,tris=regionTriangles(master.indices,regions)
  const alloc=waterfill(tris.map((cap,r)=>({cap,weight:regionShares[r],floor:Math.min(cap,r===FACE?120:r===HANDS?40:60)})),target)
  let indices=master.indices
  for(const r of [REST,HANDS,FACE]){
    const now=regionTriangles(indices,regions)
    const cut=now[r]-alloc[r]
    if(cut<=0)continue
    const lock=new Uint8Array(regions.length)
    for(let i=0;i<regions.length;i++)lock[i]=regions[i]!==r||fixed?.[i]?1:0
    indices=reduceIndices(indices,positions,{...options,lock,target:triangleCount(indices)-cut})
  }
  // Locked borders between regions can hold back the passes above.
  if(triangleCount(indices)>target*1.02)indices=reduceIndices(indices,positions,{...options,lock:fixed?.slice()??null,target})
  return {indices,groups:master.groups}
}

// A triangle belongs to the most important region among its vertices.
function regionTriangles(indices,regions){
  const out=[0,0,0]
  for(let k=0;k<indices.length;k+=3)out[Math.min(regions[indices[k]],regions[indices[k+1]],regions[indices[k+2]])]++
  return out
}

function occluders(garments,body){
  const toBody=new T.Matrix4().copy(body.matrixWorld).invert()
  return occluderGeometry(garments.map(mesh=>{
    const g=mesh.geometry,m=new T.Matrix4().multiplyMatrices(toBody,mesh.matrixWorld)
    const positions=floatPositions(g).slice()
    const v=new T.Vector3()
    for(let i=0;i<positions.length;i+=3){
      v.fromArray(positions,i).applyMatrix4(m).toArray(positions,i)
    }
    const color=g.attributes.color
    let alpha=null
    if(color?.itemSize===4&&[].concat(mesh.material).some(mat=>mat?.vertexColors)){
      alpha=new Float32Array(color.count)
      for(let i=0;i<color.count;i++)alpha[i]=color.getW(i)
    }
    return {positions,indices:indexArray(g),groups:geometryGroups(g),materials:[].concat(mesh.material),alpha}
  }))
}

// Reduce parts {role, uses, master, positions, steer, regions, fixed}
// toward `target` triangles in all. Each result indexes the part's own
// vertices, so a caller can draw it without rebuilding the geometry.
export function fitParts(parts,target){
  const roleTotals={}
  for(const p of parts)roleTotals[p.role]=(roleTotals[p.role]??0)+triangleCount(p.master.indices)*p.uses
  const items=parts.map(p=>{
    const cap=triangleCount(p.master.indices)*p.uses
    return {cap,floor:Math.min(cap,floors[p.role]*p.uses),weight:shares[p.role]*cap/(roleTotals[p.role]||1)}
  })
  let alloc=waterfill(items,target),results=[],total=0
  for(let pass=0;pass<6;pass++){
    results=parts.map((p,i)=>reducePart(p,Math.floor(alloc[i]/p.uses)))
    const sizes=results.map((r,i)=>triangleCount(r.indices)*parts[i].uses)
    total=sizes.reduce((a,b)=>a+b,0)
    if(total<=target)break
    // Shrink the parts that met their share to cover the ones that could not.
    const elastic=sizes.map((s,i)=>s<=alloc[i]*1.02&&s>items[i].floor)
    const flexible=sizes.reduce((sum,s,i)=>sum+(elastic[i]?s:0),0)
    if(!flexible)break
    const factor=Math.max(.05,(flexible-(total-target))/flexible)
    alloc=alloc.map((a,i)=>elastic[i]?Math.max(items[i].floor,Math.floor(sizes[i]*factor)):sizes[i])
  }
  return {results,total}
}

// Fit the export scene into a triangle range. Only the temporary export
// scene changes. Returns the report also stored in userData.ultrahuman.lod.
export async function fitTriangleBudget(out,choice,{hiddenSkin=true,progress}={}){
  const budget=resolveBudget(choice)
  if(!budget)return null
  await simplifierReady()
  out.updateMatrixWorld(true)
  const uses=new Map(),meshes=[]
  out.traverse(obj=>{
    if(!obj.isMesh||!obj.geometry?.attributes.position)return
    meshes.push(obj)
    uses.set(obj.geometry,(uses.get(obj.geometry)??0)+1)
  })
  const triangles=g=>(g.index?g.index.count:g.attributes.position.count)/3
  const trianglesBefore=meshes.reduce((sum,m)=>sum+triangles(m.geometry),0)
  const removed=[],dropped=new Set()
  for(const mesh of meshes){
    const role=partRole(mesh)
    if(!budget.drop.includes(role))continue
    removed.push({name:mesh.name,role,triangles:triangles(mesh.geometry)})
    dropped.add(mesh)
    mesh.removeFromParent()
  }
  const kept=meshes.filter(m=>!dropped.has(m))
  for(const mesh of kept)if(!mesh.geometry.index){
    const n=mesh.geometry.attributes.position.count
    mesh.geometry.setIndex(Array.from({length:n},(_,i)=>i))
  }
  const garments=kept.filter(m=>partRole(m)==='garment')
  const parts=[],seen=new Set()
  let concealed=0
  for(const mesh of kept){
    const g=mesh.geometry
    if(seen.has(g))continue
    seen.add(g)
    const role=partRole(mesh),positions=floatPositions(g)
    const master={indices:indexArray(g).slice(),groups:geometryGroups(g)}
    let regions=null
    if(role==='body'){
      regions=skinRegions(g,mesh.skeleton?.bones)
      if(hiddenSkin&&garments.length&&master.groups.length===1){
        await progress?.('Removing skin under clothing…')
        const protect=Uint8Array.from(regions,r=>r!==REST?1:0)
        const normals=g.attributes.normal?floatVectors(g.attributes.normal):new Float32Array(positions.length)
        const result=visibleSkin({positions,normals,indices:master.indices,protect},occluders(garments,mesh))
        concealed=result.removed
        master.indices=result.indices
        master.groups=[{start:0,count:result.indices.length,materialIndex:master.groups[0].materialIndex}]
      }
    }
    const fixed=g.userData.ultrahumanLock?.length===positions.length/3?g.userData.ultrahumanLock:null
    parts.push({mesh,geometry:g,role,name:mesh.name||role,uses:uses.get(g),positions,master,regions,fixed,
      steer:steering(g,positions),before:triangles(g)})
  }
  const max=budget.max,target=Math.max(1,Math.floor(max*.985))
  await progress?.('Fitting '+max.toLocaleString('en')+' triangles…')
  const {results,total}=fitParts(parts,target)
  if(total>max){
    const report=parts.map((p,i)=>p.name+' '+(triangleCount(results[i].indices)*p.uses).toLocaleString('en'))
      .join(', ')
    throw Error('Could not fit '+max.toLocaleString('en')+' triangles. Parts after reduction: '+report+
      '. Choose a larger budget, a simpler outfit or the hair shell.')
  }
  const report=parts.map((p,i)=>{
    const after=triangleCount(results[i].indices)
    if(after!==p.before)compactGeometry(p.geometry,results[i].indices,p.geometry.groups.length?results[i].groups:null)
    return {name:p.name,role:p.role,before:p.before*p.uses,after:after*p.uses}
  })
  // Line work over a simplified illustrated face moves back onto it.
  if(parts.some((p,i)=>p.role==='face'&&triangleCount(results[i].indices)!==p.before))reseatDecals(out)
  const trianglesAfter=report.reduce((sum,p)=>sum+p.after,0)
  const lod={budget:budget.id,min:budget.min,max:budget.max,trianglesBefore,trianglesAfter,
    inRange:trianglesAfter>=budget.min&&trianglesAfter<=budget.max,hiddenSkin:concealed,parts:report,removed}
  if(out.userData?.ultrahuman)out.userData.ultrahuman.lod=lod
  return lod
}
