# 结构世界逻辑一致性

本文档描述 Crythst 为物理结构的辅助方块副本运行的原版 tick 阶段、编辑如何回流
到结构中，以及哪些阶段被有意省略。

由以下组件实现：

- `EmptyPhysicsLevel`（`AuxiliaryServerLevel`、tick 阶段、编辑镜像、有界工作预算、
  音频/粒子投影），
- `LevelPhysics`（镜像编辑后的 reindex/refresh、诊断），
- `StructureEntityProjection`（实体投影；参见
  [structure-entity-projection.md](structure-entity-projection.md)）。

## 为什么辅助世界需要的不止 `tickChunk`

辅助虚空 `ServerLevel` 的存在，是为了让原版能够运行那些原本对于一个移动中的结构
永远不会执行的方块逻辑。仅调用 `tickChunk` + `tickBlockEntities` 会遗漏服务器
tick 中让中继器、侦测器、活塞、火、作物、水和岩浆真正推进的部分：

- 计划方块 tick，
- 计划流体 tick，
- 由这些方块排队的方块事件，
- 由它们产生的邻居/红石更新。

虚空世界仍然不能运行完整的 `ServerLevel#tick`：否则就会在一个空副本里 tick 世界
边界、天气、袭击、实体 AI、区块源加载、自然生成器以及其他宿主世界系统。

## 新增的 tick 阶段（原版顺序）

`EmptyPhysicsLevel.tick(randomTickSpeed)` 运行：

1. **计划方块 tick**，受 `MAX_BLOCK_TICKS_PER_TICK`（4096）限制。到期的 tick 会
   从所有活动区块中收集，按 `TickPriority`/`subTickOrder` 排序，然后作为一个批次
   执行。中继器、侦测器、活塞、火、作物以及任何调用 `scheduleTick` 的模组方块都
   在此执行。由该批次调度的 tick 会在下一个游戏 tick 运行。
2. **计划流体 tick**，受 `MAX_FLUID_TICKS_PER_TICK`（4096）限制，使用相同的全局
   收集/排序/运行顺序。水/岩浆流动、流体混合以及流体相关的计划更新在此执行。
3. **随机方块/流体 tick**，针对每个活动的区块 section，使用与原版
   `ServerLevel#tickChunk` 相同的 `getBlockRandomPos(..., 15)` 和 section 语义，
   但不包含降水/雷暴。
4. **方块事件**，位于有界队列中。`AuxiliaryServerLevel#blockEvent` 在 tick 期间
   排队，并在这一阶段执行该状态的 `triggerEvent`，与原版的延迟顺序一致。在 tick
   之外（例如一次交互），方块事件会立即执行，因此箱子/音符盒的反馈不会被延迟。
5. **方块实体**，通过 `tickBlockEntities()` 驱动发射器、投掷器、漏斗、熔炉以及
   其他方块实体逻辑。随后一个有界回退会直接调用状态的 ticker，针对那些因区块/
   实体 section 不可 tick 或 ticker 未注册而被原版跳过的方块实体。原版已经 tick
   过的条目不会被运行两次。

只读取位于 `activeChunks`（接收过复制方块的区块）中的区块。`getChunkNow`/
`getAllEntities` 路径永远不会强制加载区块。

整个方块逻辑过程每个 `gameTime` 最多运行一次。辅助时钟是一个委托给宿主的
`DerivedLevelData`，因此它会随宿主一起推进和冻结。保存的 sub-tick 顺序只是相对
簿记：恢复时会在捕获的优先级/顺序序列中分配新的单调递增顺序，完全与原版待处理
tick 一样，并保持延迟相对于当前游戏时间。

### 有意不运行的阶段

- 世界边界，
- 天气循环、降水、雷暴，
- 自然生物生成 / 自定义生成器，
- 袭击，
- 实体 AI 和实体 tick（生成的实体会被投影到宿主世界），
- 区块源加载/生成和 ticket 处理，
- 玩家睡眠/时钟/世界时间变化，
- 调试同步器和 profiler 簿记。

这些仍由宿主世界负责。

## 有界工作

每个阶段都有硬性预算：

| 工作 | 预算 |
| --- | --- |
| 计划方块 tick | 每 tick 4096 |
| 计划流体 tick | 每 tick 4096 |
| 方块事件 | 每 tick 4096（队列上限 8192） |
| 邻居更新 | 每 tick 65536 |
| 镜像方块变更 | 每 tick 4096 |
| 方块实体 NBT 镜像 | 每 tick 256 |

`EmptyPhysicsLevel.TickBudget` 是这些阶段使用的小型纯计数器。被丢弃的工作会在
`TickResult.dropped` 中计数。tick 失败由 `reportTickFailure` 记录：第一次失败时
立即记录，之后最多每 200 tick 记录一次，并附带被抑制的计数。

## 编辑传播

`AuxiliaryServerLevel#setBlock` 会记录每个发生变化的辅助位置。当 Crythst 自身
复制或清除某个区域时，该记录会被抑制，因此复制不会反馈到结构中。

在 tick 阶段之后，`flushBlockStateChanges()` 会把每个变化的辅助方块映射回结构
局部体素：

```text
localVoxel = auxiliaryPos - region.base + volume.bounds().min()
```

对于每个变更，它会：

1. 从已加载的区块（非加载式）读取实时状态，
2. 将其与体积/边表状态进行比较（`shouldMirrorState`），
3. 更新 `MutableVoxelVolume` 或 `RestoredStructureVolume`（实心性、质量、材质和
   状态）以及 `StructureBlockStates` 边表，
4. 当方块实体出现或消失时，移除/更新方块实体持久化数据，
5. 每个 tick 返回一次受影响的结构。

然后 `LevelPhysics` 会调用 `PhysicsStructure#reindex`，并为每个发生变化的结构
刷新一次方块实体 actor，并运行正常的 split/remove-if-massless 路径。编辑来源于
辅助副本，因此副本本身已经是正确的；原地重新索引避免了重新复制整个区域，也
避免了在每次活塞/门 tick 时分配新的区域基底。由放置/扩展路径产生的体积边界
变更仍然使用 `LevelPhysics#refreshStructure`，它会重新复制区域。

方块实体物品栏会在没有方块状态变化的情况下发生变化，因此 `mirrorBlockEntities()`
还会按有界计划将实时的 `BlockEntity` NBT 复制到 `StructureBlockEntityData`。

### 反馈循环防护

- 复制/清除写入使用抑制深度，
- 跳过未变化的状态，
- 镜像编辑绝不会直接写入辅助世界；refresh 阶段会在启用抑制的情况下重新复制体积，
- 结构边界之外的变更会被跳过并计数，而不是隐式地扩展体积。

## 声音、粒子与方块事件

辅助世界没有玩家，因此把音频/粒子留在那里意味着它们会被静默丢失。
`AuxiliaryServerLevel` 现在会通过拥有该结构的姿态和缩放映射每个发出的点：

- `playSeededSound` → 宿主世界中变换后的位置，
- 实体来源的声音 → 变换后的实体位置（玩家使用其宿主位置），
- `levelEvent` → 宿主世界中变换后的方块位置，
- `sendParticles` → 宿主世界中变换后的粒子位置。

在后台 tick 期间，位于所有结构区域之外的点会被丢弃；在交互期间，它会被原样
转发，因为某些原版方块会在玩家位置发出，而该位置已经在宿主空间中。方块事件在
虚空副本中执行；它们的声音/粒子通过相同路径投影，且变化后的方块状态会被镜像到
结构渲染器。

## 原版操作重定向（P0 架构方向）

`StructureOperationRedirector` 让服务器针对辅助虚空世界运行原版的方块破坏/使用/
放置语义，而不是重新实现它们。它是主路径，默认启用。

功能开关：

```json
{
  "useVoidLevelOperations": true
}
```

`CrythstConfig#useVoidLevelOperations` 默认为 `true`。启用后：

| 入口点 | 原版路径 |
| --- | --- |
| `useOn(player, hit, hand)` | `ServerPlayerGameMode.useItemOn(player, voidLevel, stack, hand, auxiliaryHit)` —— 菜单、`BlockState.useItemOn`、`useWithoutItem`、`ItemStack.useOn`、`BlockItem`/`BlockPlaceContext` 放置 |
| `useWithoutItem(player, hit)` | `BlockState.useWithoutItem(voidLevel, player, auxiliaryHit)` |
| `breakBlock(player, hit)` | `ServerPlayerGameMode.destroyBlock(auxiliaryPos)`，期间将真实游戏模式临时指向虚空世界，然后恢复 |
| `breakMapped(player, mapped)` | 相同的 `destroyBlock`，使用挖掘会话中已经校验过的映射 |

重定向器随后会调用 `LevelPhysics#flushAuxiliaryBlockStates()` 和
`projectAuxiliaryEntities()`。这会镜像方块/方块实体变更，重建碰撞体/渲染快照，
并将掉落物、经验球、TNT 以及其他生成实体投影回宿主世界。操作产生的声音/粒子
已经由 `AuxiliaryServerLevel` 投影。

### 长按挖掘状态机

`StructureMiningSessions` 为每个玩家维护一个会话：

1. 客户端发送 `START_MINE`。服务器重新射线检测，检查触及范围/遮挡，并将命中
   映射到辅助方块。创造模式会立即调用原版 `destroyBlock`，从不进入会话。
2. 生存模式会创建一个专用的 `ServerPlayerGameMode`，指向虚空世界，并调用原版
   `handleBlockBreakAction(START_DESTROY_BLOCK)`。
3. 每个服务器 tick，专用游戏模式都会推进原版进度（`BlockState#getDestroyProgress`、
   工具/附魔/效果规则），并发送裂纹/等级反馈。客户端 `TICK_MINE` 数据包仅是
   心跳；它们不携带进度值。连续四个 tick 缺少心跳则中止。
4. 当服务端进度达到 `1.0` 时，会话会调用原版
   `handleBlockBreakAction(STOP_DESTROY_BLOCK)`，因此 `destroyBlock` 会提供掉落物、
   经验、统计以及游戏管理员/工具规则。如果进度公式相差一个 tick，重定向器的
   `destroyBlock` 会完成相同的目标（仍然每个 tick 恰好一次）。
5. `STOP_MINE`、目标/工具变化、离开触及范围、更近的真实方块、模式变化或辅助
   区块卸载都会移除会话。本地客户端的裂纹叠加层仅用于视觉显示。

### 回退策略

`StructureOperationRedirector.shouldFallback(status)` 是路由规则：

- `DISABLED` 和 `NOT_HANDLED`（例如辅助区块未加载）使用传统的自定义破坏/使用/
  编辑路径。
- `OUT_OF_BOUNDS` 方块放置使用传统的扩展放置路径。
- `HANDLED` 和 `FAILED` 会消费点击，并且绝不运行自定义路径，因此编辑不会重复
  应用。

世界射线检测仍然是权威边界；重定向器从不信任客户端坐标。自定义的
`breakBlock`/`placeBlock`/`interactBlock` 实现仅在这些回退、实体物品放置（生成蛋
和物品展示框需要表面定位）以及 `/crythstinteraction` 诊断中仍然可用。

## 方块掉落与工具规则

玩家挖掘进度和权威破坏路径位于 `StructureInteraction` / 挖掘代理中。此更改
**不会**复制该路径。当前的交互代码会发出原版破坏反馈、reindex、refresh 并通知
`BlockChangeListener`；掉落物/经验仍由该层或其监听器负责。由虚空引起的编辑
（活塞、流体、火）仅作为方块状态变更进行镜像；它们不会为原版会移动或破坏而
不产生掉落物的方块伪造战利品。

## 诊断

- `LevelPhysics#lastVoidTick()`：每 tick 的方块/流体/事件/随机计数、镜像/跳过
  的方块、邻居更新和被丢弃的工作。
- `LevelPhysics#voidTickStatus()`：单行累计摘要。
- `/crythst status`：打印最新的 `voidTicks`、`voidRandomTicks`、`voidEvents`、
  `voidMirrored` 和 `voidDropped` 计数器。
- `EmptyPhysicsLevel#totalBlockTicks()`、`totalFluidTicks()`、`totalBlockEvents()`、
  `totalRandomTicks()`、`totalMirroredBlocks()`、`totalSkippedBlocks()`、
  `totalNeighborUpdates()`、`totalDroppedWork()`。
- `EmptyPhysicsLevel#blockEntityDiagnostics()`：实时方块实体、已注册和待处理的
  ticker、已加载的活动区块、随机 tick 的 section、区块激活/重新初始化以及排队
  事件。`totalBlockEntityFallbackTicks()` 涵盖直接回退过程。

## 限制

- 当虚空逻辑扩散到复制边界之外（例如火越过边缘，或流体进入相邻空气单元）时，
  体积不会增长。这些变更会被计为跳过。是否增长被有意设计为交互层的决策。
- `BlockVoxelVolume` 是宿主方块网格上的只读视图；虚空逻辑无法修改它。其边表会
  被更新，但碰撞/状态重新索引仅适用于可变/已恢复体积。
- 实体 AI 不会在虚空世界中 tick。实体在方块 tick 之后被投影到宿主世界，然后
  使用正常的宿主实体 tick。
- 超出每 tick 预算的邻居更新会被丢弃。这可以防止红石循环卡住服务器，代价是
  在病态结构中逻辑不完整。

## 已实现的 tick 路径细节

有关复制的非实心逻辑方块、区块提升/tick 容器注册、实体弹出以及附加装饰/座位
所修复的具体根本原因，请参见 [void-level-ticking.md](void-level-ticking.md)。
