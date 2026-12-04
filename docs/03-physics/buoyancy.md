# Buoyancy

This document explains Crythst's water/fluid buoyancy implementation: how it is registered, the force model, waterline sampling, the end stone density rule, notes on manual stepping, and known limitations.

Related code:

- `io.mikaple.crythst.integration.minecraft.buoyancy.BuoyancyManager`
- `io.mikaple.crythst.integration.minecraft.buoyancy.BuoyancyMath`
- `src/test/java/io/mikaple/crythst/integration/minecraft/buoyancy/BuoyancyMathTest.java`

---

## 1. Registration and stepping order

Call once in the Fabric common initialization entry point:

```java
import io.mikaple.crythst.integration.minecraft.buoyancy.BuoyancyManager;

BuoyancyManager.register();
```

`register()` listens to `ServerTickEvents.START_SERVER_TICK`. At the start of each server tick, the manager installs a `PhysicsWorld` `StepListener` for every existing `LevelPhysics` (only once). After that, before every actual fixed step (`world.step`), the listener applies buoyancy.

> Why not apply the force directly on the START tick? Bullet calls `clearForces()` at the end of each `stepSimulation`, and a 20 TPS server typically runs about three `1/60 s` fixed steps per tick. Applying force only on the START tick would make buoyancy affect only the first substep, for an effective strength of only about 1/3. Attaching to a per-step listener guarantees a force on every fixed step without applying it repeatedly.

Within the same fixed step, buoyancy is applied once to each of the following:

- All `DYNAMIC` structures in `LevelPhysics.structures()` (via `PhysicsStructure.body()`);
- Loose dynamic rigid bodies in `physics.world().bodies()` that do not belong to any structure.

Structure rigid bodies also appear in `world.bodies()`; the manager deduplicates using a set of body ids, so force is not applied twice.

### Notes on manual `step()`

Buoyancy is applied by the per-step listener, so `LevelPhysics.step(int)` and manual stepping in deterministic tests **also get buoyancy automatically**, exactly once per fixed step, with no duplication. Only when `BuoyancyManager.register()` has **not** been called do you need to call it yourself:

```java
BuoyancyManager.apply(levelPhysics);
levelPhysics.step(1);
```

If `register()` has already been called, manually calling `apply(LevelPhysics)` adds an extra force on the next step; avoid this.

Paused or closed physics worlds are skipped; when `buoyancyEnabled = false`, the manager applies no force at all.

---

## 2. Force model

For every dynamic rigid body affected by buoyancy:

```
submergedVolume = solidVolume * submergedFraction
displacedMass   = waterDensity * submergedVolume
netLift         = max(0, (displacedMass - bodyMass)) * gravityMagnitude
buoyantForce    = displacedMass * gravityMagnitude
```

- When `netLift == 0` (the object is heavier than water, or the submerged amount is insufficient to offset its weight), no buoyancy is applied, and the rigid body sinks under normal gravity.
- When `netLift > 0`, apply `world.up() * buoyantForce`.
- Bullet itself applies gravity `bodyMass * g`, so you **must not** apply `netLift` again as an additional force, or the body weight would be subtracted twice. After applying the full `displacedMass * g`, the final net force is exactly `netLift`:

```
buoyantForce - bodyMass * g = netLift
```

For example, a fully submerged end stone (`500 kg`, `1 m³`): `buoyantForce = 9810 N` upward, gravity `4905 N` downward, net lift `4905 N`.

Where:

- `waterDensity` comes from config (default `1000 kg/m³`);
- `gravityMagnitude` comes from `PhysicsWorld.gravityMagnitude()`;
- `up` comes from `PhysicsWorld.up()`, i.e. the opposite direction of world gravity, **not a hardcoded +Y**. Therefore gravity in any direction (including lateral gravity) works.

### Semantics of `buoyancyDamping`

`buoyancyDamping` (default `0.5`) is used as the **water's linear viscous drag coefficient (kg/s)**:

```
dragCoefficient = buoyancyDamping * displacedMass
dragForce       = -dragCoefficient * linearVelocity
```

It is not used by multiplying `netLift` directly. The reason: end stone is `500 kg/m³` and water is `1000 kg/m³`, so when fully submerged the net lifted mass is `500 kg`; multiplying that by the default `0.5` would leave only half the lift force, still less than its own weight, and end stone would sink. Using it as velocity drag both suppresses oscillation near the waterline and leaves the equilibrium point determined by density unchanged.

Drag is applied only when the object receives positive lift (that is, it is actually in water), and cases where velocity is near zero are skipped.

---

## 3. Submerged fraction and waterline detection

Each fixed step performs **discrete grid sampling** on the rigid body's shape:

- Structures: iterate over the merged collider boxes from `VoxelColliderData.boxes()`, transform each box's center/size/rotation into world space, and take `3 × 3 × 3 = 27` sample points inside the box; multiply each box's volume by that box's submerged fraction and accumulate.
- Loose rigid bodies: sample the OBB obtained from `body.shape().localBounds()` through `body.transform()`, using `shape.volume()` as the solid volume; when there is no analytic volume, fall back to the local AABB volume.

Each sample point calls:

```java
BlockPos pos = BlockPos.containing(x, y, z);
if (!level.isLoaded(pos)) return false;          // 不触发区块加载
FluidState fluid = level.getFluidState(pos);
if (fluid.isEmpty() || !fluid.is(FluidTags.WATER)) return false;
return y < pos.getY() + fluid.getHeight(level, pos); // 流动水的实际液面
```

Implementation notes:

- Uses `FluidTags.WATER`, so source water, flowing water, and waterlogged blocks all count as water;
- Calls `isLoaded` before reading the fluid state; unloaded chunks are treated as "dry", avoiding synchronous chunk generation during the physics tick;
- Uses `FluidState.getHeight(...)` rather than simply treating the whole block height as the water surface, reducing errors for flowing water / slab water levels.

---

## 4. End stone and density

`BlockPhysicsMapper` already maps end stone to `config.endStoneBlockMass` (default `500 kg`). When `BlockVoxelVolume` builds a structure, each end stone block has a volume of 1 m³, so:

```
density = bodyMass / solidVolume
        = 500 / 1
        = 500 kg/m³
```

This is below water's `1000 kg/m³`, so when fully submerged the net lift is positive, and end stone structures float. The buoyancy code contains no special case for "end stone"; it only reads the structure rigid body's actual mass and geometric volume (for loose rigid bodies, `body.mass()` / `shape.volume()`), so any low-density combination of blocks floats by the same rule.

---

## 5. Known limitations

1. **Sampling approximation**: the submerged fraction comes from discrete sampling of 27 points per box; the waterline position accuracy is about `1/3` of the box's edge length, not an analytic "intersection volume between water and solid". Large boxes or extremely thin structures may show visible error.
2. **Water only**: currently only `FluidTags.WATER` is recognized; water, lava, and other mods' fluids are not distinguished, and there is no per-fluid density. `waterDensity` is a global value.
3. **No fluid pressure / flow thrust**: does not simulate flow direction, waves, pressure gradients, or displacement; only lift force and linear drag are applied.
4. **Single lift force application point**: the force is applied at the center of mass (`applyCentralForce`), so buoyancy does not automatically right/capsize a structure because the center of buoyancy and the center of mass do not coincide.
5. **Shape approximation for loose rigid bodies**: spheres, capsules, convex hulls, etc. use their OBB for sampling, and corners may count samples that are "outside the box but in water" toward the submerged volume.
6. **Unloaded chunks are treated as dry**; chunks are not loaded for buoyancy.
7. **Manual stepping**: when `register()` has been called, `LevelPhysics.step()` automatically gets buoyancy on every fixed step; only when it has not been registered do you need to call `apply(LevelPhysics)` manually. Do not call it manually again when it is already registered.
8. **Sleeping rigid bodies**: the manager still checks and applies force every fixed step and calls `activate()` when applying force; when there is no water at all, it does not wake rigid bodies.
