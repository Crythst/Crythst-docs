# 结构选择与瞄准

Crythst 为物理结构体素使用 Minecraft 自身的方块裁剪路径。不存在单独的 `ClientStructureRay`、`StructureHit`、瞄准单例或自定义白盒选择渲染器。`Minecraft.pick`、原版方块轮廓提取器、挖掘、放置和拾取方块都看到同一个 `StructureBlockHitResult`。

## 单一裁剪结果

`ClientLevelClipMixin` 为 `ClientLevel` 添加一个普通的 `clip(ClipContext)` 方法：

```java
public BlockHitResult clip(ClipContext context) {
    if (!StructureSelection.enabled()) {
        return StructureSelection.vanillaClip(level, context);
    }
    return StructureSelection.clip(level, context, ClientStructureSelection.views());
}
```

`StructureSelection.clip` 执行两遍：

1. 重新实现原版 `BlockGetter.clip`（方块与流体）；
2. 对客户端候选执行仅针对结构的体素 DDA。

仅当结构命中**严格更近**于真实命中时，结构命中才会胜出，并使用 `1.0e-4` 的浮点容差（`REAL_HIT_EPSILON`）。如果原版裁剪未命中，则直接返回结构命中。实体由原版自身的实体拾取处理；如果前面有实体，则当前 `Minecraft.hitResult` 不是结构命中，原版会保留该点击。

客户端候选来自 `ClientStructureSelection.views()`：

- 单人游戏：`ClientPhysicsView.structures()`，在当前帧时间通过 `renderStateAt(now)` 采样；
- 多人游戏：`ClientStructureCache.snapshots()`，通过 `ClientStructureCache.interpolatedPose(bodyId, now)` 采样。

活动的集成服务器物理体优先于重复的网络物理体 id。

## 命中类型

`StructureBlockHitResult extends BlockHitResult`，因此现有的原版使用方无需改动即可工作：

| 字段 | 含义 |
| --- | --- |
| `getLocation()` | 世界空间命中点 |
| `getDirection()` | 向外的世界面 |
| `getBlockPos()` | 包含命中点的真实世界方块（通常是空气） |
| `bodyId()` | 物理体 / 已同步快照 id |
| `structurePose()` | 射线检测使用的结构原点姿态（不是质心物理体姿态） |
| `voxelX()` / `voxelY()` / `voxelZ()` | 结构局部体素坐标 |
| `localFace()` | 结构局部向外面 |
| `worldFace()` | 变换后的世界空间基本方向面 |
| `blockScale()` | 每体素米数 |
| `blockState()` | 命中体素的状态 |
| `worldHit()` | 作为 JOML 向量的 `getLocation()` |
| `adjacentX/Y/Z()` | 体素沿 `localFace()` 前进一格（放置目标） |
| `distance()` | 从射线原点到命中点的世界空间距离 |
| `structure()` | 权威 `PhysicsStructure`，客户端快照时为 `null` |

体素 DDA 由客户端裁剪和服务端交互路径（`StructureRaycaster`）共享。它将世界射线变换到结构局部体素空间，因此负坐标、旋转和非单位 `blockScale` 都无需特殊处理。DDA 只是粗阶段：每个经过的实心单元格都会与该单元格自身 `BlockState#getShape` 的盒体进行测试，形状通过只读的结构局部 `BlockGetter`（`StructureVoxelShapes`）解析。因此穿过台阶、楼梯或栅栏空半部分的射线会直接穿过，而不是提前选中该单元格，报告的点/面也位于可见形状上。形状被命中的单元格就是交给轮廓的体素。

距离是世界空间距离。局部射线参数会转换为世界命中点，并从射线原点到该点重新计算 `StructureBlockHitResult.distance()`，因此 `blockScale != 1` 的结构会按同一度量与真实方块和其他结构排序。

## 轮廓交接

`StructureSelectionOutline` 订阅 `LevelExtractionEvents.AFTER_BLOCK_OUTLINE_EXTRACTION`。当当前命中是结构命中时，它会：

1. 通过只读的结构局部 `BlockGetter`，用 `BlockState#getShape` 解析方块局部 `VoxelShape`；
2. 发布一个包含该形状的 `BlockOutlineRenderState`；
3. 将该精确状态对象与一个 `StructureOutlineTarget` 配对。

`StructureBlockOutlineMixin` 注入到 `LevelRenderer#submitBlockOutline` 的头部，并且仅按身份识别该状态。它会应用结构体素姿态，并通过 `LevelRendererOutlineInvoker` 委托给原版私有的 `submitHitOutline`，然后取消默认的轴对齐提交。方块局部形状会原样提交，因此楼梯/台阶保持其精确形状，任意结构旋转和 `blockScale` 都是精确的。渲染类型、颜色、高对比度处理和屏幕空间线宽仍由原版负责。参见 [structure-outline.md](structure-outline.md)。

## 点击路径

所有点击路径都是服务端权威的，并使用相同的射线检测：

- **挖掘。** `ClientPreAttackCallback` 读取当前 `StructureBlockHitResult` 并发送 `MINE`。服务端从自己的眼睛位置和 `PlayerGravity.lookDirection(player)` 重新射线检测，检查真实方块遮挡，并调用 `StructureInteraction.breakBlock`。
- **放置。** `StructurePlacementMixin` 在 `MultiPlayerGameMode.useItemOn` 头部、26.4.1 客户端预测之前运行。对于结构命中，它会消费点击并只发送 `PLACE`，因此原版从不在客户端运行 `BlockItem.place`，也不会出现幽灵方块或重复的放置音效。服务端从真实的 `BlockPlaceContext` 解析方块状态，包括楼梯/台阶/原木朝向。
- **拾取方块。** `StructurePickBlockMixin` 在 `Minecraft.pickBlockOrEntity` 头部运行。对于结构命中，它发送 `PICK` 或 `PICK_WITH_DATA`（Ctrl）并取消原版逻辑，因此不会为空气位置发送 `ServerboundPickItemFromBlockPacket`。服务端解析存储的状态，并通过 invoker 调用原版私有方法 `ServerGamePacketListenerImpl#tryPickItem`。
- **命令。** `/crythstmine` 和 `/crythstplace` 为诊断目的调用相同的 `StructureInteraction` 方法。

`crythst:structure_action` payload 只携带一个动作字节（`MINE`、`PLACE`、`SHOVEL_WATER`、`PICK`、`PICK_WITH_DATA`）。它不携带坐标或方块状态。服务端会重新运行射线检测以及放置/状态解析，因此修改过的客户端无法指定任意物理体或体素。

## 服务端遮挡与触及距离

`StructureInteraction.isStructureInFrontOfRealBlocks` 从玩家眼睛位置执行服务端的 `ClipContext.Block.OUTLINE` / `Fluid.NONE` 裁剪。结构必须位于真实命中的 `FRONT_SLACK`（`0.02` 方块）范围内或更近。触及距离使用 `ServerPlayer.blockInteractionRange()`；不添加单独的 Crythst 触及距离属性。

## 限制

- **多人游戏依赖结构同步。** 没有已同步快照时，客户端无法看到结构体素，因此选择会回退到真实世界。方块状态、碰撞和轮廓都使用同步调色板。
- **破坏进度不是原版风格。** 一次点击会立即移除一个体素。硬度、工具速度、破坏动画和 `START/STOP/ABORT_DESTROY_BLOCK` 均未建模；按住挖掘每五个客户端 tick 重复一次。
- **无掉落物或统计。** `BlockChangeListener` 是钩子，但默认实现不会生成物品、调用 `Block.getDrops`、授予统计或损坏工具。
- **放置邻居是虚拟空气。** 服务端构建真实的 `BlockPlaceContext`，但 `BlockPlaceContext` 会读取真实 `Level` 来获取依赖邻居的状态。因此栅栏不会在视觉上连接到相邻结构体素，除非真实世界恰好包含它们，并且不会应用含水/支撑检查。物品堆携带的方块实体不会在结构内部创建。
- **放置仅限主手。** 副手放置保持原版行为。
- **右键使用是辅助层级。** `interactBlock` 针对活动的辅助虚空方块运行原版 `useItemOn`/`useWithoutItem`，并从其方块实体打开容器菜单。未加载的辅助区块会失败而不会加载；交互音效/粒子会投影到宿主。
- **结构方块不在原版碰撞中。** 选择与 `Entity.move` 碰撞能看到它们，因为 Crythst 钩住了这些路径。其他原版系统（`Level.getBlockCollisions`、寻路、原版放置检查、爆炸）则不会。
- **网络姿态延迟。** 渲染/选择使用带时间戳的插值姿态；网络碰撞源使用最新同步姿态。快速移动的远程结构的碰撞表面可能比渲染轮廓大约提前一个同步间隔。
