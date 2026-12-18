# Special Item Model Rendering (star Effect)

This article explains the built-in star special item model in Crythst: how to register it, how to attach it to an item in a data-driven way, how to draw the texture, and how it relates to the underlying rendering pipeline.

This chain lets a **regular item model** (any model produced by a `ModelTemplate`) overlay a custom `star` effect on top of normal rendering. The item's geometry, UVs, display transforms, materials, and depth are still provided by the base model; the star overlay only turns the opaque pure-black regions of the texture into a recessed starfield with purple side walls, while every other pixel leaves the real model completely uncovered.

---

## 1. Composition

| File | Purpose |
| --- | --- |
| `io.mikaple.crythst.client.render.star.StarItemModelRenderer` | `SpecialModelRenderer<Item>`; bakes the base model and submits two passes: "real model + star mask" |
| `io.mikaple.crythst.client.render.star.StarRenderTypes` | Caches the star overlay `RenderType` by `(atlas, translucent)`, copies the vanilla item pipeline, and replaces the shader/depth state; the translucent variant carries the OIT pipeline |
| `io.mikaple.crythst.client.render.star.StarRenderPlan` | Pure logic: the render stage, depth test, and order of the two passes (unit-testable) |
| `io.mikaple.crythst.client.render.star.StarMaskMath` | Pure logic: mask threshold, screen/NDC/star UVs, recessed UV projection (unit-testable) |
| `io.mikaple.crythst.client.render.item.CrythstItemSpecialRenderers` | Public entry point: id constants and `register()` |
| `net.minecraft.client.renderer.rendertype.CrythstRenderTypes` | Same-package bridge that calls the package-private `RenderType.create` |
| `assets/crythst/shaders/core/star.vsh` / `star.fsh` | Vertex/fragment shaders |

Naming conventions:

| Name | Value |
| --- | --- |
| Special model type id | `crythst:star` |
| Shader id | `crythst:core/star` |
| Pipeline location (opaque overlay) | `crythst:star_item` |
| Pipeline location (translucent overlay) | `crythst:star_item_translucent` |
| RenderType names | `crythst_star` (opaque), `crythst_star_translucent` |

---

## 2. Registration

`CrythstItemSpecialRenderers.register()` registers `StarItemModelRenderer.Unbaked.MAP_CODEC` into
`SpecialModelRenderers.ID_MAPPER`:

```java
SpecialModelRenderers.ID_MAPPER.put(
        Identifier.fromNamespaceAndPath("crythst", "star"),
        StarItemModelRenderer.Unbaked.MAP_CODEC);
```

`register()` is idempotent (it has an internal `registered` flag), so repeated calls do not produce duplicate mappings.

**When to register**: during client initialization, called once by the client mod. For example:

```java
public final class ExampleClient implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        CrythstItemSpecialRenderers.register();
    }
}
```

`CrythstItemSpecialRenderers` is a pure client class; do not load it on a dedicated server.
Crythst itself does not register automatically (the library mod does not claim item model ids); the consumer calls it explicitly.

---

## 3. Data-Driven Usage

### 3.1 Data Generation (Recommended)

In `FabricModelProvider#generateItemModels`, first create a regular model, then use
`ItemModelUtils.specialModel(baseModelId, new StarItemModelRenderer.Unbaked(modelId))`
to generate the `minecraft:special` wrapper:

```java
Identifier modelId = ModelTemplates.FLAT_ITEM.create(
        ModelLocationUtils.getModelLocation(MY_ITEM),
        TextureMapping.layer0(TextureMapping.getItemTexture(MY_ITEM)),
        itemModelGenerator.modelOutput);

itemModelGenerator.itemModelOutput.accept(
        MY_ITEM,
        ItemModelUtils.specialModel(modelId, new StarItemModelRenderer.Unbaked(modelId)));
```

The two arguments usually receive the same model id:

* The first is `base`: it determines `ModelRenderProperties` such as display transforms and particle material, and registers a dependency;
* `Unbaked.model`: the model that `StarItemModelRenderer` actually reads and calls `bakeTopGeometry` on during the baking stage.

Using the same model as both base and source is the simplest option. You can also point base at a model with a different `display` while
`Unbaked.model` points at the model that actually provides the geometry.

### 3.2 Hand-Written JSON

The item model JSON produced by the datagen above is equivalent to:

```json
{
  "model": {
    "type": "minecraft:special",
    "base": "crythst:item/my_item",
    "model": {
      "type": "crythst:star",
      "model": "crythst:item/my_item"
    }
  }
}
```

* `minecraft:special` is the vanilla special model wrapper; its fields are `base`, an optional `transformation`, and `model`;
* `model.type = "crythst:star"` corresponds to the registered special model id;
* `model.model` is the base model id; the field name is fixed as `"model"` (consistent with `Unbaked.MAP_CODEC`).

The base model itself is still a regular item model, for example:

```json
{
  "parent": "minecraft:item/generated",
  "textures": {
    "layer0": "crythst:item/my_item"
  }
}
```

---

## 4. Rendering Flow (Two Passes: Real Model + Star Mask)

The star model no longer "replaces all of the original model's RenderTypes and draws a single pass". `StarItemModelRenderer#submit`
submits twice for **the same set of geometry and the same pose**:

### 4.1 First Pass: Real Model

1. **Model baking**: `StarItemModelRenderer.Unbaked#bake(BakingContext)` converts the context into
   `ItemModel.BakingContext` and retrieves the `ModelBaker`.
2. **Bake the base geometry**: `resolvedModel.bakeTopGeometry(textureSlots, baker, BlockModelRotation.IDENTITY)`
   yields a `QuadCollection`. The quads obtained here are exactly identical to normal item rendering.
3. **Submit the real model as-is**: use `ItemQuads.split(originalQuads)` to group by solid/translucent,
   keeping each quad's original `itemRenderType()`, `itemGlintRenderType()`, tint,
   `shadeDirectionOverride`, and `lightEmission`. `submitItem` uses
   `hasFoil ? FoilType.STANDARD : FoilType.NONE` and the passed-in `outlineColor`.
   As a result, cutout/translucent, enchantment glint, outline, lightmap, overlay, and depth writes are all consistent with normal items.

### 4.2 Second Pass: Star Mask Overlay

4. **Replace the overlay's RenderType**: `withStarShader` rebuilds only
   `BakedQuad.MaterialInfo.itemRenderType()`, selecting based on whether the original quad is transparent:
   * Original quad does not blend → `crythst_star` (opaque, goes into the solid stage);
   * Original quad blends → `crythst_star_translucent` (blended, goes into the translucent stage).
5. **Pipeline**: `StarRenderTypes.buildPipeline()` starts from
   `RenderPipelines.item(new RenderPipelines.ItemParameters(variant, stage))`, choosing the
   cutout variant for opaque quads and the translucent variant for blended quads (including the
   non-OIT `null` stage and per-`OitStage` variants). It copies the base bind-group layouts,
   vertex formats, color target states, topology, polygon mode, culling and push-constant size,
   then changes the shaders to `crythst:core/star`, defines `STAR_MASK_ONLY` (plus the `OIT`
   defines for OIT stages), and sets the depth state to
   `DepthStencilState(GREATER_THAN_OR_EQUAL, writeDepth = false)`. The `RenderType` is built with
   `RenderSetup.nonOitBuilder(...)` for the opaque variant and
   `RenderSetup.builder(StarRenderTypes::translucentPipeline)` for the translucent variant; the
   pipeline layout binds `RenderPassLayouts.COLOR_DEPTH` / `COLOR_ONLY`.
6. **Submit the overlay**: the second `submitItem` uses the same geometry and pose, with `FoilType.NONE` and
   `outlineColor = 0`. The fragment shader first discards pixels with `alpha < 0.05`, then discards all **non** pure-black
   effect-mask pixels; only "opaque near-black" pixels are drawn as the starfield/purple recessed walls, with alpha forced to 1.

### 4.3 Depth and Ordering

* **No hardware stencil test**: RenderPearl's `DepthStencilState` does not expose stencil operations.
  Here the **depth buffer written by the real model** serves as the silhouette mask. The overlay uses exactly the same
  geometry, so its depth values match the real model pixel for pixel.
* **No depth writes**: the overlay only performs a `GREATER_THAN_OR_EQUAL` depth test (reverse Z),
  with `writeDepth = false`. Therefore:
  * Stars cannot pass through the real model: overlay geometry behind/on the back of the real model is rejected by the depth test;
  * Stars cannot pass through closer world/UI geometry: closer depth is greater, so the test fails;
  * There is no z-fighting: the overlay does not write depth and does not compete with the real model for depth values; only "effect mask" pixels have their
    color rewritten, so there is no outline/halo.
* **Stage consistency**: the real model and overlay of solid quads are both in the solid stage; translucent quads are both in the
  translucent stage. `ItemFeatureRenderer` merges consecutive geometry by RenderType, but the real model's
  RenderType always appears before the overlay, so all real solid geometry is drawn first, then the overlay.
  The translucent stage is sorted by distance, and two submissions with the same pose are stably ordered by submission order (real model first).
* **Multiple surfaces**: for models with multiple faces, such as cubes, the overlay on the back face has greater depth than the front face and is rejected by the depth test;
  stars only appear on the currently visible surface and do not "bleed through" to the back.
* **Contexts**: GUI, first-person hand, dropped items, item frames, and block special rendering all go through
  `ItemStackRenderState#submit`, so they automatically get the same two-pass behavior. The GUI item atlas and
  picture-in-picture both have independent depth attachments; `ItemModelBlockRenderer` also reuses the item path.
* **Enchantment glint**: the real-model pass handles glint (using the original `itemGlintRenderType`); the overlay uses
  `FoilType.NONE`, so it neither stacks a second glint nor draws glint into non-mask regions.

`CrythstRenderTypes` is placed in the `net.minecraft.client.renderer.rendertype` package (added in 26.4.1)
so that it is in the same package as `RenderType` and can call the package-private
`RenderType.create(String, RenderSetup)` directly, avoiding a Mixin accessor or reflection. Fabric API's
transitive access widener also widens that method to public, but keeping this bridge class lets the
implementation avoid depending on that widening.


---

## 5. Texture Conventions

The texture serves both rendering passes: the real-model pass samples the texture as-is; the star overlay only recognizes the "effect mask".

| Texture pixel | Real model | Star overlay |
| --- | --- | --- |
| **Transparent silhouette** (alpha < 0.05) | Discarded by cutout/alpha | Discarded; no pixels written |
| **Fully transparent region enclosed by the silhouette** | Transparent | Discarded; transparent black `(0,0,0,0)` never counts as a mask |
| **Pure-black mask** (RGB ≈ 0, alpha > 0.5) | Drawn normally as black | Recessed starfield: procedural star field + purple side walls, emissive (skips the lightmap), alpha = 1 |
| **Semi-transparent near-black edges** (bilinear/mipmap transition) | Blended normally | Absorbed within the mask tolerance `MASK_TOLERANCE = 0.1`; alpha must be > 0.5 |
| **All other colors** | Sample the original texture normally, affected by vertex color, lightmap, fog, and enchantment glint | Discarded (`STAR_MASK_ONLY`), leaving the real model completely uncovered |

The silhouette mask is not in the texture, nor is a separate mask texture generated: **the depth buffer written by the real model is the silhouette mask**,
and the overlay uses the same geometry to perform a `GREATER_THAN_OR_EQUAL` depth test. The texture is only responsible for determining "which visible pixels are starfield windows".

Key points:

* **Transparent silhouette**: leave at least 1px of fully transparent border outside the item silhouette, and do not "outline" edge pixels with semi-transparent black,
  otherwise they will be treated as near-black mask. Pixels with `alpha 0.05~0.1` produced by bilinear blending at the silhouette will still be rendered; do not
  set the threshold back to 0.1 for the sake of "cleanliness".
* **Pure-black mask**: draw the regions where you want starfield/recess as opaque `#000000`; do not use `#00000000` (transparent black) as the mask,
  since it will be discarded early by `alpha < 0.05` and will also fail the alpha > 0.5 mask check.
* **Leave margin around the mask**: the ray marching for the recessed walls looks for a mask exit within the texture, so the mask region needs non-mask
  pixels around it to avoid sampling neighboring textures in the atlas.
* The same texture can also be used for block items (`CUBE_ALL`, etc.); the perspective relationship is computed from the real geometry and does not depend on a fixed UV layout.
* The pure-black mask region is still black during the real-model pass; if the overlay fails the test due to a custom depth state, the user sees a
  black window rather than visual corruption/see-through, which is a safe degradation.

---

## 6. Notes and Limitations

* The base model must bake at least one quad, otherwise the item is invisible; `StarItemModelRenderer` logs a
  `baked zero quads` warning.
* Special models do not receive `ItemDisplayContext`; when you need to switch models by context, use vanilla
  `ItemModelUtils.select(new DisplayContext(), ...)` to select on the outer layer (each branch attaches its own star special model).
* Custom `RenderType`s participate in the model baking worker threads; `StarRenderTypes` uses `ConcurrentHashMap`
  to cache `(atlas, translucent)` and uses double-checked locking to initialize the opaque/translucent pipelines and OIT pipeline set.
* The shaders depend on vanilla uniforms such as `GameTime` (twinkle animation), `ScreenSize` (starfield aspect ratio and ray construction), and `ProjMat`
  (inverse projection); do not remove these uniforms or change the vertex format in a custom pipeline.
* **No hardware stencil**: RenderPearl does not expose stencil, so the silhouette mask is provided by the real model's depth buffer. The standard
  item RenderTypes (`ITEM_CUTOUT` / `ITEM_TRANSLUCENT`) both write depth, so the two-pass approach works. If
  a custom special model replaces `itemRenderType` with a RenderType that does **not write depth**, the overlay loses a
  reliable silhouette mask: it can only test against world depth and may be incorrectly occluded or appear behind translucent objects. Do not
  use star on such models; the standard star path does not modify the real model's depth state.
* **OIT**: the translucent overlay carries an `OitPipelineSet`. If a custom star shader removes the
  `OIT_ALPHA_ONLY` / `OIT_ACCUMULATE` branches, it will crash when `useImprovedTransparency` is enabled.
* **The overlay does not write depth**, so it produces no z-fighting/halo and does not occlude subsequent geometry. The cost is that: if the same pixel has
  multiple coplanar star windows (for example, a custom model that deliberately overlaps them), they overwrite each other in submission order and the last one is shown;
  standard cube/plane models have no such coplanar overlap.
* **The recess is a shading effect, not real geometric depth**: the purple side walls and "recessed bottom" come from ray-plane intersection in the fragment shader,
  and the overlay's depth always equals the real model surface. Therefore the recessed walls do not actually occlude other geometry, nor do they leave a
  cavity in the depth buffer; their perspective relationship only holds inside the starfield window. This is separate from "stars cannot penetrate the model/world": the latter is guaranteed by
  the overlay testing against the real model's depth.
* **Glint is in the real-model pass**: starfield window pixels are covered by the overlay, so the stars themselves have no enchantment shimmer; model pixels outside the stars
  retain the vanilla glint. This is an intentional trade-off to avoid stacking two glint layers.
* This implementation targets 26.4.1's `SubmitNodeCollector#submitItem` and the OIT pipeline; when upgrading Minecraft you need to re-check
  the semantics of `ItemQuads.split`, `RenderType#hasBlending`, and `OitPipelineSet`.

---

## 7. Differences from EnderTech

Naming and registration entry points are aligned with EnderTech, but **the rendering pipeline has been rewritten**:

| EnderTech | Crythst |
| --- | --- |
| `io.mikaple.endertech.client.models.*` | `io.mikaple.crythst.client.render.star.*` (registration entry point in `client.render.item.*`) |
| `EnderTechRenderTypes.create` | `CrythstRenderTypes.create` |
| `Endertech.id("core/star")` | `CrythstItemSpecialRenderers.STAR_SHADER` |
| `Endertech.id("star_item")` | `CrythstItemSpecialRenderers.STAR_PIPELINE` |
| `ender_tech_star` | `crythst_star` / `crythst_star_translucent` |
| `ender_tech:star` | `crythst:star` |
| `assets/ender_tech/shaders/core/star.*` | `assets/crythst/shaders/core/star.*` |
| Call `ID_MAPPER.put` directly in `EndertechClient` | `CrythstItemSpecialRenderers.register()` (idempotent) |

EnderTech's single-pass star shader handles both the real model and the effect, and writes depth using a blendable color target;
Crythst changes to "one real-model pass + a mask overlay that does not write depth", so the GLSL and RenderTypes are no longer byte-for-byte identical.
