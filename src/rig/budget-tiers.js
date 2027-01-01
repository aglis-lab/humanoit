// Kept free of mesh code, so the export dialog can list the ranges
// without loading the simplifier.

// Whole-file triangle ranges for game exports. The exporter aims near the
// top of the range so the character keeps as much shape as it can afford.
// The levels follow MetaHuman's own LOD chain: overlays, lashes and nail
// plates leave at about the same point as they do there.
export const triangleBudgets={
  hero:{id:'hero',label:'Hero',min:20000,max:30000,use:'Close-ups and cutscenes'},
  standard:{id:'standard',label:'Standard',min:12000,max:20000,use:'Third-person player character'},
  low:{id:'low',label:'Low',min:7000,max:12000,use:'Party members and NPCs'},
  mobile:{id:'mobile',label:'Mobile',min:4000,max:7000,use:'Mobile, VR and stylized games'},
  tiny:{id:'tiny',label:'Tiny',min:2000,max:4000,use:'Crowds and distant LOD'}
}
export const budgetLimits={min:500,max:200000}

// Individual brow hairs alone are about 15,000 triangles. The painted brow
// fill in the face texture remains when they are dropped.
const drops={
  hero:['brows'],
  standard:['brows','overlay'],
  low:['brows','overlay'],
  mobile:['brows','overlay','lashes','nails'],
  tiny:['brows','overlay','lashes','nails','mouth']
}
// Accepts a tier id, a maximum, or {max, min}. Full detail returns null.
export function resolveBudget(choice){
  if(choice==null||choice==='full'||choice===false)return null
  if(typeof choice==='number')choice={max:choice}
  if(typeof choice==='string'){
    const tier=triangleBudgets[choice]
    if(!tier)throw Error('Unknown triangle budget: '+choice)
    return {...tier,drop:drops[tier.id]}
  }
  const max=Math.floor(choice.max)
  if(!(max>=budgetLimits.min&&max<=budgetLimits.max))
    throw Error('Choose a triangle budget between '+budgetLimits.min+' and '+budgetLimits.max+'.')
  const tiers=Object.values(triangleBudgets)
  const tier=tiers.find(t=>max>t.min&&max<=t.max)??(max>tiers[0].max?tiers[0]:tiers.at(-1))
  const min=Math.min(max,Math.max(0,Math.floor(choice.min??Math.round(max*.6))))
  return {id:'custom',label:'Custom',min,max,use:tier.use,drop:drops[tier.id]}
}
