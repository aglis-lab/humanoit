import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,CylinderGeometry,Float32BufferAttribute,Group,Mesh,MeshStandardMaterial,PlaneGeometry,SphereGeometry} from 'three'
import {drawnTriangles,liveRole,triangleEdges,viewportBudget} from '../../src/studio/viewport-budget.js'
import {partRole} from '../../src/rig/budget.js'

// Synthetic live figure: a dense tube body whose top vertices are skinned
// to a head joint, a garment layer, a hair group and a brow mesh.
function scene(){
  const root=new Group()
  const geometry=new CylinderGeometry(.1,.1,2,96,120,true)
  const count=geometry.attributes.position.count
  const skinIndices=new Uint16Array(count*4),skinWeights=new Float32Array(count*4)
  for(let i=0;i<count;i++){
    skinIndices[4*i]=geometry.attributes.position.getY(i)>.7?1:0
    skinWeights[4*i]=1
  }
  const body=new Mesh(geometry,new MeshStandardMaterial())
  body.name='Fitted body'
  const layer=new Group()
  layer.userData.ultrahumanGarment={id:'shirt',type:'outer'}
  const shirt=new Mesh(new CylinderGeometry(.12,.12,.8,48,40,true),new MeshStandardMaterial())
  layer.add(shirt)
  const hair=new Group()
  hair.name='Hair Studio'
  const cards=new Mesh(new SphereGeometry(.1,64,48),new MeshStandardMaterial())
  hair.add(cards)
  const brows=new Mesh(new PlaneGeometry(.05,.01,40,20),new MeshStandardMaterial())
  brows.name='Brows'
  root.add(body,layer,hair,brows)
  root.updateMatrixWorld(true)
  return {root,body,shirt,cards,brows,data:{skinIndices,skinWeights,jointNames:['pelvis','head']}}
}
const camera={userData:{studioViewport:true}}
const drawn=g=>{
  const {start,count}=g.drawRange
  return Math.max(0,Math.min(g.index.count,start+count)-start)/3
}
const total=meshes=>meshes.reduce((sum,m)=>sum+drawn(m.geometry),0)
async function ready(budget){
  for(let i=0;i<200&&budget.stats.pending;i++)await new Promise(r=>setTimeout(r,10))
  assert.equal(budget.stats.pending,false)
}

test('live roles follow the export roles and the figure groups',()=>{
  const {root,body,shirt,cards,brows}=scene()
  assert.equal(liveRole(body,root,partRole),'body')
  assert.equal(liveRole(shirt,root,partRole),'garment')
  assert.equal(liveRole(cards,root,partRole),'hair')
  assert.equal(liveRole(brows,root,partRole),'brows')
})

test('drawn triangles respect the draw range and clip groups to it',()=>{
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(new Float32Array(30),3))
  g.setIndex([0,1,2,2,3,4,4,5,6,6,7,8])
  g.addGroup(0,6,0);g.addGroup(6,6,1)
  g.setDrawRange(3,6)
  const {indices,groups}=drawnTriangles(g)
  assert.deepEqual([...indices],[2,3,4,4,5,6])
  assert.deepEqual(groups,[{start:0,count:3,materialIndex:0},{start:3,count:3,materialIndex:1}])
  assert.deepEqual([...triangleEdges(new Uint32Array([0,1,2,2,1,3]))],[0,1,1,2,1,3])
})

test('a viewport budget draws the tier and restores the full mesh after the draw',async()=>{
  const {root,body,shirt,cards,brows,data}=scene()
  const meshes=[body,shirt,cards,brows]
  const before=total(meshes),index=body.geometry.index,position=body.geometry.attributes.position
  let redraws=0
  const budget=viewportBudget(root,data,()=>redraws++)
  budget.set('low')
  await ready(budget)
  assert.ok(redraws>0)
  budget.prepare(camera)
  const after=total(meshes)
  assert.ok(after<=12000&&after>=7000,'low tier draws '+after)
  assert.equal(after,budget.stats.after)
  assert.equal(budget.stats.before,before)
  // Brows leave at the low tier, as in the game export.
  assert.equal(drawn(brows.geometry),0)
  assert.deepEqual(budget.stats.dropped,['brows'])
  // The reduced list points at the same, live vertices.
  assert.equal(body.geometry.attributes.position,position)
  for(const m of meshes)for(let i=0;i<m.geometry.index.count;i++)assert.ok(m.geometry.index.getX(i)<m.geometry.attributes.position.count)
  assert.equal(body.userData.viewportBudget,true)
  budget.restore()
  assert.equal(body.geometry.index,index)
  assert.equal(total(meshes),before)
  assert.equal(body.userData.viewportBudget,undefined)
  // Stills and other cameras keep the full mesh.
  budget.prepare({userData:{}})
  assert.equal(total(meshes),before)
  budget.restore()
})

test('a shape edit keeps the reduction and a topology change rebuilds it',async()=>{
  const {root,body,shirt,data}=scene()
  const budget=viewportBudget(root,data,()=>{})
  budget.set('standard')
  await ready(budget)
  body.geometry.attributes.position.array[1]+=.01
  body.geometry.attributes.position.needsUpdate=true
  budget.prepare(camera)
  assert.ok(budget.stats.after<budget.stats.before)
  assert.equal(body.userData.viewportBudget,true)
  assert.equal(budget.stats.pending,false)
  budget.restore()
  const dressed=budget.stats.before
  shirt.visible=false
  budget.prepare(camera)
  assert.equal(budget.stats.pending,true)
  budget.restore()
  await ready(budget)
  assert.equal(budget.stats.before,dressed-shirt.geometry.index.count/3)
  budget.prepare(camera)
  assert.equal(body.userData.viewportBudget,true)
  budget.restore()
  budget.set('full')
  budget.prepare(camera)
  assert.equal(budget.active,false)
  assert.equal(body.userData.viewportBudget,undefined)
  budget.dispose()
})
