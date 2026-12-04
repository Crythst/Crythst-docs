# 实体 ↔ 物理结构碰撞

本文档描述普通 Minecraft 实体如何与 Crythst 物理结构发生碰撞。碰撞已集成到原版实体移动中：两侧均**没有** tick 末管理器、没有移动后校正，也没有接触传送。

实现位于：

- `io.mikaple.crythst.mixin.entity.EntityStructureCollisionMixin` —— 注入到
  `Entity.move`；
- `io.mikaple.crythst.integration.minecraft.collision.EntityStructureCollision`
  —— 选择数据源并驱动一次移动调用；
- `...collision.StructureMotionSolver` —— 纯子步移动内核；
- `...collision.StructureCollisionBox` / `StructureCollisionSource` ——
  只读结构数据抽象。

纯几何辅助类 `EntityStructureSolver` 仍用于最小平移向量（MTV）计算。它不再由 tick 后管理器应用。

## 单向规则

该处理流程有意设计为非对称的：

- 实体（生物、物品、玩家等）会被结构移出或阻挡。
- 结构**绝不会**被实体移动、加速或以其他方式影响。

内核只读取结构的姿态、其不可变的合并 `VoxelBox` 列表，以及其精确的 `VoxelCellPart` 列表。它绝不会在物理体上调用 `applyCentralImpulse`、`applyImpulseAt`、`setPose`、`teleport` 或任何其他会修改状态的方法。因此，走进一个漂浮结构并不能把它推开。

## Mixin 目标与注入

原版 `Entity.move(MoverType, Vec3)` 会恰好调用一次 `collide(motion)`，询问世界方块允许多少请求的移动，然后按该结果移动，并据此推导台阶处理、摔落伤害以及 `onGround`/`horizontalCollision`/`verticalCollision`/`verticalCollisionBelow` 标志。

`EntityStructureCollisionMixin` 重定向这唯一一次调用：

```java
@Redirect(
        method = "move(Lnet/minecraft/world/entity/MoverType;Lnet/minecraft/world/phys/Vec3;)V",
        at = @At(value = "INVOKE",
                target = "Lnet/minecraft/world/entity/Entity;collide(Lnet/minecraft/world/phys/Vec3;)Lnet/minecraft/world/phys/Vec3;"))
private Vec3 crythst$resolveStructureMotion(Entity instance, Vec3 motion) { ... }
```

私有原版方法通过 `EntityCollideInvoker` 接口 mixin 访问，因此替代实现可以在结构净空后的运动上运行原版碰撞，而不会递归进入该重定向。

由于该重定向参与同一次移动调用：

- 实体由原版 `move` 移动一次，到达最终位置；
- 滑动由原版的轴向裁剪加上接触法线速度过滤产生，而不是事后应用反向 MTV；
- 上台阶、斜坡、摔落距离和碰撞标志保持原版语义；
- 不会发送 `ServerPlayer.connection.teleport` 接触包，因此客户端和服务器副本不会争夺权威。

## 算法

`EntityStructureCollision.resolveMovement` 执行一次调用：

1. 为实体所在维度选择一个只读结构源。
2. 构建实体 AABB 和请求的移动。
3. 运行 `StructureMotionSolver.solve`：
   - 宽相：世界 AABB 与扫掠实体盒相交的结构；
   - 子步：任何玩家均为 8 步（使 `LocalPlayer` 和 `ServerPlayer` 运行同一循环），否则为 `clamp(|motion| / (0.25 / 16), 1, 10)`；
   - 每个子步将候选 AABB 推进 `motion / substeps`，并针对每个候选结构解析穿透；
   - 每个结构最多 3 次 MTV 遍历，因此一个合并盒可以把实体推入相邻盒；
   - 每个实体最多 8 个最近结构，每个结构每次遍历最多 256 个盒/部件（合并盒与非整格部件共享预算）。
4. 将结果运动传给原版 `collide`。
5. 如果原版裁剪将实体推入结构（结构拐角旁的世界墙体），则解析浅层残余重叠。
6. 移除指向每个接触法线的速度分量。所有切向分量保持不变；这正是墙面滑动和地面跳跃得以正常工作的原因。
7. 返回最终运动。原版 `move` 执行实际移动并设置标志。

### MTV 与支撑

`EntityStructureSolver` 使用全部 15 条 SAT 轴进行拒绝测试，但 MTV 只使用六条面轴。交叉轴在边缘去穿透时不稳定。

移动内核使用的支撑预算比旧的 tick 后处理紧得多。当实体着地或正在下落时，支撑（世界向上）出口优先，但仅限大约一个子步的坠落距离。旧的 0.6 m 预算会让零台阶高度的生物爬上 0.5 m 高的墙。真正的上台阶会被显式处理：

- 在水平接触时，如果原版判定实体位于地面上且其 `maxUpStep()` 非零，内核会测试按该台阶高度抬升后的 AABB；
- 如果抬升后的盒无碰撞，则该抬升量被加入允许的移动，子步从该处继续。

该抬升量会成为原版所应用运动的一部分，因此它不是传送。

### 速度

对于每个接触法线 `n`，内核移除负向分量

```text
v' = v - n * min(0, v · n)
```

不会凭空产生冲量，也不会翻转符号。同一 tick 内重复的地面+墙面接触会使用每一个法线，因此拐角处不会在墙面校正背后累积向下的速度。

## 数据源

`StructureCollisionSources.forEntity` 选择一种实现：

| 侧 | 数据源 | 使用的姿态 |
| --- | --- | --- |
| 专用服务器 | `LevelPhysics.structures()` | 权威 `structure.pose()` |
| 集成服务器 | `LevelPhysics.structures()` | 权威 `structure.pose()` |
| 客户端，单人游戏 | `ClientPhysicsView.structures()` | 通过 `renderStateAt(now + timelineDelay)` 发布的最新姿态 |
| 客户端，多人游戏 | `ClientStructureCache.snapshots()` | 最后同步的快照姿态 + 由快照方块状态重建的合并盒和精确部件 |

每个数据源都传入结构原点姿态、碰撞体的**未偏移**合并盒及其精确的非整格部件，与渲染器的 `structurePose * (voxel * blockScale)` 约定一致。求解器绝不会从这些盒中减去质心。Bullet 物理体本身以质心为中心，这就是 `PhysicsStructure.pose()` 在发布结构姿态前隐藏该偏移的原因。

### 部分方块形状

`VoxelColliderData.customParts()` 保存台阶、楼梯、栅栏和自定义碰撞钩子的精确单元几何。`StructureCollisionBox.parts` 将这些部件传入实体移动，`EntityStructureSolver` 对两个列表运行相同的 SAT / MTV 逻辑。部件是未缩放的体素，会像合并盒一样按 `blockScale` 缩放并由结构姿态变换。完整立方体单元从不生成部件，因此常见情况仍走合并快速路径。

当没有注册显式碰撞钩子时，碰撞体适配器会在虚拟的结构局部位置向 `BlockState` 查询其原版碰撞形状。单个完整立方体 AABB 返回 `null`（走合并路径），空形状（植物、火把）返回空部件列表但保留质量，部分形状则成为精确部件。`StatefulVoxelVolume` 直接暴露状态；保存在 `StructureBlockStates` 中的 `MutableVoxelVolume` 状态会在 `PhysicsStructure.reindex` 将所属结构传给 `StructureBlockHooks.colliderHooks(structure, volume)` 时解析。

地形已经使用同样的精度：`TerrainSectionVolume` 为非完整世界方块保存精确的 `VoxelCellPart`，而原版实体碰撞会直接处理那些世界方块。结构现在在移动求解器中使用等价的精确部件。

客户端类通过一个只有在 `FabricLoader.getEnvironmentType() == CLIENT` 之后才会访问的持有者加载，因此专用服务器永远不会加载它们。

服务器数据源每个维度每个游戏 tick 缓存一个快照。实体移动在同一 tick 的物理 tick 之前运行，因此每个实体看到相同的姿态，而拆分/重建索引或结构创建会在下一个 tick 可见。

## 客户端/服务器一致性

`LocalPlayer` 和 `ServerPlayer` 都针对相同姿态运行同一内核。服务器不再发送接触传送，旧的客户端 tick 末预测器也不再运行，因此每一侧只有一个权威：

- 服务器模拟自己的副本，并通过正常的原版验证接受客户端的移动包；
- 客户端模拟自己的副本，且永远不会收到接触校正包；
- 网络姿态可能比服务器落后最多一个 tick。校正量由 `StructureCollisionSource.maxCorrection()` 限制（服务器 4 m，客户端 1 m），因此过时的姿态不会把实体甩飞。

## 已移除的旧权威

以下路径不再生效：

- `EntityPhysicsCollisionManager.register()` —— 空操作；
  `onEndServerTick` —— 空操作。该类仅保留用于只读的
  `/crythst entitydebug` 检查器。
- `EntityPhysicsCollisionManager` 的每 tick `ServerPlayer.connection.teleport`
  校正与预测延迟 —— 已删除。
- `ClientPlayerStructureCollision` —— 完全移除，连同其
  END_CLIENT_TICK 校正与预测延迟。没有可供调用的空操作垫片。
- `EntityStructureRidingManager` 不再为移动平台传送玩家。它改为将平台的每 tick 锚点增量加到玩家的速度上（仅继承速度）；非玩家承载仍使用
  `Entity.setPos`。

当前入口点不再调用这些空操作方法。`PhysicsTicker` 只保留实体过滤器，因为集成移动的路径会查询它：

```java
// PhysicsTicker.register()
EntityPhysicsCollisionManager.setEntityFilter(
        entity -> !CreateCompat.shouldStayOnStructure(entity));
```

空操作的 `register()` / `onEndServerTick` 方法仅为源码兼容性而保留。`setEntityFilter` 仍是必需的：它将 Create 装置实体从移动路径以及诊断检查器中排除。

## 边界情况

- **倾斜地面**：MTV 跟随结构面，法线的世界向上分量高于 `0.55` 的接触被视为支撑。
- **沿墙行走**：只移除指向墙内的速度分量；切向运动不受影响。
- **跳向天花板**：朝下的法线会移除向上速度。不会设置 `verticalCollisionBelow`，因此实体不会着地。
- **落在边缘/拐角上**：子步使重叠保持很小，且在一个子步的坠落范围内优先使用支撑出口，因此落地会向上解析而不是向侧面解析。
- **薄墙 / 高速**：8–10 个子步加上前一中心提示，可阻止正常移动穿过一格厚的墙。极快的运动（远超 4 方块/tick）仍可能穿透亚方块厚度的结构。
- **实体已在结构内部**：子步求解器会在第一个 tick 应用完整 MTV（受数据源上限约束），之后仅维持接触。不存在周期性传送。
- **维度切换 / 拆分 / 重建索引**：服务器数据源以 `LevelPhysics` 为键并按 tick 重建；客户端数据源会检查活动维度和活动同步 id，并在任一发生变化时清除网络几何。

## 诊断

`StructureCollisionTrace` 保存最后一次移动碰撞（侧、实体类型、物理体 id、穿透量、法线、前后运动、子步数、接触数、支撑/台阶标志）。设置 `-Dcrythst.debug.collision=true` 可使其最多每秒记录一次。

状态叠加层或命令可以在不更改日志设置的情况下读取它：

```java
final StructureCollisionTrace.Sample sample = StructureCollisionTrace.last();
if (sample != null) {
    player.displayClientMessage(Component.literal(sample.describe()), true);
}
```

旧的 `EntityPhysicsCollisionManager.inspect(level, entity)` 检查器保持不变，仍会报告结构姿态、宽相边界、局部查询盒以及解析器会选择的 MTV。

## 测试

- `src/test/java/io/mikaple/crythst/integration/minecraft/collision/StructureMotionSolverTest.java`
  覆盖墙面滑动、地面支撑、天花板、倾斜地面、结构上台阶、高速薄墙穿透、速度过滤、空数据源和子步上限。
- `StructurePartialCollisionTest` 覆盖半高的台阶顶面、穿过台阶单元空的上半部分、踏上楼梯、栅栏柱的薄足印、旋转/缩放的台阶以及完整立方体快速路径。
- `StructureBlockHooksTest` 验证台阶、楼梯、栅栏柱、完整立方体和空形状的自动 `BlockState` 形状。
- 现有的 `EntityStructureSolver*` 测试覆盖内核使用的 SAT/MTV 数学。
- `EntityStructureSolverPhysicsTest` 继续断言解析实体永远不会修改结构物理体。

## 限制

- **仅使用实体 AABB。** 生物被当作轴对齐盒处理，而不是胶囊体或有向盒。这与原版自身的形状近似一致。
- **只有 Crythst 移动钩子能看到结构。** 结构体素不在原版区块碰撞数据中，因此 `Level.getBlockCollisions`、寻路、原版放置检查以及调用原版碰撞的无关模组都看不到它们。普通实体移动之所以被覆盖，是因为该处理流程替换了 `Entity.move`/`collide` 调用；`PlayerObbCollision` 是单独的非默认重力处理流程，记录在 [player-obb-collision.md](player-obb-collision.md) 中。
- **无结构反作用。** 按设计，实体无法推动、旋转或唤醒结构。
- **远程姿态可能落后一个 tick。** 单人客户端碰撞使用本地时间线中最新发布的姿态；多人碰撞使用最后同步的快照姿态（不是延迟后的渲染/选择姿态）。因此在快速移动的远程结构上，碰撞表面与渲染表面可能相差约一个同步间隔。
- **结构上没有边缘后退保护。** 原版的潜行边缘保护只查询世界方块，因此玩家可以从结构边缘走下去。
- **无结构方块音效/事件。** 接触不会产生脚步声或落地声，结构方块也不属于原版区块碰撞数据。
- **骑乘承载仅继承速度。** 移动平台将其每 tick 增量加到玩家速度上；它不会把玩家硬锁定到锚点，因此极快的平台运动可能滞后一个 tick。
- **残余拐角。** 如果世界方块和结构在狭窄拐角处相接，原版裁剪可能将实体推入结构。一次浅层残余遍历（上限 1 m）可解析常见情况；病态楔形情况会在下一个 tick 稳定。
- **碰撞边距是诊断值。** 移动内核分离到零重叠，而不是在每个子步加上 `entityCollisionMargin`，后者会累积成悬浮。该配置值仍驱动 `/crythst entitydebug` 检查器。
