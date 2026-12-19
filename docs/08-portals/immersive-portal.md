# Immersive Portal

> **Status (2026-11-22, second rewrite): the default path has changed to same-frame, same-FBO target-world rendering +
> per-pixel portal-opening mask.** The old "offscreen texture → quad" path has been removed from the default implementation, leaving only
> the explicit `-Dcrythst.portal.offscreenFallback=true` debug escape hatch; this article no longer describes it as a seamless solution.
> Design rationale: [`seamless-portal-replication.md`](seamless-portal-replication.md);
> Implementation details: [`portal-rendering.md`](portal-rendering.md).

Status: **v2 same-frame portal implemented** (server-authoritative teleport / client-side continuous prediction / independent target camera
`LevelRenderState` / main color+depth framegraph pass / polygonal per-pixel portal opening / exit-plane clipping /
2-level recursion / multiplayer snapshot sync / moving portal pose). Cross-dimension **teleport** works, cross-dimension **rendering** is still unavailable;
the destination side still needs an independent `ViewArea` for distant sections; there is no hardware stencil (RenderPearl does not expose stencil
state), so an equivalent mask + composite implementation is used.

This article retains the v1 coordinate/transform/command/persistence descriptions, but from Section 8 onward it has been rewritten to reflect the actual v2 implementation and limitations.

---

## 1. Code Locations

| Path | Purpose |
| --- | --- |
| `physics/portal/PortalPlane.java` | Portal plane: origin, normal, right/up basis, width/height, local↔world coordinates, plane trigger volume |
| `physics/portal/Portal.java` | Portal definition: stable UUID, name, dimension, plane, link id |
| `physics/portal/PortalSnapshot.java` | Cross-thread read-only snapshot (server → client) |
| `physics/portal/PortalSavedData.java` | World save data: stable UUID/name/dimension/plane/link (NBT SavedData) |
| `physics/portal/PortalTransform.java` | Rigid-body rotation from entrance plane to exit plane, point/direction/quaternion transforms, yaw/pitch conversion |
| `physics/portal/PortalManager.java` | Static registry, create/link/remove/list, server tick and lifecycle registration |
| `physics/portal/PortalCrossing.java` | Front→back plane crossing detection (previous tick sample point → current sample point) |
| `physics/portal/PortalTeleporter.java` | Per-tick entity/player/physics body crossing, cooldown and recursion protection |
| `integration/fabric/portal/PortalCommand.java` | `/crythst portal ...` command (merged into the existing `/crythst`) |
| `client/render/portal/PortalClientCache.java` | Immutable snapshot cache readable by the render thread |
| `client/render/portal/PortalClientView.java` | Client tick refreshing snapshots from the integrated server |
| `client/render/portal/PortalRenderManager.java` | Per-frame target state extraction, framegraph pass registration, recursive layer orchestration |
| `client/render/portal/PortalVisibility.java` | Independent target `LevelRenderState` extraction + bounded target section selection |
| `client/render/portal/PortalRenderPass.java` | Target world drawing within the main color+depth, mask, snapshot/composite |
| `client/render/portal/PortalMaskGeometry.java` | Pure math: polygon projection, near-plane clipping, screen bbox |
| `client/render/portal/PortalPassRenderTypes.java` | `crythst:portal_mask` / `crythst:portal_composite` pipelines |
| `client/render/portal/PortalCrossingController.java` | Client-side continuous same-dimension crossing prediction (server remains authoritative) |
| `client/render/portal/PortalRecursion.java` | Pure policy for recursion depth and ancestor exclusion |
| `client/render/portal/PortalViewCamera.java` | Link transform, target camera pose, exit oblique near-plane projection/frustum |
| `client/render/portal/PortalSectionVisibility.java` | Bounded section selection and budgeted compilation (without moving the shared ViewArea) |
| `client/render/portal/PortalSurfaceRenderer.java` | Debug outline only; the default path no longer submits textured quads |
| `client/render/portal/PortalProjection.java` | Projection consistent with the main pass (bob/hurt/spin) |
| `client/render/portal/PortalCaptureSettings.java` | System properties, recursion limit, debug switches |
| `client/render/portal/PortalRenderDiagnostics.java` | Rate-limited logging, timings |
| `client/render/portal/PortalTeleportFade.java` | Optional debug fade (disabled by default) |
| `mixin/client/PortalCaptureMixin.java` | Extracts the target state after `LevelExtractor.extract` returns |
| `mixin/client/PortalCameraAccessor.java` | Temporarily sets/restores the real `Camera` pose and frustum |
| `mixin/client/PortalLevelRendererMixin.java` | Injects `crythst_portals` into the framegraph after `addMainPass` |
| `client/render/portal/PortalRenderer.java` | Client entry-point facade (pipeline/event registration) |
| `resources/assets/crythst/shaders/core/portal_mask.*` | Screen-space portal-opening mask |
| `resources/assets/crythst/shaders/core/portal_composite.fsh` | Restores the main-frame snapshot outside the mask |

The old offscreen classes (`PortalViewTarget` / `PortalViewTexture` / `PortalViewRegistry` /
`PortalCaptureScheduler` / `PortalRenderTypes` / `portal_view.fsh`) are retained but **not on the default path**;
they are only historical/debug code and must not be described as a seamless implementation.

---

## 2. Registration (Two Entry Points Must Be Added Manually)

The files added in this milestone do not take effect automatically; you need to add the following two lines to the existing entry points (those two files were not edited this time):

### `CrythstFabric#onInitialize()`

It is recommended to place it **after** `PhysicsTicker.register();` so that the portal tick runs after the physics tick:

```java
io.mikaple.crythst.physics.portal.PortalManager.register();
```

Full context:

```java
CommandRegistrationCallback.EVENT.register(CrythstCommand::register);
PhysicsTicker.register();
io.mikaple.crythst.physics.portal.PortalManager.register();   // <-- 新增
ServerLifecycleEvents.SERVER_STOPPED.register(server -> { ... });
```

`PortalManager.register()` internally registers:

- `CommandRegistrationCallback` → `/crythst portal ...`;
- `ServerTickEvents.END_SERVER_TICK` → teleport detection;
- `ServerLifecycleEvents.SERVER_STOPPED` → clears portals and the cooldown table.

### `CrythstClient#onInitializeClient()`

```java
io.mikaple.crythst.client.render.portal.PortalRenderer.register();
```

It is recommended to place it after `StructureSync.registerClient();`, near the existing `LevelRenderEvents` registration.
`PortalRenderer.register()` registers the client tick snapshot refresh, continuous crossing prediction, and the
`LevelRenderEvents.BEFORE_GIZMOS` debug outline callback; target state extraction is triggered by
`PortalCaptureMixin` injecting into the RETURN of `LevelExtractor.extract`,
and the framegraph pass is registered by `PortalLevelRendererMixin` injecting into the RETURN of `LevelRenderer.addMainPass`
(both mixins are already in `crythst-client.mixins.json`).

### Command Registration Notes

`PortalCommand` registers its own `crythst` literal root node. Brigadier merges
`CommandNode`s by name, so it merges with the existing `CrythstCommand`'s `/crythst` into
`/crythst status ... portal create ...`, without modifying `CrythstCommand`.

---

## 3. Commands

Requires gamemaster (OP) permission or the corresponding `crythst.portal.*` permission node.

```text
/crythst portal create <name> [width] [height]
/crythst portal link <first> <second>
/crythst portal remove <name>
/crythst portal list
```

- `create`
  - Uses the command source entity's **eye position** + look direction; a non-entity command source uses the command position + 1.62.
  - The plane is placed **2 blocks** in front of the look direction.
  - Default size `2 x 3`, allowed range `0.5 .. 16`.
  - The plane normal follows the creator's look direction and defines the portal's positive direction.
- `link`
  - Bidirectional link; it first removes the existing links at both ends to avoid dangling references.
  - Cross-dimension links are also allowed: entities can cross dimensions, but physics bodies are skipped in v1 (see Limitations).
- `remove`
  - After removal, links from other portals pointing to it are automatically cleared.
- `list`
  - Lists name, dimension, origin, size, and link target.

Example:

```mcfunction
/crythst portal create a 2 3
/crythst portal create b 2 3
/crythst portal link a b
```

---

## 3.5 Persistence (v1)

Portal definitions are stored in the **overworld**'s `SavedDataStorage`, usually in the file
`world/data/crythst/portals.dat`. Client render temporary attachments (snapshot/mask) are not written to the save; they are regenerated from the plane data after loading.
Old saves' normals face the creator. On first load they are converted to the look direction at creation time, preserving the portal's position, outline, and links.

### Storage Format

```nbt
{
  version: 3,
  portals: [
    {
      id: "uuid-string",
      name: "north_gate",
      dimension: "minecraft:overworld",
      ox: 0.0, oy: 64.0, oz: 0.0,       // origin
      nx: 0.0, ny: 0.0, nz: 1.0,        // normal
      rx: 1.0, ry: 0.0, rz: 0.0,        // right
      width: 2.0,
      height: 3.0,
      linked: "other-portal-uuid"       // optional
    }
  ]
}
```

- `id` is a stable UUID; it does not change after restart.
- `linked` stores only the link id; the target side's plane/dimension come from the target portal's own persisted record.
- Corrupt/missing-field entries are skipped on read and logged.
- When the link target does not exist, the link is automatically removed; a one-way link is repaired to bidirectional when the target is idle, otherwise it is removed.
- Loading happens at `SERVER_STARTED`, before any teleport tick.
- `create` / `link` / `remove` call `markDirty()` immediately; `BEFORE_SAVE` and `SERVER_STOPPING` also flush the save.
- `SERVER_STOPPED` clears the in-memory registry and cooldown table.

### Entry Point

The existing entry point needs no new line; `PortalManager.register()` already includes the persistence lifecycle:

```java
PortalManager.register();
```

> Note: that line in `CrythstFabric` is currently located before `PhysicsTicker.register()`, so teleport detection runs before the physics step;
> it uses the committed pose from the previous physics step, and then physics continues advancing this tick. Functionally it is fine; if you need strict
> "after physics" ordering, move that line after `PhysicsTicker.register()` (no other code changes needed).

---

## 4. Plane and Coordinate Conventions

`PortalPlane` uses a right-handed basis `(right, up, normal)` satisfying:

```text
normal = right x up
```

Local coordinates are centered on the plane center, in meters:

```text
x = 沿 right      ∈ [-width/2, +width/2]
y = 沿 up         ∈ [-height/2, +height/2]
z = 沿 normal     （z > 0 为正方向一侧）
```

Derived from the creator's look direction `look`:

```text
normal = normalize(look)
right  = normalize(worldUp x normal)
up     = normalize(normal x right)
origin = eye + 2 * look
```

When the look direction is nearly vertical, `(0,0,1)` is used as the `worldUp` fallback to avoid a degenerate basis.

The trigger volume is a rectangular slab of thickness `±0.35`:

```text
|z| <= 0.35
|x| <= width/2
|y| <= height/2
```

Portal v1 is a **virtual plane**: it requires no frame blocks and neither breaks nor places blocks.

---

## 5. Link Transform Math

Let the entrance plane be `A` and the exit plane be `B`, with bases `(rA, uA, nA)` and `(rB, uB, nB)` respectively.
The link rotation `Q` satisfies:

```text
Q * nA =  nB
Q * uA =  uB
Q * rA =  rB
```

This is a **pure rotation** (determinant `+1`), not a mirror. Equivalently, in entrance local coordinates:

```text
exitLocal = (x, y, z)
```

Crossing along the entrance's positive direction (local `z` from negative to positive) exits along the exit's positive direction. For a reverse crossing,
the same transform makes the entity exit along the exit's negative direction. The in-portal camera also uses this transform, so the preview and the forward direction after crossing
are consistent. Two portals created with the same orientation preserve the player's orientation; when the orientations differ by 90°, the player also turns 90°.

Position and direction transforms:

```text
pB = originB + Q * (pA - originA)
vB = Q * vA
qB = Q * qA
wB = Q * wA        （v1：角速度按向量旋转）
```

`PortalTransform` also provides:

- `transformPoint` / `transformDirection` / `transformRotation`;
- `inverse()` (for reverse crossings);
- `viewDirection(yaw, pitch)` and `yawPitch(direction)`, used for entity orientation transforms.

Minecraft orientation conventions:

```text
dir = (-sin(yaw)cos(pitch), -sin(pitch), cos(yaw)cos(pitch))
yaw   = atan2(-dir.x, dir.z)
pitch = -asin(dir.y)
```

### Exit Push-Out

After mapping, the position usually still lies inside the thin slab of the exit plane, so it is pushed out `0.6` blocks along the exit normal:

```text
side = sign(vB · nB)
如果速度几乎平行于平面：side = sign(entryLocal.z)
如果仍为 0：side = +1
pExit = pB + side * 0.6 * nB      // 物理体
```

The player's foot point is based on `T(eye) - (0, eyeHeight, 0)`. When latency or an oblique portal makes the eye or body center
land on the other side of the exit, only the normal component is corrected to the side of this crossing. Non-player entities are offset by 0.05 blocks along the transformed motion direction,
and physics bodies by 0.6 blocks.

Each entity/physics body also has a **10 tick cooldown**, and is guaranteed to teleport at most once per tick, preventing the
exit plane from immediately sending the object back to the entrance.

---

## 6. Entity / Player Crossing

The teleport pass in the server tick:

1. Iterate portals by dimension, processing only portal pairs with a valid `linkedPortalId`.
2. For each entity:
   - Use the **previous tick sample point → current sample point** line segment to detect **bidirectional** plane crossings
     (`PortalCrossing.findCrossing`), requiring the intersection point to be inside the `PortalShape` polygon; the 0.35-thick bounding-box center slab is no longer used;
     on crossing, a rate-limited log is recorded (portal, before/after signed distance, inside, result); when a player is within
     4 blocks of a portal, at most one attempt log per player per second is emitted, including body/eye inside, cooldown,
     and link resolved;
   - All entities use the **bounding-box center** (foot point + height/2) as the crossing sample point, both currently and on the previous tick;
     this way even if the 2-block portal polygon is entirely below the eyes (centered on the look direction at creation), the torso can still trigger it;
     visually this also matches "teleport when about half the body has crossed the plane";
   - Filter out removed, dead, spectator, passenger, `noPhysics`, `Display`, and ender dragon parts;
   - Compute `vB`, `qB`, the target point, and the exit push-out;
   - Preserve `fallDistance` and `onGround` (reasonable approximation).
3. The player target point is computed from the **eye position**: `feet = T(eye) - (0, eyeHeight, 0)`, with **no extra offset added**,
   so that the vanilla camera is exactly at `T(eye)` at the moment of crossing, keeping the view relative to the portal continuous. Non-player entities are offset by
   0.05 blocks along the transformed motion direction (automatically landing on the corresponding side of the exit).
4. How it is applied:
   - **Same-dimension player**: `ServerPlayer.connection.teleport(PositionMoveRotation, Set.of())`,
     sending position, transformed velocity, and yaw/pitch together to avoid losing momentum at the portal seam;
   - **Same-dimension other entities**: `setPos` + `setYRot` / `setXRot` + `setOldPosAndRot` +
     `setDeltaMovement`;
   - **Cross-dimension**: construct `TeleportTransition(targetLevel, pos, velocity, yaw, pitch,
     Set.of(), DO_NOTHING)` and call `entity.teleport(...)`. The teleport transition directly carries the
     transformed velocity.
5. `ENTITY_READY` records the UUID's cooldown expiry tick; cleared when the server stops.

### Client-Side Continuous Crossing

`PortalCrossingController` detects same-dimension portals at the end of the client tick using the same "previous tick → current tick" body-center line segment
test. On crossing, it immediately applies the same `PortalTransform` to the local player: position (foot point back-computed from `T(eye)`),
velocity, yaw/pitch, `oldPosAndRot`, `fallDistance`, `onGround`. The camera therefore continuously enters the target space,
no longer waiting for the teleport at the end of the server tick.

After client prediction, it sends `crythst:portal_traversal` (containing only the swept samples before the transform, not the target coordinates).
The server re-validates the polygon crossing and player distance, then applies the same `T` itself and corrects via
`connection.teleport(...)`; if the determinations differ, the correction overrides the client prediction.
Cross-dimension crossings are not predicted on the client (the client cannot switch `ClientLevel`) and wait for the server dimension switch.
`PortalTeleportFade` is disabled by default and is only registered with an explicit `-Dcrythst.portal.fade=true`.

#### Smooth camera orientation through the portal

`PortalViewTransition` captures the camera orientation that was actually rendered on the previous frame, maps it through the portal transform into the
destination frame, and then slerps toward the post-teleport target over 220 ms with a smoothstep curve. This keeps the blend relative to the portal instead
of rotating across the entry world. The quaternion path is chosen along the shortest arc (the target is sign-flipped when the dot product is negative),
so crossing the quaternion double cover cannot spin the camera almost a full turn. It runs after `CameraGravityMixin` has composed the gravity frame, so it also covers an abrupt change of the
gravity **up** direction (a different destination dimension, or a portal plane whose local up differs from world up). Position remains continuous —
only the view direction is blended. The transition starts from the local same-dimension prediction, the server acknowledgement, and the
portal-plane crossing fallback, and is cleared on disconnect/world change.

Riding is handled by the vehicle carrying its passengers after crossing; same-dimension leashes are preserved, cross-dimension leashes are removed. Special entity logic in mods such as Create
remains future compatibility work.

---

## 7. Physics Body / Structure Crossing

For same-dimension links, iterate `PhysicsWorld.bodies()`:

- Skip:
  - `userData instanceof TerrainBody`;
  - `BodyType.STATIC`;
  - `removeRequested()` / `!inWorld()`.
- Use the body OBB center/previous tick center line segment to test the entrance plane trigger volume (fast bodies use swept detection).
- For `userData instanceof PhysicsStructure`:
  - Transform `structure.pose()` (structure origin + rotation),
  - `structure.teleport(newPose)` (internally syncs the render pose),
  - Write back the body's linear/angular velocity and activate it.
- For ordinary bodies:
  - `body.teleport(new Transform3d(pos, rot))`,
  - Write back the linear/angular velocity and activate it.

Each body uses `dimension + bodyId` as the cooldown key, with a 10 tick cooldown and once per tick.

Limitation: a large structure is only teleported when its **center of mass/OBB center** enters the trigger volume; the structure is not
tested block by block. With cross-dimension links, physics bodies do not move (the physics world is per-dimension), and this is indicated in the command feedback.
Physics body transforms include the full pose (position + rotation), linear velocity, and angular velocity; if there is a per-body `gravityOverride`,
it is also rotated by the same `T` (equivalent to an up/gravity direction transform).

---

## 8. Rendering v2: Same Frame, Same FBO, Target Camera

The default path no longer renders the target world into a per-portal offscreen texture, nor draws quads. The flow is:

```text
LevelExtractor.extract (主相机)
  └─ RETURN: PortalRenderManager.onExtractEnd
       ├─ PortalViewCamera.build
       │    T(mainCamera) + 出口平面斜近平面投影
       ├─ PortalVisibility.extract
       │    ├─ 换入独立 LevelRenderState
       │    ├─ 换入目标相机可见 section（不移动共享 ViewArea）
       │    ├─ 临时把真实 Camera 指向目标相机
       │    ├─ 嵌套 LevelExtractor.extract（guard 防递归）
       │    └─ finally 恢复全部共享状态
       ├─ PortalMaskGeometry.build（投影 + w>0 裁剪 + 三角化）
       └─ 递归层 2：目标相机里再看到一个 portal 时重复以上步骤

LevelRenderer.addMainPass
  └─ RETURN: FrameGraphBuilder.addPass("crythst_portals")
       ├─ readsAndWrites(LevelTargetBundle.main)   // 主 color+depth
       └─ executes PortalRenderPass.render

PortalRenderPass（每个 portal/层）
  1. 保存主 color+depth 到该层 snapshot
  2. 把洞口多边形画到该层 mask
  3. mask 对 snapshot depth 做 reverse-Z 深度测试；只标记真正可见的洞口像素
  4. 用同一洞口多边形把主 depth 写成远平面（不写颜色）
  5. 主 color 填目标雾色（全屏，composite 会恢复洞口外）
  6. 目标天空（SkyRenderer.render）
  7. 目标地形/实体/方块实体/粒子/云/天气/世界边界
     直接画进主 color+depth，renderArea 限制在洞口 bbox
  8. composite：mask 内保留目标像素，mask 外恢复 snapshot
  9. depth-restore：只在 `mask * parentMask` 外把 snapshot depth 写回，
     洞口内保留目标深度（供第 2 层遮挡）
```

Key points:

- **The same FBO**: the entrance world view and the target world use the same main color+depth; there is no longer
  `mainRenderTarget()` redirection, nor a per-portal `TextureTarget`.
- **Per-pixel opening**: the opening is a real polygon, rasterized by the GPU, not a rectangular texture.
- **Independent target camera state**: `PortalVisibility` creates a new `LevelRenderState` for the target camera,
  with visible sections coming from the existing main storage; the shared `ViewArea` is not moved.
- **Exit clipping**: `PortalClip.obliqueNearPlane` turns the exit plane into the near plane, so geometry behind the exit
  cannot leak in.
- **2-level recursion**: the layer-2 mask is multiplied by the layer-1 mask, so it cannot be drawn outside the outer opening.
- **Performance**: target terrain/entity fill is limited to the opening bbox; but the snapshot and target sky are still fullscreen.

### Why Not Hardware Stencil

RenderPearl's `DepthStencilState` has only:

```java
depthTest, writeDepth, depthBiasScaleFactor, depthBiasConstant
```

There is no stencil compare/reference/write-mask/pass-op; `RenderPassDescriptor` also has no
stencil attachment parameter. This project therefore uses **mask attachment + composite** as an
equivalent per-pixel opening implementation, and states this explicitly in the documentation rather than calling it hardware stencil.

### Target-Side Visibility

`PortalSectionVisibility` can only select sections from the `ViewArea` storage already present for the main camera,
and does not move the shared `ViewArea` to the target side (moving the center in 26.4.1 resets section meshes).
Therefore the target side must already be within the main camera's render distance and loaded; distant target sides and cross-dimension target sides still need an
independent `ViewArea` / chunk ticket.

---

## 9. Current Implementation and Limitations

Implemented:

- Same-dimension, same-frame, same-FBO target world rendering;
- Polygonal per-pixel opening (mask + composite performing a reverse-Z depth test against each layer's scene depth,
  not a rectangular texture);
- Opening depth cleared by polygon, snapshot depth restored outside `mask * parentMask`;
- Exit plane oblique near-plane clipping;
- Target-side terrain, entities, block entities, particles, sky, fog, clouds, weather, world border;
- 2-level recursion (the layer-2 mask depth-tests against the layer-1 target depth and is not penetrated by layer-1 target-side geometry);
- Same-dimension client-side continuous crossing prediction + server-authoritative correction;
- Player/ordinary entity/projectile swept crossing, vehicle passengers, physics body pose/velocity/angular velocity, cross-dimension entity teleport;
- 10 tick cooldown and exit anti-reentry;
- Full multiplayer snapshot sync (including shape/link/pose);
- `PortalManager.move` to move portals, and per-tick/per-frame automatic following of `PortalManager.attach`/`detach` with
  `PortalAnchor` (server uses `PhysicsStructure#pose()`,
  client uses `ClientStructureCache#interpolatedPose`);
- Cross-dimension **teleport** (entities).

Not implemented / limited:

- **Cross-dimension rendering**: the client has only one `ClientLevel`, and `PortalSnapshot.viewableIn`
  filters out cross-dimension targets. Cross-dimension portal traversal is done by the server, and the client waits for the dimension switch.
- **Distant target sections**: there is no independent target `ViewArea` / chunk ticket.
- **Hardware stencil**: RenderPearl does not expose stencil state, see Section 8.
- **OIT / see-through / always-on-top**: the target pass only uses classic opaque/translucent
  and the solid/translucent/after-terrain feature phase; advanced transparency stages are not replicated.
- **Block breaking overlay, transient block, target-side gizmo**: not submitted.
- **Automatic binding of moving portals**: implemented (`PortalAnchor`: carrier body id + carrier-local plane;
  the server samples the carrier pose every tick and the client every frame); `/crythst portal attach|detach` controls binding.
  Relative velocity inheritance inside the carrier and cross-dimension carriers remain future work.
- **Cross-dimension physics bodies**: the physics world is per-dimension; cross-dimension physics bodies are currently skipped.
- **Water/leash details**: cross-dimension teleport removes the leash; same-dimension teleport preserves it, delegated to the vanilla leash tick.
- **In-game automated tests/screenshot regression**: this repository has no Fabric client-gametest, and `runClient` was not run this time;
  pure math tests already cover mask, recursion, swept crossing, camera continuity, and transforms.
- **Performance budget**: target-pass fill depends on the opening bbox, but snapshot, target sky,
  composite, and depth-restore are still fullscreen; target section extraction still costs per the target visible set.
  The chunk section UBO has been changed to independently preallocated storage written during the extraction stage, avoiding per-frame rebuilds and log spam.
  It needs to be measured on the target machine; do not claim 3 ms without evidence.

---

## 10. Suggested Follow-Up TODOs

1. Independent target `ViewArea` / chunk ticket, to solve distant and cross-dimension rendering.
2. Change the target sky/cloud into scoped passes that accept `RenderPass.RenderArea`, removing the fullscreen snapshot.
3. If RenderPearl later exposes stencil state, replace the mask layer with a true stencil layer stack.
4. Fill in OIT, see-through, always-on-top, block breaking, and transient blocks for the target pass.
5. ~~Add `PhysicsStructure` per-tick pose binding for moving portals~~ (implemented, see Section 9);
6. Add a Fabric client gametest: fix A/B portals, record the camera position per frame and assert no jump greater than 0.5 blocks,
   and that the screenshot inside the opening contains target-side-only blocks while pixels outside the opening are unchanged.
