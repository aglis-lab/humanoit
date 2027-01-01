import {sample} from './raster.js'

// Reference views are treated as orthographic. Portrait space is in
// millimetres from the scalp centre, +X to the viewer's right in the front
// view, +Y up and +Z out of the face. Yaw 0 is front, 90 shows the character's
// left profile with the nose pointing left, 180 is back, 270 right profile.
export const viewYaw={front:0,threeQuarter:45,left:90,back:180,right:270}

export function axes(yaw){
  const a=yaw*Math.PI/180
  return {right:[Math.cos(a),0,-Math.sin(a)],toward:[Math.sin(a),0,Math.cos(a)]}
}

// {scale} is pixels per millimetre and (cx,cy) is the pixel of the scalp centre.
export function calibrated(view,{scale,cx,cy}){
  if(!(scale>0)||![cx,cy].every(Number.isFinite))throw Error('Align the reference to the head first.')
  const {right,toward}=axes(view.yaw)
  return {...view,scale,cx,cy,right,toward}
}

export const across=(view,p)=>p[0]*view.right[0]+p[2]*view.right[2]
export const pixelX=(view,p)=>view.cx+view.scale*across(view,p)
export const pixelY=(view,p)=>view.cy-view.scale*p[1]
export const inFrame=(view,x,y)=>x>=0&&y>=0&&x<=view.w-1&&y<=view.h-1

// Signed distance to the hair outline in millimetres, positive inside.
export function hairDistance(view,p){
  return sample(view.distance,pixelX(view,p),pixelY(view,p))/view.scale
}
