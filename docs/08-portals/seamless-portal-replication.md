# Seamless Portal Replication Roadmap Guide

> Status: design guidance (2026-11-22)  
> Applies to: Crythst 0.1.0 / Minecraft 26.4.1 / Fabric  
> Related: [Immersive Portal v1](immersive-portal.md) (current implementation), [TODO](https://github.com/Crythst/Crythst-lib/blob/main/TODO.md), [Architecture](../09-advanced/architecture.md)

## 0. Start with the Conclusion

The current `physics.portal` + `client.render.portal` implementation **is not a SeamlessPortals replica**; it is:

> Render the target world offscreen → apply the result as a texture to a quad → teleport the entity at the end of the tick.

It works well as a "portal-shaped live monitor view + teleporter", but it cannot achieve the core experience of a seamless portal:

- No per-pixel opening (stencil / mask);
- No correct per-frame parallax (the texture is only 2–10 Hz);
- No continuous camera crossing (teleport at the server tick);
- No recursion, multiplayer, moving portals, or cross-dimension rendering;
- The target world must fall within the main camera's `ViewArea`, otherwise only fog color remains;
- UVs overflow severely when close to the plane and are then `clamp`ed into stretching/white blocks.

**Decision of this guide: stop patching the offscreen-texture route.**  
If the goal is to replicate SeamlessPortals, the portal must be reimplemented as a **world-space rendering transform**, not a textured object.

---

## 1. Goals and Non-Goals

### 1.1 Goals

Build a truly seamless portal:

1. Looking through the entrance, the target world is rendered live **every frame** from the current camera.
2. When the player/entity crosses the plane, position, velocity, view direction, and gravity direction stay continuous, with no "teleport feeling".
3. Support arbitrary opening shapes (at least rectangles + polygons) and arbitrary orientations.
4. Support moving portals (mounted on physics structures).
5. Support same-dimension, cross-dimension, and multiplayer.
6. At least 2 levels of recursion (another portal can be seen inside the target world).
7. Compatible with the existing rendering pipeline, Sodium/Iris, entities/block entities/particles/fog/sky.
8. Performance scales with "the number of opening pixels", rather than redrawing the entire target world every frame.

### 1.2 Non-Goals (Do Not Do These at This Stage)

- Do not further optimize `PortalOffscreenPass`'s capture rate/resolution to "approach seamless".
- Do not make `PortalSurfaceRenderer`'s quad prettier.
- Do not keep binding portals to `LevelPhysics` / the auxiliary void level.
- Do not require the first version to support all mods; first guarantee vanilla + one shaderpack scenario.

---

## 2. Boundaries of the Current Implementation (Why It Cannot Be Fixed)

| Current state | Direct consequence |
|---|---|
| One `TextureTarget` per portal | Only records "a certain camera at a certain moment"; moving the view adds no new information |
| Capture interval 100–500 ms | 2–10 FPS, obvious latency/jitter |
| Surface is a rectangular quad | Cannot do non-rectangular openings, per-pixel clipping, or edge occlusion |
| Sections are only found within the main camera's `ViewArea` | When the target is beyond render distance/not loaded, only fog color remains |
| Capture clears with the main camera's fog color | When the target is empty, it is a white/fog-colored quad |
| `clamp` after UV overflow | When the camera is near the plane/close, the whole thing stretches and blurs into white |
| Crossing teleports at `END_SERVER_TICK` | Cannot eliminate the teleport feeling; relies on fade-in/fade-out to mask it |
| No portal network packets | Multiplayer clients cannot see portals |
| Physics world is per-dimension | Cross-dimension structures/physics bodies are infeasible |

The repository itself acknowledges these limitations: `08-portals/immersive-portal.md` §9 and the acceptance criteria in `TODO.md` are still largely `[~]`. This is not a gap that "fixing one more bug" can bridge.

---

## 3. Architecture Decisions (ADR)

### ADR-1: A portal is a "world rendering transform", not a "textured object"

**Decision:** Every frame, construct a portal camera from the entrance-to-exit rigid transform `T`, and draw the target world directly into the current frame's framebuffer, restricted to the opening using stencil/mask.

**Reasoning:**

- Only redrawing every frame gives correct parallax, depth, occlusion, and entity motion.
- All the limitations of the texture approach are the inevitable result of this wrong abstraction.

**Consequences:**

- Requires going deep into `LevelExtractor` / `LevelRenderer` / framegraph.
- Requires handling the target camera's render state, visible sections, entities, BEs, sky, particles, and fog.
- Can no longer rely on a single quad submission point at `BEFORE_GIZMOS`.

---

### ADR-2: The target world must be drawn in the same frame and the same FBO

**Decision:** Target world drawing happens inside the main pass, binding the main color+depth, rather than an independent offscreen target.

**Reasoning:**

- Sharing depth is required to correctly handle "occlusion before and after the opening".
- Only the same FBO allows using stencil, and recursion levels can be accumulated through stencil values.
- Avoids the extra blur/latency/state-isolation problems of "texture sampling → quad".

**Notes:**

- 26.4.1 rendering is render-state extraction + framegraph; you cannot simply call `LevelRenderer.render` again and be done.
- You need to extract a separate `LevelRenderState` (or equivalent structure) for the target camera, especially:
  - `visibleSections` / `nearbyVisibleSections`
  - Visible entities, block entities
  - Sky, clouds, weather, particles
  - camera/frustum/projection
- Reference implementation paths (read-only study; do not copy directly into an MIT project):
  - `qouteall/imm_ptl/core/render/renderer/RendererUsingStencil.java`
  - `qouteall/imm_ptl/core/render/FrontClipping.java`
  - `qouteall/imm_ptl/core/render/ViewAreaRenderer.java`
  - `com/warwa/seamlessportals/render/StencilPortalRenderer.java`
  - `com/warwa/seamlessportals/render/PortalContextSwitch.java`

---

### ADR-3: Server authoritative + client continuous

**Decision:**

- The client handles continuous prediction of the camera and movement;
- The server handles the final crossing determination, position correction, and state sync;
- Crossing is not "teleport after crossing the line", but "the camera continues moving through the transformed space, corrected after server confirmation".

**Reasoning:**

- Teleporting only at the end of the server tick necessarily has a jump of one frame or more.
- Fade-in/fade-out can only mask the problem, not solve it.

---

### ADR-4: Portals are independent of physics/void level

**Decision:** Portals belong to the level/render/world layer; `PhysicsStructure` only provides an "optional moving platform/moving portal carrier".

**Reasoning:**

- The current `LevelPhysics` is one physics world per dimension, which naturally conflicts across dimensions.
- The auxiliary void level is a block-logic copy, not a renderable target world view.
- Binding portals to physics structures couples the lifecycles of two complex systems.

---

### ADR-5: Licensing and Provenance

**Decision:** Do a license audit first, then decide between "reference architecture" and "reuse code".

- The SeamlessPortals repository root `LICENSE` is Apache-2.0, but it contains code from the qouteall/Immersive Portals lineage; do not assume the entire repository can be relicensed to MIT as a whole.
- If you only study the algorithms/architecture and rewrite it yourself, stay MIT.
- If you reuse files directly, retain copyright and license notices and handle compliance according to Apache-2.0.
- This article does not constitute legal advice.

---

## 4. Target Architecture

### 4.1 Module Breakdown

```text
physics/portal/
  PortalShape          洞口形状（矩形/多边形）+ 局部坐标系
  PortalTransform      入口↔出口刚体变换（点/方向/四元数/速度）
  PortalLink           双向/单向链接、稳定 UUID
  PortalRegistry       服务端注册表 + 持久化
  PortalTraversal      服务端权威穿越（实体/玩家/载具/投射物）

client/render/portal/
  PortalRenderPass     主 pass 内的 stencil + 目标世界绘制
  PortalCamera         相机变换、投影、近平面
  PortalClip           齐次空间近平面裁剪
  PortalVisibility     目标相机的 section/实体/BE 提取
  PortalMask           stencil/mask 写入与递归层管理
  PortalDebug          洞口/法线/递归层/性能可视化

physics/portal/network/
  PortalSync           S2C 定义/链接/移除/移动
  ClientPortalCache    渲染线程只读快照
```

### 4.2 Data Model (Illustrative)

```java
public record PortalShape(
        Vector3d origin,
        Vector3d right,
        Vector3d up,
        Vector3d normal,
        List<Vector2d> outline // 洞口局部多边形，至少 4 点
) {
    public boolean containsLocal(double x, double y) { ... }
}

public final class PortalLink {
    UUID id;
    ResourceKey<Level> dimension;
    PortalShape shape;
    UUID destinationId;
    boolean bidirectional;
}

public interface PortalTransform {
    Vector3d transformPoint(Vector3dc p);
    Vector3d transformDirection(Vector3dc v);
    Quaterniond transformRotation(Quaterniondc q);
    PortalTransform inverse();
}
```

Key constraints:

- `normal = right × up`, local `z` is along normal.
- The entrance-to-exit rotation satisfies:
  - `Q * nA = -nB`
  - `Q * uA = uB`
  - `Q * rA = -rB`
- Entrance velocity `-nA` maps to `+nB`, exiting from the outer side of the exit.

### 4.3 Rendering Flow (26.4.1)

```text
主帧:
  extract(mainCamera) → mainState

  for each visible portal (near-to-far):
      portalCamera = T * mainCamera
      destState    = extractDestination(portal.destination, portalCamera)

      bind main framebuffer (color + depth)
      writePortalShapeToStencil(portal.shape)       // GL_INCR / layer++
      clearDepthInsidePortal()
      setStencilTest(EQUAL, layer)
      setClipPlane(portal.plane)
      renderLevel(destState, portalCamera)
      restoreStencilAndClip()

  draw main HUD / gizmos
```

Key points:

1. **Do not reuse the main camera's `LevelRenderState`**. You must extract the target world state for the target camera.
2. **Do not move the shared `ViewArea`**. In 26.4.1, section storage resets meshes when the center changes; the target camera needs its own visible set/storage view.
3. **Near-plane clipping**: use the entrance plane as the clip plane to avoid seeing geometry behind the exit; when the camera is close to the plane, it must not disappear entirely.
4. **Recursion**: stencil values increase per layer; check the current layer count before drawing nested portals and fall back when exceeding the limit.
5. **Target world visibility**: the target side must already be loaded on the client; you need a chunk ticket / loading strategy, not "if it is in the main camera's ViewArea, it is there".

### 4.4 Camera and Crossing

```text
客户端每帧:
  camera = T(camera) when crossing begins
  keep velocity continuous
  fade = 0 (或极短)

服务端每 tick:
  if entity crossed plane inside shape:
      apply T to position/velocity/rotation
      mark cooldown
      send correction if client diverged
```

Must handle:

- Players, ordinary entities, dropped items, arrows, vehicles, passengers, leashes;
- High-speed projectiles: line-segment sweep (CCD), not just sampling the start/end points;
- Riding: passengers transform together with the vehicle;
- Custom gravity: use `T` to transform `up` at the same time, not just yaw/pitch;
- Prevent immediate re-entry at the exit: 10 tick cooldown + exit-side offset/velocity direction check.

### 4.5 Networking

Minimal packet set:

```text
S2C PortalDefinition  (id, dimension, shape, link, version)
S2C PortalLinkUpdate  (id, destinationId, version)
S2C PortalRemove      (id)
S2C PortalPoseUpdate  (id, pose, tick)   // 移动传送门
```

The client has a read-only cache; the render thread never touches server objects.  
Cross-dimension targets require the server to send target dimension information and keep the target chunks loaded.

---

## 5. Migrating from the Current Code

### 5.1 Keep

| File | Handling |
|---|---|
| `physics/portal/PortalPlane.java` | Keep the math, extend to `PortalShape` (polygon) |
| `physics/portal/PortalTransform.java` | Keep, add inverse/velocity/angular velocity tests |
| `physics/portal/PortalSavedData.java` | Keep persistence, add version migration |
| `physics/portal/PortalManager.java` | Keep the registry, split server/client |
| `physics/portal/Portal.java` | Keep the entity model |
| `integration/fabric/portal/PortalCommand.java` | Keep the command, add explicit coordinate/orientation creation |
| `physics/portal/PortalCrossing.java` | Keep as a math utility; rewrite server/client semantics |

### 5.2 Replace

| File | Reason |
|---|---|
| `client/render/portal/PortalOffscreenPass.java` | Remove the offscreen pass entirely |
| `client/render/portal/PortalViewTarget.java` | No longer need a per-portal offscreen texture |
| `client/render/portal/PortalViewTexture.java` | No longer wrap a RenderTarget as a texture |
| `client/render/portal/PortalSurfaceRenderer.java` | Change to stencil/mask opening drawing |
| `client/render/portal/PortalRenderManager.java` | Change to `PortalRenderPass` |
| `client/render/portal/PortalCaptureMixins` | Change to target camera extract hooks |
| `client/render/portal/PortalSectionVisibility.java` | Change to target-camera-only visibility |
| `client/render/portal/PortalTeleportFade.java` | Delete/downgrade to debug after continuous crossing |
| `physics/portal/PortalTeleporter.java` | Rewrite crossing semantics; no longer use end-of-tick teleport as the primary path |

### 5.3 Add

- `PortalShape` / `PortalMask` / `PortalRenderPass`
- `PortalVisibility` (target camera section/entity/BE extraction)
- `PortalClip` (homogeneous near-plane clipping)
- `physics/portal/network/*`
- In-game automated tests and screenshot regression.

---

## 6. Milestones (Each Step Must Have Exit Criteria)

### M0: Freeze and Baseline

- Stop adding features to the offscreen path; only fix crashes.
- Record the current baseline: 1080p single-portal frame time, capture time, screenshots.
- Complete the license/provenance audit.

**Exit:** Baseline data + a clear "which files to replace".

### M1: Shapes and Transforms

- `PortalShape` supports rectangles + polygons.
- Full unit tests for `PortalTransform`: point/direction/quaternion/velocity/angular velocity/bidirectional round trip.
- The client only draws the opening wireframe, not the target world.

**Exit:** Under arbitrary entrance/exit orientations, wireframe position, normal, and transform are consistent.

### M2: Direct Single-Portal Rendering (Same Dimension)

- Render the target world using `T(camera)` inside the main pass.
- Stencil write of the opening + depth clear + `EQUAL` drawing.
- Near-plane clipping.
- Independent target camera visibility; do not move the main `ViewArea`.
- Remove the offscreen texture path.

**Exit:**

- When the player moves left and right, the correct parallax is seen through the opening;
- Target-side terrain/entities/BE/sky/fog are correct;
- Outside the opening is completely unaffected;
- Single-portal 1080p incremental cost < 3 ms (target value, adjusted per machine).

### M3: Continuous Player Crossing (Same Dimension)

- The client camera continuously enters the target space;
- Server-authoritative correction, no longer relying on a black screen;
- `xo/yo/zo`, velocity, fallDistance, onGround, yaw/pitch are correct;
- Cooldown and exit anti-reentry.

**Exit:** In screen recordings the camera has no jump; high-speed/slow/oblique/backward portal crossings are all continuous.

### M4: Entities and Moving Portals

- Ordinary entities, dropped items, arrows (CCD), vehicles, passengers, leashes.
- Moving portals: `PortalShape` follows the `PhysicsStructure`'s interpolated pose.
- Structure/rigid-body crossing (same dimension).

**Exit:** Crossing portals on a moving platform does not jitter, stall, or lose velocity.

### M5: Multiplayer + Cross-Dimension + Recursion 2

- S2C portal definition/link/removal/pose.
- Cross-dimension target world view + chunk ticket.
- Stencil recursion 2 layers.
- Client read-only snapshots.

**Exit:** Dedicated server + 2 clients; both see the same portal; cross-dimension portal traversal does not crash.

### M6: Compatibility and Performance

- Basic Sodium/Iris/shaderpack compatibility.
- Translucency, shadows, particles, weather, fog.
- Performance profiling: opening pixel cost, section extraction, state switching.
- Regression tests and screenshot comparison.

**Exit:** In the target scenario there is no obvious flicker, light leak, or depth error; the performance budget is met.

---

## 7. Test Plan

### 7.1 Unit Tests (Keep and Extend)

- `PortalTransformTest`: round trip, inverse transform, velocity/angular velocity, arbitrary orientations.
- `PortalShapeTest`: polygon containment, boundaries, degenerate shapes.
- `PortalCrossingTest`: slow/fast/reverse/grazing.
- `PortalPersistenceTest`: version migration, corrupt data.

### 7.2 In-Game Automated Tests

Use Fabric client gametest or a scripted `runClient`:

1. Create two portals A/B with fixed positions and orientations.
2. Move the camera from 5 blocks in front of A to 5 blocks behind A, recording the camera position per frame.
3. Assert:
   - Position is continuous before and after crossing (no jump > 0.5 blocks);
   - Velocity direction is transformed by `T`;
   - The screenshot inside the opening contains blocks unique to the target side;
   - Pixels outside the opening are unchanged.
4. Recursion 2 layers: place another portal in the target world and assert the second layer is visible.
5. Performance: run 600 frames in a fixed scenario and record 1% low / average frame time.

### 7.3 Visual Regression

- Save a set of fixed-camera screenshots per milestone:
  - Facing directly, oblique view, close up, crossing moment, opening edge.
- Compare target-side unique colors/patterns, to avoid "a white block also counts as passing".

### 7.4 Failure Mode Checklist

| Symptom | Check first |
|---|---|
| White block/fog color | Whether the target world is loaded; target camera visibility; clear color; whether the target is drawn at all |
| Black block | Whether stencil is written; whether the FBO is bound; depth test; color mask |
| Stretching/blur | UV/projection matrix; near-plane clipping; whether the old texture reprojection is still used |
| Light leak at the opening | Stencil test/depth clear; clip plane |
| Target world appears outside the opening | Stencil not taking effect / FBO switching error |
| Recursion flicker | Stencil layer management; capture/draw order |
| Portal traversal jump | Client prediction; server correction; `xo/yo/zo` |
| Target world stutter | Whether all sections are re-extracted every frame; whether the shared ViewArea was moved |

---

## 8. Debugging and Switches (Suggested)

Keep/add:

```text
-Dcrythst.portal.render=false          关闭 portal 渲染
-Dcrythst.portal.stencil=true          强制 stencil 路径
-Dcrythst.portal.debugMask=true        可视化 stencil/mask
-Dcrythst.portal.debugClip=true        可视化近平面裁剪
-Dcrythst.portal.recursion=2           递归上限
-Dcrythst.portal.trace=true            每帧输出 portal pass 时间/层数
```

Log only one aggregated line at a time to avoid log spam:

```text
[portal] visible=2 layer=1 sections=... extract=...ms draw=...ms total=...ms
```

---

## 9. Risks

1. **26.4.1 render-state extraction changes quickly**: target camera extraction is the biggest uncertainty; build a minimal usable version first, then add entities/BE/particles.
2. **Sodium/Iris**: stencil and shaderpack framegraphs may conflict; handle in M6, do not get stuck in M2.
3. **Cross-dimension**: client world loading, chunk tickets, and entity sync are an independently large project; do not mix them into single-dimension rendering.
4. **License**: reference implementations come from Apache-2.0 repositories but contain upstream lineage; audit per file before reuse.
5. **Scope**: do not bind portals to physics/void level again; otherwise every system will drag the others down.

---

## 10. Final Acceptance Criteria

Only when all of the following hold can it be called a "SeamlessPortals replica":

- [ ] When the player moves left and right, the parallax through the portal is correct every frame;
- [ ] The camera has no jump when crossing, without relying on a black screen;
- [ ] The opening is per-pixel, not a rectangular texture;
- [ ] Target-side entities/block entities/particles/sky/fog are correct;
- [ ] At least 2 levels of recursion;
- [ ] Same-dimension + cross-dimension + multiplayer;
- [ ] Moving portals;
- [ ] Performance scales with opening pixels, rather than redrawing the entire world;
- [ ] There are in-game automated tests and screenshot regression.

Until then, the existing `08-portals/immersive-portal.md` should be marked as **"offscreen texture prototype, not a seamless implementation"**, to prevent subsequent development from continuing to invest in the wrong direction.
