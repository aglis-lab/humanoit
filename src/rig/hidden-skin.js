import * as T from 'three'
import {MeshBVH} from 'three-mesh-bvh'

// A garment hides skin only where it is fully opaque. Sheer knits, lace,
// alpha-tested cards and transmissive layers keep the skin beneath them.
export function opaqueMaterial(material){
  return !!material&&!material.transparent&&!(material.alphaTest>0)&&!(material.opacity<1)&&
    !material.alphaMap&&!(material.transmission>0)
}

// Collect opaque garment triangles in one frame. Each entry is
// {positions, indices, groups, materials, alpha}: alpha is an optional
// per-vertex coverage, as written for sheer fabrics.
export function occluderGeometry(entries){
  const xyz=[],tri=[]
  let base=0
  for(const {positions,indices,groups,materials,alpha} of entries){
    for(const {start,count,materialIndex=0} of groups){
      if(!opaqueMaterial(materials[materialIndex]??materials[0]))continue
      for(let k=start;k<start+count;k+=3){
        const a=indices[k],b=indices[k+1],c=indices[k+2]
        if(alpha&&Math.min(alpha[a],alpha[b],alpha[c])<.98)continue
        tri.push(base+a,base+b,base+c)
      }
    }
    for(let i=0;i<positions.length;i++)xyz.push(positions[i])
    base+=positions.length/3
  }
  if(!tri.length)return null
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  geometry.setIndex(base>65535?new T.Uint32BufferAttribute(tri,1):new T.Uint16BufferAttribute(tri,1))
  return geometry
}

// Vertices that share a position share a decision. Without welding, UV
// seams would split the erosion band and leave slivers along the seam.
function weld(positions,tolerance=1e-5){
  const ids=new Uint32Array(positions.length/3),keys=new Map()
  for(let i=0;i<ids.length;i++){
    const key=Math.round(positions[3*i]/tolerance)+','+Math.round(positions[3*i+1]/tolerance)+','+Math.round(positions[3*i+2]/tolerance)
    let id=keys.get(key)
    if(id===undefined){id=keys.size;keys.set(key,id)}
    ids[i]=id
  }
  return {ids,count:keys.size}
}

// Return the body triangles that stay visible. A vertex is hidden when
// rays along its normal and four tilted directions all hit an opaque
// garment within `distance`. The hidden region then shrinks by `margin`
// rings so hems, cuffs and necklines keep a band of skin for motion.
export function visibleSkin({positions,normals,indices,protect=null},occluder,{distance=.06,tilt=.6,margin=2,gap=.0005,onProgress}={}){
  const triangles=indices.length/3
  if(!occluder)return {indices,removed:0}
  const bvh=new MeshBVH(occluder)
  const {ids,count}=weld(positions)
  const p=new Float32Array(count*3),n=new Float32Array(count*3),locked=new Uint8Array(count),seen=new Uint8Array(count)
  for(let i=0;i<ids.length;i++){
    const id=ids[i]
    if(!seen[id]){seen[id]=1;for(let d=0;d<3;d++)p[3*id+d]=positions[3*i+d]}
    for(let d=0;d<3;d++)n[3*id+d]+=normals[3*i+d]
    if(protect?.[i])locked[id]=1
  }
  const box=new T.Box3().setFromBufferAttribute(occluder.attributes.position).expandByScalar(distance)
  const hidden=new Uint8Array(count),ray=new T.Ray(),normal=new T.Vector3(),u=new T.Vector3(),v=new T.Vector3(),point=new T.Vector3()
  const dirs=Array.from({length:5},()=>new T.Vector3())
  for(let id=0;id<count;id++){
    if(onProgress&&id%4096===0)onProgress(id/count)
    if(locked[id])continue
    point.fromArray(p,3*id)
    if(!box.containsPoint(point))continue
    normal.fromArray(n,3*id)
    if(normal.lengthSq()<1e-12)continue
    normal.normalize()
    u.set(Math.abs(normal.y)<.9?0:1,Math.abs(normal.y)<.9?1:0,0).cross(normal).normalize()
    v.crossVectors(normal,u)
    dirs[0].copy(normal)
    dirs[1].copy(normal).addScaledVector(u,tilt).normalize()
    dirs[2].copy(normal).addScaledVector(u,-tilt).normalize()
    dirs[3].copy(normal).addScaledVector(v,tilt).normalize()
    dirs[4].copy(normal).addScaledVector(v,-tilt).normalize()
    let covered=true
    for(const dir of dirs){
      ray.origin.copy(point).addScaledVector(normal,gap)
      ray.direction.copy(dir)
      if(!bvh.raycastFirst(ray,T.DoubleSide,0,distance)){covered=false;break}
    }
    hidden[id]=covered?1:0
  }
  // Erode the hidden set: any hidden vertex on a triangle with a visible
  // vertex becomes visible, once per ring of margin.
  for(let ring=0;ring<margin;ring++){
    const release=new Uint8Array(count)
    for(let t=0;t<triangles;t++){
      const a=ids[indices[3*t]],b=ids[indices[3*t+1]],c=ids[indices[3*t+2]]
      if(hidden[a]&&hidden[b]&&hidden[c])continue
      release[a]=release[b]=release[c]=1
    }
    for(let id=0;id<count;id++)if(release[id])hidden[id]=0
  }
  const kept=new Uint32Array(indices.length)
  let used=0
  for(let t=0;t<triangles;t++){
    const a=indices[3*t],b=indices[3*t+1],c=indices[3*t+2]
    if(hidden[ids[a]]&&hidden[ids[b]]&&hidden[ids[c]])continue
    kept[used++]=a;kept[used++]=b;kept[used++]=c
  }
  onProgress?.(1)
  return {indices:kept.slice(0,used),removed:triangles-used/3}
}
