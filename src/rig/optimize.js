import * as T from 'three'
import {MeshoptSimplifier} from 'meshoptimizer'

export const simplifierReady=()=>MeshoptSimplifier.ready

// Interleaved data cannot be remapped in place. A clone de-interleaves it
// with the original array type and normalization.
const plain=attr=>attr.isInterleavedBufferAttribute?attr.clone():attr

function remapAttribute(attr,remap,unique){
  attr=plain(attr)
  const itemSize=attr.itemSize
  const src=attr.array
  const dst=new src.constructor(unique*itemSize)
  for(let old=0;old<remap.length;old++){
    const next=remap[old]
    if(next>=unique)continue
    const from=old*itemSize,to=next*itemSize
    for(let k=0;k<itemSize;k++)dst[to+k]=src[from+k]
  }
  const next=new T.BufferAttribute(dst,itemSize,attr.normalized)
  next.name=attr.name
  return next
}

// Three floats per vertex, as the simplifier expects.
export function floatVectors(attr){
  attr=plain(attr)
  if(attr.array instanceof Float32Array&&attr.itemSize===3&&!attr.normalized)return attr.array
  const out=new Float32Array(attr.count*3)
  for(let i=0;i<attr.count;i++){out[3*i]=attr.getX(i);out[3*i+1]=attr.getY(i);out[3*i+2]=attr.getZ(i)}
  return out
}
export const floatPositions=geometry=>floatVectors(geometry.getAttribute('position'))
export const indexArray=geometry=>{
  const index=geometry.getIndex()
  return index.array instanceof Uint32Array?index.array:Uint32Array.from(index.array)
}
export const geometryGroups=geometry=>geometry.groups.length?
  geometry.groups.map(({start,count,materialIndex=0})=>({start,count,materialIndex})):
  [{start:0,count:geometry.getIndex()?.count??0,materialIndex:0}]

// Vertices referenced by more than one material group. Locking them keeps
// both sides of a material boundary on the same edges, so no cracks open.
export function sharedGroupVertices(indices,groups,vertexCount){
  const owner=new Int32Array(vertexCount).fill(-1),shared=new Uint8Array(vertexCount)
  groups.forEach(({start,count},g)=>{
    for(let k=start;k<start+count;k++){
      const v=indices[k]
      if(owner[v]<0)owner[v]=g
      else if(owner[v]!==g)shared[v]=1
    }
  })
  return shared
}

// Reduce one index list toward a triangle count. Other triangles of the
// same mesh stay untouched when their vertices are locked by the caller.
// Topology, borders and locks can stop the reduction above the target;
// the second, permissive pass may also collapse across attribute seams.
export function reduceIndices(indices,positions,{target,attributes=null,stride=0,weights=[],lock=null,
  error=1,prune=false,permissive=false}={}){
  const count=Math.max(0,Math.floor(target))*3
  if(count>=indices.length)return indices
  const attrs=attributes??new Float32Array(0)
  const run=extra=>{
    const flags=[...(prune?['Prune']:[]),...extra]
    const [out]=MeshoptSimplifier.simplifyWithAttributes(indices,positions,3,attrs,attributes?stride:0,
      attributes?weights:[],lock,count,error,flags)
    return out
  }
  let out=run([])
  if(permissive&&out.length>count*1.03)out=run(['Permissive'])
  return out.length<indices.length?out:indices
}

// Rebuild a geometry around a new index buffer, dropping unreferenced
// vertices from every attribute and morph target.
export function compactGeometry(geometry,indices,groups=null){
  const list=Uint32Array.from(indices)
  const [remap,unique]=MeshoptSimplifier.compactMesh(list)
  for(const [name,attr] of Object.entries(geometry.attributes))
    geometry.setAttribute(name,remapAttribute(attr,remap,unique))
  for(const [name,targets] of Object.entries(geometry.morphAttributes))
    geometry.morphAttributes[name]=targets.map(attr=>remapAttribute(attr,remap,unique))
  geometry.setIndex(new T.BufferAttribute(unique<=65535?Uint16Array.from(list):list,1))
  geometry.clearGroups()
  if(groups?.length>1){
    for(const g of groups)if(g.count)geometry.addGroup(g.start,g.count,g.materialIndex)
  }else if(groups?.length===1)geometry.addGroup(0,list.length,groups[0].materialIndex)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return {vertices:unique,triangles:list.length/3}
}

// Simplify an indexed mesh for real-time game budgets while preserving
// skinning weights, UVs, normals, morph targets and border seams.
export async function simplifyGeometry(geometry,{ratio=0.5,error=0.01,lockBorder=true}={}){
  if(!(ratio>0&&ratio<=1)||!(error>=0&&Number.isFinite(error)))
    throw Error('Choose a simplification ratio in (0, 1] and a finite error bound.')
  const index=geometry.getIndex(),position=geometry.getAttribute('position')
  if(!index||!position||index.count<9||geometry.groups.length>1){
    const triangles=index?index.count/3:0
    return {simplified:false,trianglesBefore:triangles,trianglesAfter:triangles,
      verticesBefore:position?.count||0,verticesAfter:position?.count||0,error:0}
  }
  await MeshoptSimplifier.ready
  const trianglesBefore=index.count/3,verticesBefore=position.count
  const target=Math.max(3,Math.floor((index.count*ratio)/3)*3)
  const indices=indexArray(geometry)
  const positions=floatPositions(geometry)
  const flags=lockBorder?['LockBorder']:[]
  const [simplified,resultError]=MeshoptSimplifier.simplify(indices,positions,3,target,error,flags)
  if(simplified.length<3||simplified.length>=index.count){
    return {simplified:false,trianglesBefore,trianglesAfter:trianglesBefore,
      verticesBefore,verticesAfter:verticesBefore,error:resultError}
  }
  const groups=geometry.groups.length===1?[{start:0,count:simplified.length,materialIndex:geometry.groups[0].materialIndex}]:null
  const {vertices,triangles}=compactGeometry(geometry,simplified,groups)
  return {simplified:true,trianglesBefore,trianglesAfter:triangles,
    verticesBefore,verticesAfter:vertices,error:resultError}
}

export async function optimizeGameScene(out,options={}){
  const seen=new Set()
  const stats={meshes:0,trianglesBefore:0,trianglesAfter:0,verticesBefore:0,verticesAfter:0}
  const geometries=[]
  out.traverse(obj=>{
    if(!obj.isMesh||!obj.geometry||seen.has(obj.geometry))return
    seen.add(obj.geometry)
    geometries.push(obj.geometry)
  })
  for(const geometry of geometries){
    const result=await simplifyGeometry(geometry,options)
    if(result.simplified)stats.meshes++
    stats.trianglesBefore+=result.trianglesBefore
    stats.trianglesAfter+=result.trianglesAfter
    stats.verticesBefore+=result.verticesBefore
    stats.verticesAfter+=result.verticesAfter
  }
  if(out.userData?.ultrahuman)out.userData.ultrahuman.lod={
    ratio:options.ratio??0.5,trianglesBefore:stats.trianglesBefore,trianglesAfter:stats.trianglesAfter
  }
  return stats
}
