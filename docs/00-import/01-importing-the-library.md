# Start by Importing Crythst

This chapter does one thing only: put Crythst into your Fabric mod and successfully create your first physics world.
Later chapters follow the order "Basics → Structures → Physics → World Logic → Interaction → Multiplayer → Rendering → Portals → Advanced".

## 1. Prerequisites

| Item | Requirement |
| --- | --- |
| Minecraft | Fabric 26.4.1 |
| Java | JDK 25 |
| Fabric Loader | 0.20.1+ |
| Fabric API | 0.169.5+26.4.1 |
| Crythst | `0.1.0` (the version these docs correspond to) |

Crythst bundles the libbulletjme native libraries (Windows / macOS / Linux / Android). Normal development does not require a separate Bullet installation.

## 2. Adding the jar as a dependency

The Crythst repository currently does not declare public Maven publish coordinates. The most direct way to import it is to use the build artifact:

```bash
# 在 Crythst 仓库中
./gradlew build
# 产物：build/libs/crythst-26.4.1-0.1.0.jar
```

Put the jar under your mod project's `libs/`, then in `build.gradle`:

```groovy
dependencies {
    modImplementation files("libs/crythst-26.4.1-0.1.0.jar")
}
```

If you use a Gradle composite build or a local multi-project setup, you can also depend on the Crythst project directly; there is only one core requirement: **the Crythst classes and the native libraries it packages must both be present on the runtime classpath**.

It is recommended to declare the dependency in the consuming mod's `fabric.mod.json`:

```json
"depends": {
  "crythst": ">=0.1.0"
}
```

## 3. Minimal import

All public entry points live under `io.mikaple.crythst.api`. Start by importing just three things:

```java
import io.mikaple.crythst.api.CrythstApi;
import io.mikaple.crythst.physics.PhysicsEngine;
import io.mikaple.crythst.physics.world.PhysicsWorld;
```

`CrythstApi.engine()` is a **process-wide singleton**. Do not create a new engine for every world, every tick, or every request:

```java
PhysicsEngine engine = CrythstApi.engine();
```

## 4. Creating your first physics world

```java
import io.mikaple.crythst.physics.body.BodyDef;
import io.mikaple.crythst.physics.body.BodyHandle;
import io.mikaple.crythst.physics.material.PhysicsMaterial;
import io.mikaple.crythst.physics.shape.Shapes;
import io.mikaple.crythst.physics.world.WorldSettings;
import org.joml.Vector3d;

try (PhysicsWorld world = engine.createWorld(
        WorldSettings.defaults()
                .withFixedTimeStep(1.0 / 60.0)
                .withMaxSubSteps(4)
                .withSolverIterations(10))) {

    BodyHandle box = world.createBody(BodyDef.dynamic(Shapes.cube(1.0))
            .position(new Vector3d(0.0, 5.0, 0.0))
            .material(PhysicsMaterial.STONE)
            .damping(0.02, 0.05)
            .ccd(true)
            .build());

    // 固定步长；服务端集成通常由 LevelPhysics 自动驱动
    world.step(1.0 / 60.0);
}
```

Notes:

- All calls to `PhysicsWorld` / `BodyHandle` must happen on the **same thread**, usually the Minecraft server thread.
- Positions are in meters, masses in kilograms, and velocities in meters per second.
- The lifetime of `CrythstApi.engine()` follows the process; `PhysicsWorld` is `close()`d by the caller.

## 5. Creating your first voxel structure

A regular rigid body is only the starting point. Crythst's main capability is turning a region of blocks into a physics structure that can rotate, collide, and be interacted with:

```java
import io.mikaple.crythst.math.Transform3d;
import io.mikaple.crythst.physics.structure.PhysicsStructure;
import io.mikaple.crythst.physics.structure.StructureDef;
import io.mikaple.crythst.physics.voxel.IntBounds3;
import io.mikaple.crythst.physics.voxel.MutableVoxelVolume;
import io.mikaple.crythst.physics.voxel.VoxelColliderOptions;
import io.mikaple.crythst.physics.voxel.VoxelVolumes;

IntBounds3 bounds = new IntBounds3(0, 0, 0, 3, 3, 3);
MutableVoxelVolume volume =
        VoxelVolumes.filled(bounds, 1000.0, PhysicsMaterial.STONE);

StructureDef definition = StructureDef.builder(volume)
        .pose(Transform3d.of(new Vector3d(10.0, 20.0, 10.0)))
        .material(PhysicsMaterial.STONE)
        .colliderOptions(VoxelColliderOptions.DEFAULT.withBlockScale(1.0))
        .massScale(1.0)
        .damping(0.02, 0.05)
        .ccd(true)
        .build();

PhysicsStructure structure = new PhysicsStructure(world, definition);
structure.syncRenderPose();

// 不再使用时
structure.close();
```

## 6. Integrating with the Minecraft server

A plain `PhysicsWorld` does not depend on Minecraft; to have Crythst automatically manage each `ServerLevel`'s physics world, block logic, entity collisions, and synchronization, use the integration layer:

```java
import io.mikaple.crythst.integration.minecraft.MinecraftPhysics;

// 通常在服务端初始化/事件中取当前维度的物理系统
var physics = MinecraftPhysics.get(serverLevel);
```

For details on lifecycle, tick order, and the threading model, see:

- [Architecture](../09-advanced/architecture.md)
- [Physics timing and render interpolation](../01-basics/physics-timing.md)
- [Public API](../09-advanced/api.md)

## 7. Further reading

In order of difficulty:

1. [Basics: block mass, persistence, physics timing](../01-basics/index.md)
2. [Structures: real rendering, batch rendering, block entities](../02-structures/index.md)
3. [Physics: terrain, buoyancy, player OBB, entity collisions](../03-physics/index.md)
4. [World logic: void level, boundaries, splitting, pathfinding](../04-world-logic/index.md)
5. [Interaction: selection, outline, breaking/placing](../05-interaction/index.md)
6. [Multiplayer: sync protocol and block entities](../06-multiplayer-data/index.md)
7. [Rendering and textures: special models, grayscale maps, runtime textures](../07-rendering-textures/index.md)
8. [Portals: immersive rendering and the seamless replication roadmap](../08-portals/index.md)
9. [Advanced: architecture, API, Create compatibility](../09-advanced/index.md)
10. [License and provenance audit](../10-license/index.md)

For platform and native library issues, see [Platforms, native libraries, and launchers](platforms.md) directly.
