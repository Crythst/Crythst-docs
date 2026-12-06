# Crythst 公共 API（v2）

包：`io.mikaple.crythst.api`

这是面向第三方模组的受支持原生接口面。它封装了物理引擎、结构容器、装配、交互钩子以及客户端渲染视图，调用方无需导入 mixin。内部实现可能在版本之间变化；下面这些类型才是兼容性约定。

该 API 以服务端为权威。物理体、结构、装配、冲量以及速度查询必须在服务端线程上使用。客户端代码可以读取仅存在于客户端的渲染视图和快照，但不得调用原生物理体方法。针对 Create Aeronautics 的差距分析见 [`API_GAP_ANALYSIS.md`](https://github.com/Crythst/Crythst-lib/blob/main/API_GAP_ANALYSIS.md)。

## 快速开始

```java
import io.mikaple.crythst.api.CrythstApi;
import io.mikaple.crythst.api.physics.PhysicsPipeline;
import io.mikaple.crythst.api.physics.RigidBodyHandle;
import io.mikaple.crythst.api.sublevel.ServerStructureContainer;
import net.minecraft.server.level.ServerLevel;
import org.joml.Vector3d;

PhysicsPipeline physics = CrythstApi.physics(serverLevel); // may create the world
ServerStructureContainer structures = CrythstApi.container(serverLevel);
if (physics != null && structures != null) {
    for (RigidBodyHandle body : physics.structures()) {
        // SI units: N·s, m/s, rad/s, kg, metres.
        body.applyLinearImpulse(new Vector3d(0.0, 500.0, 0.0));
    }
}
```

---

## 1. 物理句柄与管线

### `physics/RigidBodyHandle`

对 `PhysicsStructure` 物理体或松散体（loose body）的轻量视图。

| 方法 | 单位 / 含义 |
| --- | --- |
| `long id()` | 物理体 id，在其所属世界中唯一 |
| `boolean isValid()` | 物理体仍然存在 / 结构尚未关闭 |
| `PhysicsStructure structure()` | 封装的结构；若为松散体则为 `null` |
| `applyImpulseAtPoint(Vector3dc point, Vector3dc impulse)` | 点为世界坐标（米），冲量单位为 N·s |
| `applyLinearImpulse(Vector3dc impulse)` | 作用于质心的冲量，单位 N·s |
| `applyAngularImpulse(Vector3dc impulse)` | 角冲量，单位 N·m·s |
| `applyTorqueImpulse(Vector3dc torque)` | 角冲量的别名 |
| `applyLinearAndAngularImpulse(Vector3dc linear, Vector3dc angular)` | 单次调用，单位 N·s + N·m·s |
| `getLinearVelocity(Vector3d dest)` | 世界坐标下的线速度，单位 m/s |
| `getAngularVelocity(Vector3d dest)` | 世界坐标下的角速度，单位 rad/s |
| `getVelocityAtPoint(Vector3dc point, Vector3d dest)` | `v + ω × r`，单位 m/s |
| `addLinearAndAngularVelocity(Vector3dc linear, Vector3dc angular)` | 叠加，单位 m/s + rad/s |
| `teleport(Vector3dc position, Quaterniondc orientation)` | 结构的**原点**，而非质心 |
| `getPosition()` / `getPosition(Vector3d)` | 结构/物理体原点，世界坐标米 |
| `getOrientation()` / `getOrientation(Quaterniond)` | 世界坐标下的旋转 |
| `getMass()` | kg |
| `getCenterOfMass()` | 世界空间中的质心，单位为米 |
| `massData()` | 结构/物理体局部坐标系下的 `MassData` |

`MassData` 以防御性副本的形式提供 `mass()`、`inverseMass()`、`inertia()`、`inverseInertia()` 和 `centerOfMass()`。结构的惯性会按 `massScale` 缩放；松散体报告零惯性，因为通用形状接口没有张量。

### `physics/PhysicsPipeline`

围绕某一 level 的 `LevelPhysics` 的服务端适配器。

```java
PhysicsPipeline pipeline = CrythstApi.physics(level);
RigidBodyHandle body = pipeline.body(id);
pipeline.applyImpulseAtPoint(id, point, new Vector3d(0, 800, 0));
pipeline.applyLinearAndAngularImpulse(id, linear, angular);
pipeline.teleport(id, position, orientation);
pipeline.getLinearVelocity(id, dest);
pipeline.getAngularVelocity(id, dest);
pipeline.addLinearAndAngularVelocity(id, linear, angular);
```

`body(id)` 与 `containsBody(id)` 会先搜索结构，再搜索松散体。`structures()` 返回不可变快照。若物理体不存在，变更类方法返回 `false`；速度查询则写入零。

该管线刻意**不**暴露步进接口。Crythst 的固定步长时钟通过 `LevelPhysics.tick` 驱动模拟；手动步进会破坏地形加载、方块逻辑与渲染插值。

### 约束（`physics/constraint`）

约束通过管线或直接通过结构创建与移除。对于约束所属的结构，frame、锚点和轴始终为**结构局部坐标系下的米**；对于锚定到世界的关节，B 侧为世界空间，其数值会被直接使用。`ConstraintFrames` 为自定义集成暴露了相同的结构↔世界↔物理体转换。

```java
PhysicsPipeline pipeline = CrythstApi.physics(level);
StructureConstraintHandle weld = pipeline.addConstraint(a, b,
        FixedConstraintConfiguration.between(frameA, frameB));
StructureConstraintHandle hinge = pipeline.addConstraint(a, b,
        RotaryConstraintConfiguration.between(anchorA, axisA, anchorB, axisB)
                .withLimits(-Math.PI / 2.0, Math.PI / 2.0)
                .withMotor(1.5, 200.0));
StructureConstraintHandle anchor = pipeline.addConstraint(a,
        FreeConstraintConfiguration.toWorld(new Vector3d(100.0, 70.0, 0.0)));

// Full 6-DOF: per-axis limits, motors and springs.
StructureConstraintHandle sixDof = pipeline.addConstraint(a, b,
        SixDofConstraintConfiguration.between(frameA, frameB,
                DofAxisConfiguration.limited(-1.0, 2.0).withMotor(0.75, 120.0),
                DofAxisConfiguration.locked(),
                DofAxisConfiguration.free(),
                DofAxisConfiguration.limited(-0.5, 0.5),
                DofAxisConfiguration.free(),
                DofAxisConfiguration.free()));

pipeline.removeConstraint(weld);
pipeline.removeConstraints(a); // remove every joint involving a
// Equivalent structure-side convenience methods:
StructureConstraintHandle h = a.addConstraint(b, config);
StructureConstraintHandle w = a.addConstraintToWorld(config);
List<StructureConstraintHandle> mine = a.constraints();
int removed = a.removeAllConstraints();
```

| 配置 | 后端关节 | 自由度 |
| --- | --- | --- |
| `FixedConstraintConfiguration` | 所有限位均为零的 6-DOF | 无（焊接） |
| `FreeConstraintConfiguration` | 点对点 | 3 个旋转自由度 |
| `RotaryConstraintConfiguration` | 铰链 | 1 个旋转自由度 + 可选电机 |
| `GenericConstraintConfiguration` | 滑块 | 1 个平移自由度（局部 X 轴）+ 角度限位 + 可选线性电机 |
| `SixDofConstraintConfiguration` | `btGeneric6DofSpring2Constraint`（`New6Dof`） | 全部 6 个自由度，可分别限位/自由/锁定，支持每轴电机与弹簧 |

`StructureConstraintHandle` 暴露 `id()`、`type()`、`enabled()`、`setEnabled`、`isValid()`、`remove()`、`involves`、`structureA/B`、`bodyIdA/B`、`configuration()`、局部/世界 frame 与锚点（`localFrameA/B`、`worldFrameA/B`、`localAnchorA/B`、`worldAnchorA/B`、`axisQuaternionA/B`、`localAxisA/B`、`worldAxisA/B`）以及总求解器冲量反馈（`appliedImpulse`、`setFeedbackEnabled`）。铰链电机使用 `supportsMotor`、`setMotorEnabled`、`motorTargetVelocity`、`maxMotorImpulse`。6-DOF 句柄还额外暴露 `supportsDofControl`、`dofConfiguration`、`setLimits`、`setAxisFree`、`setDofMotor`、`setDofMotorEnabled`、`setDofMotorTargetVelocity`、`setDofMaxMotorForce`、`setDofSpring`、`setDofSpringEnabled`、`setDofStiffness` 与 `setDofDamping`。管线上的 `constraints()` 返回世界中的所有关节；结构上的 `constraints()` 只返回涉及该物理体的关节。

**6-DOF 语义。** 轴顺序依次为 X/Y/Z 平移，然后是 X/Y/Z 旋转。线性限位/速度/力使用米、m/s 和牛顿；角度类使用弧度、rad/s 和牛顿·米。`DofAxisConfiguration.disabled()` 表示该轴自由（不受约束）；`locked()` 将其固定在零位，`limited(lo, hi)` 将其约束到一个范围内。这里使用 Bullet 的 spring2 关节，因此支持每轴弹簧刚度/阻尼。Bullet 只暴露总关节冲量，不暴露每轴冲量；`appliedImpulse()` 返回该标量（除非反馈可用且已启用，否则为零）。

**持久化。** 通过 API 创建的约束会记录到按维度划分的 `ConstraintSavedData`（`crythst/constraints`）中。每条记录存储一个稳定的约束 UUID、来自 `StructureSavedData` 的稳定结构 UUID、启用标志以及完整的结构局部配置。加载时先恢复结构，再重建关节；结构已不存在的记录会被丢弃。没有 API 配置的原始后端关节不会被持久化。移除结构与移除物理体也会移除相关关节，因此不会有存活句柄指向已失效的物理体。

**限制。** Bullet 只报告总的应用关节冲量，不报告每轴分量。旋转顺序固定为 XYZ。在不关闭物理体的情况下重建方块索引（`PhysicsStructure.reindex`）会按物理体 id 保留现有关节；如果质心发生移动，物理体局部锚点不会被自动重写，因此当精确重锚定很重要时，请移除并重新创建关节。

### 区域边界（`physics/boundary`）

`RegionBoundaries` 把匹配的物理体约束到 WN-ES 区域。每个固定步记录上一帧 AABB，
再将中心路径扫掠到第一个边界面，因此速度很大也不会穿过。STATIC body 始终跳过；
KINEMATIC 默认包含。`RegionBounds.xzOnly(...)` 不限制 Y。

```java
import io.mikaple.crythst.api.physics.boundary.RegionBoundary;
import io.mikaple.crythst.api.physics.boundary.RegionBoundaryDef;
import io.mikaple.crythst.api.physics.boundary.RegionBoundaries;
import io.mikaple.crythst.api.world.RegionBounds;

RegionBoundary boundary = RegionBoundaries.add(world,
        RegionBoundaryDef.builder(RegionBounds.fromCorners(0, 0, 31, 31, 64, 95))
                .body(body)
                .skin(1.0e-4)
                .build());
boundary.close();
```

性能：每个固定步一次 world body 扫描，以及每个匹配 body/boundary 一次扫掠；
完全在区域内的 body 走廉价包含快路径。`.body(...)` / `.bodies(...)` boundary
有显式 body-id 索引；只用 filter 的 boundary 仍会扫描。多个 body 共享区域时
优先使用一个 boundary + `.bodies(...)`。

### 松散箱体（`physics/box`）

```java
StructureBoxObject crate = pipeline.createBox(
        StructureBoxDef.dynamic(new Vector3d(0.5, 0.5, 0.5),
                new Vector3d(10.0, 65.0, 10.0))
                .withMass(80.0)
                .withDamping(0.05, 0.1));
crate.applyImpulse(new Vector3d(0.0, 800.0, 0.0));
StructureBoxObject found = pipeline.box(bodyId);
crate.remove();
```

`StructureBoxDef` 描述半尺寸、姿态、物理体类型、可选质量、材质、过滤器、阻尼与 CCD。箱体是普通的松散刚体：没有体素网格，没有辅助方块 level，物理体原点即箱体中心。`pipeline.physicsWorld()` 是该辅助工具使用的底层逃生口；不要通过它调用 `step`/`advance`。

### 绳索（`physics/rope`）

```java
StructureRope rope = StructureRope.between(pipeline,
        shipA, new Vector3d(0.0, 0.5, 0.0),
        shipB, new Vector3d(0.0, 0.5, 0.0));
rope.setLength(3.0); // rest length in metres
StructureRope tether = StructureRope.toWorld(pipeline,
        shipA, new Vector3d(1.0, 1.0, 0.0), worldAnchor);
rope.close();
```

`StructureRope` 是一种极简的原生冲量绳索，由公开的物理子步前事件驱动。当两端距离大于 `length()` 时，它在两个锚点处施加大小相等、方向相反的冲量，并可配置 `stiffness`（`N/m`）、`damping`（`N·s/m`）和 `maxTension`（`N`）。它暴露 `endpointA()`、`endpointB()`、`isTaut()`、`tension()` 和 `isValid()`。它**不是**求解器约束：在负载下会拉伸，依赖子步长度，并且没有碰撞/自碰撞。当需要完全刚性的连接时，请使用点约束。关闭绳索会移除其监听器，并且当某一端点结构消失时它也会自行关闭。

---

## 2. 方块钩子

方块既可以通过实现接口接入，也可以注册到 `StructureBlockHooks` 中。注册表是线程安全的（`ConcurrentHashMap` 加上一个不可变的写时复制方块实体列表）。

### 钩子接口

| 类型 | 方法 |
| --- | --- |
| `BlockStructureCollisionShape` | `VoxelShape structureCollisionShape(BlockGetter level, BlockPos pos, BlockState state)` |
| `BlockStructureCustomCenterOfMass` | `Vector3dc structureCenterOfMass(BlockGetter level, BlockPos pos, BlockState state)` |
| `BlockStructureDynamicCollider` | `List<StructureColliderBox> structureCollisionBoxes(BlockGetter level, BlockPos pos, BlockState state)` |
| `BlockStructureAssemblyListener` | `beforeStructureAssembly(StructureAssemblyContext)` / `afterStructureAssembly(context, structure)` |
| `BlockStructureBlockChangeListener` | `onStructureBlockChanged(StructureBlockChange)` |
| `BlockStructurePhysicsProperties` | `BlockPhysicsProfile structurePhysics(BlockGetter level, BlockPos pos, BlockState state)` |

当体积没有实时 level（例如已恢复的结构）时，`BlockGetter` 与 `BlockPos` 可能以 `null` / 结构局部坐标的形式传入。实现必须能够容忍这种情况。

### 注册与优先级

```java
StructureBlockHooks.registerCollisionShape(Blocks.OAK_SLAB, (level, pos, state) -> ...);
StructureBlockHooks.registerCenterOfMass(Blocks.IRON_BLOCK,
        (level, pos, state) -> new Vector3d(0.5, 0.25, 0.5));
StructureBlockHooks.registerDynamicCollider(MY_BLOCK, (level, pos, state) ->
        List.of(StructureColliderBox.centered(1.0, 0.5, 1.0)));
StructureBlockHooks.registerPhysicsProperties(MY_BLOCK, (level, pos, state) ->
        new BlockPhysicsProfile(500.0, 0.7, 0.0, 0.0, 0.0, 1.0));

// Bundle several hooks at once.
StructureBlockHooks.register(MY_BLOCK, BlockStructureHooks.builder()
        .collisionShape(...)
        .blockChangeListener(...)
        .build());

// Block-entity-type registration; resolved with BlockEntityType.isValid(state).
StructureBlockHooks.registerCenterOfMass(BlockEntityTypes.CHEST, ...);
```

查找优先级（从高到低）：

1. 显式的 `Block` 注册；
2. 显式的 `BlockEntityType` 注册，且其 `isValid(state)` 匹配，按注册顺序；
3. 方块类所实现的接口；
4. 原版行为（完整体素立方体、数据包质量、几何中心）。

在碰撞几何体内，动态碰撞体优先于 VoxelShape 钩子。`BlockStructurePhysicsProperties` 在数据驱动的 `BlockPhysicsRegistry` **之后**应用，因此它与 `data/crythst/block_physics.json` 组合，而不是替换它。返回 `null` 可保留数据包的结果。

### 升力与螺旋桨 actor

`BlockStructureLiftProvider` 是 `BlockEntityStructureActor` 的特化形式。在方块实体上实现它，就足以在每个固定子步排队施加一次升力；发现与故障隔离沿用正常的 actor 路径。

```java
public final class ThrusterBlockEntity extends BlockEntity
        implements BlockStructureLiftProvider {
    @Override
    public Vector3dc structureLift(StructurePhysicsContext context) {
        return new Vector3d(0.0, 500.0, 0.0); // N, world space
    }
}
```

默认在质心处施加力，并使用 `BlockStructureLiftProvider.DEFAULT_LIFT_GROUP`。可重写 `applicationPoint` 以使用偏心锚点，重写 `forceGroup` 以使用专用的调试分组。

`BlockStructurePropeller` 是螺旋桨式的特化：实现 `thrustNewtons(context)` 与 `thrustAxisLocal()`。默认升力会通过子步姿态旋转局部轴，并以牛顿为单位返回 `axis * thrust`。这两个钩子都不会新增发现机制：方块实体仍必须位于辅助 ticking level 中，并且在更改 actor 实现后必须刷新结构的 actor 缓存。

### 实际接入点

| 钩子 | 接入位置 | 效果 |
| --- | --- | --- |
| 碰撞形状 / 动态碰撞体 | `VoxelColliderBuilder`，经由 `VoxelColliderHooks` | 分数部分成为 Bullet 复合形状的子形状，并计入质量/惯性 |
| 自定义质心 | `VoxelColliderBuilder` | 偏移结构的加权质心与惯性；除非存在形状钩子，否则方块仍按完整立方体碰撞 |
| 物理属性 | `VoxelColliderBuilder` 的 cell 质量/材质 | 在数据包之后覆盖结构质量与表面材质 |
| 装配监听器 | `LevelPhysics.createStructure` | 在物理体构建之前与插入之后调用，当方块存在时每个结构调用一次 |
| 方块变更监听器 | `PhysicsStructure.reindex` | 与惰性捕获的状态快照做 diff；仅适用于暴露方块状态的体积 |

自定义分数部分是 Bullet 形状与质量的一部分，但**不会**加入 `VoxelColliderData.boxes()`；它们位于 `customParts()` 中。实体与玩家移动、客户端预测器、骑乘支持以及诊断检查器都会同时使用这两个列表，因此台阶、楼梯和栅栏的碰撞精确无误。自定义质心方块则保留其位于 `boxes()` 中的立方体。

当方块未注册显式的形状/动态碰撞体钩子时，碰撞体适配器会回退到 `BlockState` 的原版碰撞形状。完整立方体仍返回 `null` 并保留贪心合并箱体的快速路径；空形状返回空的部件列表（质量仍然保留）；部分形状则成为精确的 `VoxelCellPart`。`StatefulVoxelVolume` 直接提供状态，而通过 `StructureBlockStates` 编写的 `MutableVoxelVolume` 状态会在 `PhysicsStructure.reindex` 重建碰撞体时使用。

---

## 3. 实体工具

`api/entity/EntityStructureUtil`。所有结构读取方法都需要 `ServerLevel`；在客户端上它们返回 `null`、零或 `false`。

```java
PhysicsStructure structure = EntityStructureUtil.getContaining(level, entity);
PhysicsStructure atPoint = EntityStructureUtil.getContaining(level, vec3);

Vector3d velocity = EntityStructureUtil.getVelocity(level, worldPoint, new Vector3d());
Vector3d velocityAt = EntityStructureUtil.getVelocityAtPoint(structure, worldPoint, new Vector3d());

double distanceSq = EntityStructureUtil.distanceSquaredWithStructures(level, a, b);
Vec3 eye = EntityStructureUtil.getEyePositionInterpolated(entity, partialTick);

EntityStructureUtil.pushEntityLocal(structure, entity);       // stores local frame
// ... structure moves ...
EntityStructureUtil.popEntityLocal(structure, entity);        // applies current pose + velocity

EntityStructureUtil.projectOutOfStructure(structure, entity); // rewrites current state in place
```

- `getContaining` 会同时检查结构 OBB **和**实心体素，因此中空的拐角不算在内部。
- `getVelocity` 查找包含该点的结构，并返回物质点速度 `v + ω × r`，单位为 m/s。`getVelocityAtPoint` 跳过查找，即使点刚好在实心体积之外也能工作。
- `distanceSquaredWithStructures` 在两个点都解析到同一结构时，会在该结构局部坐标系中比较它们；否则它就完全等同于 `Vec3#distanceToSqr`。刚性姿态保持距离不变，因此这明确的是坐标系，而不是改变数值。
- `getEyePositionInterpolated` 将 `xo/yo/zo` 线性插值到当前位置，并加上眼睛高度。它是通用端（common-side）方法，**不会**应用客户端结构渲染姿态。
- `pushEntityLocal` 将位置、视线方向和速度（换算为 m/s）存到结构坐标系中。push 时不会发生任何移动。帧是按实体划分的弱引用栈。
- `popEntityLocal` 弹出最后一帧，应用当前姿态与结构的物质速度，将 m/s 转换回 m/tick，并对实体进行吸附。若没有已压入的帧，则返回 `false`。
- `projectOutOfStructure` 是对应的正向操作：它将实体当前的位置/旋转/速度视为结构局部值，在世界空间中重写它们，且不消耗缓存帧，也不叠加结构速度。
- 可选的 `anchor` 是一个未旋转的米偏移：在逆变换之前加上，在正变换之后减去。
- 当外部代码传送或移除实体时，请使用 `clearLocalFrames(entity)`。

---

## 4. 结构容器、观察者与事件

### `sublevel/StructureContainer`

某一 level 上所附结构的只读视图。

| 方法 | 含义 |
| --- | --- |
| `level()` | 该容器所属的 level |
| `structures()` | 不可变的 `List<PhysicsStructure>` 快照 |
| `byId(long)` | 具有该物理体 id 的结构，或 `null` |
| `byName(String)` | 十进制物理体 id 或匹配的物理体用户数据标签，或 `null` |
| `containing(Vec3)` | 其实心体积包含该世界坐标点的结构 |
| `intersecting(Aabb)` | 世界 AABB 与之重叠的结构 |
| `size()` / `isEmpty()` | 计数 |
| `StructureContainer.getContainer(Level)` | 服务端或客户端容器，或 `null` |
| `StructureContainer.getContainer(ServerLevel)` | 服务端容器，或 `null` |

`byName` 只是一种便利方法，并非持久化的命名系统：结构没有专用名称字段，因此非数字标签只有在物理体用户数据的字符串形式匹配时才会解析成功。

### `sublevel/ServerStructureContainer`

权威的服务端容器，额外提供生命周期操作与观察者：

```java
ServerStructureContainer container = CrythstApi.container(serverLevel);
PhysicsStructure structure = container.createStructure(definition);
container.removeStructure(structure);
List<PhysicsStructure> afterRefresh = container.refreshStructure(structure);
container.addObserver(observer);
```

观察者的 diff 通过在每个服务端 tick 轮询一次权威结构列表来完成，此外还会在通过容器自身的 create/remove/refresh 方法调用后立即执行。发生拆分时，会报告原结构的移除以及新物理体的添加。

### `sublevel/StructureObserver`

```java
onStructureAdded(PhysicsStructure structure);
onStructureRemoved(PhysicsStructure structure);
onStructureRefreshed(PhysicsStructure structure);
```

`onStructureRefreshed` 仅在显式容器刷新后同一物理体仍然存活时运行；拆分会被报告为移除/添加。

### `sublevel/StructureContainerEvents`

```java
AutoCloseable ready = StructureContainerEvents.registerContainerReady(container -> { ... });
AutoCloseable observers = StructureContainerEvents.registerObserver(observer);
StructureContainerEvents.clear();
```

`registerContainerReady` 在每个新的服务端物理世界创建时触发一次。`registerObserver` 会附加到所有现存以及未来的服务端容器上。所有回调都在服务端线程上运行。该总线与 `CrythstEvents` 相互独立，因为它暴露的是实际容器，而不仅仅是 tick 前/后事件。

### `sublevel/StructureArgumentType`

用于结构引用的 Brigadier 参数：

```java
.then(Commands.argument("structure", StructureArgumentType.structure())
        .executes(ctx -> {
            PhysicsStructure structure =
                    StructureArgumentType.getStructure(ctx, "structure");
            ...
        }))
```

接受的格式：十进制物理体 id（`42`）、十六进制 id（`0x2a` 或 `#42`），或名称/标签（`ship`、`name:ship`）。解析会产生一个 `Selector`；命令主体通过命令源的容器解析它。

### 客户端容器限制

`ClientStructureContainer` 可通过 `CrythstApi.container(clientLevel)` / `StructureContainer.getContainer(level)` 访问：

```java
public List<PhysicsStructure> structures();              // integrated client only
public List<ClientStructureSnapshot> snapshots();        // multiplayer sync cache
public @Nullable ClientStructureSnapshot snapshot(long bodyId);
public int snapshotCount();
public boolean networkIsEmpty();
```

在多人游戏中，`structures()` 为空。请使用 `snapshots()`、`snapshot(id)` 或下面的客户端渲染视图；网络容器刻意返回不可变快照，而不是 `PhysicsStructure` 对象。由于默认的 `byId` / `containing` 方法使用 `structures()`，它们在客户端上无法解析网络快照。`ClientStructureContainer` 新增了快照原生的查询 `snapshotContaining(Vec3)` 和 `snapshotsIntersecting(Aabb)`；它们使用不可变的姿态/cell 数据，绝不会读取原生物理体。

### 加载票据（`sublevel/ticket`）

Crythst 会让每个存活结构的辅助 ticking 区域保持加载。`StructureLoadingTicket` 还会额外固定结构世界 AABB 所覆盖的**宿主**区块，这在结构穿越可能被卸载的地形时非常有用：

```java
StructureLoadingTickets.StructureLoadingTicket ticket =
        StructureLoadingTickets.acquire(serverLevel, structure, 1); // 1 chunk radius
ticket.refresh();          // after the structure moved
ticket.isRegionActive();   // auxiliary ticking region exists
ticket.chunkCount();
ticket.release();
```

票据按区块跨句柄进行引用计数，因此相互独立的系统可以共享同一区域。`StructureLoadingTickets.refreshAll(level)`、`tickets(level)`、`tickets(level, bodyId)` 和 `releaseAll(level)` 覆盖了生命周期与诊断用途。票据属于运行时状态，不会被持久化；票据也不能保护结构免于被显式移除。`ServerStructureContainer.acquireLoadingTicket(...)` 是一个便捷封装。

### 追踪点（`sublevel/tracking`）

`StructureTrackingPoints` 存储命名的结构局部点，并附带保存时捕获的世界坐标。数据是普通的每 level `SavedData`，因此原版会随世界一同写入；即使物理体 id 不能跨存档保留，这些点也能在重新加载后继续存在。

```java
StructureTrackingPoints points = CrythstApi.trackingPoints(serverLevel); // or container.trackingPoints()
StructureTrackingPoint dock = points.add("dock", structure, new Vector3d(1.0, 2.0, 3.0),
        true, 1); // keep host chunks loaded within one chunk
points.get(dock.id());
points.byName("dock");
points.forStructure(bodyId);
points.worldPosition(dock);
points.nearest(worldPoint, 8.0);
points.nearby(worldPoint, 16.0);

points.refreshTickets();        // re-bind after a world reload
points.captureWorldPositions(); // update saved fallback positions
points.remove(dock);
points.clear();
```

解析顺序为：当前物理体 id、可选的稳定结构标识（可用时从 `StructureSavedData` 捕获）、然后是包含所保存世界坐标的结构。`keepLoaded` 点会在 `refreshTickets()` 时重新获取票据，并在移除时释放票据。`StructureTrackingPoint` 具有普通的 NBT 编码（`toTag`/`fromTag`），`StructureTrackingPoints.writePoints/readPoints` 则用于工具与测试。

### 结构 level 视图

`StructureLevelView`（通过 `container.view(bodyId)` 或 `CrythstApi.view(...)` 获取）是一个类 level 的读写接口，作用于单个结构的局部体素网格。它的 `BlockPos` 参数始终是结构局部坐标；辅助虚空区域的坐标被隐藏。

```java
StructureLevelView view = container.view(bodyId);
BlockState state = view.getBlockState(localPos);
FluidState fluid = view.getFluidState(localPos);
BlockEntity be = view.getBlockEntity(localPos);
view.setBlockAndUpdate(localPos, Blocks.STONE.defaultBlockState());
view.registryAccess();

Vector3d world = view.voxelCenterToWorld(x, y, z, new Vector3d());
BlockPos local = view.worldBlockToLocal(worldBlock);
AABB worldBox = view.localVoxelBoxToWorldAabb(localBox);
List<Entity> nearby = view.getEntitiesInLocalBox(localBox, null);
view.addFreshEntityAtLocal(entity, localMetres);
view.playSound(null, localPos, sound, SoundSource.BLOCKS, 1.0f, 1.0f);
view.addParticle(particle, localX, localY, localZ, 0.0, 0.0, 0.0);

ResourceKey<Level> dimension = view.dimension();
long gameTime = view.gameTime();
long dayTime = view.dayTime();
RandomSource random = view.random();
LevelChunk chunk = view.getChunkIfLoaded(localChunkX, localChunkZ); // non-loading
boolean loaded = view.isChunkLoaded(localChunkX, localChunkZ);
boolean pinned = view.isKeptLoaded();
```

在服务端视图上，写入是权威操作，会重建碰撞体索引、刷新辅助区域并推进 `epoch()`。客户端视图为只读。实体是宿主世界实体：`addFreshEntity` 与 `getEntitiesInLocalBox` 不会创建实体容器，且对于旋转后的结构，实体查询是基于世界 AABB 的粗略超集。区块查询永远不会加载区块。`dimension`、游戏时间、随机源、声音与粒子辅助方法都会通过结构姿态进行投影。完整的 `Level` 外观（光照、tick 列表、寻路、跨边界邻接图）仍处于推迟状态。

---

## 5. 客户端 API

`api/client` 中的所有类型都仅限客户端使用。不要在专用服务器上类加载它们。

### 渲染视图

`StructureRenderView` 是单个结构的只读、渲染线程安全视图：

```java
List<StructureRenderView> all = StructureRenderView.all();       // current partial tick
List<StructureRenderView> same = StructureRenderView.all(0.5);   // explicit partial tick
StructureRenderView one = StructureRenderView.get(bodyId);

long id = one.bodyId();
StructureRenderPose pose = one.renderPose();
Transform3d sampled = one.pose();
Transform3d previous = one.previousPose();
Transform3d current = one.currentPose();
Vector3d velocity = one.velocityAt(worldPoint);
```

`StructureRenderView.Source` 为 `INTEGRATED_CLIENT` 或 `NETWORK`。当 id 相同时，存活的集成客户端物理体优先于网络快照。`StructureRenderData` 是不可变记录实现；其 `worldBounds(bounds, pose, blockScale)` 辅助方法计算与选择及渲染所用相同的世界 AABB。

`StructureRenderPose` 暴露采样姿态、两个时间线端点以及发布间隔。`linearVelocity()`、`angularVelocity()` 和 `velocityAt(point)` 是渲染时间线上的有限差分，单位为 m/s 与 rad/s。它们在渲染线程上是安全的，并且适用于网络结构；物理代码仍应使用权威物理体速度。

### 姿态提供器

```java
AutoCloseable handle = StructurePoseProvider.register((bodyId, partialTick, frameNanos) -> {
    // return a pose, or null to fall through
    return null;
});
```

提供器按注册的逆序查询（最新者优先）。返回 `null` 会落到下一个提供器，最后落到内置的带时间戳时间线采样器。默认采样器忽略 `partialTick`，并使用与普通渲染相同的一 tick 延迟 `PoseTimeline`；需要不同时钟的提供器（例如 Create 渲染器）可以使用它。

### 裁剪与拾取扩展

`StructureClipExtension` 暴露与 `ClientLevel.clip` 相同的合并原版 + 结构裁剪：

```java
BlockHitResult hit = StructureClipExtension.clip(clientLevel, clipContext);
try (AutoCloseable ignored = StructureClipExtension.ignore(bodyId)) {
    // structure bodyId is omitted from this thread's clips
}
try (AutoCloseable ignored = StructureClipExtension.ignoreAll()) {
    // only real blocks are considered
}
```

忽略项是线程局部且可嵌套的。真实方块始终具有更高优先级。`StructurePickExtension.current()` 返回已安装到 `Minecraft.hitResult` 中的 `StructureBlockHitResult`；`raycast(reach)` 使用重力修正后的视线向量执行仅针对结构的射线检测。正常拾取时优先使用 `current()`，以免命中结果被以不同量化方式重新做射线检测。忽略项只影响后续的裁剪/射线检测，不影响已经产生的命中对象。

### 客户端追踪与继承速度

`EntityStructureTracking` 为摄像机、音乐、渲染或骑乘效果提供客户端线程的追踪结构与物质速度：

```java
StructureRenderView tracking = EntityStructureTracking.getTrackingStructure(entity);
Vector3d inherited = EntityStructureTracking.getInheritedVelocity(entity); // m/s

EntityStructureTracking.track(entity, tracking); // explicit, preferred after a contact
EntityStructureTracking.track(entity, bodyId);
EntityStructureTracking.clear(entity);
```

当最近一次客户端碰撞追踪足够新且在几何上与实体重叠时，回退逻辑会使用它，否则使用最近的渲染 AABB。继承速度是带时间戳渲染姿态对的有限差分，包含角速度项；它绝不会读取原生物理体。

---

## 6. 装配与拆解

所有装配操作都仅限服务端线程，并且操作的是**世界空间**中的方块。这不是 Sable 的地块/子层级装配：Crythst 结构没有遥远的地块，也没有第二套方块网格。架构差异见 [`API_GAP_ANALYSIS.md`](https://github.com/Crythst/Crythst-lib/blob/main/API_GAP_ANALYSIS.md)。

### 收集

`assembly/StructureGather` 查找连通的方块区域：

```java
StructureGather.GatherResult result = StructureGather.gatherConnectedBlocks(
        serverLevel, origin, maxBlocks, frontierFilter);
if (result.success()) {
    List<BlockPos> blocks = result.blocks();
    StructureGather.Bounds bounds = result.bounds();
}
```

- 连通性为 **26 邻域**；对角与垂直对角相连。
- 空气、流体以及没有碰撞形状的方块会被跳过，并且不会传播洪水填充。
- `frontierFilter` 是额外的否决条件（领地/保护检查）。
- 结果是确定性的（先 `x`，再 `y`，再 `z`）。
- `Status` 为 `OK`、`NO_BLOCKS` 或 `TOO_MANY`。`TOO_MANY` 会携带前 `limit` 个位置用于诊断，但不得用于装配。
- `MAX_BLOCKS` 为 `1_000_000`。

### 装配

```java
PhysicsStructure structure = StructureAssembly.assemble(
        serverLevel, anchor, blocks,
        AssemblyOptions.defaults()
                .withPose(Transform3d.of(new Vector3d(0.0, 1.0, 0.0)))
                .withType(BodyType.DYNAMIC)
                .withBlockScale(1.0)
                .withRemoveFromWorld(true));
```

`AssemblyOptions` 默认值：单位姿态、`DYNAMIC`、默认材质、`massScale = 1`、`blockScale = 1`、移除源方块、复制方块实体、保留实体。锚点是世界方块角点；使用默认选项时，捕获的最小方块保持其原始位置。`pose` 相对于锚点（`anchor + posePosition + rotation * (capturedMin - anchor)`）。

安全约定：

- 在体积与刚体存在之前，不会修改世界。
- 如果体积/物理体创建或后续移除失败，被移除的方块会被恢复，物理体会被关闭。
- 移除使用更新抑制标志，而不是 `destroyBlock`，因此装配不会掉落物品。
- 方块实体 NBT 会在移除前捕获，并在辅助 ticking level 启用时重新附加到那里。
- 实体**绝不会**被转移进结构。`keepEntities` 仅用于记录意图；Crythst 结构没有实体容器。实体会留在世界中。

### 拆解

```java
StructureAssembly.disassemble(serverLevel, structure,
        DisassembleOptions.defaults()
                .withRemoveStructure(true)
                .withBlockEntities(true)
                .withDrops(false));
```

`DisassembleOptions` 默认值：移除结构 `true`、恢复方块实体 `true`、掉落无法放置的方块 `false`、抑制邻居更新 `true`。体素坐标不做偏移；当前结构姿态与 `blockScale` 会将它们映射回世界方块。位于建筑高度之外或已被不可替换方块占据的目标位置会被跳过；可选地掉落一个物品。

`AssemblyTransform` 直接暴露相同的映射：

```java
AssemblyTransform transform = new AssemblyTransform(structure.pose(), structure.blockScale());
Vector3d centre = transform.voxelCenter(x, y, z);
BlockPos worldPos = transform.voxelToWorldBlock(x, y, z);
Vector3d voxel = transform.worldToVoxel(worldPoint);
BlockPos voxelBlock = transform.worldBlockToVoxel(worldBlock);
```

### 装配限制

- **基于世界空间，而非地块。** 没有地块场分配、地块区块持有者或第二个 `Level` 视图。期望通过 `SubLevel` 访问方块的 Create Aeronautics 代码必须移植。
- **不转移实体。** 乘客、拴绳、座位和装置实体不会被移动进结构。
- **被装配/替换的方块是真实的世界编辑。** 其他模组、光照、邻居和方块实体看到的是普通的世界变更。
- **拆解可能跳过拥挤的目标位置。** 无法放置的方块只有在启用 `dropBlocksThatDoNotFit` 时才会掉落。否则它们不会被放置；如果 `removeStructure` 同时为 true，这些被跳过的方块就会丢失。当需要保留每个方块时，请启用掉落或拆解到空旷区域。

---

## 7. 方块实体 actor 与力分组

### `block/BlockEntityStructureActor`

```java
public final class MyBlockEntity extends BlockEntity
        implements BlockEntityStructureActor {
    @Override
    public void structurePhysicsTick(StructurePhysicsContext context) {
        QueuedForceGroup lift = context.forceGroup(MY_GROUP);
        lift.applyPointForce(context.centerOfMassWorld(),
                new Vector3d(0.0, 500.0, 0.0));
    }
}
```

actor 会在每个固定物理子步中、积分之前立即被调用，运行于服务端线程。请使用提供的子步时间；每个服务端 tick 可能有零个、一个或多个子步。允许通过 `context.body()` 直接改变速度，并且会在同一子步中生效。

发现要求方块实体存在于**辅助 ticking level** 中。如果 `subLevelEnabled` 为 false 或虚空 level 无法创建，则不会运行任何 actor。actor 列表按结构缓存，并在结构创建、刷新/重建索引、持久化恢复和移除后重建。若在存活的方块实体上新增 actor 实现却没有重新创建或刷新结构，则不会被发现；在更改 actor 后请调用刷新路径。

### `block/StructurePhysicsContext`

| 方法 | 含义 |
| --- | --- |
| `structure()` | 存活的 `PhysicsStructure` |
| `level()` | 真实的宿主 `ServerLevel`，而非辅助 level |
| `structurePose()` | 该子步中不可变的结构原点姿态 |
| `body()` | 在回调期间有效的 `RigidBodyHandle` |
| `massData()` | 该子步的质量/惯性 |
| `bodyId()` | 数字物理体 id |
| `centerOfMassWorld()` | 只读的世界空间质心 |
| `forceGroup(ForceGroup)` | 按结构划分的累加器 |

上下文与力分组都是临时的：不要跨子步缓存它们。方块实体自身的 `getBlockPos()` 是辅助 level 中的位置；对于真实 level，请通过 `structurePose()` 映射结构局部坐标。

### `physics/force/ForceGroup`

不可变的分组/显示元数据：`label`（`Component`）、可选的 `description`、打包的 `0xRRGGBB` `color`，以及 `debug`/`defaultDisplayed`。分组按 record 相等性比较，因此请在方块实体的生命周期内使用稳定实例或相等的值。调试渲染仅供参考；Crythst 目前不会渲染力分组面板。

### `physics/force/QueuedForceGroup`

按结构、按子步的可变累加器：

```java
void applyPointForce(Vector3dc worldPoint, Vector3dc forceNewtons);
void applyLinearAndAngularForce(Vector3dc forceNewtons, Vector3dc torqueNewtonMetres);
Vector3d accumulatedForce(Vector3d dest);
Vector3d accumulatedTorque(Vector3d dest);
```

单位是牛顿与 `N·m`；施力点是世界空间中的米。Crythst 会在子步结束时将总量转换为冲量：`N·s = N * dt`、`N·m·s = N·m * dt`，然后应用一对线性/角冲量。请勿自行乘以时间步，也不要保留该累加器。

### `physics/force/ForceTotals`

`ForceTotals` 是最近一次固定子步中通过力分组贡献的力/力矩的不可变快照：

```java
ForceTotals totals = pipeline.forceTotals(structure);
Vector3d force = totals.force();                 // N
Vector3d torque = totals.torque();               // N·m
for (ForceTotals.GroupForce group : totals.groups()) {
    group.group();
    group.forceNewtons();
    group.torqueNewtonMetres();
}
ForceTotals.empty(bodyId);                       // no actor contribution
```

数值记录于转换为冲量**之前**，因此仍以牛顿/牛顿·米为单位。仅包含 actor 力分组；通过步前事件施加的直接冲量与力不包含在内。`LevelPhysics#forceTotals` 与 `LevelPhysics#forceTotalsStatus` 为命令提供相同的只读诊断信息。

### `physics/StructureMassTracker`

```java
StructureMassTracker mass = pipeline.massTracker(structure);
double total = mass.mass();                      // kg, collider mass * massScale
double cell = mass.cellMass(1, 0, 3);            // kg for one local voxel
double atWorld = mass.massAtWorld(worldPoint);   // kg for the containing cell
Vector3d com = mass.centerOfMassWorld();         // metres
int solid = mass.solidCellCount();
```

总质量、惯性与质心来自碰撞体，因此自定义形状、动态碰撞体与物理属性钩子都会得到反映。每个 cell 的质量来自体积。使用自定义分数碰撞体时，各 cell 质量之和可能与总量不同；物理计算请使用 `mass()`，游戏玩法或诊断请使用 cell 值。

### `physics/StructurePhysicsRuntime`

每个运行时属于一个 `LevelPhysics`。`LevelPhysics` 会在其 `StepListener.beforeStep` 钩子中调用 `runSubstep(structure, fixedTimeStep)`；模组通常不会构造或调用它。它对于诊断或自定义 level 集成很有用：

```java
runtime.runSubstep(structure, dt);
runtime.forget(structure);     // after refresh/removal
runtime.clear();
int states = runtime.cachedStructureCount();
int groups = runtime.cachedForceGroupCount();
```

actor 的失败会按结构针对每个失败类记录一次日志，并且不会阻止其余 actor 或力施加。运行时按结构为每个 `ForceGroup` 缓存一个力累加器；缓存在刷新/移除时丢弃。这是一个偏内部的集成类型，并非游戏玩法的必备设置。

---

## 8. 数学工具

`api/math/StructureMath` 是纯函数、端安全的坐标/四元数粘合代码：

```java
Vector3d centre = StructureMath.atCenterOf(blockPos);
Vector3d lower = StructureMath.atLowerCornerOf(blockPos);
Vec3 mojang = StructureMath.toMojang(jomlVector);
Vector3d joml = StructureMath.toJoml(mojangVector);
Quaterniond q = StructureMath.toJoml(mojangQuaternion);
Quaternionf f = StructureMath.toMojang(jomlQuaternion);
```

`ZERO` 与 `QUAT_IDENTITY` 以只读 JOML 接口的形式暴露。带 `dest` 参数的方法会覆盖并返回它；不带该参数的方法会分配新对象。

---

## 9. 事件

### `api/CrythstEvents`

用于物理子步前/后事件以及较早的 level/管线容器就绪事件的线程安全总线。它不依赖 Fabric 的事件 API。

```java
AutoCloseable handle = CrythstEvents.registerPrePhysicsTick(event -> {
    double dt = event.timeStepSeconds();   // seconds
    long index = event.tickIndex();        // per-world fixed substep
    PhysicsPipeline physics = event.physics();
    // apply forces at the substep rate
});

CrythstEvents.registerPostPhysicsTick(event -> { ... });
CrythstEvents.registerStructureContainerReady(event -> { ... });
```

| 事件 | 触发点 | 频率 |
| --- | --- | --- |
| `PrePhysicsTick` / `PhysicsTickEvent` | `PhysicsWorld` 的 `StepListener.beforeStep`，由 `LevelPhysics` 安装 | 每个**固定子步**一次，在积分之前 |
| `PostPhysicsTick` / `PhysicsTickEvent` | 同一监听器的 `afterStep` | 每个固定子步一次，在积分之后 |
| `StructureContainerReady` | 某一 level 的 `LevelPhysics` 创建后，在 `MinecraftPhysics.get` 中 | 每个 level/世界一次 |

`tickIndex` 对每个 level 世界从零开始，并在每次步后回调之后递增。`timeStepSeconds` 是传给后端的实际固定步长（通常为 `1/config` 秒）。事件按**固定子步**触发，而不是每个游戏 tick 一次，因此一个服务端 tick 内可能运行多个回调。监听器按注册顺序运行；失败会被记录并隔离。

### `api/sublevel/StructureContainerEvents`

这是容器感知的事件层：`registerContainerReady` 与 `registerObserver` 在第 4 节中描述。

---

## 10. 全局门面

| 方法 | 结果 |
| --- | --- |
| `CrythstApi.structures(Level)` | 存活 `PhysicsStructure` 的不可变列表，客户端上为空 |
| `CrythstApi.container(Level)` | 服务端或客户端 `StructureContainer`，或 `null` |
| `CrythstApi.container(ServerLevel)` | `ServerStructureContainer`；若尚无世界则为 `null` |
| `CrythstApi.structuresIn(Level, Aabb)` | 与世界 AABB 重叠的结构 |
| `CrythstApi.structuresIn(Level, net.minecraft.world.phys.AABB)` | Minecraft 向量重载 |
| `CrythstApi.structureAt(Level, Vec3)` / `structureContaining` | 其实心体积包含该点的结构 |
| `CrythstApi.structureAt(Level, Vector3dc)` | JOML 重载 |
| `CrythstApi.physics(ServerLevel)` | `PhysicsPipeline`；必要时创建 level 世界；不可用时为 `null` |
| `CrythstApi.body(Level, long)` | 从现有世界获取 `RigidBodyHandle`，不会创建世界 |
| `CrythstApi.acquireLoadingTicket(ServerLevel, PhysicsStructure, int)` | 结构的宿主区块加载票据 |
| `CrythstApi.trackingPoints(ServerLevel)` | 某一 level 的持久化结构追踪点 |

原始引擎方法（`engine()`、`createWorld(...)`、`backendDescription()`、`isAvailable()`）仍然可供需要原始物理引擎的调用方使用。

---

## 11. 覆盖范围与缺口

原生 API 覆盖的内容：

- 刚体冲量/速度/传送句柄、质心、质量张量；
- 按 level 划分的物理管线，支持物理体 id 操作且不提供原始步进；
- 固定/自由/旋转/滑动/6-DOF 结构约束、句柄、添加/移除、世界空间 frame 转换、铰链电机以及每轴 6-DOF 限位/电机/弹簧；
- 松散箱体，以及结构锚点/世界锚点之间的极简子步驱动绳索；
- 按 cell 与总质量追踪、质心，以及每个物理体、每个力分组的上一子步力总量；
- 方块碰撞形状、自定义质心、动态碰撞体、装配与方块变更监听器、数据包之后的物理属性、升力/螺旋桨 actor；
- 服务端与客户端结构容器、观察者、容器就绪事件以及 Brigadier 结构参数；
- 实体包含判断、速度、子层级感知距离、插值眼睛位置、局部 push/pop 以及 `projectOutOfStructure`；
- 带方块实体捕获与 `AssemblyTransform` 的世界空间收集/装配/拆解；
- 方块实体物理 actor、按子步的力分组以及内部 `StructurePhysicsRuntime`；
- 结构 level 视图，支持方块/流体/BE 访问、写入、实体、粒子、声音、元数据、随机源以及非加载区块查询；
- 宿主区块加载票据与持久化世界空间追踪点；
- 客户端渲染视图、带时间戳的渲染姿态、姿态提供器、裁剪/拾取扩展以及追踪/继承速度；
- `StructureMath` 中的纯坐标/四元数辅助方法；
- 按子步的步前/步后事件以及容器就绪事件。

尚未覆盖的内容：

- 6-DOF 关节的每轴求解器冲量回读（Bullet 仅暴露总关节冲量）；
- 没有 API 配置的原始后端关节的约束持久化（只有通过 `PhysicsPipeline`/`PhysicsStructure` 创建的约束才携带可序列化配置）；
- 绳索求解器约束、绳索碰撞/自碰撞以及非冲量式绳索动力学；
- 带地块/地块场分配与地块局部区块持有者的 `Level` 子类 `SubLevel` 门面；
- 每个 Sable 方块 API 的螺旋桨/升力提供器对等实现（原生升力/螺旋桨 actor 钩子已实现）；
- 公开的力分组渲染器/调试面板（总量与状态文本可用）；
- 客户端权威结构容器（网络客户端容器返回不可变快照，而不是 `PhysicsStructure` 对象）；
- 结构方块实体的方块实体渲染调度；
- 与未修改的 Create Aeronautics 或 `dev.ryanhcode.sable.*` 垫片（shim）的完整二进制直接替换兼容性（有意不提供）；
- 旧版 `boxes()` 使用方中的自定义分数碰撞部件（Bullet 与质量属性是正确的）；
- `MassData` 中松散体的惯性张量（设计上为零）。

关于 Create Aeronautics 的差距矩阵与分阶段计划，见 [`API_GAP_ANALYSIS.md`](https://github.com/Crythst/Crythst-lib/blob/main/API_GAP_ANALYSIS.md)。

---

## 12. 线程与可空性摘要

- 注册表写入：任意线程。
- 钩子调用、actor/力回调、约束/箱体/绳索操作、事件分发、物理体操作、装配、加载票据、追踪点变更以及服务端容器：服务端线程。
- 追踪点读取（`all`、`byName`、`worldPosition`、NBT 辅助方法）在已保存数据可用的任何地方都是安全的；底层 `SavedData` 不是线程安全的，因此混合读写时请使用服务端线程。
- 客户端渲染视图、姿态提供器、裁剪/拾取扩展以及追踪：仅限客户端线程；不要在专用服务器上类加载它们。
- `PhysicsStructure.pose()` 可供渲染安全读取；不要从渲染线程调用 `body()`/`RigidBodyHandle` 方法。
- 标记为可空的公开查找方法在以下情况返回 `null`：level 是没有所请求数据的客户端 level、没有物理世界，或者所请求的物理体/结构已不存在。
- `structures(...)`、`structuresIn(...)`、`structures()`、`snapshots()` 以及客户端视图列表永远不会返回 `null`。
