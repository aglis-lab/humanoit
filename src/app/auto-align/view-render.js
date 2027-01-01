import {projector} from '../../portrait/attachment.js'
import {Matrix4,Vector2,Vector3} from 'three'
import {photo} from '../photo.js'
import {captureSilhouette} from '../../hair-studio/silhouette.js'
import {scalpOrigin} from '../../hair-studio/scalp-field.js'
import {axes} from '../../hair-studio/views/camera.js'
import {scalpRadius} from '../../portrait/scalp.js'

// Draw the character through a reference photo's own camera. The scalp centre
// lands on the same pixel at the same scale, so the two images overlay.
export const distance=1.7 // metres, about an 85 mm portrait
export function drawAligned(ctx,view,{hair=true,mask=false,size=1}={}){
  const {stage}=ctx,{camera,renderer,orbit,figure}=stage,{studio}=figure
  if(camera.isOrthographicCamera)throw Error('Switch the viewport to a perspective lens before comparing references.')
  const w=Math.round(view.w*size),h=Math.round(view.h*size)
  const saved=ctx.view.save(),spin=ctx.view.spin,fov=camera.fov,aspect=camera.aspect
  const before=renderer.getSize(new Vector2()),ratio=renderer.getPixelRatio()
  const groups=[figure.portrait?.hair,studio?.root].filter(g=>g?.visible)
  const limits=[orbit.minDistance,orbit.maxDistance]
  try{
    if(!hair)for(const g of groups)g.visible=false
    if(!hair&&groups.length)renderer.shadowMap.needsUpdate=true
    const world=studio?.root.matrixWorld??figure.portrait.group.matrixWorld
    const origin=new Vector3(...scalpOrigin).applyMatrix4(world)
    const unit=new Vector3().setFromMatrixScale(world).x
    // Follow the head's turn but keep the lens level, like the photographer.
    const {right,toward}=axes(view.yaw),turn=new Matrix4().extractRotation(world)
    const flat=v=>{const out=new Vector3(...v).applyMatrix4(turn);out.y=0;return out.normalize()}
    const x=flat(right),z=flat(toward),mm=.001*unit
    const target=origin.clone().addScaledVector(x,(view.w/2-view.cx)/view.scale*mm)
    target.y+=(view.cy-view.h/2)/view.scale*mm
    orbit.minDistance=0;orbit.maxDistance=Infinity
    renderer.setDrawingBufferSize(w,h,1)
    camera.aspect=w/h
    camera.fov=2*Math.atan(view.h/2/view.scale*mm/distance)*180/Math.PI
    camera.up.set(0,1,0)
    orbit.target.copy(target)
    camera.position.copy(target).addScaledVector(z,distance)
    camera.updateProjectionMatrix()
    orbit.update();camera.updateMatrixWorld()
    const image=photo(ctx)
    const outline=mask&&hair&&studio?.root.visible&&studio.view?captureSilhouette(stage,studio,w,h).mask:null
    return {image,outline,w,h}
  }finally{
    for(const g of groups)g.visible=true
    if(!hair&&groups.length)renderer.shadowMap.needsUpdate=true
    ;[orbit.minDistance,orbit.maxDistance]=limits
    renderer.setDrawingBufferSize(before.x,before.y,ratio)
    camera.fov=fov;camera.aspect=aspect
    camera.updateProjectionMatrix()
    ctx.view.restore(saved)
    if(spin)ctx.view.turntable()
  }
}

const headAnchor=ctx=>ctx.model?.head?.anchor??ctx.model?.rest?.head?.anchor??ctx.body.anchor
// The skull of this character. The studio's own map is the unedited template,
// which can sit several millimetres away.
// Where a hair root ends up on the fitted head, as the hair studio binds it.
export function rootBinding(ctx){
  const project=projector(ctx.body,true,true),head=ctx.model?.head?.anchor?ctx.model.head:{anchor:headAnchor(ctx),scale:1}
  return (src,dst)=>project(src)(dst,head)
}
export const fittedScalp=ctx=>scalpRadius({anchor:headAnchor(ctx),triangles:ctx.body.triangles})
// Fitted head vertices in portrait millimetres about the scalp centre.
export function headPoints(ctx){
  const p=headAnchor(ctx)
  const n=Math.min(p.length,24049*3),out=new Float32Array(n)
  for(let i=0;i<n;i++)out[i]=1000*(p[i]-scalpOrigin[i%3])
  return out
}

// Posed skin in the same space, so hair behind the neck or a shoulder is known
// to be hidden rather than absent.
export function bodyMesh(ctx){
  const {figure}=ctx.stage,{studio}=figure,{positions}=ctx.model
  const m=new Matrix4().copy(studio.root.matrixWorld).invert().multiply(figure.mesh.matrixWorld),p=new Vector3()
  const points=new Float32Array(positions.length)
  for(let i=0;i<points.length;i+=3){
    p.fromArray(positions,i).applyMatrix4(m)
    points[i]=1000*(p.x-scalpOrigin[0]);points[i+1]=1000*(p.y-scalpOrigin[1]);points[i+2]=1000*(p.z-scalpOrigin[2])
  }
  return {points,indices:ctx.body.triangles||ctx.body.indices}
}
