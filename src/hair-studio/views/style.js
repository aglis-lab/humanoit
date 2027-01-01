import {settings,stride,validateGroom} from '../curves.js'
import {fitDefaults,validateGroomAsset} from '../import.js'
import {smooth} from '../../math/mesh.js'
import {rootHold} from '../flow.js'
import {scalpOrigin} from '../scalp-field.js'
import {growHair} from './grow.js'
import {guideTones,hairTones,hex,lab} from './pigment.js'

const mean=list=>[0,1,2].map(c=>list.reduce((s,v)=>s+v[c],0)/list.length)
function coilWidths({src,fibers,links}){
  const sum=new Float32Array(src.length/stride),n=new Uint32Array(sum.length)
  for(let i=0;i<links.length;i++){
    const k=i*stride
    let l=0
    for(let j=3;j<stride;j+=3)l+=Math.hypot(fibers[k+j]-fibers[k+j-3],fibers[k+j+1]-fibers[k+j-2],fibers[k+j+2]-fibers[k+j-1])
    sum[links[i]]+=1000*l;n[links[i]]++
  }
  return Array.from(sum,(l,i)=>Math.round(62+38*smooth(9,24,l/Math.max(1,n[i]))))
}
// Turn calibrated references into an editable strand style: 40,000 fibers on
// 480 guides, with color, roots and highlights read from the same photos.
export function referenceStyle(views,radius,{name='Reference hair',seed=71,renderMode,onProgress,...options}={}){
  const {report,...strands}=growHair(views,radius,{seed,onProgress,...options}),data={strandOnly:true,...strands}
  const tones=views.map(v=>hairTones(v)).filter(Boolean)
  if(!tones.length)throw Error('The hair is too small in these references.')
  const body=mean(tones.map(t=>t.body)),light=mean(tones.map(t=>t.light)),shadow=mean(tones.map(t=>t.shadow))
  // Bright pixels are mostly white shine, which the shader adds by itself. Keep
  // their brightness and take the hue from the hair.
  const luma=c=>.2126*c[0]+.7152*c[1]+.0722*c[2],lift=luma(light)/Math.max(.001,luma(body))
  const accent=light.map((v,c)=>.25*v+.75*Math.min(.9,body[c]*lift))
  // Compare the first centimetres with the lengths for grown-out roots.
  const front=views.filter(v=>Math.abs(v.toward[2])>.5)
  const crown=front.map(v=>hairTones(v,{bottom:78})).filter(Boolean)
  const lengths=views.map(v=>hairTones(v,{top:-40})).filter(Boolean)
  let rootColor=mean([shadow,body]),rootLength=18
  if(crown.length&&lengths.length){
    const a=mean(crown.map(t=>t.body)),b=mean(lengths.map(t=>t.body))
    if(lab(b)[0]-lab(a)[0]>4){rootColor=a.map((v,c)=>Math.min(v,body[c]));rootLength=46}
  }
  // Per-strand tones already carry the photo's streaks.
  const {values,samples}=data.tones?{values:[],samples:[]}:guideTones(views,data.src,stride,scalpOrigin)
  const edits=[],at=q=>samples[Math.floor(q*(samples.length-1))]
  if(samples.length>60){
    const low=at(.5),high=at(.95)
    const hits=[...values].flatMap((v,i)=>{
      const weight=Number.isFinite(v)&&high>low?Math.max(0,Math.min(1,(v-low)/(high-low))):0
      return weight>.12?[[i,Math.round(850*weight)/1000]]:[]
    })
    if(hits.length)edits.push({op:'Tint',t:.5,delta:[0,0,0],hits})
  }
  // Twice the usual strands cast twice the shade, so half the depth.
  // Hybrid mesh cards work for combed cuts when requested; coils and beards
  // break up into cards and stay as strands.
  const mode=renderMode==='hybrid'&&!report.coils&&!report.beard?'hybrid':'strands'
  const groom={...settings('custom'),title:name.slice(0,64),fit:{...fitDefaults,follow:false},strandOnly:true,origin:'views',pending:false,
    density:data.links.length,clump:0,frizz:0,hold:rootHold(data.fibers),renderMode:mode,strandDetail:true,
    width:72,gloss:44,roots:26,tips:0,rootFade:3,scalpTint:85,strandDepth:48,tipFullness:68,strandChroma:0,stiffness:84,damping:32,
    rootColor:hex(rootColor),rootLength,rootFeather:26,accent:hex(accent),edits}
  // A coil is dozens of hairs winding together. The few strands that stand in
  // for it need the body, while a fade and a beard stay fine.
  if(report.coils){groom.width=112;groom.scalpTint=94;groom.guideWidths=coilWidths(data)}
  validateGroom(groom,true)
  validateGroomAsset(groom,data)
  return {groom,data,color:hex(body),name,report:{...report,tones:{body:hex(body),light:hex(light),shadow:hex(shadow)}}}
}
