# Crythst Architecture

This document describes Crythst's layering, threading model, stepping clock, origin rebasing, mass/inertia computation, voxel merging, OBB intersection, arbitrary gravity, structure lifecycle, and debug rendering paths.

The intended audience is mod developers preparing to implement gameplay, rendering, or network synchronization on top of Crythst.

---

## 1. Overall layering

Crythst deliberately keeps the "core physics API" separate from the "Minecraft/Fabric integration". The core physics layer depends only on JOML and libbulletjme; Minecraft classes appear only in `integration.minecraft` and `integration.fabric`.

```
io.mikaple.crythst.math / util
            ▲
            │
io.mikaple.crythst.physics（核心接口、形状、体素、结构、查询、约束）
            ▲
            ├───────────────┐
            │               │
io.mikaple.crythst.physics.bullet      io.mikaple.crythst.physics.structure
（libbulletjme 实现）                   （核心结构，依赖 PhysicsWorld 接口）
            ▲
            │
io.mikaple.crythst.api（CrythstApi，公共入口）
            ▲
            │
io.mikaple.crythst.config
            ▲
            │
io.mikaple.crythst.integration.minecraft（每维度 LevelPhysics）
            ▲
            │
io.mikaple.crythst.integration.fabric（服务端入口、命令、客户端渲染/调试/交互）
```

### Package dependency direction

| Package | Depends on | Notes |
| --- | --- | --- |
| `util` | none | `Validate`, `StepProfiler` |
| `math` | JOML | `Transform3d`, `Aabb`, `OrientedBox`, `InterpolatedPose`, `CrythstMath` |
| `physics` (root) | `math`, `util` | `PhysicsEngine`, `PhysicsException` |
| `physics.world` | `physics` root, `body`, `query`, `constraint` | World interfaces and settings |
| `physics.shape` | `math`, `util` | Backend-agnostic collision shapes |
| `physics.voxel` | `math`, `material`, `shape` | Voxel grid, greedy merging, mass/inertia |
| `physics.structure` | `physics.world`, `physics.voxel`, `math` | `PhysicsStructure` lifecycle and render pose |
| `physics.constraint` | `body`, `math` | Constraint definitions and handle interfaces |
| `physics.character` | `math` | Character controller interfaces and definitions |
| `physics.query` | `body`, `shape`, `math` | Rays, sweeps, filters |
| `physics.debug` | `math`, `body`, `world` | Immutable debug snapshots |
| `physics.bullet` | `physics` core, libbulletjme, `Crythst` logging | Bullet backend implementation |
| `api` | `physics`, `physics.bullet` | Process-level `PhysicsEngine` singleton |
| `config` | Gson, `Crythst` logging | `config/crythst.json` |
| `integration.minecraft` | `api`, `config`, `physics`, Minecraft server classes | Per-dimension physics world, block mapping |
| `integration.fabric` | Fabric API, `integration.minecraft`, command API | Main entry point, commands, client debugging |

**Key constraints:**

- Core physics interfaces (`PhysicsWorld`, `BodyHandle`, `PhysicsShape`, etc.) contain no Minecraft types;
- Only `physics.bullet` directly touches `com.jme3.bullet.*`;
- Only `integration.minecraft` / `integration.fabric` directly touch `net.minecraft.*` and the Fabric API;
- Feature mods should depend on the public API (`CrythstApi`, `physics.*`), not implementation classes such as `BulletPhysicsWorld`.

---

## 2. Threading model

### 2.1 The server thread owns Bullet

The `PhysicsWorld` Javadoc explicitly states that implementations are not thread-safe and all methods must be called from the same thread. In practice, that thread is the **Minecraft server thread**.

```
ServerTickEvents.END_SERVER_TICK
        │
        ▼
MinecraftPhysics.tick(server)
        │  遍历 server.getAllLevels()
        ▼
LevelPhysics.tick()
        │  world.advance(delta)
        │  structure.syncRenderPose()
        │  debugSnapshot()（仅 debug=true）
        │  maybeRebase()
        ▼
BulletPhysicsWorld.step(...) / Bullet 原生空间
```

Therefore, the following operations can only be performed on the server thread:

- `PhysicsWorld#createBody`, `removeBody`, `step`, `advance`, `setGravity`, `rebaseOrigin`;
- Any setter on `BodyHandle`, forces/impulses, `teleport`;
- Creation, `reindex`, `setPose`, and `close` of `PhysicsStructure`;
- Creating/modifying constraints and character controllers;
- Inside `ContactListener` / `StepListener` callbacks (they are already invoked on the physics thread).

### 2.2 The client only reads immutable/volatile snapshots

The client render thread **never** calls Bullet directly or modifies `PhysicsWorld`. It reads snapshots published in advance by the server thread:

| Data | Publication method | Reader |
| --- | --- | --- |
| Structure pose | Volatile `State(previous, current, timestamps)` inside `PoseTimeline`; the old `InterpolatedPose` is retained for compatibility/diagnostics | `PhysicsStructure#interpolatedPoseAt` / `renderStateAt` |
| Structure list | `LevelPhysics#renderStructures()` returns a `volatile List<PhysicsStructure>` | `ClientPhysicsView` |
| Structure collision data | `VoxelColliderData` immutable object, replaced through a `volatile` field | `StructureRenderState#collider()` |
| Debug snapshot | `volatile` fields of `LevelPhysics#renderDebugSnapshot()` | `ClientPhysicsView#debug()` |
| Debug contact points | Immutable `ContactEvent` list in `PhysicsDebugSnapshot#contacts()`; only populated when `setDebugContactCapture(true)` is explicitly enabled | `PhysicsGizmoRenderer#emitContacts` |
| Rigid body snapshots | `BodySnapshot` immutable record | Commands, debugging, network layer |

`PoseTimeline` swaps the entire immutable `State` record through a single volatile reference, avoiding torn "half-read" issues:

```java
private record State(Transform3d previous, Transform3d current,
                     long previousNanos, long currentNanos, ...) {}
private volatile State state = EMPTY;
```

The server calls `syncRenderPose()` once per tick, pushing the same pose together with `System.nanoTime()` into the timeline. The render thread uses `sample(nowNanos)` to sample at `now - a smoothed publish interval`, performing only position `lerp` and rotation `slerp`, without predicting the future. Multiplayer structures write the time they received a pose into the same `PoseTimeline`, so local and networked structures share the same sampling rules.

### 2.3 Callback threads

- `ContactListener#onContact` and `StepListener#beforeStep/afterStep` execute on the physics stepping thread (the server thread);
- Do not perform long blocking operations inside callbacks, and do not expose `BodyHandle` to the render thread;
- If you modify rigid bodies inside a callback, note that it is within the call stack of the same `step`, and the behavior depends on Bullet's manifold processing order.

---

## 3. Fixed-step clock

### 3.1 `FixedStepClock`

`io.mikaple.crythst.physics.tick.FixedStepClock` converts variable frame time into a fixed number of physics steps:

```java
accumulator += realSeconds;
steps = min((int) floor(accumulator / fixedTimeStep + 1e-9), maxSubSteps);
accumulator -= steps * fixedTimeStep;
```

Characteristics:

- `maxSubSteps` prevents the "death spiral": when a frame drops to a very slow rate, it will not catch up with unbounded steps;
- Time exceeding `maxSubSteps` is discarded;
- The `1e-9` step tolerance avoids floating-point boundary cases such as `0.3 / 0.1 = 2.9999999999999996` running one step short (which manifests as 2/4-step alternating jitter);
- `alpha() = accumulator / fixedTimeStep`, reserved for manual stepping/diagnostics;
- `alpha` never reaches 1.0; if the accumulator is still greater than or equal to one step, it is clamped to `0.999 * fixedTimeStep`;
- `reset()` clears the accumulator, used for pause/resume.

### 3.2 World layer

`BulletPhysicsWorld` creates `FixedStepClock(settings.fixedTimeStep(), settings.maxSubSteps())` at construction time.

- `world.step(fixedTimeStep)`: **forces exactly one fixed step**, unaffected by the clock accumulator; suitable for deterministic tests and `/crythst step`;
- `world.advance(realSeconds)`: first lets the clock compute the step count, then loops calling `step(settings.fixedTimeStep())`, returning the actual number of steps;
- `world.interpolationAlpha()`: returns the clock's alpha directly;
- `world.setPaused(true)` resets the clock; after resuming, time spent paused is not caught up.

### 3.3 Minecraft layer

`LevelPhysics.tick()` advances only **one server tick of game time** per `END_SERVER_TICK`
(by default `1 / tickRate = 50 ms`, not the wall-clock time between two callbacks):

```java
TickRateManager tickRate = level.getServer().tickRateManager();
boolean frozen = tickRate.isFrozen() && !tickRate.isSteppingForward();
double simDelta = frozen ? 0.0 : 1.0 / Math.max(1.0, tickRate.tickrate());
int steps = world.advance(simDelta);
for (PhysicsStructure structure : structures) {
    structure.syncRenderPose(); // exactly once per server tick
}
```

Rationale:

- The renderer **no longer** interpolates between two server-tick poses using Minecraft's tick partial tick: server ticks and client ticks are not phase-locked, so at some client tick it would suddenly switch to the next pair of poses. Now `PoseTimeline` samples `now - a smoothed publish interval` by frame time, so local and networked structures are both delayed by about one tick;
- If physics steps were determined by wall-clock time, scheduling jitter in `END_SERVER_TICK` would make the same tick run 2/3/4 1/60 steps; even if the pose timeline were correct, the simulation speed itself would fluctuate;
- After advancing by fixed tick time, 20 TPS + 1/60 s fixed timestep stably yields 3 steps per tick; 1/120 s stably yields 6 steps (`maxSubSteps` automatically reserves at least 6+1 steps);
- **Do not** call `syncRenderPose` for every substep inside `world.advance`: substeps are executed in batches within a tick, and the interpolation buffer should hold the pose at tick boundaries, not the pose of the last substep;
- `serverTickTiming = false` can restore the old wall-clock catch-up mode, for A/B testing only;
- When tick rate is frozen, physics advancement and block logic are skipped, but the current render pose is retained;
- `/crythst timing` outputs `wallDt`, `simDt`, `steps`, `fixedAlpha`, `poseDelta`, `stepJitter`, `poseJitter`;
- `/crythst step <count>` calls `LevelPhysics#step(int)`, directly running `world.step(settings.fixedTimeStep())`, for step-by-step inspection while paused.

> Note: `WorldSettings.contactTolerance` is currently stored in settings, but Bullet's sweep query uses `SweepQuery#tolerance`, not this global field. Modifying it will not change the default tolerance of `SweepQuery`.

---

## 4. Origin rebasing (rebasable origin)

### 4.1 Why it is needed

Minecraft world coordinates can reach millions of blocks. Bullet natively uses single-precision `float`, which exhibits noticeable precision jitter far from the origin. Crythst's approach:

- **The public API always uses world-space `double`** (`Transform3d`, `Vector3d`, `Aabb`, `OrientedBox`);
- Bullet internally stores only local `float` coordinates relative to a movable `origin`;
- When the simulated region drifts far away, move `origin` so Bullet returns to a local range with good numerical precision.

`PhysicsWorld` exposes:

```java
Vector3d origin();
void rebaseOrigin(Vector3dc newOrigin);
```

### 4.2 Conversion rules

`BulletConversions` handles conversion between the two coordinate spaces:

```java
local = world - origin;
world = local + origin;
```

- Rigid body positions, ray endpoints, sweep endpoints, world-anchor constraints, and contact points all pass through this conversion layer;
- `BodyHandle#transform()` returns the `double` world coordinates after `toWorld(local, origin)`;
- `BodyHandle#setTransform()` / `teleport()` subtract the current `origin` from world coordinates before writing to Bullet.

### 4.3 Who triggers rebasing

`LevelPhysics#maybeRebase()` computes the average of all rigid body positions after each tick:

```java
Vector3d center = average(body.transform().position());
if (center.distanceSquared(world.origin()) > rebaseDistance * rebaseDistance) {
    world.rebaseOrigin(center);
}
```

`rebaseDistance` comes from `CrythstConfig`, defaulting to `2048.0` blocks.

Implementation of `BulletPhysicsWorld#rebaseOrigin`:

1. Compute `delta = newOrigin - origin`;
2. Call `shiftLocalOrigin(delta)` on each `BulletBodyHandle`, subtracting delta from the Bullet local position;
3. Update `origin` and `WorldSettings.origin`.

Since a rigid body's world position = local position + origin, subtracting delta from the local position and adding delta to origin keeps the world position unchanged.

### 4.4 Known limitations

- **World-anchored constraints**: when creating fixed/hinge/slider/point constraints with `bodyB == null`, the world anchor is converted to local coordinates under the origin **at creation time**. `rebaseOrigin` currently only translates rigid bodies and does not rewrite world anchors stored internally by joints. Therefore, after long-distance rebasing, such "anchored to the world" constraints may drift; rebuild the constraints after rebasing if needed.
- **Structure pose**: `PhysicsStructure`'s `pose()` is derived from the rigid body world transform and center-of-mass offset; rebasing itself does not change the structure's world pose. However, if you have cached `BodyHandle` local coordinates or Bullet objects, you need to re-read them after rebasing.
- **Native space bounds**: `CrythstPhysicsSpace`'s AABB is fixed to a cube of `[-100000, 100000]`; rebasing keeps content within this range, but extreme cases still deserve attention.

---

## 5. Mass and inertia

### 5.1 Regular rigid bodies

`BodyDef` mass resolution rules:

```java
if (!type.infiniteMass()) {
    if (mass > 0) return mass;
    double derived = shape.volume() * material.density();
    if (derived > 0) return derived;
    throw ...
}
return 0; // STATIC / KINEMATIC
```

- Dynamic rigid bodies must explicitly provide `mass`, or have a shape with computable volume and a material with positive density;
- `PlaneShape#volume()` and `ConvexHullShape#volume()` return `0`, so these two kinds of dynamic rigid bodies must explicitly specify mass;
- `CompoundShape#volume()` is the sum of the child shape volumes;
- `BodyDef.Builder#build()` throws an exception when a dynamic rigid body has neither mass nor volume (volume 0).

### 5.2 Voxel structures

`VoxelColliderBuilder` first performs greedy merging to produce several `VoxelBox`es, then calls `summarise`:

1. **Total mass**: `totalMass = Σ box.cellCount() * box.blockMass()`;
2. **Center of mass**: `centerOfMass = Σ (box.center() * box.mass()) / totalMass` (voxel coordinates, unscaled);
3. **Local principal inertia of each box**:

   ```text
   Ixx = m/12 * (sy² + sz²)
   Iyy = m/12 * (sx² + sz²)
   Izz = m/12 * (sx² + sy²)
   ```

   where `sx/sy/sz` are the box side lengths (in meters after multiplying by `blockScale`).

4. **Parallel axis terms**:

   ```text
   Ixx += m * (ry² + rz²)
   Iyy += m * (rx² + rz²)
   Izz += m * (rx² + ry²)
   ```

5. **Products of inertia**:

   ```text
   Ixy = -m * rx * ry
   Ixz = -m * rx * rz
   Iyz = -m * ry * rz
   ```

   where `r = box.center() - centerOfMass`, then multiplied by `blockScale`.

Results:

- `VoxelColliderData#mass()`: kilograms;
- `VoxelColliderData#centerOfMass()`: voxel coordinates (unscaled);
- `VoxelColliderData#inertia()`: full 3×3 tensor, in kg·m², about the center of mass;
- `VoxelColliderData#inverseInertia()`: inverted via `CrythstMath.invertInertia`, returning `null` when singular.

### 5.3 Compound shapes use the center of mass as origin

`VoxelColliderData#toCompoundShape()` uses each box's offset relative to the center of mass as the child shape transform:

```java
offset = (box.center() - centerOfMass) * blockScale;
halfExtents = box.size() * blockScale * 0.5;
builder.add(new BoxShape(halfExtents), Transform3d.of(offset));
```

Therefore:

- The local origin of the compound collision shape = structure center of mass;
- The rigid body's Bullet position = the center-of-mass position after the structure pose transform;
- `PhysicsStructure#pose()` subtracts the rotated `centerOfMassOffset` from the rigid body position to recover the pose of the "structure local origin";
- Render interpolation uses the **structure pose**, not the rigid body center-of-mass pose.

When `PhysicsStructure` creates a dynamic rigid body:

```java
builder.mass(collider.mass() * massScale);
```

`massScale` comes from `StructureDef#massScale()`, default `1.0`. Static/kinematic structures do not set mass.

> Implementation note: `VoxelColliderData` computes and exposes the full inertia tensor; the Bullet rigid body itself derives rotational inertia from the compound collision shape. Both use the same set of merged boxes and center of mass, so rotational behavior is consistent; if you need custom inertia or force analysis, read `collider.inertia()` directly.

---

## 6. Greedy voxel merging

The goal of `VoxelColliderBuilder#build(VoxelVolume, VoxelColliderOptions)` is: **cover all solid voxels with as few boxes as possible while keeping the axis-aligned collision surface unchanged**.

Structure lifecycle should prefer `buildCached(VoxelVolume, VoxelColliderOptions, VoxelColliderHooks)`: it maps `(bounds, options, volume content hash, hooks content hash)` to an immutable `VoxelColliderData`. The cache limit is 128 entries / 32768 cells per structure; when hooks do not provide `contentHash` (or return 0), it automatically falls back to regular building. `VoxelColliderData#toCompoundShape()` also caches its own `CompoundShape`, so multiple physics bodies copied from a prefab share the same shape description.

### 6.1 Scan order

Outer loops:

```text
for y in [minY, maxY)
  for z in [minZ, maxZ)
    for x in [minX, maxX)
```

When encountering an unvisited solid voxel:

1. Extend along **+X** until a mismatch or out of bounds;
2. On the extended X width, extend along **+Z**;
3. On the extended X×Z base, extend along **+Y**;
4. Mark the entire `extendX × extendY × extendZ` region as visited;
5. Generate a `VoxelBox(x, y, z, extendX, extendY, extendZ, material, blockMass)`.

### 6.2 Matching conditions

`matches(...)` requires:

- The target voxel is solid;
- The target voxel has not been visited;
- If `mergeDifferentMaterials == false`, the target voxel's `blockMass` and `PhysicsMaterial` must be exactly the same as the starting voxel;
- If `mergeDifferentMaterials == true`, only solid and unvisited are required; after merging, the **starting voxel**'s material and mass are used.

### 6.3 Options

`VoxelColliderOptions` is a record:

| Field | Default | Purpose |
| --- | --- | --- |
| `greedyMerge` | `true` | When disabled, each solid voxel generates a 1×1×1 box |
| `mergeDifferentMaterials` | `false` | Allow merging across materials/masses |
| `blockScale` | `1.0` | Meters per voxel |
| `maxCells` | `4_000_000` | Safety upper limit on total voxel count; exceeding it throws an exception |

Convenience methods:

```java
VoxelColliderOptions.DEFAULT
        .withBlockScale(0.5)
        .withGreedyMerge(true)
        .withMergedMaterials(false);
```

### 6.4 Complexity and limitations

- Time complexity is related to the total voxel count and the number of merged boxes; worst case is approximately O(cells), but each box's extension repeatedly checks boundaries;
- The `visited` array size is `bounds.volume()`; `maxCells` prevents memory blowup;
- Merging only proceeds along axis-aligned directions and does not generate rotated boxes;
- The merged compound shape still consists of axis-aligned `BoxShape`s, and the collision surface matches per-voxel boxes (for complete 1×1×1 blocks).

---

## 7. OBB and 15-axis SAT

### 7.1 OBB representation

`OrientedBox` is a record:

```java
record OrientedBox(Vector3d center, Vector3d halfExtents, Quaterniond rotation)
```

- `center`: world-space center;
- `halfExtents`: three half dimensions;
- `rotation`: unit quaternion.

Construction validates that half extents are positive and the quaternion is normalized. Common constructors:

```java
OrientedBox.fromAabb(aabb);                       // 轴对齐
OrientedBox.fromAabb(localBounds, transform);     // 本地 AABB + 刚体变换
localBounds.toOrientedBox(transform);             // Aabb 的便捷方法
```

The default implementation of `BodyHandle#obb()` is:

```java
OrientedBox.fromAabb(shape().localBounds(), transform())
```

This differs from `BodyHandle#aabb()`: `aabb()` comes from Bullet's axis-aligned bounding box and is inflated when the structure is tilted; `obb()` is a tight, rotated bounding box.

### 7.2 15-axis SAT

`OrientedBox#intersects(OrientedBox)` uses standard OBB SAT, checking 15 potential separating axes:

1. The 3 face normals of A (A's local axes);
2. The 3 face normals of B (B's local axes);
3. The 9 cross-product axes of each A axis with each B axis.

For each axis, project both boxes onto the axis; if the projected intervals do not overlap on any axis, the boxes are separated.

Implementation details:

- Use `EPSILON = 1e-9` to bias `absR`, avoiding false separation due to floating-point error;
- The 9 cross-product axes are computed with loop indices `i1=(i+1)%3`, `i2=(i+2)%3`;
- Degenerate cases (box axes parallel, making the cross product near zero) are covered by epsilon and the standard SAT formula, with no extra special branches.

`intersects(Aabb)` converts the AABB to an OBB and reuses the same tests.

### 7.3 World queries

`PhysicsWorld#query(OrientedBox box, BodyFilter filter)` in the Bullet implementation:

```java
for (BulletBodyHandle body : bodies.values()) {
    if (filter.test(body) && body.obb().intersects(box)) {
        result.add(body);
    }
}
```

- This is an **O(n)** exact post-filter, not a broadphase-accelerated query;
- `BodyFilter.ALL` is the default filter;
- `BodyFilter.excluding(body)` excludes a rigid body by id;
- When querying frequently against many rigid bodies, consider narrowing the candidate set with your own spatial index first, or caching results.

### 7.4 Rays and sweeps

- `RayQuery` is a segment query (`from` → `to`), not an infinite ray; `fromDirection(origin, direction, maxDistance)` normalizes the direction and constructs the endpoint;
- Results returned by Bullet are sorted in ascending `fraction` order;
- `SweepQuery` is a convex-shape sweep; when `tolerance` is less than or equal to 0 it falls back to `0.01`;
- Both support `BodyFilter`;
- The `fraction` in hit results is in `[0, 1]`, and `distance = total length * fraction`.

---

## 8. Arbitrary-direction gravity

### 8.1 World gravity

`WorldSettings`' `gravity` is a plain `Vector3d`, with no assumption that it must point toward -Y:

```java
WorldSettings.defaults().withGravity(new Vector3d(9.81, 0.0, 0.0));
WorldSettings.withGravity(new Vector3d(0.0, -1.0, 0.0), 3.71);
```

Definition of `WorldSettings#up()`:

```java
if (gravity.lengthSquared() < 1e-12) {
    return new Vector3d(0.0, 1.0, 0.0); // 零重力回退
}
return gravity.negate().normalize();
```

`PhysicsWorld` also exposes `gravity()`, `up()`, `gravityMagnitude()`.

Runtime modification:

```java
world.setGravity(new Vector3d(0.0, 0.0, -9.81));
```

`BulletPhysicsWorld#setGravity` does the following:

1. Update `WorldSettings`;
2. Call `space.setGravity(...)`;
3. Re-`applyGravity()` and wake all **DYNAMIC** rigid bodies.

### 8.2 Per-body overrides and scaling

`BodyDef` and `BodyHandle` support:

- `gravityScale(double)` / `setGravityScale(double)`: multiply world gravity;
- `gravityOverride(Vector3dc)` / `setGravityOverride(Vector3dc)`: use the vector directly, ignoring world gravity and `gravityScale`;
- `clearGravityOverride()`: restore world gravity × scale.

Logic of `BulletBodyHandle#applyGravity()`:

```java
if (type != DYNAMIC) {
    body.setGravity(0, 0, 0);
} else if (gravityOverride != null) {
    body.setGravity(gravityOverride);
} else {
    body.setGravity(worldGravity * gravityScale);
}
```

Notes:

- In `createBody`, `applyGravity()` is called **after** the rigid body is added to the `PhysicsSpace`, because Bullet overrides per-body gravity with the space gravity when the body is added;
- `setGravityScale`, `setGravityOverride`, and `clearGravityOverride` all reapply immediately;
- `setType` clears gravity when switching to `STATIC` / `KINEMATIC`, and reapplies it when switching back to `DYNAMIC`.

### 8.3 Characters

`CharacterDef` can specify an explicit `up`; when unset, `world.up()` is used. `BulletCharacterController` sets the character's gravity to `world.gravity() * def.gravityScale()` and calls Bullet's `setUp`. Character controllers therefore also support lateral or inverted gravity.

---

## 9. World terrain collision

`LevelPhysics` holds a `TerrainCollision`:

- Collects the AABBs of all non-terrain rigid bodies, extending the motion prefetch range according to current velocity and `worldCollisionLookahead`;
- Lazily loads keyed by 16×16×16 sections; each section uses the blocks' real collision shapes (stairs, slabs, fences, etc. keep precise boxes) and greedily merges them into static compound rigid bodies;
- When a rigid body enters a new section, it is filled in immediately; `worldCollisionRefreshTicks` is the verification/retry limit;
- Terrain rigid bodies use `TerrainBody` as userData; debug rendering skips them;
- `LevelChunkTerrainMixin` invalidates the corresponding section (and adjacent sections crossing section boundaries) after a block change, building the replacement volume before removing the old one to avoid a one-tick hole;
- The cache limit is controlled by `worldCollisionMaxSections`; `worldCollisionRadius` still serves as the base range.

For implementation details, soft limits, and current limitations, see [terrain-collision.md](../03-physics/terrain-collision.md) (maintained by the terrain collision owner).

## 10. Player gravity direction

Player gravity uses a very small Mixin:

- `LivingEntityTravelMixin` injects at the return of `LivingEntity#travelInAir`;
- By default there is no override, and the Mixin returns directly, leaving vanilla gravity behavior unchanged;
- `PlayerGravity` stores `FIXED` or `LOOK` mode per player UUID; `LOOK` samples the look direction once when enabled and freezes it, preventing the camera pose from following the mouse and forming a feedback loop;
- When there is an override, `(direction - (0,-1,0)) * gravity` is added to velocity: canceling vanilla's downward Y component and adding acceleration in the target X/Y/Z direction;
- In singleplayer, the server `ServerPlayer` and client `LocalPlayer` share the same UUID and static table, so client-side prediction direction is consistent;
- Dedicated servers currently do not synchronize the direction to clients; a network layer is needed later.

The default direction is always vanilla downward `(0,-1,0)`; `PlayerGravity.reset` can remove the override.

## 11. Structure lifecycle

### 11.1 Creation

```java
VoxelColliderData collider = VoxelColliderBuilder.build(volume, options);
PhysicsStructure structure = new PhysicsStructure(world, definition);
```

The `PhysicsStructure` constructor does the following in order:

1. Store `VoxelVolume`, `VoxelColliderOptions`, `blockScale`, `massScale`;
2. Call `VoxelColliderBuilder.build` to generate merged boxes, mass, center of mass, and inertia;
3. If `collider.mass() <= 0`, throw `IllegalArgumentException("Structure volume contains no solid blocks")`;
4. Compute `centerOfMassOffset = collider.centerOfMass() * blockScale`;
5. Compute the rigid body transform: `bodyTransform = pose.transformPoint(centerOfMassOffset)`, rotation unchanged;
6. Create `BodyDef` with `collider.toCompoundShape()`:
   - Type comes from `StructureDef#type()`;
   - Material, filter, damping, CCD, and userData come from `StructureDef`;
   - Dynamic rigid body mass = `collider.mass() * massScale`;
7. `world.createBody(...)`;
8. `body.setUserData(this)`, so contact/debug code can find the structure from the rigid body;
9. `renderPose.reset(pose())` and `renderTimeline.reset(pose(), now)` initialize the two render buffers.

### 11.2 Runtime pose

- `pose()`: current structure pose (structure local origin, not the center of mass);
- `setPose(Transform3d)`: sets the structure pose and wakes the rigid body, while `reset`ting the old interpolation buffer and `PoseTimeline` (a direct set is treated as discontinuous);
- `teleport(Transform3d)`: sets the pose, clears velocity, clears forces, wakes the body, and `reset`s both render buffers (no interpolation across a teleport);
- `syncRenderPose()`: pushes the current `pose()` together with `System.nanoTime()` into `PoseTimeline`, and also pushes it into the legacy `InterpolatedPose`; called once per server tick (not per fixed substep);
- `interpolatedPoseAt(nowNanos)` / `renderStateAt(nowNanos)`: sample the timestamped timeline by frame time;
- `interpolatedPose(alpha)` / `renderState(alpha)`: legacy APIs; `renderState(alpha)` now ignores `alpha` and calls `renderStateAt(System.nanoTime())`.

All heavy fields of `StructureRenderState` share immutable data; it only samples the pose, so it can safely be handed across threads to the renderer.

### 11.3 Block editing and rebuilding

```java
structure.reindex(newVolume);
```

`reindex` does the following:

1. Record the old rigid body world pose;
2. Derive the structure world position from the old pose and old center-of-mass offset;
3. Rebuild `VoxelColliderData`;
4. Replace `collider` and `centerOfMassOffset`;
5. Call `body.setShape(newCollider.toCompoundShape(), newMass)` (use the new mass when dynamic, pass 0 when not dynamic);
6. Recompute the rigid body world position based on the new center-of-mass offset, keeping the structure world pose unchanged;
7. Wake the rigid body and `syncRenderPose()`.

If the new volume has no solid blocks, an `IllegalArgumentException` is thrown and the old collider is not replaced.

### 11.4 Closing

- `PhysicsStructure#close()` is idempotent and calls `world.removeBody(body)`;
- `PhysicsStructure#closed()` returns whether it has been closed;
- If the structure is managed by `LevelPhysics`, **use `LevelPhysics#removeStructure(structure)`**. It first removes it from the `structures` list, refreshes `renderStructures`, then calls `structure.close()`; calling `close()` directly does not remove the reference from `LevelPhysics`'s list.
- `LevelPhysics#close()` closes all structures in that dimension and closes the `PhysicsWorld`;
- `MinecraftPhysics#unload(ServerLevel)` removes and closes the corresponding `LevelPhysics` when a dimension unloads;
- `MinecraftPhysics#closeAll()` closes all dimensions when the server stops.

### 11.5 Types and materials

- `structure.setKinematic(true/false)` switches between `KINEMATIC` and `DYNAMIC`;
- `structure.setMaterial(material)` updates friction/restitution/rolling resistance, etc.;
- `structure.body()` gives direct access to the underlying `BodyHandle`, for applying forces/impulses, setting gravity overrides, modifying linear/angular factors, etc.;
- `structure.applyCentralImpulse(...)` and `applyImpulseAt(...)` are common convenience methods.

---

## 12. Selection, collision, and debug rendering

### 12.1 Server: poses and debug snapshots

`LevelPhysics.tick()` advances physics each server tick, then:

```java
for (PhysicsStructure structure : structures) {
    structure.syncRenderPose();               // PoseTimeline + legacy InterpolatedPose
}
renderDebugSnapshot = world.debugSnapshot();  // 不可变快照，每 tick 发布
timing.record(...);
```

`BulletPhysicsWorld#debugSnapshot()` returns `PhysicsDebugSnapshot`:

| Field | Content |
| --- | --- |
| `backend` / `backendVersion` | Backend name and version |
| `origin` | Current physics origin |
| `gravity` / `up` | World gravity and up direction |
| `stats` | `StepStats` from the most recent step |
| `bodies` | `BodyDebugInfo` for each rigid body (id, type, pose, OBB, AABB, active, terrain) |
| `contacts` | `ContactEvent` list retained from the most recent step; only populated when `setDebugContactCapture(true)` is explicitly enabled |

Both the snapshot and the structure list are published through `volatile` fields:

```java
private volatile List<PhysicsStructure> renderStructures = List.of();
private volatile PhysicsDebugSnapshot renderDebugSnapshot;
```

Note: the current integration does not automatically call `setDebugContactCapture(true)`, so the snapshot's `contacts` is usually empty. The `crythst:physics_contacts` layer still draws the physics origin and gravity/up axes, but generally has no contact points unless the caller explicitly enables capture.

### 12.2 Selection and targeting

See [selection-targeting.md](../05-interaction/selection-targeting.md) for the complete hit fields, merge rules, and click paths.

Client selection has only one path:

```
Minecraft.pick / 原版 outline / 交互
        │
        ▼
ClientLevel.clip(ClipContext)            // ClientLevelClipMixin
        │
        ▼
StructureSelection.clip(...)             // 原版 clip + 最近结构 hit 合并
        │  ClientStructureSelection.views()
        │    ├─ 单人：ClientPhysicsView 的 PhysicsStructure
        │    └─ 多人：ClientStructureCache 快照 + PoseTimeline
        ▼
StructureBlockHitResult extends BlockHitResult
```

`StructureBlockHitResult` carries the body id, structure pose, structure-local voxel x/y/z, local/world hit face, `blockScale`, `BlockState`, world hit point, and adjacent placement voxel. A real block/fluid hit closer than the structure always takes priority; a structure only wins when it is strictly closer than the vanilla hit (with a `1e-4` floating-point tolerance).

Therefore `Minecraft.hitResult`, vanilla outline extraction, and breaking/placing/picking all read the same hit; there is no second structure raycast. On the server, `StructureInteraction.raycast(player)` redoes the authoritative ray from the server-side eyes and `PlayerGravity.lookDirection(player)`, and uses a real block clip for occlusion checks.

The outline is published by `StructureSelectionOutline` as `BlockOutlineRenderState`; `StructureBlockOutlineMixin` recognizes the same object and applies the structure pose and `blockScale` to vanilla `submitHitOutline`. Under arbitrary rotation/scaling, local shape vertices transform exactly with the pose; line style, color, and screen-space line width remain vanilla.

### 12.3 Entity collision

Structure collision no longer has a post-tick manager or contact teleportation:

```
Entity.move(MoverType, Vec3)
        │
        ▼
EntityStructureCollisionMixin (Redirect)
        │
        ▼
EntityStructureCollision.resolveMovement(...)
        │  StructureCollisionSources.forEntity(entity)
        │    ├─ 服务端/集成服务器：LevelPhysics.structures()
        │    ├─ 单人客户端：ClientPhysicsView + renderStateAt(now + delay)
        │    └─ 多人客户端：ClientStructureCache 最新同步姿态
        ▼
StructureMotionSolver.solve(...)
        │  宽阶段 AABB → 子步进 → MTV 多 pass → 支撑/台阶 → 速度投影
        ▼
vanilla Entity.collide(structure-clear motion)
        │
        ▼
vanilla Entity.move 执行最终移动、台阶、落地和碰撞标记
```

Results:

- Entities are blocked by structures, slide along walls, land on structures, and remain consistent with vanilla `onGround` / collision flags;
- No `ServerPlayer.connection.teleport` is sent; players are no longer teleported every tick;
- Server and client run the same solver; client poses come from the local timeline or network snapshots;
- Structures are never pushed by entities; the solver only reads structure poses and collision boxes.

Moving-platform riding is handled by `EntityStructureRidingManager` after the physics tick: players inherit the platform's per-tick displacement into velocity, while non-player entities use `setPos`. See [entity-physics-collision.md](../03-physics/entity-physics-collision.md) and [entity-structure-riding.md](../03-physics/entity-structure-riding.md) for details.

### 12.4 Debug rendering: F3 + F6

See [debug-rendering.md](../07-rendering-textures/debug-rendering.md) for the drawn content and limitations of each entry.

`DebugScreenEntriesMixin` registers Crythst entries into the vanilla debug entry table. All `physics*` entries are in the `RENDERER` category and are not added to any default profile, so they default to `NEVER`; `crythst:physics` is the master switch that enables all layers below when turned on.

| Entry | Default | Drawn content |
| --- | --- | --- |
| `crythst:physics` | NEVER | Master switch, enables all physics layers |
| `crythst:physics_colliders` | NEVER | Merged `VoxelBox`es per structure (colored by material) and custom fractional collider parts |
| `crythst:physics_bounds` | NEVER | Whole-structure OBB, world AABB, and body id/active labels |
| `crythst:physics_dynamics` | NEVER | Center of mass, structure origin, origin→center-of-mass line, structure-local forward/up/right axes |
| `crythst:physics_contacts` | NEVER | Physics origin, gravity/up arrows, contact points/normals (if capture is enabled) |
| `crythst:physics_bodies` | NEVER | OBBs of loose bodies that are not structures, terrain, or static |
| `crythst:structure_target` | IN_OVERLAY | F3 text: hit body id, structure-local voxel, block state, structure pose/scale, world hit and face |

`DebugRendererMixin` adds `CrythstPhysicsDebugRenderer` to the vanilla debug renderer list only when the `crythst:physics` entry is enabled; it then calls `PhysicsGizmoRenderer.emitColliders/emitBounds/emitDynamics/emitContacts` and `LooseBodyRenderer.emit` per sub-entry. All poses sample the same `PoseTimeline` via `renderStateAt(frameNanos)`.

### 12.5 Singleplayer/multiplayer boundary

`ClientPhysicsView` reads the local `LevelPhysics` only when `Minecraft#getSingleplayerServer()` is non-null:

- Singleplayer: structure rendering, selection, collision, and `crythst:physics*` debug layers can all read the server snapshot within the same process;
- Multiplayer: structure rendering, selection, and entity collision read the `ClientStructureCache` network snapshot; `crythst:physics*` debug layers have no local physics world and therefore draw nothing;
- `crythst:structure_target` is pure client-side text; in multiplayer it can display as long as structure hits are synchronized.

### 12.6 Debug commands

- `/crythst timing`: fixed timestep, step count, jitter, pose delta, and appends `BatchedStructureRenderer.poseDiagnosticsText()` when client classes are available;
- `/crythst align`: prints consistency checks for body = structure + R*COM, collision = body*(voxel-COM), rendering = structure*voxel;
- `/crythst entitydebug`: read-only entity/structure collision diagnostics;
- `/crythst debug`: toggles the `CrythstConfig#debug` field. F3+F6 debug layers are still controlled by their respective entries; `config.debug` or any visible Crythst debug layer enables contact capture and per-tick debug snapshots, off by default to avoid server overhead.

---

## 13. Performance and extension points

- **Broadphase**: `WorldSettings#broadphase()` supports `DBVT` (default), `AXIS_SWEEP_3`, `SIMPLE`;
- **Solver iterations**: `solverIterations` defaults to 10;
- **Determinism**: when `deterministic == true`, enables Bullet's deterministic scheduling and forces AABB updates;
- **Sleeping**: `allowSleep` / `BodyDef#allowSleep`;
- **CCD**: `BodyDef#ccd` / `ccdRadius`; structures can also enable it via `StructureDef#ccd`;
- **Contact listening**: Bullet is only asked to collect manifolds when a `ContactListener` is registered or `setDebugContactCapture(true)` is enabled;
- **Structure rebuilding**: `reindex` is still an O(total voxel count) content hash/validation, but `VoxelColliderBuilder.buildCached` reuses immutable `VoxelColliderData` and `CompoundShape` by content fingerprint; when no blocks change, `PhysicsStructure` no longer rebuilds the Bullet shape. Multiple physics bodies of the same prefab share the same collider, mass, and shape data. For frequent small changes, batching them before rebuilding is still recommended;
- **Queries**: OBB queries are O(n) post-filtering; maintain your own spatial index for large numbers of queries;
- **Native libraries**: native libraries for all platforms are packed into the jar and extracted to a temporary directory on first load; see [platforms.md](../00-import/platforms.md) for details.
