import {z} from 'zod'
import {imageSource} from './reference-protocol.js'

export const angles=['front','threeQuarter','left','right','back']
// The same person with the hair tied back. Curtains and fringes hide the jaw,
// brows and forehead that the face fit needs.
export const faceAngles=['faceFront','faceLeft','faceRight']
const text=z.string().max(400)
const set=z.uuidv4()
const png=z.strictObject({mimeType:z.literal('image/png'),data:z.string().max(24*1024*1024)})
const mm=z.number().nullable()
const percent=z.int().min(0).max(100)
const hairOptions=z.strictObject({
  part:z.number().min(-50).max(50).optional().describe('Part position in mm, positive to the viewer\'s right. Omit to read it from the front view.'),
  seed:z.int().min(0).max(4294967295).optional(),
  clump:z.number().min(0).max(1).optional().describe('How tightly fibers gather into locks. Default 0.55. Lower for silky, higher for piecey.'),
  layers:z.number().min(0).max(1).optional().describe('Share of fibers that end above the longest length. Default 0.2.'),
  curl:z.number().min(0).max(1).optional().describe('0 traces combed or wavy strands. 1 grows short tight coils. Omit to measure it from the photos.'),
  beard:z.boolean().optional().describe('Grow the beard the photos show. Default true. It follows the head, not the moving jaw.'),
  loose:z.number().min(0).max(.15).optional().describe('Share of flyaways. Default 0.03.'),
  thickness:z.number().min(.2).max(1).optional().describe('How deep the fill reaches from the surface to the scalp. Default 1.'),
  renderMode:z.enum(['strands','hybrid']).optional().describe('Display mode. Default strands for maximum realism; hybrid uses mesh cards with fewer fine strands for combed hair (coils and beards always stay strands).')
})
const hairRow=z.strictObject({overlap:z.number(),outlineMm:z.number(),flowDegrees:mm,texture:z.number(),
  tones:z.strictObject({shadow:z.number(),body:z.number(),light:z.number()}).nullable()})
const viewRow=z.strictObject({
  angle:z.enum(angles),hairScore:percent.nullable(),hair:hairRow.nullable(),
  faceScore:percent.nullable(),faceRegions:z.array(z.strictObject({id:z.string().max(40),errorPercent:z.number()})).max(12).optional(),
  proportions:z.array(z.strictObject({id:z.string().max(40),differencePercent:z.number()})).max(24).optional(),
  profileMm:z.array(z.strictObject({id:z.string().max(20),meanMm:z.number(),signedMm:z.number()})).max(6).optional(),
  skinDeltaE:mm
})
export const comparison=z.strictObject({
  overall:percent,hair:percent.nullable(),face:percent.nullable(),views:z.array(viewRow).max(5),
  next:z.array(text).max(8)
})
export const matchStages=['lighting','face','precision','portrait','hair','color']
export const commands={
  humanoit_load_views:{
    description:'Start here when matching a character to a turnaround. Load up to five views of one person (front required, then left, back, right, threeQuarter) or one sheet with the figures side by side. Add faceFront and one of faceLeft or faceRight, with the hair tied back, for a much better jaw, brow and forehead. Separates hair, skin and clothing locally and aligns every view to the 3D head. Returns a set ID for the other view tools, alignment error in mm and warnings. Makes no edits. The same head scale and hairstyle must appear in every view. Requires control, plus project files for file images.',
    inputSchema:z.strictObject({
      ...Object.fromEntries([...angles,...faceAngles].map(angle=>[angle,imageSource.optional()])),
      sheet:z.strictObject({image:imageSource,order:z.array(z.enum(angles)).min(2).max(5).describe('Views from left to right.')}).optional()
    }).superRefine((args,issue)=>{
      const separate=angles.filter(angle=>args[angle])
      if(args.sheet&&separate.length)issue.addIssue({code:'custom',message:'Use separate views or a sheet.'})
      const list=args.sheet?.order??separate
      if(!list.includes('front'))issue.addIssue({code:'custom',message:'A front view is required.'})
      if((args.faceLeft||args.faceRight)&&!args.faceFront)issue.addIssue({code:'custom',message:'Add faceFront with a face profile.'})
      if(args.faceLeft&&args.faceRight)issue.addIssue({code:'custom',message:'Use one face profile.'})
      if(new Set(list).size!==list.length)issue.addIssue({code:'custom',message:'Use each view once.'})
    }),
    outputSchema:z.strictObject({
      set,views:z.array(z.strictObject({
        angle:z.enum([...angles,...faceAngles]),yaw:z.number(),pixelsPerMm:z.number(),alignmentMm:mm,plainBackground:z.boolean(),
        hairLengthMm:z.number(),warnings:z.array(text).max(6)
      })).max(8),part:mm,
      skipped:z.array(z.strictObject({angle:z.enum(angles),warnings:z.array(text).max(6)})).max(5).optional().describe('Views that were not used, with the reason.')
    }),
    readOnly:true
  },
  humanoit_compare_views:{
    description:'Score the character against every loaded view through the same camera. Hair: overlap (0–1), outline distance in mm, strand direction in degrees, shadow/body/highlight color difference (ΔE) and texture ratio (1 matches the photo). Face: landmark score and proportions in percent at the front, contour distance in mm by region in profile. Returns the weakest areas with the tool to use next and a PNG with references above matching renders. Makes no edits. Requires control and viewport capture.',
    inputSchema:z.strictObject({set,image:z.boolean().optional().describe('Include the comparison sheet. Defaults to true.')}),
    outputSchema:comparison.extend({image:png.optional()}),readOnly:true
  },
  humanoit_grow_hair:{
    description:'Build a new editable hairstyle from the loaded views. Grows 40,000 fibers from the scalp along the strand direction visible in each photo, inside the photographed outline, with the part, layers, root color and highlights measured from the images. Replaces the current hairstyle in one Undo step. Fit the face first, because the hair is sized to the head. Local, no provider cost. Requires control and project files.',
    inputSchema:z.strictObject({set,options:hairOptions.optional()}),
    outputSchema:z.strictObject({applied:z.boolean(),part:mm,color:z.string(),highlight:z.string(),rootColor:z.string(),message:text})
  },
  humanoit_match_views:{
    description:'Match the whole head to the loaded views in one call: studio light, face shape from the front and profile, then eyes, lips, proportions, brows and skin from the front, then hair grown from every view and its color corrected against renders until the difference stops falling. Every stage is measured before and after. A stage that lowers the score is undone, except the light, which the skin is then fitted under. The whole match is one Undo step. Runs locally for a few minutes. Requires control, project files and viewport capture.',
    inputSchema:z.strictObject({
      set,stages:z.array(z.enum(matchStages)).min(1).max(matchStages.length).refine(list=>new Set(list).size===list.length,'Use each stage once.').optional().describe('Defaults to all stages, in order.'),
      hair:hairOptions.optional()
    }),
    outputSchema:z.strictObject({
      before:comparison,after:comparison,
      stages:z.array(z.strictObject({stage:z.enum(matchStages),status:z.enum(['improved','kept','reverted','skipped','failed']),message:text})).max(20),
      image:png.optional()
    })
  }
}
