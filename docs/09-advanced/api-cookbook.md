# Crythst API Cookbook

This page gives complete call patterns for common tasks, covering the native v2 API (containers, client views, assembly, actor/force, and more). All class names, method names, and parameter orders follow the repository source.

> **Threading rules**: `PhysicsWorld`, `BodyHandle`, `PhysicsStructure`, constraints, and character controllers may only be used on the **server thread**. The render thread only reads immutable snapshots such as `BodySnapshot`, `StructureRenderState`, and `PhysicsDebugSnapshot`.

---

## 0. Minimal working world

```java
import io.mikaple.crythst.api.CrythstApi;
import io.mikaple.crythst.physics.PhysicsEngine;
import io.mikaple.crythst.physics.body.BodyDef;
import io.mikaple.crythst.physics.body.BodyHandle;
import io.mikaple.crythst.physics.material.PhysicsMaterial;
import io.mikaple.crythst.physics.shape.Shapes;
import io.mikaple.crythst.physics.world.PhysicsWorld;
import io.mikaple.crythst.physics.world.WorldSettings;
import org.joml.Vector3d;

PhysicsEngine engine = CrythstApi.engine(); // process-wide singleton

try (PhysicsWorld world = engine.createWorld(WorldSettings.defaults())) {
    BodyHandle box = world.createBody(BodyDef.dynamic(Shapes.cube(1.0))
            .position(new Vector3d(0.0, 5.0, 0.0))
            .material(PhysicsMaterial.STONE)
            .build());

    // deterministic single step
    world.step(1.0 / 60.0);

    // or advance by real time (internally runs 0..maxSubSteps fixed steps)
    // int steps = world.advance(0.016);
}
```

`PhysicsWorld` implements `AutoCloseable`, so try-with-resources is recommended. `CrythstApi.engine()` returns a shared engine — **do not** create or close an engine per world.

---

## 1. World settings

```java
import io.mikaple.crythst.physics.world.Broadphase;
import io.mikaple.crythst.physics.world.WorldSettings;
import org.joml.Vector3d;

WorldSettings settings = WorldSettings.defaults(new Vector3d(0.0, 64.0, 0.0))
        .withFixedTimeStep(1.0 / 60.0)
        .withMaxSubSteps(4)
        .withSolverIterations(10)
        .withBroadphase(Broadphase.DBVT)
        .withSleep(true)
        .withDeterministic(true)
        .withGravity(new Vector3d(0.0, -20.0, 0.0))
        .withOrigin(new Vector3d(0.0, 64.0, 0.0));

PhysicsWorld world = CrythstApi.engine().createWorld(settings);
```

### Field/method reference

| Setting | Default | Description |
| --- | --- | --- |
| `gravity` | `(0, -9.81, 0)` | Gravity acceleration in any direction |
| `fixedTimeStep` | `1/60` | Seconds per physics step |
| `maxSubSteps` | `4` | Maximum number of fixed steps caught up in a single `advance` |
| `solverIterations` | `10` | Number of Bullet solver iterations |
| `broadphase` | `DBVT` | `DBVT` / `AXIS_SWEEP_3` / `SIMPLE` |
| `origin` | Specified by `defaults(origin)` | Initial physics origin |
| `allowSleep` | `true` | Whether rigid bodies may sleep |
| `deterministic` | `true` | Deterministic scheduling with forced AABB updates |
| `contactTolerance` | `0.04` | Contact tolerance field in world settings; currently `SweepQuery` uses its own `tolerance` |

Static factory methods:

```java
WorldSettings a = WorldSettings.withGravity(new Vector3d(0.0, -1.0, 0.0), 9.81);
WorldSettings b = WorldSettings.defaults(); // origin (0,0,0)
```

> `WorldSettings` is an immutable record; `withXxx` returns a new object. An already-created `PhysicsWorld` does not change when the external `settings` variable changes, unless you call `world.setGravity(...)` or `world.rebaseOrigin(...)`.

---

## 2. Rigid bodies

### 2.1 Shapes

```java
import io.mikaple.crythst.physics.shape.Axis;
import io.mikaple.crythst.physics.shape.BoxShape;
import io.mikaple.crythst.physics.shape.CompoundShape;
import io.mikaple.crythst.physics.shape.ConvexHullShape;
import io.mikaple.crythst.physics.shape.PlaneShape;
import io.mikaple.crythst.physics.shape.Shapes;
import io.mikaple.crythst.math.Transform3d;
import org.joml.Vector3d;

Shapes.cube(1.0);                 // 1×1×1 box
Shapes.box(2.0, 1.0, 1.0);        // 2×1×1 box
Shapes.sphere(0.5);               // radius 0.5
Shapes.capsule(0.3, 1.8);         // radius 0.3, total height 1.8 (Y axis)
Shapes.cylinder(0.5, 1.5, Axis.Y); // radius 0.5, height 1.5
Shapes.plane(new Vector3d(0.0, 1.0, 0.0), 0.0);

// explicit construction
new BoxShape(new Vector3d(1.0, 0.5, 0.5));
new PlaneShape(new Vector3d(0.0, 1.0, 0.0), 0.0);
new ConvexHullShape(List.of(
        new Vector3d(-0.5, 0.0, -0.5),
        new Vector3d(0.5, 0.0, -0.5),
        new Vector3d(0.0, 1.0, -0.5),
        new Vector3d(0.0, 0.0, 0.5)));

// compound shape: child shapes + local transforms
CompoundShape compound = CompoundShape.builder()
        .add(Shapes.box(1.0, 0.5, 1.0), Transform3d.of(new Vector3d(0.0, 0.0, 0.0)))
        .add(Shapes.sphere(0.3), Transform3d.of(new Vector3d(0.0, 0.75, 0.0)))
        .build();
```

Shapes with zero volume (`PlaneShape`, `ConvexHullShape`) must be given an explicit mass if they are to be used as dynamic rigid bodies.

### 2.2 Creating rigid bodies

```java
// dynamic
BodyHandle dynamic = world.createBody(BodyDef.dynamic(Shapes.cube(1.0))
        .position(new Vector3d(0.0, 10.0, 0.0))
        .mass(500.0)                       // if omitted, volume × density is used
        .material(PhysicsMaterial.WOOD)
        .linearVelocity(new Vector3d(1.0, 0.0, 0.0))
        .angularVelocity(new Vector3d(0.0, 0.5, 0.0))
        .gravityScale(1.0)
        .damping(0.02, 0.05)
        .ccd(true)
        .ccdRadius(0.2)
        .allowSleep(true)
        .linearFactor(new Vector3d(1.0, 1.0, 1.0))
        .angularFactor(new Vector3d(1.0, 1.0, 1.0))
        .filter(CollisionFilter.ofGroup(2))
        .userData("crate")
        .build());

// static
BodyHandle floor = world.createBody(BodyDef.staticBody(PlaneShape.horizontal(0.0)).build());

// kinematic (moved by code, pushes dynamic rigid bodies)
BodyHandle platform = world.createBody(BodyDef.kinematic(Shapes.box(3.0, 0.5, 3.0))
        .position(new Vector3d(0.0, 2.0, 0.0))
        .build());

// general builder
BodyHandle custom = world.createBody(BodyDef.builder(Shapes.sphere(0.5), BodyType.DYNAMIC)
        .position(new Vector3d(0.0, 15.0, 0.0))
        .mass(10.0)
        .build());
```

### 2.3 Runtime operations

```java
dynamic.setLinearVelocity(new Vector3d(0.0, 5.0, 0.0));
dynamic.setAngularVelocity(new Vector3d(0.0, 1.0, 0.0));
dynamic.applyCentralImpulse(new Vector3d(0.0, 20.0, 0.0));
dynamic.applyImpulseAtPoint(new Vector3d(0.0, 0.0, 10.0), new Vector3d(0.5, 1.0, 0.0));
dynamic.applyCentralForce(new Vector3d(0.0, 0.0, 5.0));
dynamic.applyTorque(new Vector3d(0.0, 2.0, 0.0));
dynamic.applyTorqueImpulse(new Vector3d(0.0, 0.5, 0.0));
dynamic.clearForces();

dynamic.setGravityOverride(new Vector3d(0.0, 0.0, 9.81));
dynamic.setGravityScale(0.5);
dynamic.clearGravityOverride();

dynamic.setDamping(0.1, 0.2);
dynamic.setCcd(true, 0.25);
dynamic.setLinearFactor(new Vector3d(1.0, 0.0, 1.0)); // lock Y translation
dynamic.setAngularFactor(new Vector3d(0.0, 1.0, 0.0)); // allow rotation about Y only
dynamic.setSleepingThresholds(0.05, 0.05);
dynamic.activate();
dynamic.setUserData("updated");
dynamic.teleport(Transform3d.of(new Vector3d(0.0, 20.0, 0.0)));
```

### 2.4 Reading state

```java
Transform3d pose = dynamic.transform();
Aabb aabb = dynamic.aabb();
OrientedBox obb = dynamic.obb();
double mass = dynamic.mass();
Vector3d linear = dynamic.linearVelocity();
Vector3d angular = dynamic.angularVelocity();
BodySnapshot snapshot = dynamic.snapshot();
boolean active = dynamic.active();
boolean inWorld = dynamic.inWorld();
```

`BodySnapshot` is an immutable record and can safely be handed to networking/render/command code.

### 2.5 Materials and collision filtering

```java
PhysicsMaterial customMaterial = new PhysicsMaterial(
        0.7,   // friction
        0.1,   // restitution
        0.02,  // rollingFriction
        0.02,  // spinningFriction
        1200.0 // density, kg/m³
);

CollisionFilter layer2 = CollisionFilter.layer(2, 0xFFFF);
CollisionFilter onlyLayer2 = CollisionFilter.layer(2, 1 << 2);
```

Built-in materials: `DEFAULT`, `STONE`, `DIRT`, `WOOD`, `METAL`, `ICE`, `RUBBER`.

---

## 3. Voxel structures and greedy collider boxes

### 3.1 Building a `MutableVoxelVolume` by hand

```java
import io.mikaple.crythst.physics.voxel.IntBounds3;
import io.mikaple.crythst.physics.voxel.MutableVoxelVolume;
import io.mikaple.crythst.physics.voxel.VoxelVolumes;

// note: max is exclusive
IntBounds3 bounds = new IntBounds3(0, 0, 0, 4, 3, 2);
MutableVoxelVolume volume = new MutableVoxelVolume(bounds);

volume.setBlock(0, 0, 0, true, 1000.0, PhysicsMaterial.STONE);
volume.setSolid(1, 0, 0, true); // default mass 1000
volume.setSolid(2, 0, 0, false);

// or fill the whole volume
MutableVoxelVolume filled = VoxelVolumes.filled(bounds, 1000.0, PhysicsMaterial.WOOD);

// clear all solid flags
volume.clear();
```

`MutableVoxelVolume#blockMass` returns `1000.0` when mass is less than or equal to 0, avoiding zero-mass voxels.

### 3.2 Creating a `StructureDef` and a `PhysicsStructure`

```java
import io.mikaple.crythst.math.Transform3d;
import io.mikaple.crythst.physics.body.BodyType;
import io.mikaple.crythst.physics.structure.PhysicsStructure;
import io.mikaple.crythst.physics.structure.StructureDef;
import io.mikaple.crythst.physics.voxel.VoxelColliderOptions;
import org.joml.Quaterniond;
import org.joml.Vector3d;

StructureDef definition = StructureDef.builder(volume)
        .pose(Transform3d.of(
                new Vector3d(10.0, 20.0, 10.0),
                new Quaterniond().rotateY(Math.toRadians(25.0))))
        .type(BodyType.DYNAMIC)
        .material(PhysicsMaterial.STONE)
        .filter(CollisionFilter.DEFAULT)
        .colliderOptions(VoxelColliderOptions.DEFAULT
                .withBlockScale(1.0)
                .withGreedyMerge(true)
                .withMergedMaterials(false))
        .massScale(1.0)
        .damping(0.02, 0.05)
        .ccd(true)
        .userData("my-structure")
        .build();

PhysicsStructure structure = new PhysicsStructure(world, definition);
```

### 3.3 Reading collider and mass data

```java
VoxelColliderData collider = structure.collider();

List<VoxelBox> boxes = collider.boxes();          // merged boxes (voxel coordinates)
double totalMass = collider.mass();               // kg
Vector3d centerOfMass = collider.centerOfMass();  // voxel coordinates
Matrix3d inertia = collider.inertia();            // kg·m², about the center of mass
Vector3d size = collider.size();                  // overall size in voxel coordinates
double blockScale = collider.blockScale();        // metres/voxel

// world-space queries
Vector3d blockCenter = structure.blockCenter(1, 0, 0);
Vector3d voxel = structure.worldToVoxel(new Vector3d(), blockCenter);
Vector3d pointVelocity = structure.velocityAt(blockCenter);
OrientedBox obb = structure.obb();
Aabb aabb = structure.aabb();
```

### 3.4 Rebuilding after editing blocks

```java
volume.setSolid(0, 0, 0, false);
volume.setSolid(1, 1, 1, true);
structure.reindex(volume);
```

`reindex` regenerates the merged boxes, center of mass, and mass while preserving the structure's current world pose. The new volume must contain at least one solid block, otherwise it throws `IllegalArgumentException`.

### 3.5 Moving, teleporting, type, and material

```java
// set pose (preserves velocity, wakes the body, pushes into the render buffer)
structure.setPose(Transform3d.of(new Vector3d(20.0, 30.0, 20.0)));

// teleport (clears velocity and forces, resets interpolation buffers)
structure.teleport(Transform3d.of(new Vector3d(30.0, 40.0, 30.0)));

structure.setKinematic(true);  // become kinematic
structure.setKinematic(false); // back to dynamic
structure.setMaterial(PhysicsMaterial.METAL);

structure.applyCentralImpulse(new Vector3d(0.0, 100.0, 0.0));
structure.applyImpulseAt(new Vector3d(0.0, 0.0, 50.0), structure.blockCenter(1, 0, 0));
```

### 3.6 Closing

```java
structure.close(); // idempotent
```

If the structure is managed by `LevelPhysics`:

```java
levelPhysics.removeStructure(structure);
```

Calling `close()` directly only removes the rigid body from the physics world; it does not remove the reference from `LevelPhysics`'s structure list.

---

## 4. Reading block regions from the Minecraft world

### 4.1 Absolute-coordinate volumes (recommended for "turning an existing build into a physics structure")

```java
import io.mikaple.crythst.integration.minecraft.LevelPhysics;
import io.mikaple.crythst.integration.minecraft.MinecraftPhysics;
import io.mikaple.crythst.math.Transform3d;
import io.mikaple.crythst.physics.body.BodyType;
import io.mikaple.crythst.physics.structure.PhysicsStructure;
import io.mikaple.crythst.physics.structure.StructureDef;
import io.mikaple.crythst.physics.voxel.IntBounds3;
import net.minecraft.server.level.ServerLevel;

ServerLevel level = ...; // must be obtained from the server thread

LevelPhysics physics = MinecraftPhysics.get(level);
IntBounds3 bounds = new IntBounds3(x0, y0, z0, x1, y1, z1); // exclusive max

PhysicsStructure structure = physics.createStructure(
        StructureDef.builder(MinecraftPhysics.volume(level, bounds))
                .pose(Transform3d.IDENTITY) // voxel coordinates are already absolute world coordinates
                .type(BodyType.DYNAMIC)
                .build());
```

`MinecraftPhysics.volume(level, bounds)` returns a `BlockVoxelVolume`, which reads `BlockState`s by absolute block coordinates. When using `Transform3d.IDENTITY`, the local voxel coordinates are the world coordinates.

### 4.2 Local-coordinate volumes (recommended for "spawning a new structure at a given position")

```java
IntBounds3 localBounds = new IntBounds3(0, 0, 0, 3, 3, 3);
MutableVoxelVolume volume = VoxelVolumes.filled(localBounds, 1000.0, PhysicsMaterial.STONE);
Transform3d pose = Transform3d.of(new Vector3d(x, y, z));

PhysicsStructure structure = physics.createStructure(
        StructureDef.builder(volume).pose(pose).build());
```

### 4.3 Block mapping

By default, `BlockPhysicsMapper` picks a material roughly based on the block ID:

- `ice` → `ICE`;
- `plank` / `wood` / `log` → `WOOD`;
- `iron` / `copper` / `gold` / `steel` → `METAL`;
- `dirt` / `grass` / `sand` / `gravel` → `DIRT`;
- anything else → use the configured default friction/restitution/density.

Customizing:

```java
import io.mikaple.crythst.integration.minecraft.BlockPhysicsMapper;
import io.mikaple.crythst.physics.material.PhysicsMaterial;

MinecraftPhysics.setBlockPhysics(state -> {
    if (state.isAir()) {
        return BlockPhysicsMapper.BlockProperties.of(0.0, PhysicsMaterial.DEFAULT);
    }
    return BlockPhysicsMapper.BlockProperties.of(1000.0, PhysicsMaterial.STONE);
});
```

### 4.4 Important limitations

- `BlockVoxelVolume#isSolid` only checks "whether the block has a non-empty collision shape" and then treats the whole 1×1×1 voxel as a solid cube; stairs, slabs, fences, and the like do **not** keep their exact shapes unless you provide a custom `VoxelVolume`;
- Reading block states requires the chunk to be loaded; build on the server thread while chunks are available;
- `MinecraftPhysics.get(level)` lazily creates that dimension's `LevelPhysics`; `getIfPresent` only queries an existing one;
- After modifying `CrythstConfig`, already-created `LevelPhysics` instances are not rebuilt automatically. Configure `fixedTimeStep`, `maxSubSteps`, `solverIterations`, etc. before the first `get(level)`.

---

## 5. Gravity

### 5.1 World gravity

```java
WorldSettings settings = WorldSettings.defaults()
        .withGravity(new Vector3d(9.81, 0.0, 0.0)); // down = +X

PhysicsWorld world = CrythstApi.engine().createWorld(settings);

world.setGravity(new Vector3d(0.0, 0.0, -3.71));
Vector3d gravity = world.gravity();
Vector3d up = world.up();                   // opposite to gravity; (0,1,0) under zero gravity
double magnitude = world.gravityMagnitude();
```

### 5.2 Per-body overrides

```java
BodyHandle magnet = world.createBody(BodyDef.dynamic(Shapes.cube(1.0))
        .position(new Vector3d(0.0, 20.0, 0.0))
        .gravityScale(1.0)
        .gravityOverride(new Vector3d(0.0, 0.0, 9.81))
        .build());

magnet.setGravityOverride(new Vector3d(0.0, 9.81, 0.0)); // overrides world gravity
magnet.clearGravityOverride();                           // restores world gravity × scale
magnet.setGravityScale(0.25);                            // only affects "world gravity" mode
```

The override vector is an acceleration (m/s²), not a force; it **completely ignores** `gravityScale`.

### 5.3 Zero gravity

```java
WorldSettings zeroG = WorldSettings.defaults().withGravity(new Vector3d());
PhysicsWorld space = CrythstApi.engine().createWorld(zeroG);
space.up(); // (0, 1, 0) fallback
```

---

## 6. Queries

### 6.1 Rays

```java
import io.mikaple.crythst.physics.query.BodyFilter;
import io.mikaple.crythst.physics.query.RayHit;
import io.mikaple.crythst.physics.query.RayQuery;

RayQuery query = RayQuery.fromDirection(
        new Vector3d(0.0, 20.0, 0.0),
        new Vector3d(0.0, -1.0, 0.0),
        64.0);

List<RayHit> hits = world.raycast(query);
if (!hits.isEmpty()) {
    RayHit nearest = hits.get(0); // already sorted by fraction
    BodyHandle body = nearest.body();
    Vector3d point = nearest.point();
    Vector3d normal = nearest.normal();
    double distance = nearest.distance();
}
```

Excluding a specific rigid body:

```java
List<RayHit> filtered = world.raycast(
        RayQuery.between(new Vector3d(0, 20, 0), new Vector3d(0, 0, 0))
                .withFilter(BodyFilter.excluding(dynamic)));
```

### 6.2 Sweeps

```java
import io.mikaple.crythst.physics.query.SweepHit;
import io.mikaple.crythst.physics.query.SweepQuery;

SweepQuery sweep = SweepQuery.between(
        Shapes.sphere(0.4),
        Transform3d.of(new Vector3d(0.0, 20.0, 0.0)),
        Transform3d.of(new Vector3d(0.0, 0.0, 0.0)));

List<SweepHit> sweepHits = world.sweep(sweep);
if (!sweepHits.isEmpty()) {
    SweepHit hit = sweepHits.get(0);
    BodyHandle body = hit.body();
    Vector3d point = hit.point();
    Vector3d normal = hit.normal();
    double fraction = hit.fraction();
}
```

`sweep` only accepts convex shapes; passing a non-convex shape (such as a compound shape) throws `IllegalArgumentException`.

### 6.3 OBB overlap

```java
import io.mikaple.crythst.math.OrientedBox;
import org.joml.Quaterniond;

OrientedBox box = new OrientedBox(
        new Vector3d(0.0, 5.0, 0.0),
        new Vector3d(2.0, 2.0, 2.0),
        new Quaterniond());

List<BodyHandle> overlapping = world.query(box, BodyFilter.ALL);
// or use the default filter
List<BodyHandle> all = world.query(box);
```

`PhysicsWorld#query` is an O(n) exact SAT filter over all rigid bodies, not a broadphase query. For large scenes, narrow the candidate set with your own spatial index first.

### 6.4 OBB utilities

```java
OrientedBox obb = body.obb();
Aabb aabb = obb.toAabb();
boolean contains = obb.contains(new Vector3d(0.0, 5.0, 0.0));
boolean intersects = obb.intersects(otherObb);
Vector3d closest = obb.closestPoint(new Vector3d(10.0, 5.0, 0.0));
List<Vector3d> corners = obb.corners();
Vector3d[] axes = obb.axes();
```

---

## 7. Constraints

Constraints are created with `world.addConstraint(ConstraintDef)` and return a `ConstraintHandle`. `bodyB == null` means anchored to the world.

### 7.1 Fixed constraints

```java
import io.mikaple.crythst.physics.constraint.FixedConstraintDef;

// two rigid bodies: frameA/frameB are the attachment frames in each body's local coordinate system
ConstraintHandle weld = world.addConstraint(new FixedConstraintDef(
        bodyA,
        bodyB,
        Transform3d.of(new Vector3d(0.0, 0.5, 0.0)),
        Transform3d.of(new Vector3d(0.0, -0.5, 0.0))));

// anchored to the world: frameB is the world-space attachment frame
ConstraintHandle anchored = world.addConstraint(new FixedConstraintDef(
        bodyA,
        null,
        Transform3d.IDENTITY,
        Transform3d.of(new Vector3d(10.0, 64.0, 10.0))));
```

### 7.2 Hinges

```java
import io.mikaple.crythst.physics.constraint.HingeConstraintDef;

// pivot/axis are described in each body's local coordinate system; at rest they should point in the same world direction
ConstraintHandle hinge = world.addConstraint(new HingeConstraintDef(
        door,
        frame,
        new Vector3d(0.0, 0.0, 0.0),
        new Vector3d(0.0, 0.0, 0.0),
        new Vector3d(0.0, 1.0, 0.0),
        new Vector3d(0.0, 1.0, 0.0),
        Math.toRadians(-90.0), // lowerLimit
        Math.toRadians(90.0),  // upperLimit
        false,                 // enableMotor
        0.0,                   // motorTargetVelocity
        0.0));                 // maxMotorImpulse
```

Free-hinge shortcut:

```java
ConstraintHandle freeHinge = world.addConstraint(
        HingeConstraintDef.free(bodyA, bodyB,
                new Vector3d(0.0, 0.0, 0.0),
                new Vector3d(0.0, 0.0, 0.0),
                new Vector3d(0.0, 1.0, 0.0),
                new Vector3d(0.0, 1.0, 0.0)));
```

When `bodyB == null`, `pivotB` is a world-space position and `axisB` is a world-space axis.

### 7.3 Sliders

```java
import io.mikaple.crythst.physics.constraint.SliderConstraintDef;

// slides along the frame's local X axis
ConstraintHandle slider = world.addConstraint(new SliderConstraintDef(
        bodyA,
        bodyB,
        Transform3d.of(new Vector3d(0.0, 0.0, 0.0)),
        Transform3d.of(new Vector3d(0.0, 0.0, 0.0)),
        -2.0,  // lowerLinearLimit
        2.0,   // upperLinearLimit
        0.0,   // lowerAngularLimit
        0.0,   // upperAngularLimit
        true,  // enableLinearMotor
        1.0,   // targetLinearVelocity
        100.0  // maxLinearForce
));
```

Free slider:

```java
ConstraintHandle freeSlider = world.addConstraint(SliderConstraintDef.free(
        bodyA, bodyB,
        Transform3d.of(new Vector3d()),
        Transform3d.of(new Vector3d())));
```

### 7.4 Point-to-point

```java
import io.mikaple.crythst.physics.constraint.PointConstraintDef;

ConstraintHandle rope = world.addConstraint(PointConstraintDef.between(
        bodyA, bodyB,
        new Vector3d(0.0, 0.5, 0.0),  // pivotA, local to bodyA
        new Vector3d(0.0, -0.5, 0.0)  // pivotB, local to bodyB
));
```

### 7.5 Handle operations

```java
ConstraintHandle handle = world.addConstraint(...);
handle.id();
handle.type();
handle.bodyCount();
handle.setEnabled(false); // temporarily disable
handle.setEnabled(true);
handle.involves(bodyA);
world.removeConstraint(handle);
```

- When a rigid body is removed, `BulletPhysicsWorld#removeBody` automatically removes constraints involving it;
- World-anchored constraints do not automatically rewrite their world anchors after `rebaseOrigin`; after long-distance relocation, rebuild such constraints.

### 7.6 Creating constraints via the native API

```java
import io.mikaple.crythst.api.physics.PhysicsPipeline;
import io.mikaple.crythst.api.physics.constraint.DofAxisConfiguration;
import io.mikaple.crythst.api.physics.constraint.FixedConstraintConfiguration;
import io.mikaple.crythst.api.physics.constraint.FreeConstraintConfiguration;
import io.mikaple.crythst.api.physics.constraint.RotaryConstraintConfiguration;
import io.mikaple.crythst.api.physics.constraint.SixDofConstraintConfiguration;
import io.mikaple.crythst.api.physics.constraint.StructureConstraintHandle;

PhysicsPipeline pipeline = CrythstApi.physics(serverLevel);

// structure-local coordinates; for world anchoring, side B uses world coordinates directly.
StructureConstraintHandle weld = pipeline.addConstraint(a, b,
        FixedConstraintConfiguration.between(frameA, frameB));

StructureConstraintHandle hinge = pipeline.addConstraint(a, b,
        RotaryConstraintConfiguration.between(anchorA, axisA, anchorB, axisB)
                .withLimits(-Math.PI / 2.0, Math.PI / 2.0)
                .withMotor(1.5, 200.0)); // rad/s, N·m·s per step

StructureConstraintHandle point = pipeline.addConstraint(a,
        FreeConstraintConfiguration.toWorld(new Vector3d(100.0, 70.0, 0.0)));

// full 6-DOF: per-axis limits/free/locked, motors, springs.
StructureConstraintHandle sixDof = pipeline.addConstraint(a, b,
        SixDofConstraintConfiguration.between(frameA, frameB,
                DofAxisConfiguration.limited(-1.0, 2.0).withMotor(0.75, 120.0),
                DofAxisConfiguration.locked(),
                DofAxisConfiguration.free(),
                DofAxisConfiguration.limited(-0.5, 0.5),
                DofAxisConfiguration.free(),
                DofAxisConfiguration.free()));
sixDof.setLimits(SixDofAxis.LINEAR_X, -2.0, 2.0);
sixDof.setDofMotor(SixDofAxis.LINEAR_X, true, 1.0, 200.0);
sixDof.setDofSpring(SixDofAxis.ANGULAR_X, true, 10.0, 0.7);
sixDof.appliedImpulse(); // total impulse over the most recent step; Bullet does not provide per-axis impulses

// can also be created directly from a structure:
StructureConstraintHandle direct = a.addConstraint(b, config);
StructureConstraintHandle world = a.addConstraintToWorld(config);
List<StructureConstraintHandle> involvingA = a.constraints();
a.removeConstraint(direct);
pipeline.removeConstraints(a);   // remove all constraints involving a
a.removeAllConstraints();

hinge.configuration();   // immutable configuration captured at creation
hinge.structureA();
hinge.bodyIdA();
hinge.isWorldAnchored();
hinge.localAnchorA();
hinge.worldAnchorA();
hinge.setEnabled(false);
```

`SixDofConstraintConfiguration` maps to Bullet's `btGeneric6DofSpring2Constraint`
(libbulletjme `New6Dof`), with axis order X/Y/Z translation, X/Y/Z rotation. `disabled` means
that axis is free (unconstrained), `locked()` locks it at zero, and `limited(lo, hi)` sets a range. Translation is in metres/second/newtons,
rotation in radians/second/newton-metres. Constraints are persisted by stable structure UUID to `crythst/constraints`,
and restored from structure-local anchors after reload; they are safely skipped when the structure or the original backend constraint (no API configuration) cannot be found.

### 7.7 Loose boxes and ropes

```java
import io.mikaple.crythst.api.physics.box.StructureBoxDef;
import io.mikaple.crythst.api.physics.box.StructureBoxObject;
import io.mikaple.crythst.api.physics.rope.StructureRope;

StructureBoxObject crate = pipeline.createBox(
        StructureBoxDef.dynamic(new Vector3d(0.5, 0.5, 0.5),
                new Vector3d(10.0, 65.0, 10.0))
                .withMass(80.0)
                .withDamping(0.05, 0.1));
crate.applyImpulse(new Vector3d(0.0, 800.0, 0.0));
crate.applyImpulseAt(new Vector3d(10.0, 65.5, 10.0), new Vector3d(10.0, 0.0, 0.0));
crate.pose();
crate.remove();

StructureRope rope = StructureRope.between(pipeline,
        shipA, new Vector3d(0.0, 0.5, 0.0),
        shipB, new Vector3d(0.0, 0.5, 0.0));
rope.setLength(3.0);       // m
rope.setStiffness(20_000.0); // N/m
rope.setDamping(1_000.0);    // N·s/m
rope.setMaxTension(1_000_000.0); // N
rope.isTaut();
rope.tension();              // tension from the previous substep, N
rope.close();
```

Ropes are substep-level impulse ropes, not Bullet constraints: they stretch, depend on the substep length, and have no collision/self-collision.
Use a point constraint when you need a fully rigid connection. Boxes are ordinary loose rigid bodies with no voxels/auxiliary Level.

---

## 8. Character controller

```java
import io.mikaple.crythst.physics.character.CharacterController;
import io.mikaple.crythst.physics.character.CharacterDef;

CharacterController character = world.createCharacter(
        CharacterDef.builder(0.3, 1.8) // radius, total height
                .pose(Transform3d.of(new Vector3d(0.0, 65.0, 0.0)))
                .stepHeight(0.6)
                .maxSlope(Math.toRadians(50.0))
                .jumpSpeed(8.0)
                .fallSpeed(55.0)
                .gravityScale(1.0)
                .damping(0.0, 0.0)
                .build());

// displacement vector per physics step (not velocity); usually = input direction * distance per step
character.setWalkDirection(new Vector3d(0.0, 0.0, 0.05));

if (character.onGround()) {
    character.jump();
}

character.setUp(new Vector3d(0.0, 1.0, 0.0));
character.setGravity(new Vector3d(0.0, -9.81, 0.0));
character.setStepHeight(0.6);
character.setMaxSlope(Math.toRadians(45.0));

Transform3d position = character.position();
character.teleport(Transform3d.of(new Vector3d(0.0, 70.0, 0.0)));
character.warp(new Vector3d(0.0, 70.0, 0.0));
character.close();
```

If `CharacterDef#up` is not set, the controller uses `world.up()`. It therefore works correctly under gravity in any direction.

---

## 9. Contact and step callbacks

```java
import io.mikaple.crythst.physics.collision.ContactEvent;
import io.mikaple.crythst.physics.world.StepListener;
import io.mikaple.crythst.physics.world.StepStats;

world.addContactListener(event -> {
    BodyHandle a = event.bodyA();
    BodyHandle b = event.bodyB();
    double totalImpulse = event.totalImpulse();
    for (ContactPoint point : event.points()) {
        Vector3d position = point.position();
        Vector3d normal = point.normal();
        double impulse = point.impulse();
        double depth = point.depth();
    }
});

world.addStepListener(new StepListener() {
    @Override
    public void beforeStep(PhysicsWorld world, double fixedTimeStep) {
        // before the physics step
    }

    @Override
    public void afterStep(PhysicsWorld world, double fixedTimeStep, StepStats stats) {
        int bodies = stats.bodyCount();
        int awake = stats.awakeBodyCount();
        int contacts = stats.contactCount();
        double millis = stats.stepMillis();
    }
});
```

Callbacks run on the physics thread. Do not call rendering APIs here, and do not hand mutable Bullet handles to other threads.

---

## 10. Fixed time step and render interpolation

```java
// once per server tick
world.advance(realDeltaSeconds);

for (PhysicsStructure structure : structures) {
    structure.syncRenderPose();
}

// client/render thread: all structures are sampled at the same frame time
long frameNanos = System.nanoTime();
for (PhysicsStructure structure : renderStructures) {
    StructureRenderState state = structure.renderStateAt(frameNanos);
    Transform3d pose = state.pose();
    VoxelColliderData collider = state.collider();
    Vector3d comOffset = state.centerOfMassOffset();
    double blockScale = state.blockScale();
    OrientedBox bounds = state.bounds();
    Aabb aabb = state.aabb();
}
```

- `renderStateAt(frameNanos)` is render-thread safe: it only reads the immutable collider and a timestamped
  `PoseTimeline` sample; `renderState(alpha)` is still kept for compatibility with older code, but ignores `alpha`;
- Do not call methods that touch Bullet, such as `structure.body()`, `structure.pose()`, or `structure.obb()`, from the render thread;
- `syncRenderPose()` is called once per server tick and pushes the same pose into both the legacy `InterpolatedPose` (compatibility/diagnostics)
  and the `PoseTimeline` (actual rendering); use `reset`/`teleport` for teleporting to avoid interpolating across large distances;
- For networked structures use `ClientStructureCache#interpolatedPose(bodyId, frameNanos)`; do not read the raw `pose()` directly.

---

## 11. Debug snapshots

```java
import io.mikaple.crythst.physics.debug.BodyDebugInfo;
import io.mikaple.crythst.physics.debug.PhysicsDebugSnapshot;

// contact manifolds are not retained by default; enable them explicitly when needed (this adds a per-step manifold extraction cost)
world.setDebugContactCapture(true);

PhysicsDebugSnapshot debug = world.debugSnapshot();
String backend = debug.backend();
String version = debug.backendVersion();
Vector3d origin = debug.origin();
Vector3d gravity = debug.gravity();
Vector3d up = debug.up();
StepStats stats = debug.stats();
List<ContactEvent> contacts = debug.contacts();

for (BodyDebugInfo info : debug.bodies()) {
    long id = info.id();
    BodyType type = info.type();
    Transform3d pose = info.pose();
    OrientedBox obb = info.obb();
    Aabb aabb = info.aabb();
    boolean active = info.active();
}
```

`PhysicsDebugSnapshot` and `BodyDebugInfo` are both immutable records and can safely be handed to debug rendering or command output. `setDebugContactCapture(false)` clears the contact list to avoid a sustained cost.

---

## 12. Minecraft integration and configuration

### 12.1 Configuration

Configuration file: `config/crythst.json` (read by `CrythstConfig#load`; a default file is created if it is missing).

```java
CrythstConfig config = MinecraftPhysics.config();
config.fixedTimeStep = 1.0 / 120.0;
config.maxSubSteps = 8;
config.serverTickTiming = true; // one server tick of game time per tick
config.solverIterations = 12;
config.allowSleep = true;
config.deterministic = true;
config.maxFrameSeconds = 0.25;
config.rebaseDistance = 2048.0;
config.debug = false; // historical flag; F3+F6 entries control the overlays
config.defaultBlockMass = 1000.0;
config.defaultFriction = 0.7;
config.defaultRestitution = 0.0;
```

> `fixedTimeStep`, `maxSubSteps`, `solverIterations`, `allowSleep`, and `deterministic` are read when `LevelPhysics` is constructed; dimensions that already exist do not pick up these changes automatically and require reloading the world or rebuilding `LevelPhysics`. `serverTickTiming`, `maxFrameSeconds`, `rebaseDistance`, and the like are read dynamically on every tick. `serverTickTiming` is enabled by default: each server tick advances one tick of game time, which keeps 20 TPS + 1/60 s at a stable 3 fixed steps per tick. Render poses use a timestamped `PoseTimeline` (roughly one tick of latency) and no longer depend on the client partial tick. See `01-basics/physics-timing.md` for details.
>
> `debug` is a legacy switch: the current F3+F6 debug layers are controlled independently by the `crythst:physics*` entries; `/crythst debug` only flips this field and does not turn those entries on or off.

### 12.2 Per-dimension worlds

```java
LevelPhysics physics = MinecraftPhysics.get(serverLevel);       // creates it if absent
LevelPhysics existing = MinecraftPhysics.getIfPresent(serverLevel); // query only

PhysicsWorld world = physics.world();
List<PhysicsStructure> structures = physics.structures();
List<PhysicsStructure> renderList = physics.renderStructures();

physics.tick();          // normally called automatically by PhysicsTicker
physics.step(10);        // manual stepping while paused
physics.setPaused(true);
physics.paused();
```

`MinecraftPhysics#tick(MinecraftServer)` is registered to `ServerTickEvents.END_SERVER_TICK` by `PhysicsTicker`; `ServerLevelEvents.UNLOAD` calls `MinecraftPhysics#unload`; `closeAll` is called when the server stops.

### 12.3 Commands

| Command | Effect |
| --- | --- |
| `/crythst status` | Backend, counts, step time, gravity, up, origin |
| `/crythst bodies` | First 20 rigid bodies |
| `/crythst pause` / `resume` | Pause/resume |
| `/crythst step [count]` | Manual fixed steps |
| `/crythst gravity <x> <y> <z>` | Set world gravity |
| `/crythst demo` | Spawn a demo structure |
| `/crythst clear` | Remove all structures |
| `/crythst timing` | Fixed time step, pose jitter, and render pose diagnostics |
| `/crythst align` | Print body/structure/COM and render coordinate convention checks |
| `/crythst entitydebug` | Print structure collision diagnostics for nearby entities |
| `/crythst debug` | Toggle the legacy `config.debug` field; F3+F6 debug layers are not controlled by it |

---

## 13. Engine availability and lifecycle

```java
import io.mikaple.crythst.api.CrythstApi;
import io.mikaple.crythst.physics.PhysicsException;

try {
    PhysicsEngine engine = CrythstApi.engine();
    String description = CrythstApi.backendDescription();
} catch (PhysicsException | LinkageError e) {
    // native library unavailable: check platform/ABI/nativePath
}

boolean available = CrythstApi.isAvailable();
```

- `CrythstApi.engine()` is a process-wide singleton;
- `PhysicsEngine#close()` only marks the engine as closed; it does not unload the JVM native library;
- Every `PhysicsWorld` should be `close()`d when done;
- In the Minecraft integration, `LevelPhysics#close()` closes all structures and the world for that dimension; `MinecraftPhysics#closeAll()` handles everything when the server stops.

---

## 14. Common errors and troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Dynamic bodies need either an explicit mass or a shape with computable volume` | A dynamic rigid body uses `PlaneShape` / `ConvexHullShape` without a `mass` | `.mass(...)` |
| `Invalid voxel bounds` | `IntBounds3`'s max is less than or equal to min | max is exclusive and must be greater than min |
| `Structure volume contains no solid blocks` | The volume has no solid blocks | At least one `setSolid(..., true)` or `VoxelVolumes.filled` |
| `A compound shape needs at least one child` | `CompoundShape.builder().build()` has no child shapes | `add(...)` at least one |
| `A dynamic body must have positive mass` | `BodyHandle#setMass(0)` used on a dynamic rigid body | Use a positive mass, or switch to static/kinematic first |
| `IndexOutOfBoundsException` (voxels) | Accessed a coordinate outside `bounds` | Check `IntBounds3`'s exclusive bounds |
| `Voxel volume is too large to colliderise` | Exceeds `maxCells` (4 million by default) | Shrink the volume or raise `VoxelColliderOptions#maxCells` |
| Render thread crash/data race | Mutable methods of `BodyHandle` / `PhysicsStructure` called from the render thread | Only use `renderStateAt` / `BodySnapshot` / `PhysicsDebugSnapshot` |
| A structure still appears in debug lists after removal | `structure.close()` was called directly without notifying `LevelPhysics` | Use `levelPhysics.removeStructure(structure)` |
| World-anchored constraints shift after relocation | `rebaseOrigin` does not rewrite the joint's world anchor | Rebuild such constraints after relocation |
| Stairs/slabs become full blocks | Structure voxels generate merged boxes per full cell by default | Provide exact shapes with `BlockStructureCollisionShape` / `BlockStructureDynamicCollider`, or a custom `VoxelVolume` |
| Sweep throws `sweep requires a convex shape` | A non-convex shape such as `CompoundShape` was passed | Use `BoxShape` / `SphereShape` / `CapsuleShape` / `CylinderShape` / `ConvexHullShape` |
| Debug wireframes do not show | In multiplayer there is no local `ClientPhysicsView`, or the matching `crythst:physics*` entry in F3+F6 is still NEVER | Enable the entries with F3+F6 in a singleplayer world; `/crythst debug` no longer controls these entries |
| `PhysicsException: Bundled native library is missing` | The platform/ABI is not supported | See [platforms.md](../00-import/platforms.md) and use `-Dcrythst.bullet.nativePath` |


---

## 15. Player gravity direction

```java
import io.mikaple.crythst.integration.minecraft.PlayerGravity;

PlayerGravity.setLook(player);                 // sample the current look direction = down (sampled once)
PlayerGravity.setFixed(player, new Vector3d(9.81, 0.0, 0.0)); // down = +X
PlayerGravity.reset(player);                   // back to world gravity/vanilla down
```

In-game:

```text
/crythst playergravity look
/crythst playergravity 9.81 0 0
/crythst playergravity reset
```

The default is vanilla down `(0,-1,0)`. `/crythst gravity <x> <y> <z>` also updates players in that dimension who have not been individually overridden.

---

## 16. World terrain collision

Terrain collision is enabled by default and managed automatically by `LevelPhysics`; manual calls are usually unnecessary. When you need to force a refresh or rebuild immediately after block edits:

```java
LevelPhysics physics = MinecraftPhysics.get(serverLevel);
physics.ensureTerrain();       // immediately load terrain around current rigid bodies
physics.invalidateTerrain();   // discard all terrain caches (rebuilt on the next tick)
```

Configuration options (`config/crythst.json`):

```json
{
  "worldCollisionEnabled": true,
  "worldCollisionRadius": 8.0,
  "worldCollisionRefreshTicks": 10,
  "worldCollisionMaxSections": 64,
  "worldCollisionLookahead": 32.0
}
```

---

## 17. Structure containers, observers, and command arguments

```java
import io.mikaple.crythst.api.CrythstApi;
import io.mikaple.crythst.api.sublevel.ServerStructureContainer;
import io.mikaple.crythst.api.sublevel.StructureContainer;
import io.mikaple.crythst.api.sublevel.StructureContainerEvents;
import io.mikaple.crythst.api.sublevel.StructureObserver;

ServerStructureContainer container = CrythstApi.container(serverLevel);
if (container != null) {
    PhysicsStructure byId = container.byId(bodyId);
    PhysicsStructure byName = container.byName("ship");
    PhysicsStructure containing = container.containing(worldPoint);
    List<PhysicsStructure> nearby = container.intersecting(aabb);

    // immediately notifies observers through the container's own create/remove/refresh
    PhysicsStructure created = container.createStructure(definition);
    container.removeStructure(created);
}

AutoCloseable ready = StructureContainerEvents.registerContainerReady(container -> {
    // called once for each server physics world
});

StructureObserver observer = new StructureObserver() {
    @Override public void onStructureAdded(PhysicsStructure structure) { }
    @Override public void onStructureRemoved(PhysicsStructure structure) { }
    @Override public void onStructureRefreshed(PhysicsStructure structure) { }
};
AutoCloseable observerHandle = StructureContainerEvents.registerObserver(observer);
```

Command arguments:

```java
import io.mikaple.crythst.api.sublevel.StructureArgumentType;

.then(Commands.argument("structure", StructureArgumentType.structure())
        .executes(ctx -> {
            PhysicsStructure structure =
                    StructureArgumentType.getStructure(ctx, "structure");
            return 1;
        }))
```

Supported: `42`, `0x2a`, `#42`, `name:ship` (or just `ship`). Structures have no separate name field;
non-numeric names only match when the string form of the body user data matches.

> On the client, `CrythstApi.container(clientLevel)` has an empty `structures()` in multiplayer;
> use `ClientStructureContainer#snapshots()` / `snapshot(id)` or the
> `StructureRenderView` from section 18 instead. Network containers return immutable snapshots, not `PhysicsStructure`s.

---

## 18. Client render views, poses, picking, and tracking

Only load `io.mikaple.crythst.api.client.*` on the client.

### 18.1 Render view / pose

```java
import io.mikaple.crythst.api.client.StructureRenderPose;
import io.mikaple.crythst.api.client.StructureRenderView;

List<StructureRenderView> views = StructureRenderView.all();
StructureRenderView view = StructureRenderView.get(bodyId);

Transform3d pose = view.pose();
Transform3d previous = view.previousPose();
Transform3d current = view.currentPose();
Aabb bounds = view.aabb();
Vector3d velocity = view.velocityAt(worldPoint); // m/s

StructureRenderPose renderPose = view.renderPose();
Vector3d linear = renderPose.linearVelocity();    // m/s
Vector3d angular = renderPose.angularVelocity();  // rad/s
```

Integrated-server (singleplayer) structures and networked structures both use the same timestamped timeline. When the body id is the same,
integrated-server data takes priority. The endpoints and velocities in `StructureRenderPose` are finite differences of the render timeline,
not authoritative physics velocities.

### 18.2 Custom pose providers

```java
import io.mikaple.crythst.api.client.StructurePoseProvider;

AutoCloseable handle = StructurePoseProvider.register((bodyId, partialTick, frameNanos) -> {
    if (bodyId != myBodyId) {
        return null; // hand off to the next provider / the default timeline
    }
    return StructureRenderPose.sampled(bodyId, myPose);
});
```

Providers registered later take priority; returning `null` continues the fallback chain. The default provider ignores `partialTick`
and samples the one-tick-delayed timeline by frame time.

### 18.3 Clip / pick extensions

```java
import io.mikaple.crythst.api.client.StructureClipExtension;
import io.mikaple.crythst.api.client.StructurePickExtension;

BlockHitResult merged = StructureClipExtension.clip(clientLevel, clipContext);

try (AutoCloseable ignored = StructureClipExtension.ignore(bodyId)) {
    // subsequent clips on the current thread ignore this structure
}
try (AutoCloseable ignored = StructureClipExtension.ignoreAll()) {
    // subsequent clips on the current thread only consider real blocks
}

StructureBlockHitResult hitNow = StructurePickExtension.current();
StructureBlockHitResult hitRay = StructurePickExtension.raycast(reach);
```

`ignore` is thread-local and nestable; it does not modify the world or structures and does not rewrite already-produced hit objects.
Real blocks always take priority.

### 18.4 Client tracking / inherited velocity

```java
import io.mikaple.crythst.api.client.EntityStructureTracking;

StructureRenderView tracking =
        EntityStructureTracking.getTrackingStructure(entity);
Vector3d inherited = EntityStructureTracking.getInheritedVelocity(entity); // m/s

EntityStructureTracking.track(entity, tracking); // explicitly record on contact; most accurate
EntityStructureTracking.track(entity, bodyId);
EntityStructureTracking.clear(entity);
```

Without an explicit record, it first uses the most recent client collision trace (which must be fresh and geometrically cover the entity),
then falls back to the latest render AABB. Velocity comes from finite differences of the render pose and includes the angular velocity term; it never reads the Bullet body.

---

### 18.5 Level-like access on StructureLevelView

```java
import io.mikaple.crythst.api.sublevel.view.StructureLevelView;

StructureLevelView view = container.view(bodyId);
view.getBlockState(localPos);
view.getFluidState(localPos);
view.getBlockEntity(localPos);
view.setBlockAndUpdate(localPos, Blocks.STONE.defaultBlockState());
view.removeBlock(localPos, false);
view.registryAccess();

view.dimension();
view.gameTime();
view.dayTime();
view.random();

var world = view.voxelCenterToWorld(x, y, z, new Vector3d());
var local = view.worldBlockToLocal(worldBlock);
var box = view.localVoxelBoxToWorldAabb(localVoxelBox); // coarse-grained rotated AABB
view.getEntitiesInLocalBox(localVoxelBox, null);
view.addFreshEntityAtLocal(entity, localMetres);
view.playSound(null, localPos, sound, SoundSource.BLOCKS, 1.0f, 1.0f);
view.addParticle(particle, lx, ly, lz, 0.0, 0.0, 0.0);

view.getChunkIfLoaded(localChunkX, localChunkZ); // does not load the chunk
view.isChunkLoaded(localChunkX, localChunkZ);
view.isKeptLoaded(); // whether there is an explicit loading ticket
```

All `BlockPos` values are structure-local voxel coordinates; the auxiliary void Level's remap is not exposed. The server view
is writable and advances the epoch; the client view is read-only. Entities belong to the main world; there is no structure entity container.

---

## 19. World block assembly and disassembly

```java
import io.mikaple.crythst.api.assembly.AssemblyOptions;
import io.mikaple.crythst.api.assembly.DisassembleOptions;
import io.mikaple.crythst.api.assembly.StructureAssembly;
import io.mikaple.crythst.api.assembly.StructureGather;

StructureGather.GatherResult gathered =
        StructureGather.gatherConnectedBlocks(serverLevel, origin, 4096, pos -> true);
if (!gathered.success()) {
    return; // NO_BLOCKS / TOO_MANY
}

PhysicsStructure structure = StructureAssembly.assemble(
        serverLevel,
        gathered.bounds().min(),
        gathered.blocks(),
        AssemblyOptions.defaults()
                .withType(BodyType.DYNAMIC)
                .withBlockScale(1.0)
                .withRemoveFromWorld(true)
                .withBlockEntities(true));

StructureAssembly.disassemble(serverLevel, structure,
        DisassembleOptions.defaults()
                .withRemoveStructure(true)
                .withBlockEntities(true)
                .withDrops(false));
```

- Gathering uses **26-connectivity**; air, fluids, and blocks without a collision shape neither participate nor propagate.
- Results are deterministically sorted by `x,y,z`; `MAX_BLOCKS = 1_000_000`.
- `assemble` creates the volume/body first, then removes the world blocks; on failure it rolls back the removed blocks and closes the body.
- Removal uses update-suppressing flags and does not go through `destroyBlock`, so no items are dropped.
- Block entity NBT is captured and reattached when the auxiliary empty Level is enabled; entities are **not** moved into the structure.
- `AssemblyOptions.pose` is relative to the anchor: with default options, the smallest block in the captured region keeps its original world position.
- `disassemble` writes unshifted voxels back to the world using the current pose + `blockScale`; out-of-bounds or non-replaceable positions
  are skipped by default, and only `withDrops(true)` causes drops.

Coordinate utilities:

```java
import io.mikaple.crythst.api.assembly.AssemblyTransform;

AssemblyTransform transform =
        new AssemblyTransform(structure.pose(), structure.blockScale());
Vector3d centre = transform.voxelCenter(x, y, z);
BlockPos worldPos = transform.voxelToWorldBlock(x, y, z);
Vector3d voxel = transform.worldToVoxel(worldPoint);
```

> This is **world-space** assembly, not Sable's plot / sub-level assembly: there is no plot allocation,
> plot chunk holder, or second `Level` view. Code that needs a CA-style `SubLevel` must be ported.

---

## 20. Block entity actors and force groups

```java
import io.mikaple.crythst.api.block.BlockEntityStructureActor;
import io.mikaple.crythst.api.block.StructurePhysicsContext;
import io.mikaple.crythst.api.physics.force.ForceGroup;
import io.mikaple.crythst.api.physics.force.QueuedForceGroup;

public final class ThrusterBlockEntity extends BlockEntity
        implements BlockEntityStructureActor {
    private static final ForceGroup THRUST = new ForceGroup(
            Component.literal("thruster"), null, 0x66CCFF, true);

    @Override
    public void structurePhysicsTick(StructurePhysicsContext context) {
        QueuedForceGroup group = context.forceGroup(THRUST);
        double throttle = 1.0;
        group.applyPointForce(
                context.centerOfMassWorld(),
                new Vector3d(0.0, 500.0 * throttle, 0.0)); // N
    }
}
```

- Actors are called once per fixed physics substep before integration; use `timeStepSeconds` and do not assume 1/20 s.
- Only block entities located in the **auxiliary empty Level** are discovered; with `subLevelEnabled=false` or a failed empty Level
  creation there are no actors.
- The actor list is cached per structure and rebuilt after creation, refresh/reindex, persistence restore, and removal.
  Adding an actor implementation to an existing block entity at runtime without refreshing in sync will not be discovered.
- `context` and `QueuedForceGroup` are only valid for the duration of this callback; do not store them across substeps.
- `ForceGroup` is a stable key (record equality); use the same instance/field values to avoid cache bloat.
- Force is in N and torque is in N·m; at the end of the substep Crythst converts them to N·s / N·m·s with `dt` before applying.
  Do not multiply by `dt` yourself.
- `StructurePhysicsRuntime` is owned by `LevelPhysics` and invoked in `beforeStep`; ordinary mods
  do not need to create it. It caches an accumulator per structure per force group; refresh/remove
  discards the cache.

### 20.1 Force totals and mass queries

```java
import io.mikaple.crythst.api.physics.StructureMassTracker;
import io.mikaple.crythst.api.physics.force.ForceTotals;

ForceTotals totals = pipeline.forceTotals(structure);
Vector3d totalForce = totals.force();          // N
Vector3d totalTorque = totals.torque();        // N·m
double magnitude = totals.forceMagnitude();
for (ForceTotals.GroupForce group : totals.groups()) {
    group.group();
    group.forceNewtons();
    group.torqueNewtonMetres();
}

StructureMassTracker mass = pipeline.massTracker(structure);
double kg = mass.mass();
double cellKg = mass.cellMass(1, 0, 3);
double atWorld = mass.massAtWorld(worldPoint);
Vector3d com = mass.centerOfMassWorld();
int solidCells = mass.solidCellCount();
```

`ForceTotals` only records forces from actor force groups; forces applied via direct impulses or pre-step events are not
included. Totals are recorded before conversion to impulse, and units stay N / N·m. Total mass comes from the collider (including custom
shapes and mass hooks); per-cell mass comes from the volume, and the two may differ with a custom fractional collider.

### 20.2 Lift / propeller actors

```java
import io.mikaple.crythst.api.block.BlockStructureLiftProvider;
import io.mikaple.crythst.api.block.BlockStructurePropeller;

public final class ThrusterBlockEntity extends BlockEntity
        implements BlockStructureLiftProvider {
    @Override
    public Vector3dc structureLift(StructurePhysicsContext context) {
        return new Vector3d(0.0, 500.0, 0.0); // N, world space
    }
}

public final class PropellerBlockEntity extends BlockEntity
        implements BlockStructurePropeller {
    @Override
    public double thrustNewtons(StructurePhysicsContext context) {
        return 1_200.0;
    }

    @Override
    public Vector3dc thrustAxisLocal() {
        return new Vector3d(0.0, 1.0, 0.0); // structure-local +Y
    }
}
```

The default application point is the structure's center of mass (no torque), and the default force group is
`BlockStructureLiftProvider.DEFAULT_LIFT_GROUP`. To offset the application point, override
`applicationPoint(context)` and use `context.structurePose()` to convert local→world. They still
rely on actor discovery in the auxiliary empty Level, so refresh/reindex is required after adding new implementations.

---

## 21. Coordinate / quaternion utilities

```java
import io.mikaple.crythst.api.math.StructureMath;

Vector3d blockCentre = StructureMath.atCenterOf(blockPos);       // (x+0.5, y+0.5, z+0.5)
Vector3d blockLower = StructureMath.atLowerCornerOf(blockPos);   // (x, y, z)
Vec3 mc = StructureMath.toMojang(jomlVec);
Vector3d joml = StructureMath.toJoml(mc);
Quaterniond q = StructureMath.toJoml(mcQuaternion);
Quaternionf f = StructureMath.toMojang(jomlQuaternion);
```

`StructureMath` is pure functions and can be loaded on both client and server; overloads that take `dest` write into and return dest.
`ZERO` / `QUAT_IDENTITY` are exposed as read-only JOML interfaces; do not cast them and modify them.

---

## 22. Loading tickets / Tracking points

### 22.1 Keeping main-world chunks around a structure loaded

```java
import io.mikaple.crythst.api.sublevel.ticket.StructureLoadingTickets;

var ticket = StructureLoadingTickets.acquire(serverLevel, structure, 1);
ticket.isValid();
ticket.isRegionActive();     // whether the auxiliary ticking region exists
ticket.chunkCount();         // number of pinned main-world chunks
ticket.refresh();            // recompute after the structure moves
ticket.release();            // idempotent

StructureLoadingTickets.refreshAll(serverLevel);
StructureLoadingTickets.tickets(serverLevel, structure.body().id());
StructureLoadingTickets.pinnedChunkCount(serverLevel);
```

Tickets are reference-counted per chunk, and multiple handles can share them. They only pin **main-world** chunks; the structure's own auxiliary
void region is loaded as long as the structure is alive. Tickets are not persisted and do not prevent an explicit removeStructure.

### 22.2 Persisted world tracking points

```java
import io.mikaple.crythst.api.sublevel.tracking.StructureTrackingPoint;
import io.mikaple.crythst.api.sublevel.tracking.StructureTrackingPoints;

StructureTrackingPoints points = CrythstApi.trackingPoints(serverLevel);
StructureTrackingPoint dock = points.add("dock", structure,
        new Vector3d(1.0, 2.0, 3.0), true, 1); // keepLoaded, chunk radius

points.get(dock.id());
points.byName("dock");
points.forStructure(structure.body().id());
points.worldPosition(dock);
points.nearest(worldPoint, 8.0);
points.nearby(worldPoint, 16.0);

points.refreshTickets();          // rebind after a world reload/structure restore
points.captureWorldPositions();   // refresh the saved world-position fallback
points.remove(dock);
points.clear();
```

Points are stored in per-dimension `SavedData`. Resolution order: current body id → stable structure identity
(when `StructureSavedData` is available) → the saved world position contains the structure. `keepLoaded` points hold a loading ticket
for that structure. `StructureTrackingPoint#toTag/fromTag` and
`StructureTrackingPoints#writePoints/readPoints` are available for tools and tests.

---

## 23. Limitations of the new API

- Network client containers return `ClientStructureSnapshot`, not `PhysicsStructure`;
  `byId` / `containing` do not resolve network snapshots on a multiplayer client. Use
  `snapshotContaining` / `snapshotsIntersecting` for immutable-snapshot queries.
- Assembly is a **world-space** operation and provides no plot / plot-yard / second `Level` view.
- Actors require the auxiliary empty Level; without it there is no actor discovery.
- Actor discovery and force-group caches both require refresh/reindex/remove to clean up stale state.
- `StructureLevelView` is not a subclass of `Level`; entities still belong to the main world, chunk queries do not load
  chunks, and cross-boundary neighbour graphs/lighting/pathfinding are not implemented.
- Constraints provide fixed/free/rotary/prismatic/6-DOF plus persistence; 6-DOF only exposes Bullet's total joint
  impulse, not per-axis impulses; raw backend constraints without API configuration are not persisted.
- Ropes are substep impulse ropes, not solver constraints; they stretch and have no collision.
- Loading tickets pin main-world chunks and do not provide Sable plot-region ticket semantics.
- Not yet provided: schematic context, a full force-group debug panel, block-entity render
  dispatch, and a Sable binary shim.
- No `dev.ryanhcode.sable.*` shim is provided, and it is not a binary drop-in
  replacement for Create Aeronautics. See [`API_GAP_ANALYSIS.md`](https://github.com/Crythst/Crythst-lib/blob/main/API_GAP_ANALYSIS.md) for the full gap matrix.

---

## 24. Region boundary constraints

`RegionBoundaries` keeps matching bodies inside a world-space region. Before every fixed step the
controller records the body's previous AABB; after the step it sweeps the centre path against each
plane and stops at the first crossing. A body moving thousands of blocks per step therefore cannot
tunnel through the boundary. This constrains only the matching bodies; it does **not** create a
collision wall for other bodies.

```java
import io.mikaple.crythst.api.physics.boundary.RegionBoundary;
import io.mikaple.crythst.api.physics.boundary.RegionBoundaryDef;
import io.mikaple.crythst.api.physics.boundary.RegionBoundaries;
import io.mikaple.crythst.api.world.RegionBounds;

// Block-inclusive WN-ES bounds; this example is a 32x32x32 room.
RegionBounds room = RegionBounds.fromCorners(0, 0, 31, 31, 64, 95);
RegionBoundary all = RegionBoundaries.add(world,
        RegionBoundaryDef.builder(room)
                .includeKinematic(true)
                .skin(1.0e-4)
                .build());

// Constrain one body to X/Z columns only; vertical motion remains free.
RegionBoundary one = RegionBoundaries.constrain(world,
        RegionBounds.xzOnly(-32, -32, 32, 32), body);

one.setEnabled(false);
one.close();                       // or RegionBoundaries.clear(world)
```

- `RegionBounds` uses the same block-inclusive WN-ES form as world regions. `xzOnly(...)` leaves Y unconstrained.
- Static bodies are never moved. `includeKinematic(false)` limits the constraint to dynamic bodies; `filter(...)` narrows it further.
- `stopVelocity(true)` (default) cancels only the outward velocity component at the contacted plane, preserving tangential motion.
- `clampCount()` is a diagnostic counter of clamped body-steps.
- Use it on the server thread that owns the world. If a body is larger than the region it is centred and counted, but cannot be geometrically contained.
- The sweep uses the body's world AABB, so rotated or asymmetric compounds are conservative and cannot escape.
- Cost is one pre-step world-body scan plus one sweep per matched body/boundary per fixed step. Bodies already fully inside take a cheap containment fast path. Boundaries created with `.body(...)`/`.bodies(...)` use an explicit body-id index, so each body checks only its own boundary list; `filter(...)`-only boundaries still scan every body. Prefer one region boundary with `.bodies(...)` when many bodies share a region. A body actively clamped against a boundary is kept awake, so avoid using a tight boundary as a resting floor for many bodies.
