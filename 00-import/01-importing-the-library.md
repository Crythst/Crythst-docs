# 从导入 Crythst 开始

这一章只做一件事：把 Crythst 放进你的 Fabric 模组，并成功创建第一个物理世界。
后面的章节按“基础 → 结构 → 物理 → 世界逻辑 → 交互 → 多人 → 渲染 → 传送门 → 进阶”的顺序展开。

## 1. 前置条件

| 项目 | 要求 |
| --- | --- |
| Minecraft | Fabric 26.3 |
| Java | JDK 25 |
| Fabric Loader | 0.19.5+ |
| Fabric API | 0.161.0+26.3 |
| Crythst | `0.1.0`（当前文档对应版本） |

Crythst 自带 libbulletjme 原生库（Windows / macOS / Linux / Android）。普通开发不需要额外安装 Bullet。

## 2. 把 jar 加入依赖

当前 Crythst 仓库没有声明公共 Maven 发布坐标。最直接的导入方式是使用构建产物：

```bash
# 在 Crythst 仓库中
./gradlew build
# 产物：build/libs/crythst-26.3-0.1.0.jar
```

把 jar 放到你的模组工程 `libs/` 下，然后在 `build.gradle` 中：

```groovy
dependencies {
    modImplementation files("libs/crythst-26.3-0.1.0.jar")
}
```

如果你使用 Gradle composite build 或本地多项目，也可以直接依赖 Crythst 工程；核心要求只有一个：**运行时 classpath 中同时存在 Crythst 的类和它打包的原生库**。

建议在消费模组的 `fabric.mod.json` 中声明依赖：

```json
"depends": {
  "crythst": ">=0.1.0"
}
```

## 3. 最小导入

所有公开入口都在 `io.mikaple.crythst.api` 下。先只导入三个东西：

```java
import io.mikaple.crythst.api.CrythstApi;
import io.mikaple.crythst.physics.PhysicsEngine;
import io.mikaple.crythst.physics.world.PhysicsWorld;
```

`CrythstApi.engine()` 是**进程级单例**。不要每个世界、每个 tick 或每次请求都创建新引擎：

```java
PhysicsEngine engine = CrythstApi.engine();
```

## 4. 创建第一个物理世界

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

注意：

- `PhysicsWorld` / `BodyHandle` 的所有调用必须在**同一个线程**上，通常是 Minecraft 服务端线程。
- 位置单位是米，质量单位是千克，速度单位是米/秒。
- `CrythstApi.engine()` 的生命周期跟随进程；`PhysicsWorld` 由调用方 `close()`。

## 5. 创建第一个体素结构

普通刚体只是起点。Crythst 的主要能力是把一块方块区域变成可旋转、可碰撞、可交互的物理结构：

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

## 6. 接入 Minecraft 服务端

纯 `PhysicsWorld` 不依赖 Minecraft；要让 Crythst 自动管理每个 `ServerLevel` 的物理世界、方块逻辑、实体碰撞和同步，使用集成层：

```java
import io.mikaple.crythst.integration.minecraft.MinecraftPhysics;

// 通常在服务端初始化/事件中取当前维度的物理系统
var physics = MinecraftPhysics.get(serverLevel);
```

具体生命周期、tick 顺序和线程模型见：

- [架构说明](../09-advanced/architecture.md)
- [物理计时与渲染插值](../01-basics/physics-timing.md)
- [公开 API](../09-advanced/api.md)

## 7. 继续阅读

按难度顺序：

1. [基础：方块质量、持久化、物理计时](../01-basics/README.md)
2. [结构：真实渲染、批量渲染、方块实体](../02-structures/README.md)
3. [物理：地形、浮力、玩家 OBB、实体碰撞](../03-physics/README.md)
4. [世界逻辑：void level、边界、分裂、寻路](../04-world-logic/README.md)
5. [交互：选择、轮廓、挖掘/放置](../05-interaction/README.md)
6. [多人：同步协议与方块实体](../06-multiplayer-data/README.md)
7. [渲染与纹理：特殊模型、灰度图、运行时纹理](../07-rendering-textures/README.md)
8. [传送门：沉浸式渲染与无缝复刻路线](../08-portals/README.md)
9. [进阶：架构、API、Create 兼容](../09-advanced/README.md)
10. [许可证与来源审计](../10-license/README.md)

平台与原生库问题直接看 [平台、原生库与启动器](platforms.md)。
