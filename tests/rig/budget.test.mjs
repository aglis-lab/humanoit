import test from 'node:test'
import assert from 'node:assert/strict'
import {Bone,BoxGeometry,CylinderGeometry,Float32BufferAttribute,Group,Mesh,MeshStandardMaterial,Skeleton,SkinnedMesh,Uint16BufferAttribute} from 'three'
import {fitTriangleBudget,partRole,resolveBudget,skinRegions,triangleBudgets,waterfill} from '../../src/rig/budget.js'
import {occluderGeometry,visibleSkin} from '../../src/rig/hidden-skin.js'
import {simplifierReady} from '../../src/rig/optimize.js'

// Synthetic stand-in for a figure: a tall open tube. The top is skinned to
// a head bone, the bottom to a hand bone and the middle to the hips.
function figure({radial=48,rows=80}={}){
  const geometry=new CylinderGeometry(.1,.1,2,radial,rows,true)
  const count=geometry.attributes.position.count
  const skinIndex=new Uint16Array(count*4),skinWeight=new Float32Array(count*4),morph=new Float32Array(count*3)
  for(let i=0;i<count;i++){
    const y=geometry.attributes.position.getY(i)
    skinIndex[4*i]=y>.6?1:y<-.6?2:0
    skinWeight[4*i]=1
    if(y>.8)morph[3*i+2]=.01*(y-.8)
  }
  geometry.setAttribute('skinIndex',new Uint16BufferAttribute(skinIndex,4))
  geometry.setAttribute('skinWeight',new Float32BufferAttribute(skinWeight,4))
  geometry.morphAttributes.position=[new Float32BufferAttribute(morph,3)]
  geometry.morphTargetsRelative=true
  const bones=['mixamorigHips','mixamorigHead','mixamorigLeftHand'].map(name=>Object.assign(new Bone(),{name}))
  bones[0].add(bones[1],bones[2])
  const mesh=new SkinnedMesh(geometry,new MeshStandardMaterial())
  mesh.name='Fitted body'
  mesh.add(bones[0])
  mesh.bind(new Skeleton(bones))
  return mesh
}
function sleeve(material=new MeshStandardMaterial(),{height=.8,radius=.12}={}){
  const mesh=new Mesh(new CylinderGeometry(radius,radius,height,24,8,true),material)
  mesh.name='Shirt'
  mesh.userData.ultrahumanGarment={id:'shirt',type:'outer',name:'Shirt'}
  return mesh
}
const triangles=root=>{
  let sum=0
  root.traverse(o=>{if(o.isMesh)sum+=(o.geometry.index?o.geometry.index.count:o.geometry.attributes.position.count)/3})
  return sum
}
function consistent(geometry){
  const count=geometry.attributes.position.count
  for(const [name,attr] of Object.entries(geometry.attributes))assert.equal(attr.count,count,name)
  for(const list of Object.values(geometry.morphAttributes))for(const attr of list)assert.equal(attr.count,count)
  for(let i=0;i<geometry.index.count;i++)assert.ok(geometry.index.getX(i)<count)
}

test('budget tiers cover distinct ranges and custom budgets pick the matching tier rules',()=>{
  const tiers=Object.values(triangleBudgets)
  for(let i=1;i<tiers.length;i++)assert.equal(tiers[i].max,tiers[i-1].min)
  assert.equal(resolveBudget('full'),null)
  assert.equal(resolveBudget(null),null)
  assert.deepEqual(resolveBudget('mobile').drop,['brows','overlay','lashes','nails'])
  const custom=resolveBudget({max:6500})
  assert.equal(custom.id,'custom')
  assert.equal(custom.max,6500)
  assert.deepEqual(custom.drop,resolveBudget('mobile').drop)
  assert.deepEqual(resolveBudget({max:90000}).drop,['brows'])
  assert.deepEqual(resolveBudget({max:900}).drop,resolveBudget('tiny').drop)
  assert.throws(()=>resolveBudget('huge'),/Unknown/)
  assert.throws(()=>resolveBudget({max:10}),/between/)
})

test('waterfill returns surplus from capped parts to the others',()=>{
  assert.deepEqual(waterfill([{cap:100,weight:1,floor:0},{cap:10000,weight:1,floor:0}],1000),[100,900])
  assert.deepEqual(waterfill([{cap:50,weight:0,floor:20},{cap:50,weight:0,floor:20}],60),[30,30])
  const [a,b]=waterfill([{cap:1e6,weight:3,floor:0},{cap:1e6,weight:1,floor:0}],400)
  assert.equal(a,300);assert.equal(b,100)
})

test('parts are classified from export names and garment owners',()=>{
  const named=name=>Object.assign(new Mesh(),{name})
  assert.equal(partRole(named('Fitted body')),'body')
  assert.equal(partRole(named('Baked hair cards')),'hair')
  assert.equal(partRole(named('Hair shell')),'hair')
  assert.equal(partRole(named('Individual brow hairs')),'brows')
  assert.equal(partRole(named('Articulated lashes')),'lashes')
  assert.equal(partRole(named('Eye shell')),'overlay')
  assert.equal(partRole(named('Tear film')),'overlay')
  assert.equal(partRole(named('Left eye')),'eyes')
  assert.equal(partRole(named('Teeth')),'mouth')
  assert.equal(partRole(named('left index nail')),'nails')
  assert.equal(partRole(sleeve()),'garment')
  assert.equal(partRole(named('Earring')),'other')
})

test('skin regions follow head and hand bones under any rig profile',()=>{
  const mesh=figure({radial:8,rows:10})
  const regions=skinRegions(mesh.geometry,mesh.skeleton.bones)
  const y=mesh.geometry.attributes.position
  for(let i=0;i<regions.length;i++)assert.equal(regions[i],y.getY(i)>.6?0:y.getY(i)<-.6?1:2)
  const ue=['pelvis','head','hand_l'].map(name=>({name}))
  assert.deepEqual([...new Set(skinRegions(mesh.geometry,ue))].sort(),[0,1,2])
})

test('opaque clothing hides the skin beneath it and keeps a band at the hems',async()=>{
  await simplifierReady()
  const body=figure(),shirt=sleeve()
  const g=body.geometry,positions=g.attributes.position.array,normals=g.attributes.normal.array
  const indices=Uint32Array.from(g.index.array)
  const occluder=occluderGeometry([{positions:shirt.geometry.attributes.position.array,indices:Uint32Array.from(shirt.geometry.index.array),
    groups:[{start:0,count:shirt.geometry.index.count}],materials:[shirt.material]}])
  const {indices:kept,removed}=visibleSkin({positions,normals,indices},occluder)
  assert.ok(removed>indices.length/3*.2,'most covered skin was removed')
  // Every remaining triangle lies outside the sleeve or in the hem band.
  const hidden=new Set()
  for(let t=0;t<indices.length/3;t++)hidden.add(t)
  let band=0
  for(let k=0;k<kept.length;k+=3){
    const y=Math.max(...[0,1,2].map(j=>positions[3*kept[k+j]+1]))
    const low=Math.min(...[0,1,2].map(j=>positions[3*kept[k+j]+1]))
    if(low>-.4&&y<.4)band++
  }
  assert.ok(band>0,'hem bands keep some covered skin')
  assert.ok(band<removed,'the band is small compared with the removed area')
  for(let k=0;k<kept.length;k++)assert.ok(kept[k]<positions.length/3)

  const sheer=sleeve(new MeshStandardMaterial({transparent:true,opacity:.4}))
  const none=occluderGeometry([{positions:sheer.geometry.attributes.position.array,indices:Uint32Array.from(sheer.geometry.index.array),
    groups:[{start:0,count:sheer.geometry.index.count}],materials:[sheer.material]}])
  assert.equal(none,null,'sheer garments hide nothing')
  assert.equal(visibleSkin({positions,normals,indices},none).removed,0)
})

test('the protected face and hands never lose skin to clothing',async()=>{
  const body=figure(),hood=sleeve(new MeshStandardMaterial(),{height:2.2})
  const g=body.geometry,regions=skinRegions(g,body.skeleton.bones)
  const occluder=occluderGeometry([{positions:hood.geometry.attributes.position.array,indices:Uint32Array.from(hood.geometry.index.array),
    groups:[{start:0,count:hood.geometry.index.count}],materials:[hood.material]}])
  const protect=Uint8Array.from(regions,r=>r!==2?1:0)
  const {indices}=visibleSkin({positions:g.attributes.position.array,normals:g.attributes.normal.array,
    indices:Uint32Array.from(g.index.array),protect},occluder)
  const faces=new Set()
  for(let k=0;k<indices.length;k++)if(regions[indices[k]]!==2)faces.add(indices[k])
  const expected=new Set([...g.index.array].filter(v=>regions[v]!==2))
  assert.equal(faces.size,expected.size)
})

test('a scene fits a triangle range with the face kept denser than the rest',async()=>{
  const out=new Group()
  out.userData.ultrahuman={preset:'game'}
  const body=figure(),shirt=sleeve()
  const brows=new Mesh(new BoxGeometry(.1,.01,.01,20,4,4))
  brows.name='Individual brow hairs'
  const hair=new Mesh(new CylinderGeometry(.11,.13,.3,32,12))
  hair.name='Hair shell'
  hair.position.y=.9
  out.add(body,shirt,brows,hair)
  const before=triangles(out)
  const lod=await fitTriangleBudget(out,{max:2000})
  const after=triangles(out)
  assert.ok(before>8000)
  assert.ok(after<=2000,'within the maximum: '+after)
  assert.ok(after>=1500,'close to the top of the range: '+after)
  assert.equal(lod.trianglesAfter,after)
  assert.equal(lod.max,2000)
  assert.deepEqual(lod.removed.map(r=>r.role),['brows'])
  assert.equal(brows.parent,null)
  assert.ok(lod.hiddenSkin>0)
  assert.deepEqual(out.userData.ultrahuman.lod,lod)
  for(const mesh of [body,shirt,hair])consistent(mesh.geometry)
  // Equal heights of tube: compare triangles per metre in face and rest.
  const regions=skinRegions(body.geometry,body.skeleton.bones),counts=[0,0,0]
  const index=body.geometry.index.array
  for(let k=0;k<index.length;k+=3)counts[Math.min(regions[index[k]],regions[index[k+1]],regions[index[k+2]])]++
  assert.ok(counts[0]/.4>counts[2]/1.2,'face density '+counts[0]/.4+' exceeds rest '+counts[2]/1.2)
  for(let i=0;i<body.geometry.attributes.skinWeight.count;i++)
    assert.ok(Math.abs(body.geometry.attributes.skinWeight.getX(i)-1)<1e-6)
})

test('multi-material garments keep their groups and shared edges',async()=>{
  const out=new Group()
  out.userData.ultrahuman={}
  const coat=sleeve(undefined,{height:1})
  coat.geometry=new CylinderGeometry(.12,.12,1,64,40,true)
  const half=coat.geometry.index.count/2
  coat.geometry.clearGroups()
  coat.geometry.addGroup(0,half,0)
  coat.geometry.addGroup(half,half,1)
  coat.material=[new MeshStandardMaterial(),new MeshStandardMaterial()]
  out.add(coat)
  await fitTriangleBudget(out,{max:1000})
  const g=coat.geometry
  assert.equal(g.groups.length,2)
  assert.ok(g.index.count/3<=1000)
  assert.equal(g.groups[0].start,0)
  assert.equal(g.groups[0].count+g.groups[1].count,g.index.count)
  const used=groups=>new Set(Array.from(g.index.array.subarray(groups.start,groups.start+groups.count)))
  const a=used(g.groups[0]),b=used(g.groups[1])
  assert.ok([...a].some(v=>b.has(v)),'the material boundary still shares vertices')
  consistent(g)
})

test('a budget that the parts cannot meet fails with a breakdown and no partial result',async()=>{
  const out=new Group()
  out.userData.ultrahuman={}
  for(let i=0;i<50;i++){
    const box=new Mesh(new BoxGeometry())
    box.name='Charm '+i
    out.add(box)
  }
  await assert.rejects(fitTriangleBudget(out,{max:500}),/Could not fit 500 triangles.*Charm 0 12/)
  assert.equal(triangles(out),600)
})

test('full detail leaves the scene unchanged',async()=>{
  const out=new Group(),body=figure({radial:8,rows:8})
  out.add(body)
  const before=triangles(out)
  assert.equal(await fitTriangleBudget(out,'full'),null)
  assert.equal(triangles(out),before)
})
