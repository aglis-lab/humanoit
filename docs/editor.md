# Humanoit editor guide

Start with [Run locally](../README.md#run-locally). This walkthrough uses the Petite template, the standard character packages and a desktop mouse or trackpad.

## First launch

Humanoit opens in a browser tab. A second program, Companion, prepares the files the editor needs on your computer. The tab waits for Companion before displaying the character.

One tab per browser profile can hold the editor. Opening another tab moves the editor there. The earlier tab shows **Use here** to take it back. A tab with unsaved work or a running task keeps the editor, and the new tab asks you to finish or save first.

If you see **Allow access to Companion**, click **Request access** and choose **Allow** in the browser prompt. This lets the site find Companion on your computer. You’ll approve the connection separately.

1. From a source checkout, `npm run dev` already runs Companion, so continue with step 2. Otherwise, in the startup window, review **Show command** and run the displayed command in Terminal or PowerShell. **Copy AI instructions** gives the same setup task to a local assistant that can run commands. Leave Companion running.
2. When the status changes to **Companion is running**, choose **Connect**. In the approval window check that the address matches your editor tab before choosing **Allow connection**. Only approve an editor you trust.
3. Review the file list and terms, then choose **Download**. Companion verifies each package and prepares the character locally. If the transfer stops, choose **Download** again to reuse the verified files.

<p align="center"><a href="images/companion.webp"><img src="images/companion.webp" alt="Companion is running and the editor is waiting for Connect" width="680"></a></p>

| If you see… | Try this |
| --- | --- |
| The startup window again | Check the Companion terminal. Restart it with the original command if it stopped. Use **Show install options** to see the command when Companion is already running. |
| A missed prompt or **Access to Companion is blocked** | In Chrome, click the sliders icon beside the site address. Turn on **Apps on device** or open **Site settings** and set **Apps on device** to **Allow**. Return to Humanoit and choose **Check again** if the warning remains. |
| **Allow JavaScript and site data for this address** | The browser’s saved settings for this address block the editor’s local file service, even with Brave Shields down. In Brave, open `brave://settings/content/javascript` and remove `localhost` from **Not allowed to use JavaScript**. Also check that **Cookies and site data** allows this address. Reload the tab. |
| No approval window after clicking **Connect** | Allow pop-ups for the trusted editor address and retry **Connect**. |
| An incomplete download | Open **Settings → Integrations → Packages → Set up editor files**. From the checkout, `npm run packages:check` verifies the installed files. |
| A missing local service | Open **Settings → Integrations → Companion → Check this computer**. See [hardware support and setup](companion.md#what-runs-where) for each service. |

## Find your way around

Choose a tool on the left. Use the viewport to inspect the result and the **Properties** panel on the right to inspect a selection. Press <kbd>I</kbd> and point at the character to find controls for that part of the body. Press <kbd>Esc</kbd> to leave the tool.

| Action | Control |
| --- | --- |
| Pan, orbit, zoom | Drag the background, <kbd>Alt</kbd> + drag, scroll or pinch |
| Front, side, top | <kbd>1</kbd>, <kbd>3</kbd>, <kbd>7</kbd>. Hold <kbd>Shift</kbd> for the opposite view |
| Frame the body, switch projection, maximize the viewport | <kbd>F</kbd>, <kbd>5</kbd>, <kbd>Tab</kbd> |
| Make a small adjustment or enter an exact value | Hold <kbd>Shift</kbd> while dragging a slider or click its number |
| Reset one control | Double-click its label or use the reset arrow |
| Undo, save, save a copy | <kbd>Ctrl</kbd> + <kbd>Z</kbd>, <kbd>Ctrl</kbd> + <kbd>S</kbd>, <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd>. Use <kbd>⌘</kbd> on macOS |

## Start with Anime

Choose **Explore Templates → Anime** at launch or **Presets → Browse → Anime** in the editor. The character opens in **Full** with the Anime renderer, an illustrated face, a fitted body, a plaid dress, boots and jewelry. The hair uses **Shadow Blonde · Layered Waves** when installed. Otherwise it uses the built-in **Waves** cut. Install the optional style through [Packages](packages.md#humanoit-content-library) and select it in Hair to change an existing project.

| What you want to edit | Where to start |
| --- | --- |
| Body only | On the Anime card, open **⋯ → Apply body only**. This keeps the current head, pose, gesture, hair and outfit. The same menu can apply the head alone or the head and body together. |
| Face only | Open **Face → Shape → Face presets → Anime**. Try **Face → Expression** for blinks, gaze, smiles and jaw motion. Choose **Neutral** for the standard head. |
| Overall shape | In **Body → Params → Proportions**, change lengths, widths, depths and joint positions. Inspect the profile as well as the front view. |
| Local shape | In **Body → Params → Local contours**, edit specific cross sections. **Back & shoulders** controls the transition from the nape through the shoulder blades, rib cage and lower back. Use **Hands** and **Feet** for finer adjustments. |

### Fit drawings

1. Open **References** and set **Reference type** to **Drawings**. Load the front, side and back views. Use **Set height** to mark the crown and floor as needed.
2. Turn off **Show clothing** and **Show hair** to inspect the figure. Choose **Body + pose** and **Auto Align**. **Calibrate drawing views** lets the fit refine image placement. Turn it off to keep the registered images fixed.
3. Inspect all three overlays. **Side arm pose** lets you check a profile with lowered arms while keeping the front and back gesture. If views disagree, inspect fingers, hands, the neck and the back individually. The result is one editable 3D body, so incompatible poses can leave local differences.

### Change the renderer

Choose **Full** below the viewport. Open **Viewport settings → Advanced → Fill render pipeline** and choose **Realistic** or **Anime**. The adjacent settings button opens that renderer’s controls. In Anime, adjust shadow bands, line weight, highlights and fabric texture. Clothing uses its existing colors and patterns. Hair Studio previews the groom as groups of tapered locks. Switching back restores the detailed materials and strands.

The editor applies a preset’s recommended fill when you choose it. Change it at any time. Saved projects reopen with your choice. **Face → Shape → Save current** remembers the current fill with a personal face. **Clay**, **Wireframe** and **Rig** keep separate settings and remember the last fill for **Full**.

Use **Anime face rig** in the viewport settings to switch between the illustrated and standard head within Anime. The illustrated head and grouped hair are preview effects. **Export → Viewport image** captures the visible style. Mesh exports use the underlying character geometry and native head.

### Keep a gaze point while posing

Under **Eyes → Motion → World target**, enter X, Y and Z in centimetres in the character's scene (Y up), or copy the current camera position once. Choose **Hold target**. Orbit the camera or turn the head in **Pose**: the point stays put. Static body and pose edits re-aim the eyes on release. Change coordinates and choose **Update target** to move it.

The two eyes share an approximate direction, not separate near-focus angles. The panel reports travel limits; if a pose puts the point behind the face, the last gaze stays in place. **Release** keeps that expression. Editing gaze manually, undoing or loading a project releases the point. Only the ordinary eye pose is saved. Idle and cursor motion remain independent preview effects.

## Shape a face in three views

Choose **Hair → Hairstyle → Shadow Blonde · Layered Waves** and preview **Smile** in **Face → Expression**. Open **Face → Precision → Points → Contour**. Select **Upper cheek · L** with **Mirror** on, then drag the point. Hold <kbd>Shift</kbd> to adjust depth. Keep the camera still and switch shading below the viewport.

<p align="center">
<a href="images/studio.webp"><img src="images/studio.webp" width="32%" alt="Studio view with cheek markers and hair"></a>
<a href="images/clay.webp"><img src="images/clay.webp" width="32%" alt="Clay view of the same expression and cheek contour"></a>
<a href="images/wire.webp"><img src="images/wire.webp" width="32%" alt="Wire view showing the mesh around the cheek and smile"></a>
</p>

**Full** shows the expression with hair and skin. **Clay** makes it easier to judge cheek volume without color. **Wireframe** shows how the mesh bends around the mouth. For broader changes, switch to **Face → Sculpt** and <kbd>Alt</kbd>-click a landmark to pin it while moving its neighbors.

## Smooth a bump on the face

Open **Face → Shape → Surface smoothing** or **Face → Precision → Smooth**. Start with the 12 mm brush at 40% strength. Press on exposed skin for a small correction, hold to let it settle, or drag to cover a larger area. Release and press again for another pass. Turn on **Mirror** to treat both sides independently. Hold <kbd>Alt</kbd> and drag to rotate.

Each stroke is one **Undo** step. Press <kbd>Esc</kbd> during a stroke to cancel it. **Restore** brings back the underlying surface in one spot. **Clear local smoothing** removes all local strokes and keeps regional sliders and paint. **Reset all smoothing** clears both.

The brush edits the neutral face beneath expressions. It respects pinned points and protects the lip opening, eyelids and neck attachment. The edits travel with the project and face preset. Save normally after checking the surface in **Clay** and **Studio**.

## Hold a limb against a surface

In **Pose → Skeleton → Support locks**, choose a hand, knee or foot and the side of a horizontal or vertical plane. Leave the level blank to hold its current skin contact, or enter a model coordinate in millimetres. Choose **Hold on plane**. A new lock on the same limb replaces the previous one.

After a pose gesture the solver adjusts joint angles without stretching bones. The limb can slide along the plane. Check the remaining error: the floor, joint reach and other supports may prevent an exact fit. These temporary locks are for pose editing, not playback. **Release all** keeps the resulting pose. Resetting or switching poses, undo and reopening a project clear the locks. Only the resulting pose is saved.

## Fit a pair of hands

On a character using the installed character package, open **Hands → Shape → Hand identity**. Choose **Tapered almond** on one side or both. Turn on **Include finger pose** to transfer the gesture too. To inspect the paired pose under its own lighting, choose **Open crossed hands study**. The editor keeps your current project open and adds a new Petite project tab. A standard camera view leaves the portrait crop.

1. Set the bend locations and lengths under the individual finger names. Reduce **Shaft width** to narrow the spaces between joints. Adjust **PIP width** at the middle joint and **DIP width** at the last one. The thumb has one IP joint.
2. Open **Hands → Measure** to compare the joint and shaft widths on the neutral mesh. A ratio of 1.14 means the joint is 14% wider. Selecting a measurement draws its guide on the posed hand. The CSV uses millimetres for widths.
3. Under **Nails**, enable **Raised fingernails**. Set the overall free edge, taper, curvature and finish, then refine each digit separately. **Plate width adjustment** changes the shell without resizing the fingertip. Tilting the plate rolls its sides around the growth axis.
4. In **Hand surface**, enable **Detailed skin** and adjust knuckle contours, tendon response, veins and local warmth. Check the result in Full, then turn the hand and flex the fingers to distinguish silhouette changes from reflections.
5. After changing the pose or free edge, use **Hands → Measure → Check nail overlap**. This checks raised plates against one another and the character's skin, excluding each plate's own finger. It reports intersections in the current pose and leaves the geometry unchanged.

**Save current** in the hand library stores a reusable identity on this site. Use **Save project** to keep the arms, camera, light rig and complexion with the hands. The optional Soft Porcelain skin is installed separately through **Settings → Integrations → Packages**.

## Check a pose for contact

In **Pose → Skeleton → Contact inspector**, pick a hand, forearm, thigh or foot. Check against a horizontal support (height in millimetres above the floor) or another region. Enable **Recheck after pose edits** to repeat the check on release. It measures the posed skin, not clothing or a motion preview, and never moves the character.

The support reading uses the lowest point. Region checks use skin weights to select patches, test triangle crossings and sample vertex-to-face distances on both sides. A gap can overestimate edge-to-edge clearance. Overlap is an estimate near the surface, not how far to move a whole limb. A crossing can have no measurable vertex depth. Check the pose from the side too.

## Inspect the lower leg

With the character package installed, open **Feet → Shape → Lower leg**. The settings are per side. All edits start at zero, preserving the original surface and material.

1. In **Standing**, compare **Muscle bulk** with **Fat padding**. Bulk adds volume around the paired heads and the exposed flanks of soleus. Padding adds a smoother cover without enlarging the muscles. Both edit the fitted rest shape; neither measures a body fat percentage. Try matching the widest circumference, then compare the taper above the ankle.
2. Hold bulk and padding fixed. Increase **Medial head length** or **Lateral head length** to extend just the inner or outer gastrocnemius belly towards the ankle. Compare both at −100 and +100, then vary only **Soleus junction height**. A higher junction leaves a longer free Achilles below soleus. Neither the origins at the knee nor the heel insertion move. Signed slider values are relative edits, not centimetres or percentages of muscle length.
3. Adjust **Calf contours** to see the two heads at different heights and the sides of the soleus. Use **Shin muscles** for the front and outer side, and **Achilles transition** for the ridge and channels above the heel.
4. Turn up **Muscle response**. Play **Heel raise** and **Weight shift** under **Test motion**. Compare 0% and 100% at the same frame. This control changes the surface with ankle pitch, knee bend, support and the estimated change in length of the calf paths. The added cover softens the visible relief without reducing the drive to the underlying muscles.
5. Play **Sit on heels**. Scrub from high kneeling to the bottom at 2 s, then back up. Both the thigh and the calf flatten and widen. Compare different calf widths, then toggle **Brace calves** at the same weight. Bracing doubles the stiffness assigned to the muscle, not the passive cover or the heel. The toggle belongs to this preview, not to the saved character.
6. At the same weight compare **Tissue stiffness** at −50%, 0% and +80% (0.5×, 1× and 1.8×). More stiffness shifts indentation from calf to thigh. The difference fades in deep compression rather than letting a soft calf collapse. The same setting speeds up recoil on landing when **Muscle response** is enabled. It changes neither resting size nor the activation cue. The multiplier is relative to the animation model, not a measured modulus.

This test fits the ankle and instep to the floor and estimates vertical support from overlapping projected skin triangles on both legs. The load readout separates thigh–calf from seat–heel contact. The remaining load is not an internal knee force. The clip stops lowering at force balance or the bend limit; it does not force the pelvis onto the heels. **Dynamics** weight and gravity scale a nominal 70 kg load. This symmetric, quasi-static preview does not model impact, joint moments or measured tissue properties. It does not change arbitrary imported clips.

During continuous playback, lowering under load and pushing up give different responses at the same knee angle. Try a clip with an airborne phase and a landing. The calf briefly shifts towards the ankle and rebounds as support returns. Fast extension in the air can tense the calf, but a target hit needs a separate contact cue from the sampler (`footImpacts`, left and right, 0–1). This does not detect external targets. A small fullness cue builds with repeated work and fades at rest; it does not simulate circulation.

Seeking in a live solve, crossing a loop cut or skipping more than 120 ms starts a fresh response. Baked previews replay their recorded response rather than integrating while you scrub.

Choose **Calf** beside **Test motion** to inspect the fitted structures during playback. Use **Rear**, select a gastrocnemius head and toggle **Isolate**, or hide **Muscles** to trace the wide aponeurosis into the narrow Achilles tendon at the heel. Both heads and the deeper soleus follow the same curved interface. The fibre markings are illustrative and disappear in scalar views. **Pivots** marks the native knee and ankle. Close the inspector with **Esc**.

Set **Muscle response** to 100%, pause **Heel raise** at 2 s and choose **Skin response**. The map shows the magnitude of the radial displacement from the two gastrocnemius heads and soleus (0–4+ mm). The legend reports the peak without clipping. Compare with 0% on the same side. It excludes joint motion, static contours, inertia along the shin and contact corrections. This is not a pressure map.

The pose solver fits three internal muscle shapes to each leg. When a region shortens, its cross section grows. The surrounding skin follows the change in radius, with a correction for uneven triangle areas to limit net inflation. In deep flexion the skin behind the knee slides around the crease. Only connected neighbours are smoothed, not the adjacent surface of the thigh. This runs without opening the inspector or downloading an atlas.

**Path Δ** estimates how much the selected head’s path to the heel has changed since the fitted rest pose. Negative means shorter. Select the Achilles tendon to see separate heel and forefoot pressure peaks when a plantar field is available. These are relative peaks, not fractions that add up to 100%. Without a pressure field, the response uses the leg load or, if that is unavailable, proximity to the floor.

The calf view works without Footsie 2. By default it fits procedural sections to the character. For the **BodyParts3D** view, install **Lower leg anatomy** in [Packages](packages.md), then reopen **Calf**. This does not change the character’s surface, controls or saved project.

The atlas fits 45 surfaces to the selected leg: 30 bone surfaces from the distal femur to the toes, 14 muscle surfaces including both gastrocnemius heads, and the Achilles tendon. The right side uses a mirrored source. The exposed Achilles runs from a fixed landmark on the fitted heel bone to the moving junction below the two heads. Its sheet is constrained between soleus and the skin. The visible span changes with flexion; it does not represent the entire intramuscular aponeurosis or a volume-preserving tendon. Bones are rigid after fitting; superficial tissue follows the moving skin and the calf’s existing load signals. **Activation** shows relative drive independent of the surface sliders. **Thickness** estimates skin cover from radial sections and nearby surface samples where available. These are animation guides, not measurements of individual anatomy, tendon strain or muscle force. Extreme joint angles can still produce overlaps.

With the atlas installed, both gastrocnemius heads and the soleus share a sliding interface bounded by the posed skin and bones. The inspector rebuilds closed surfaces from ordered sections so a compressed fold does not turn the triangles through each other. **Tissue shift** shows the absolute change in surface depth along the shin’s front–back axis since fitting (0–40+ mm), not contact force. Gray structures are outside this solve.

Select a participating muscle for **Slide** (mean travel along the shin, positive toward the knee) and **Volume** (enclosed surface volume relative to its own fitted rest). When space runs out, volume can drift rather than forcing the muscle through its neighbours. The detailed atlas and the skin share the same muscle motion. The optional atlas is not a second physics pass on the character, nor does it solve contact between every pair of structures.

## Paint a streak of color

To try the [two-tone tint](images/hair.webp), choose **Shadow Blonde · Layered Waves** in **Hair → Hairstyle → Library**. Open **Edit hairstyle → Edit** and set **Color** to `#115775`. Choose **Strands → Tint** and set **Accent color** to `#D65BF5`. Start with **Radius** at 52 px and **Strength** at 80%. Click a few neighboring locks. Hold <kbd>Alt</kbd> while dragging to turn the head without painting.

To match a photo, work on the fringe separately or keep a style in your projects folder, see [Edit and reuse a hairstyle](hair.md).

## Dress the character and preview movement

1. Choose **Clothing → Library** and add a **Foldover sweater**. In **Outfit**, select its layer, open **Material → Dye** and try `#C62C57`. Use the eye beside a layer to compare outfits without deleting pieces.
2. To settle the cloth, install the [optional cloth tools](companion.md#optional-models-and-solvers) first. On a supported Mac, run `npm run setup:cloth` from the checkout. With the garment selected, choose **Bake drape**. After a fit change, choose **Rebake**.
3. Open **Animation → Library**, play **Idle**, then pause. Choose **Keep this frame** to save the pose with the character. During a preview, <kbd>Space</kbd> toggles playback and <kbd>Esc</kbd> restores the previous pose.

**Dynamic** plays a five-second standing loop. Humanoit caches the preview in this browser. Click again to resume it or <kbd>Shift</kbd>-click to compute a fresh loop. Changing the dye can reuse a bake. A change to the fit or baked shading can require a new one.

<details>
<summary>How the cloth preview cache works</summary>

The loop interpolates between 50 poses. The sweater runs on the CPU. Pattern garments share a Metal simulation so layers can touch. Changing skirt stiffness can reuse the body motion, sweater and waistband attachments. Body edits reuse a garment simulation only when the solver inputs still match.

Humanoit keeps up to 512 MiB of assembled standing previews and 160 MiB of native cloth results in IndexedDB. Use the same browser profile, host and port to reuse the cache. Clearing site data or changing solver versions can require another bake.

</details>

## Transfer a pose to another body

In **Pose → Preview → Transfer pose**, choose **Copy pose** on an editable static pose. Open another body in the same editor and choose **Fit to this body**. Undo restores the previous pose. The temporary clipboard lasts until you clear it or reload the page. It copies pose controls, not the source character's face, digit shape or wardrobe.

The fit tracks the closest hand contact within 8 mm of the torso or thighs and feet within 8 mm of the floor. A material point can move with the receiving surface. The reported error combines those anchors; it is not a check for all overlaps. Inspect fingers and both profiles. It does not transfer captured rig offsets, solve fabric or match another character in the scene.

## Save, rig and export

Use **Save As** to choose a project folder and keep an editable copy before building a rig. The last save becomes the reset point for the project. Use another **Save As** to keep two variations.

- **A posed character for another viewer** — Choose **Export → Rigged model** for a GLB with the visible outfit. The exported mesh keeps the posed fit. Live cloth simulation stays in the editor.
- **A character with motion** — In **Pose → Rigging**, choose **Build rig**. Shape editing locks while the rig is attached. Choose **Portable · 4 weights** for standard Three.js playback. Under **GLB motion**, select a clip and set its range or choose **Use full clip**, then **Export animation rig**. Choose **Remove rig** to edit proportions again.
- **A game character in a triangle range** — Choose **Export → Game-ready GLB**, then pick a **Triangle budget**. See [game exports in a triangle range](#game-exports-in-a-triangle-range).
- **Surface detail** — Choose **Export → Material maps** for face and body PNGs or **Face textures** for the face alone. **Surface model** exports OBJ geometry only.
- **A still image** — Frame the shot, choose the shading mode and click the camera icon above the viewport. **Export → Viewport image** produces the same PNG.

An editable project can include local assets. Review the [component terms](../LICENSES.md) before sharing one.

### Game exports in a triangle range

**Game-ready GLB** writes a neutral A-pose with 52 Mixamo bones and 51 facial shapes. **Triangle budget** fits the whole file, including clothing, hair, eyes and teeth, into a range:

| Budget | Triangles | Typical use |
| --- | --- | --- |
| Full detail | No reduction | Offline rendering |
| Hero | 20,000–30,000 | Close-ups and cutscenes |
| Standard | 12,000–20,000 | Third-person player character |
| Low | 7,000–12,000 | Party members and NPCs |
| Mobile | 4,000–7,000 | Mobile, VR and stylized games |
| Tiny | 2,000–4,000 | Crowds and distant LOD |

The export aims near the top of the range. It removes parts in about the same order as MetaHuman's own levels:

- every budget drops the individual brow hairs, which are about 15,000 triangles. The painted brow fill in the face texture remains.
- Standard and below drop the eye shell and tear film.
- Mobile and below also drop the eyelash cards and nail plates.
- Tiny also drops the teeth and tongue.

**Remove skin under opaque clothing** deletes body triangles that rays along the normal find covered by an opaque layer within 6 cm. A band two rings wide stays at hems, cuffs and necklines. The face and hands always keep their skin. Sheer, lace, alpha-tested and transparent layers hide nothing.

The rest of the budget goes to the body, clothing and hair in fixed shares. Within the body, the face keeps the most density, then the hands. Expression motion, normals and UV seams steer the reduction, so lips and lids keep more edges. Skin weights, UVs, normals and expression shapes follow the remaining vertices, and the export reuses the original textures.

### Previewing a triangle budget in the viewport

The **Viewport triangles** menu in the bar below the viewport (the triangle icon) shows the character at one of the same budgets while you work. Its label shows the triangles drawn. Hover over it for the count before reduction and the range.

The preview uses the export's shares, face and hand density and dropped parts. Sculpting, posing, cloth and expressions keep moving the reduced surface live. When clothing, hair or tears change the mesh, the viewport draws full detail for a moment and then reduces again. After a large edit, the reduction refines once the shape stops changing. **Wireframe** shows the reduced triangles.

Only the viewport draw changes. Picking, sculpting, simulation, stills and every export keep the full mesh. The preview is close to the export, not identical to it:

- skin under clothing is not removed.
- the hair shell is not substituted.
- the export first reduces the skeleton to a neutral A-pose rig.

Check an exact count with **Export → Game-ready GLB**. The choice lasts for the session and is not saved with the project.

### Anime face in game exports

With **Anime face rig** on, **Game-ready GLB** shows a **Face** choice. **Anime face rig** (the default) replaces the MetaHuman head with the illustrated head you see in the viewport. **MetaHuman face** exports the realistic head with its 51 shapes, as other exports do.

The illustrated head is built for a toon shader in your engine:

- **Skin** is one flat colour, matched to the body. Its normals follow the smooth volumes the viewport lights, so nose and lips cast no stray shadows. The `Anime skin` material lists the viewport's lit and shadow tones in its extras (`toon.lit`, `toon.shade`) for a two-tone shader such as MToon.
- **Eyes, lashes and brows** are thin unlit layers over the skin, with the iris baked into a small texture. **Mouth, nose and blush** are opaque layers lit like the skin, with the skin colour baked around them, so they show no edge in any viewer or engine. Nothing in the head is transparent. The neck blends from the body colour at the cut to the head.
- **Expressions** use 12 ARKit names: `eyeBlinkLeft`, `eyeBlinkRight`, `eyeSquintLeft`, `eyeSquintRight`, `browInnerUp`, `browOuterUpLeft`, `browOuterUpRight`, `jawOpen`, `mouthSmileLeft`, `mouthSmileRight`, `mouthPucker` and `mouthFunnel`. Shapes add up. Lid skin closes over the iris, so a blink never squeezes it.
- **Gaze** moves the texture of the `Anime left eye` and `Anime right eye` materials. `extras.ultrahuman.animeFace.gaze` lists the texture offset per unit of gaze. Drive it through the material offset or `KHR_texture_transform`.
- **Outlines and painted shading** stay in Humanoit. Add them with your engine's toon shader.

A triangle budget draws the line work with fewer samples and simplifies the head like any other part. It then seats the line work on the reduced head again, so no facet shows through. Eyewear moves onto the illustrated head as it does in the viewport.

For **Hair**, **Automatic** switches to **Solid shell** when the fitted cards would not fit their share. The shell is the opaque game volume with baked strand streaks. It needs no alpha sorting and suits stylized characters. **Hair cards** keeps the cards, which thin out at small budgets.

The file is named after the budget, for example `Name-game-mobile.glb`, and the status line reports the final count. If the parts cannot fit, nothing is written and the message lists each part's count. Choose a larger budget, a simpler outfit or the shell. Normal maps are not re-baked from the full mesh. Check silhouettes, fingers and expression shapes in the target engine. Viewport-only looks such as the Anime face rig are not exported. See the [stylization guide](../skills/humanoit-stylization/SKILL.md#review-in-the-requested-style).

## Settings and optional tools

Open **Settings** from the project bar or press <kbd>Ctrl</kbd> + <kbd>,</kbd> (<kbd>⌘</kbd> + <kbd>,</kbd> on macOS). Dots mark pages with unsaved changes. **Save** applies them together. **Cancel** restores fabric previews. MCP connections take effect immediately.

- **This browser** remembers overlays, playback, fabric colors and export defaults. Clearing site data also clears cached previews and browser saves. Keep a separate project file.
- **This project** holds camera and body ranges. Use **Save project** to keep them in the file.
- **This computer** holds Companion packages and provider settings. Optional Google and Tripo jobs send selected inputs to those services and can incur charges. Disabling an integration leaves the key stored and does not cancel submitted jobs.

For more, see [voice, portrait hair and solver setup](companion.md#optional-models-and-solvers), [portrait hair usage limits](../public/licenses/SAFE-Hair.txt) and [connecting an MCP assistant](browser-and-mcp.md#try-it-locally).
