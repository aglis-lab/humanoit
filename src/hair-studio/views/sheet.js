import {raster} from './raster.js'

// Find the separate figures on a turnaround sheet from its own backdrop.
// {solid} is a foreground mask. Returns boxes from left to right.
export function splitSheet(solid,{least=.05}={}){
  const {w,h,data}=solid,columns=new Float32Array(w)
  for(let x=0;x<w;x++){let n=0;for(let y=0;y<h;y++)if(data[y*w+x]>.5)n++;columns[x]=n/h}
  const boxes=[],gap=Math.max(3,Math.round(w*.006))
  let start=-1,empty=0
  for(let x=0;x<=w;x++){
    if(x<w&&columns[x]>.012){if(start<0)start=x;empty=0}
    else if(start>=0&&(++empty>=gap||x===w)){
      const end=x-empty
      if(end-start>w*least)boxes.push([start,end])
      start=-1;empty=0
    }
  }
  return boxes.map(([left,right])=>{
    let top=h,bottom=0
    for(let y=0;y<h;y++)for(let x=left;x<=right;x+=2)if(data[y*w+x]>.5){top=Math.min(top,y);bottom=y;break}
    return {left,right,top,bottom}
  })
}
// Even panels, for sheets whose figures touch or share a gradient.
export function panels(w,h,count){
  return Array.from({length:count},(_,i)=>({left:Math.round(i*w/count),right:Math.round((i+1)*w/count)-1,top:0,bottom:h-1}))
}
// Give each figure half of the empty space beside it, so tips keep a margin.
export function withMargins(boxes,w,h){
  return boxes.map((b,i)=>({
    left:i?Math.ceil((boxes[i-1].right+b.left)/2):0,
    right:i<boxes.length-1?Math.floor((b.right+boxes[i+1].left)/2):w-1,top:0,bottom:h-1
  }))
}
export {raster}
