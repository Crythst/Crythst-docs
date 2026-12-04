# 实体骑乘物理结构

本文档描述服务器端的处理流程，它让实体能够站在 Crythst 物理结构上并被其承载。该功能由以下类实现：

- `io.mikaple.crythst.integration.minecraft.entity.riding.EntityStructureRidingManager`
  （tick 循环、公共 API、允许列表、诊断），
- `io.mikaple.crythst.integration.minecraft.entity.riding.EntityStructureRidingMath`
  （纯局部点、支撑探测和偏航角数学），
- `io.mikaple.crythst.integration.minecraft.entity.riding.EntityStructureAttachment`
  （只读附着快照）。

它有意与 `EntityStructureCollision` 中集成到移动流程的结构碰撞分开，后者运行在原版 `Entity.move` 内部。那条路径阻止实体进入结构；本条路径则在结构平移或旋转时，让已经位于结构顶部的实体保持附着。旧的 tick 后 `EntityPhysicsCollisionManager` 现在仅是诊断用的空操作。

## 单向规则

骑乘处理流程只读取结构：

- `PhysicsStructure.pose()`
- `PhysicsStructure.collider()` 及其不可变的 `VoxelBox` 列表
- `PhysicsStructure.obb()`，用于宽相和允许列表半径

它绝不会调用 `applyCentralImpulse`、`applyImpulseAt`、`setPose`、`teleport`、`setKinematic` 或任何其他会修改状态的方法。因此实体无法通过此流程推动、旋转或唤醒结构。这与现有的单向碰撞规则一致；参见 [entity-physics-collision.md](entity-physics-collision.md)。

## Tick 位置与接线

该处理流程必须**在**物理 tick **之后**运行。它不需要在单独的碰撞处理之后运行，因为普通结构碰撞现在运行在原版实体移动内部；当此管理器承载实体时，该 tick 内实体自身的移动已经解析完毕。在当前集成中，它由 `PhysicsTicker.register()` 注册。等价的外部接线方式为：

```java
PhysicsTicker.register();
EntityStructureRidingManager.register();
```

`EntityStructureRidingManager.register()` 自身订阅 `ServerTickEvents.END_SERVER_TICK`，此外还订阅 `ServerLevelEvents.UNLOAD`（丢弃该维度的附着）和 `ServerLifecycleEvents.SERVER_STOPPED`（清空附着映射）。多次调用它是无害的。

实际的事件顺序为：

1. 原版实体 tick，包括 `Entity.move` 及其内部的结构碰撞。
2. `MinecraftPhysics::tick` 在 `END_SERVER_TICK` 推进物理世界并发布新姿态。
3. `EntityStructureRidingManager` 应用结构的姿态增量并重新锚定附着。

由于骑乘最后运行，实体该 tick 自身的移动与碰撞结果会被纳入新的局部点，而不是被应用两次。

## 自动支撑检测

对于每个已有 `LevelPhysics` 的 `ServerLevel`，该处理流程会遍历符合条件的实体并检测附近结构。

当实体足部盒的中心（加上四个内缩角点）处于合并碰撞体盒顶面附近的小垂直容差范围内时，就认为该实体受到支撑：

```text
gap = feetLocalY - boxTopLocalY
supported when -tolerance <= gap <= tolerance
```

默认容差为 `0.08` m。水平测试使用合并盒的局部 X/Z 边界，并带有 `0.02` m 的边缘余量。中心命中总是足够的；如果中心不在表面上，则四个足部角点中至少要有三个一致。足印取自原版实体包围盒，因此这是 AABB 近似，而不是按肢体划分的有向形状。

碰撞体盒以未偏移的结构局部米表示，与 `PhysicsStructure.pose()` 处于同一参考系（物理体姿态已经考虑了质心）。不会再进行第二次质心减法。

找到支撑后，管理器会保存：

- `PhysicsStructure` 引用及其物理体 id，
- `localPoint = pose.inverseTransformPoint(entity.position())`，
- `localYaw = entityYaw - structureYaw`，
- 测量局部点时所处的姿态。

## 承载

在之后的每个 tick，管理器计算世界空间中的锚点增量：

```text
expected = lastPose.transformPoint(localPoint)
target   = currentPose.transformPoint(localPoint)
delta    = target - expected
```

实体的当前位置已经包含其自身移动（行走、重力、碰撞校正）。管理器将 `delta` 加到该位置上，因此实体在随结构移动的同时保留自身移动。随后它重新锚定：

```text
localPoint = currentPose.inverseTransformPoint(newPosition)
```

正是这种重新锚定让生物能够在移动平台上行走，也让下一次碰撞校正可见。否则实体将被冻结在结构上的某一个点。

处于附着状态时，该处理流程会：

- 将 `onGround` 设为 `true` 并重置摔落距离（结构不是原版方块，否则原版不会报告地面），
- 当向下速度为负时将其移除，这样在管理器已将实体保持在表面上的情况下，重力不会持续累积，
- 当启用 `rotateYaw` 时（默认 `true`），将结构的偏航角增量应用到实体偏航角上，
- 对于 `ServerPlayer`，将平台的每 tick 锚点增量加到玩家速度上，而不是直接写入位置。随后由原版移动承载玩家，客户端仍对自己位置拥有权威。非玩家实体使用 `Entity.setPos(...)`。

绝不会对结构物理体施加任何冲量、力、接触传送或变换。

## 显式绑定 API

实体可以在不依赖足部探测的情况下被绑定：

```java
import io.mikaple.crythst.integration.minecraft.entity.riding.EntityStructureRidingManager;
import io.mikaple.crythst.physics.structure.PhysicsStructure;
import org.joml.Vector3d;

// localPoint is in structure-local metres, the same space as structure.pose().
boolean ok = EntityStructureRidingManager.bind(entity, structure, new Vector3d(0.0, 0.5, 0.0));

// Or bind at the entity's current position.
EntityStructureRidingManager.bind(entity, structure);

EntityStructureRidingManager.unbind(entity);
boolean bound = EntityStructureRidingManager.isBound(entity);
```

显式绑定对非玩家实体是**硬锁定**：每个 tick 它们会被放置在 `pose.transformPoint(localPoint)`，并且在启用 `rotateYaw` 时偏航角会相对于结构保持。对于 `ServerPlayer`，则改为将锚点增量加到速度上，以保留客户端移动权威。显式绑定适用于座位、装置锚点，或无法被支撑探测检测到的实体。

附着会在以下情况下被移除：

- 结构被关闭，或不再是该维度物理世界的一部分，
- 实体被移除、死亡、成为旁观者或乘客，或不再由该维度返回，
- 实体漂移超过 `maxAttachmentDistance`（默认 `4.0` m），远离其最后预期的锚点，
- 结构姿态增量大于 `MAX_CARRY_DELTA`（`16.0` m），这被视为传送而非承载，
- 自动附着（非显式、非允许列表）在承载后无法再找到支撑表面。

跳跃由支撑测试覆盖：原版跳跃后双脚超出接触容差，因此自动附着会被丢弃。显式但不在允许列表中的绑定，也会在实体以向上速度移动到硬锁定锚点上方超过 `0.25` m 时被丢弃。允许列表中的绑定会有意保持绑定，直到被解除绑定或超出范围，因为模组装置实体通常有自身的运动。

## 允许列表（包括 Create 装置实体）

自动支撑已经能处理普通物品、生物和玩家。有些实体即使足部探测找不到表面也应保持绑定。管理器提供两个允许列表钩子：

```java
// By registry type:
EntityStructureRidingManager.addAllowedEntityType(EntityType.ITEM);
EntityStructureRidingManager.addAllowedEntityType(EntityType.ARMOR_STAND);

// By class name (superclasses and interfaces are also checked):
EntityStructureRidingManager.addAllowlistedClassName(
        "com.example.mymod.MyContraptionEntity");
```

默认类名为：

- `com.zurrtum.create.content.contraptions.AbstractContraptionEntity`
- `com.simibubi.create.content.contraptions.AbstractContraptionEntity`

在遍历实体的父类和接口层级时，会用 `Class#getName()` 进行匹配。**不会向 `Class.forName` 传入任何名称，也不会添加 Create 依赖**，因此缺少可选模组是无害的。为不存在的类添加类名允许列表条目只会永远无法匹配。

允许列表中的实体在受到支撑时，或当其中心处于结构 OBB 的 `allowlistAttachRadius`（默认 `2.0` m）范围内时，会被附着。一旦附着，允许列表中的实体会在保持于 `maxAttachmentDistance` 范围内期间持续附着；即使支撑探测丢失表面，也不会被丢弃。该半径有意设置得较宽松，因为装置实体通常以中心而非足部作为锚点。

## 碰撞交互与双重移动

普通结构碰撞更早运行，位于原版 `Entity.move` 内部，因此实体的位置已经包含其自身的行走、重力和碰撞结果。本条流程只添加结构的姿态增量并重新锚定。因此两条路径不会相互冲突。如果移动求解器最终远离预期锚点，`maxAttachmentDistance` 检查会丢弃附着，而自动探测可以在之后实体再次落到结构上时重新附着。

管理器不会向结构添加冲量或反作用力，也不会将实体质量或速度传递到刚体。

## 运行时调优

目前还没有专用的 `CrythstConfig` 字段。该处理流程使用静态默认值和公共设置方法（setter）：

```java
EntityStructureRidingManager.setEnabled(true);
EntityStructureRidingManager.setRotateYaw(true);
EntityStructureRidingManager.setSupportTolerance(0.08);
EntityStructureRidingManager.setMaxAttachmentDistance(4.0);
EntityStructureRidingManager.setAllowlistAttachRadius(2.0);
EntityStructureRidingManager.setEntityFilter(entity -> true);
```

建议的未来配置字段（由主集成任务接线）：

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `entityStructureRidingEnabled` | `true` | 总开关 |
| `entityStructureRidingSupportTolerance` | `0.08` | 垂直接触容差 |
| `entityStructureRidingMaxDistance` | `4.0` | 距锚点的脱离距离 |
| `entityStructureRidingRotateYaw` | `true` | 应用结构偏航角增量 |
| `entityStructureRidingAllowlistRadius` | `2.0` | 允许列表 OBB 附着半径 |

每 tick 诊断：

```java
EntityStructureRidingManager.TickStats stats = EntityStructureRidingManager.lastStats();
// levels, structures, entities, attached, carried, autoAttached, detached, nanos
```

## 适用条件

该处理流程会跳过：

- 已移除和已死亡的实体，
- 旁观者，
- 乘客（其载具负责它们），
- `Display` 实体和 `EnderDragonPart`，
- 具有 `noPhysics` 的实体，除非它们被显式绑定或在允许列表中，
- 被 `setEntityFilter` 拒绝的实体。

显式绑定和允许列表中的实体可以使用 `noPhysics`；这对模组装置实体是有意为之。

## 性能

| 预算 | 值 |
| --- | --- |
| 每个维度每 tick 扫描的实体数 | `2048` |
| 每个实体考虑的结构数 | 最近的 `8` 个 |
| 每个结构检查的合并盒数 | `256` |
| 视为承载的姿态增量 | `16 m` |

结构姿态、碰撞体盒列表和宽相边界每个维度每 tick 快照一次。支撑探测只变换足部采样点，而不是每个盒，并在第一个盒预算耗尽时提前退出。附着存储在一个服务器线程的 `HashMap` 中，以实体 UUID 为键。

## 限制

- **服务器权威承载。** 附着在服务器上检测和承载。玩家以速度形式继承平台增量，不会收到接触传送；非玩家实体通过 `Entity.setPos` 移动。客户端仍会预测自己的原版移动，并且自身不运行此支撑探测。
- **无客户端承载预测。** 快速移动或旋转的结构可能使被承载的实体在客户端上看起来落后一个 tick。客户端会收到普通的实体位置更新；不会添加自定义承载包或承载插值。
- **原版插值。** 被承载的实体保留原版旧/当前位置插值。在旋转平台上，视觉位置可能在 tick 之间略有滞后，尤其是快速偏航角变化时。`xOld`/`yOld`/`zOld` 不会被重写。
- **暂无逐实体渲染旋转。** 位置和偏航角会被承载，但不存在针对任意倾斜实体的实体渲染姿态钩子。偏离垂直方向俯仰或滚转较大的结构会正确承载实体的双脚，但实体模型不会以结构的完整参考系渲染。
- **AABB 足印。** 支撑使用投影到结构上的原版实体包围盒，而不是胶囊体或按肢体划分的形状。
- **局部“上”方向是结构的 +Y。** 探测将结构局部空间中合并盒的顶面视为表面。对于相对于结构的地面这是正确的，但不会检查任意面法线。
- **仅偏航角。** 结构的完整旋转会应用到锚点，但实体身体朝向只应用偏航角增量。
- **无乘客。** 乘客跟随其载具；此流程会跳过它。
- **无结构反作用。** 按设计，实体无法推动、旋转或唤醒结构。任何方向都不存在质量或动量传递。
- **无方块接触事件。** 不会生成脚步声、声音、`verticalCollision` 标志或逐方块接触回调。
- **自动绑定有意保守。** 主要站在边缘外（只有一两个足部角点在表面上）的实体交由碰撞处理流程处理，而不是被承载。

## 测试

`src/test/java/io/mikaple/crythst/integration/minecraft/entity/riding/EntityStructureRidingMathTest.java`
在没有 Minecraft 服务器的情况下覆盖纯数学：

- 平移和旋转下的局部点/世界点往返，
- 单位姿态下的顶面检测，
- 小的正负垂直间隙，
- 旋转后的结构姿态，
- 拒绝高侧面和远处盒，
- 边缘处的中心/多数角点规则，
- 盒预算，
- 非 1.0 的方块缩放，
- Minecraft 偏航角约定与角度回绕，
- 通过姿态增量承载局部点。

管理器本身只是围绕这些辅助类的薄编排层；它没有无头单元测试，因为需要 `ServerLevel` 和活动实体。
