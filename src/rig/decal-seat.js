import * as T from 'three'
import {MeshBVH} from 'three-mesh-bvh'

// Line work drawn over a surface sits a small clearance in front of it.
// After the surface is simplified its facets can rise through the line
// work, so cast each decal vertex back onto the reduced surface along the
// head's forward axis, in the base pose and in every expression shape.
//
// Decals carry userData.ultrahumanSeat {surface, clearance, forward}:
// the name of the surface mesh, a clearance per vertex in export units
// and the forward axis in export space.
export function reseatDecals(root){
  const decals=[],surfaces=new Map()
  root.traverse(obj=>{
    if(obj.isMesh&&obj.userData.ultrahumanSeat)decals.push(obj)
  })
  if(!decals.length)return {moved:0,lift:0}
  root.traverse(obj=>{
    if(obj.isMesh&&decals.some(d=>d.userData.ultrahumanSeat.surface===obj.name))surfaces.set(obj.name,obj)
  })
  // A decal can rest on another decal. Seat the one below first.
  const depth=decal=>{
    let n=0
    for(let d=decal;d?.userData.ultrahumanSeat&&n<8;d=surfaces.get(d.userData.ultrahumanSeat.surface))n++
    return n
  }
  decals.sort((a,b)=>depth(a)-depth(b))
  root.updateMatrixWorld(true)
  const trees=new Map()
  // One tree per surface and expression. Shapes the surface does not
  // carry use its base pose.
  function tree(surface,shape){
    const key=surface.name+'\n'+(shape??'')
    if(trees.has(key))return trees.get(key)
    const g=surface.geometry,base=g.attributes.position
    const positions=new Float32Array(base.count*3)
    for(let i=0;i<base.count;i++){positions[3*i]=base.getX(i);positions[3*i+1]=base.getY(i);positions[3*i+2]=base.getZ(i)}
    const target=shape&&(g.morphAttributes.position??[]).find(a=>a.name===shape)
    if(target)for(let i=0;i<base.count;i++){
      positions[3*i]+=target.getX(i);positions[3*i+1]+=target.getY(i);positions[3*i+2]+=target.getZ(i)
    }
    const world=surface.matrixWorld
    const p=new T.Vector3()
    for(let i=0;i<positions.length;i+=3)p.fromArray(positions,i).applyMatrix4(world).toArray(positions,i)
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.BufferAttribute(positions,3))
    geometry.setIndex(new T.BufferAttribute(Uint32Array.from(g.index.array),1))
    const bvh=new MeshBVH(geometry,{indirect:true})
    trees.set(key,bvh)
    return bvh
  }
  const ray=new T.Ray(),point=new T.Vector3(),forward=new T.Vector3()
  const reach=.05
  const height=(bvh,p)=>{
    ray.origin.copy(p).addScaledVector(forward,reach)
    ray.direction.copy(forward).negate()
    const hit=bvh.raycastFirst(ray,T.DoubleSide,0,2*reach)
    return hit?p.clone().sub(hit.point).dot(forward):null
  }
  let moved=0,lift=0,limit=0
  for(const decal of decals){
    const {surface:name,clearance,forward:axis}=decal.userData.ultrahumanSeat
    const surface=surfaces.get(name)
    if(!surface)continue
    const g=decal.geometry,position=g.attributes.position
    const world=decal.matrixWorld,inverse=world.clone().invert()
    forward.fromArray(axis).transformDirection(root.matrixWorld)
    // Seat one pose. Returns the new local positions or null on a miss.
    const seat=(bvh,read)=>{
      const out=new Float32Array(position.count*3)
      for(let i=0;i<position.count;i++){
        read(point,i)
        point.applyMatrix4(world)
        ray.origin.copy(point).addScaledVector(forward,reach)
        ray.direction.copy(forward).negate()
        const hit=bvh.raycastFirst(ray,T.DoubleSide,0,2*reach)
        if(hit)point.copy(hit.point).addScaledVector(forward,clearance[i]??0)
        if(hit)moved++
        point.applyMatrix4(inverse).toArray(out,3*i)
      }
      return out
    }
    const base=seat(tree(surface,null),(v,i)=>v.fromBufferAttribute(position,i))
    const targets=g.morphAttributes.position??[]
    const next=targets.map(target=>{
      const posed=seat(tree(surface,target.name),(v,i)=>v.fromBufferAttribute(position,i).add(
        new T.Vector3(target.getX(i),target.getY(i),target.getZ(i))))
      for(let j=0;j<posed.length;j++)posed[j]-=base[j]
      const attr=new T.BufferAttribute(posed,3)
      attr.name=target.name
      return attr
    })
    g.setAttribute('position',new T.BufferAttribute(base,3))
    if(targets.length)g.morphAttributes.position=next
    // Vertices sit on the facets, but an edge across a ridge between two
    // facets dips below it. Measure the deepest dip at edge midpoints and
    // centres. Keep at least half of the clearance everywhere.
    const index=g.index.array,bvh=tree(surface,null)
    const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3()
    const samples=[[.5,.5,0],[0,.5,.5],[.5,0,.5],[1/3,1/3,1/3]].map(()=>new T.Vector3())
    const weights=[[.5,.5,0],[0,.5,.5],[.5,0,.5],[1/3,1/3,1/3]]
    for(let k=0;k<index.length;k+=3){
      const i=index[k],j=index[k+1],l=index[k+2]
      a.fromArray(base,3*i).applyMatrix4(world)
      b.fromArray(base,3*j).applyMatrix4(world)
      c.fromArray(base,3*l).applyMatrix4(world)
      const want=.5*((clearance[i]??0)+(clearance[j]??0)+(clearance[l]??0))/3
      limit=Math.max(limit,3*want)
      weights.forEach(([u,v,w],n)=>{
        const p=samples[n].set(0,0,0).addScaledVector(a,u).addScaledVector(b,v).addScaledVector(c,w)
        const h=height(bvh,p)
        if(h!=null)lift=Math.max(lift,want-h)
      })
    }
  }
  // One lift for every decal keeps the iris, lid skin and ink in order.
  lift=Math.min(lift,limit)
  if(lift>0)for(const decal of decals){
    const g=decal.geometry,position=g.attributes.position
    const toLocal=new T.Matrix3().setFromMatrix4(decal.matrixWorld.clone().invert())
    const shift=new T.Vector3().fromArray(decal.userData.ultrahumanSeat.forward)
      .transformDirection(root.matrixWorld).multiplyScalar(lift).applyMatrix3(toLocal)
    for(let i=0;i<position.count;i++)position.setXYZ(i,position.getX(i)+shift.x,position.getY(i)+shift.y,position.getZ(i)+shift.z)
    g.computeBoundingSphere()
  }
  return {moved,lift}
}
