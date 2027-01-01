# Match a character to reference photos

A short, tool-first route for a paired assistant. It runs locally, makes no paid requests and records every change as its own Undo step. Read the [assistant guide](SKILL.md) for pairing, permissions and recovery. For the full New Human wizard read `humanoit://wizard` instead.

## Before you start

1. Call `humanoit_inspect`. You need **editor control**. Add **viewport captures** to score likeness and **project files** to read images from the Projects folder.
2. Open an editable, unrigged MetaHuman project. Stop playback and close the References board.
3. Supply the photos one of two ways:
   - **Projects folder.** The user copies PNG, JPEG or WebP files (32 MB or less) into the editor's Projects folder (normally `~/Humanoit/Projects`). Refer to them by filename, e.g. `{"file":"anna-front.jpg"}`.
   - **Reference board.** The user drags the photos onto **References**. Refer to a slot, e.g. `{"board":"Front"}` or `{"board":"Face front"}`. Board slots keep their mirror setting.

   Use only photos the user is authorized to use. Keep them out of Git and out of any shared project.

## Good references

| View | Use for | What works best |
| --- | --- | --- |
| Front portrait | Face shape, eyes, brows, skin, lips, face score | Level camera, both eyes and the nose visible, neutral expression, hair off the face, even light |
| Left or right profile | Face depth and pitch | True 90° side view, same expression |
| Full-length front, side, back | Body build and pose, body score | Head to feet in frame, arms away from the torso, same camera height, fitted clothing |

Mirrored crops of one photo add no new evidence. Heavy makeup, beards, glasses, wide-angle selfies and baggy clothing reduce accuracy.

## One call

```json
humanoit_match_photo {
  "face": {"file": "anna-front.jpg"},
  "profile": {"side": "left", "image": {"file": "anna-left.jpg"}},
  "body": {"front": {"file": "anna-full-front.jpg"}, "side": {"file": "anna-full-side.jpg"}}
}
```

It fits the body, then the face shape, then eyes, brows and skin. When viewport captures are allowed it measures the face score before and after and returns a side-by-side image. Read every step's `status`:

- `applied`: one Undo step was recorded.
- `unchanged`: no reliable improvement. Nothing was written.
- `skipped`: a missing input, package or setting. The message says which.
- `failed`: read the message. A changed project stops the pass. Inspect before continuing and never repeat a step blindly.

Add `"steps":["lips"]` in a later call when the lips need work. Pass `steps` to rerun only part of the pass.

## Match four views, hair included

Use this route when you have, or can make, matching front, side, back and three-quarter views of one head. It is the closest match and the only route that builds new hair from the photos.

1. **Get the references first.** No views yet? On Apple silicon the user can run `npm run references -- --out <folder> --describe "..." --hair "..."`. It creates them locally with an open model. Reject any view where the haircut, head size or face changed. Copy them into the Projects folder.
2. **Load.** Add the two tied-back views whenever hair covers the jaw, brows or forehead. Face shape then comes from the bare face, and color and hair from the main views.

```json
humanoit_load_views {
  "front": {"file": "front.png"}, "left": {"file": "left.png"}, "back": {"file": "back.png"}, "threeQuarter": {"file": "threeQuarter.png"},
  "faceFront": {"file": "faceFront.png"}, "faceLeft": {"file": "faceLeft.png"}
}
```

   Read `warnings`. An `alignmentMm` above 5 usually means a view shows another pose or head size.
3. **Dress first.** Put on the garment the character will wear, so hair rests on the right collar.
4. **Match.** `humanoit_match_views {"set":"<set>"}` runs light, face, portrait, hair and color. It measures every stage on renders and undoes a stage that lowers its score. The light is the exception, because the skin is fitted under it next. Pores and shine are compared with the photo on open skin, away from hair and beard. The whole match is one Undo step. Expect about two minutes.
5. **Look at the returned sheet.** References are above, renders below. Check the crown from behind, the fringe, the nape and the ends. Follow `after.next`, then rerun only what needs it, e.g. `"stages":["hair","color"]` with `"hair":{"clump":0.7}`.
   Hair is traced strand by strand when it is combed or wavy. Short tight coils are detected and grown as small springs. The fade follows the skin showing through in the photos, and `humanoit_match_views` also fits the skull to the cropped outline. Force either with `"hair":{"curl":0}` or `1`. A beard or mustache that is darker than the skin is grown too, in the hair color, and is left out when the skin is fitted. Turn it off with `"hair":{"beard":false}`. It follows the head, so check open-mouth expressions. Long coils, braids, locs and updos are not reconstructed. Choose or model those separately.
6. **Finish by hand.** `humanoit_groom_hair` edits length, volume, locks and `renderMode` (`"strands"` for full strand detail or `"hybrid"` for mesh cards with fewer fine strands on combed cuts). `streaks` sets how strongly the light and dark locks from the photo show. `scalpTint` darkens skin under the hair. `skinMapTone` controls the projected photo skin color and freckles.

`overall` above 75 means a clear likeness, not a finished character. The score cannot see a crossed strand, a hard hairline or the wrong expression. Hair grown this way has no research terms on export. Clear the rights to its source images before publishing.

Needs the **Hair and skin masks** and **Face landmarks** packages in Settings → Integrations → Packages.

## Step by step

Use the separate tools when you want to check each change:

1. **Baseline.** `humanoit_likeness {"target":"face","image":{"file":"anna-front.jpg"}}`. Keep the `score`, the `regions` and the image.
2. **Body.** `humanoit_fit_references {"target":"body","front":{...},"side":{...},"back":{...}}`. Scope `both` fits build and pose. Use `body` to keep the pose or `pose` to keep the build. Check with `humanoit_likeness {"target":"body",...}` and `humanoit_measurements`.
3. **Face shape.** `humanoit_fit_references {"target":"face","front":{...},"left":{...}}`. Scope `face` fits shape and eyes. Use `shape`, `eyes` or `mouth` for one area.
4. **Appearance.** `humanoit_fit_portrait` with `stage` set to `eyes`, `brows`, then `skin` (or `complexion` to keep the chosen eye color), and `lips` last. Run one stage at a time.
5. **Measure again** with step 1's call. Follow `next`, which names the tool for the worst regions. Stop when the score stops improving or a viewer would accept the match. Compare the images, not only the number.
6. **Refine by hand** with `humanoit_list_controls` and small `humanoit_set_controls` batches, using each latest value as `expected`. Use `humanoit_smooth_face` for local dents. Measure after each batch.
7. **Hair and clothing** are separate. Read `humanoit://hair` and `humanoit://clothing`.
8. **Save** only when the user asks: `humanoit_save_project`.

## Reading the score

- Face errors are a percentage of the distance between the outer eye corners, after removing scale, rotation and position. Under about 3% per region is close. Over 6% is visibly different.
- Body ratios divide each length by the shoulder-to-ankle height. `silhouetteIoU` compares overall outlines, so clothing and hair lower it.
- Score 100 is identical. Above 70 is usually close. Below 50 needs work.
- The score measures geometry from landmarks. It does not judge skin, hair, expression or lighting. Always look at the comparison image too.

## When something fails

| Message | Fix |
| --- | --- |
| Install … landmarks | Ask the user to install it under **Settings → Integrations → Packages** |
| Ask the user to allow … | Ask for that permission in **Settings → Integrations → AI assistant (MCP)** |
| Place a PNG, JPEG or WebP image … | Check the filename and size in the Projects folder |
| Exit the reference board … | Ask the user to close **References** |
| Enable material inheritance … | The skin stages need inherited materials. Skip them or ask the user |
| No landmarks found on the render | Frame a lit, unobstructed character. Remove hats or hair covering the face |
| The project changed … | Inspect the character. Never repeat the step without checking |
