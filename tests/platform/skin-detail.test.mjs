import assert from 'node:assert/strict'
import test from 'node:test'
import {fitSkinDetail,measureSkinDetail,openSpots,shave,skinDetailLook} from '../../src/app/appearance/skin-detail.js'
import {raster} from '../../src/hair-studio/views/raster.js'
import {addTone,matte,packTone,skinIn,unpackTone} from '../../src/app/appearance/photo-tone.js'
import {mapSize} from '../../src/skin/face-map.js'
import {random} from '../../src/portrait/surface.js'

const w=300,h=300,scale=2,ids=[50,280,205,425,117,346,9,151,108,337,69,299,195]
const marks={ratio:1,points:Object.fromEntries(ids.map((id,i)=>[id,{x:-.3+.15*(i%5),y:.3-.2*Math.floor(i/5)}]))}
function photo(noise,color=[170,130,110]){
  const rng=random(5),data=new Uint8ClampedArray(4*w*h)
  for(let i=0;i<w*h;i++){const k=noise*(rng()-.5);for(let c=0;c<3;c++)data[4*i+c]=color[c]+k;data[4*i+3]=255}
  return {data,width:w,height:h}
}
test('skin detail grows with texture and ignores a few freckles',()=>{
  const smooth=measureSkinDetail(marks,photo(4),scale,ids),rough=measureSkinDetail(marks,photo(40),scale,ids)
  assert.ok(rough.up>4*smooth.up&&rough.down>4*smooth.down)
  const spotted=photo(40)
  for(const id of ids){
    const p=marks.points[id],i=Math.round((.5-p.y)*h)*w+Math.round((p.x+.5)*w)
    for(const k of [i,i+1,i+w,i+w+1])spotted.data.fill(50,4*k,4*k+3)
  }
  assert.ok(Math.abs(measureSkinDetail(marks,spotted,scale,ids).down/rough.down-1)<.15)
  assert.equal(measureSkinDetail(marks,photo(4),scale,ids.slice(0,2)),null)
})
test('hair and beard are left out of the texture samples',()=>{
  const distance=raster(w,h),beard=raster(w,h)
  distance.data.fill(-100)
  const view={marks,w,h,scale,distance}
  assert.equal(openSpots(view).length,ids.length)
  distance.data.fill(5,0,w*100);beard.data.fill(1,w*200)
  const kept=openSpots({...view,beard})
  assert.ok(kept.length>0&&kept.length<ids.length)
})
test('the texture search improves the match and keeps the old look otherwise',async()=>{
  const ctx={s:{look:{skinTexture:65}},edit(f){f(this.s)}}
  const read=async()=>({up:.01+.0004*ctx.s.look.skinTexture,down:.01+.0004*(ctx.s.look.skinGrain??0),shine:.1+.002*(ctx.s.look.skinOil??0)})
  const goal={up:.05,down:.03,shine:.2}
  assert.equal((await fitSkinDetail(ctx,goal,read,()=>{})).changed,true)
  assert.ok(ctx.s.look.skinTexture>75)
  // Nothing beats a perfect start, so every slider returns.
  const same={s:{look:{skinTexture:65}},edit(f){f(this.s)}}
  let calls=0
  const result=await fitSkinDetail(same,goal,async()=>calls++?{up:.5,down:.5,shine:2}:goal,()=>{})
  assert.equal(result.changed,false)
  assert.deepEqual(same.s.look,{skinTexture:65})
  for(const v of Object.values(skinDetailLook([1,1,1])))assert.ok(v>=0&&v<=128)
})
test('a beard is painted over with the skin around it',()=>{
  const {data}=photo(0),beard=raster(w,h),face=raster(w,h),distance=raster(w,h)
  face.data.fill(1);distance.data.fill(-100)
  for(let y=120;y<180;y++)for(let x=100;x<200;x++){beard.data[y*w+x]=1;data.fill(20,4*(y*w+x),4*(y*w+x)+3)}
  const out=shave(data,{w,h,scale,beard,face,distance}),at=4*(150*w+150)
  assert.ok(Math.abs(out[at]-170)<4&&Math.abs(out[at+2]-110)<4)
  assert.equal(out[4*(20*w+20)],170)
  assert.equal(data[at],20)
  assert.equal(shave(data,{w,h,scale,face,distance}),null)
})

const area=mapSize*mapSize,map=f=>{const r=raster(mapSize,mapSize);for(let i=0;i<area;i++)r.data[i]=f(i%mapSize,Math.floor(i/mapSize));return r}
test('shine is taken off skin color and never read as pale skin',()=>{
  // The same skin with and without a white highlight.
  const weight=map(()=>1),encode=v=>255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055)
  const lit=Array.from({length:area},(_,i)=>[.4,.25,.16].map(v=>encode(v+(i%8===0?.05:0))))
  const out=matte(lit,weight)
  for(let c=0;c<3;c++)assert.ok(Math.abs(out[8][c]-out[1][c])<.012)
  // Skin hidden by a strong highlight is unknown, not white.
  const burnt=lit.map((v,i)=>i===5?[250,250,250]:v),mask=map(()=>1)
  matte(burnt,mask)
  assert.equal(mask.data[5],0)
})
test('photo skin keeps freckles and hue but drops one-sided light',()=>{
  const spot=(x,y)=>Math.hypot(x-120,y-190)<2.5
  const gap=[0,1,2].map(c=>map((x,y)=>.3*(x/mapSize-.5)+(spot(x,y)?-.4:0)+(c===0?.1:0)))
  const out=skinIn(gap,map(()=>1)),at=(c,x,y)=>out[c].data[y*mapSize+x]
  assert.ok(Math.abs(at(1,40,190)-at(1,mapSize-41,190))<.03)
  // Brown, so blue falls further than red.
  assert.ok(at(2,120,190)<at(0,120,190)-.1)
  assert.ok(at(0,250,190)-at(1,250,190)>.05)
})
test('a skin color map survives storage and fades out before the ears',()=>{
  const weight=map((x,y)=>x>100&&x<280&&y>100&&y<250?1:0),depth=new Float32Array(area).fill(90)
  for(let y=0;y<mapSize;y++)depth.fill(40,y*mapSize,y*mapSize+60)
  const gain=addTone([0,1,2].map(()=>map(()=>0)),[0,1,2].map(()=>map(()=>.3)),weight,depth,1)
  assert.ok(Math.abs(gain[0].data[180*mapSize+190]-.3)<1e-4)
  assert.equal(gain[0].data[180*mapSize+20],0)
  const back=unpackTone(packTone(gain))
  assert.ok(Math.abs(back[2].data[180*mapSize+190]-.3)<.01)
  assert.throws(()=>unpackTone('AAAA'))
})
test('cheek shading fades darkening by depth while keeping brightening and front pigment',()=>{
  const weight=map(()=>1),zero=[0,1,2].map(()=>map(()=>0)),depth=new Float32Array(area)
  const at=(x,y)=>y*mapSize+x
  // Vary depth across x: <=66 at the side cheek, 85 mid-cheek, >=104 front.
  for(let y=0;y<mapSize;y++)for(let x=0;x<mapSize;x++)depth[at(x,y)]=x<120?60:x<240?85:110
  const dark=addTone(zero,[0,1,2].map(()=>map(()=>-.3)),weight,depth,1)
  assert.equal(dark[0].data[at(60,180)],0)
  assert.equal(dark[1].data[at(60,180)],0)
  assert.equal(dark[2].data[at(60,180)],0)
  assert.ok(Math.abs(dark[1].data[at(180,180)]+.15)<1e-4)
  assert.ok(Math.abs(dark[1].data[at(300,180)]+.3)<1e-4)
  // Brightening stays full until the ear fade (46..68), not the cheek fade (66..104).
  const bright=addTone(zero,[0,1,2].map(()=>map(()=>.3)),weight,depth,1)
  assert.ok(Math.abs(bright[1].data[at(180,180)]-.3)<1e-4)
  assert.ok(bright[1].data[at(60,180)]>.15)
  // Mixed-channel darkening (lum < 0) fades all three channels together.
  const tinted=addTone(zero,[.05,-.2,-.3].map(v=>map(()=>v)),weight,depth,1)
  assert.equal(tinted[0].data[at(60,180)],0)
  assert.ok(Math.abs(tinted[0].data[at(180,180)]-.025)<1e-4)
  assert.ok(Math.abs(tinted[0].data[at(300,180)]-.05)<1e-4)
})
