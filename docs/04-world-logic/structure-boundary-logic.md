# 结构边界逻辑

状态：已实现（P3 第一个切片）。本文档描述宿主 Minecraft 世界与存在于 Crythst 物理结构内部的方块之间的显式跨边界图。它是 [`world-logic-parity.md`](world-logic-parity.md) 的配套文档，后者列出了范围更广的一致性审计。

图例：**已完成** = 已实现并有测试；**部分完成** = 已实现但有记录在案的近似；**未完成** = 仍然缺失。

---

## 1. 为什么需要单独的桥接层

物理结构是一个世界空间刚体，外加一个拥有其方块逻辑的辅助虚空 `ServerLevel`（`EmptyPhysicsLevel`）。该辅助副本是一个用于 tick 的真实 level，但它不是宿主 level：

- 宿主的邻居更新永远不会到达结构体素；
- 宿主拉杆对结构内的红石线不可见；
- 结构内的拉杆没有可供供电的宿主方块；
- 漏斗看不到另一侧的容器；
- 宿主流体不会流入结构体积。

桥接层刻意设计成一个**小型的显式图**，而不是完整的第二层 level 外观。它位于 `io.mikaple.crythst.integration.minecraft.boundary`，由 `LevelPhysics#boundary()` 持有。

坐标映射始终基于结构本地：

```
host block centre  <->  structure voxel  <->  EmptyPhysicsLevel.RegionView
```

辅助坐标永远不会出现在公开 API 中。唯一的公开句柄是 `PhysicsStructure`、结构本地的 `BlockPos`，以及 `EmptyPhysicsLevel.RegionView`（它已经为 P2 的 level 视图而存在）。

---

## 2. 坐标与面映射

`BoundaryFaceMapping` 通过实时姿态在结构的本地体素网格与宿主世界之间进行映射：

- `localDirection(structure, worldDirection)` 将世界方向旋转到结构空间，并选出占主导的局部轴。
- `worldDirection(structure, localDirection)` 是其逆运算。
- `hostBlock(structure, x, y, z)` 返回包含该体素中心的宿主方块。
- `hostBlockOutside(structure, face)` 返回相邻的宿主方块。
- `touchingDistance(blockScale)` / `searchRadius(blockScale)` 用于处理 `blockScale` 不等于 1 的结构。

`StructureBoundaryIndex` 缓存某个体积的外部壳层：即所有邻居位于体素边界之外的面。内部空腔面不是边界面，因为宿主世界无法接触到它们。该壳层只取决于体积边界和 `contentRevision`，而与移动中的姿态无关，因此滑动或翻滚的结构不会每个 tick 都重建它。

**局限（部分完成）：** 对于任意旋转，45 度的面仍然必须从六个宿主方向中选择一个。轴对齐的结构是精确的。当 `blockScale != 1` 时，一个宿主方块可能接触多个结构体素；桥接层在投递邻居更新时会通知所有这些体素，而在读取信号时使用最近的体素。

---

## 3. 宿主 -> 结构红石

`ServerLevelBoundaryMixin` 在 `ServerLevel.updateNeighborsAt(...)` 和 `updateNeighborsAtExceptFromFacing(...)` 的返回处注入。当发生变化的宿主方块靠近某个结构时，桥接层会：

1. 找出该宿主方块在物理上接触到的每一个结构体素；
2. 通过 `RegionView` 将结构体素映射到其辅助位置；
3. 对每个体素每个 tick 调用一次 `AuxiliaryServerLevel.neighborChanged(auxPos, changedBlock, null)`。

辅助 level 的 `getSignal` / `getDirectSignal` 覆写会为区域外侧位置的读取作出应答，方式是：

1. 将区域外的辅助位置映射到宿主方块；
2. 将局部查询方向旋转到宿主世界；
3. 返回 `hostLevel.getSignal(hostBlock, worldDirection)`（或直接信号变体）。

正是这一点让结构内的红石线、火把、中继器、侦测器和比较器能够像相邻一样读取宿主世界的拉杆、按钮、火把、红石块和中继器。

覆盖：宿主拉杆、按钮、火把、中继器、侦测器、红石块以及任何自定义的 `BlockState#getSignal`/`getDirectSignal` 均为**已完成**。

---

## 4. 结构 -> 宿主红石

`AuxiliaryServerLevel.updateNeighborsAt(...)` 在虚空副本通知完自身的邻居之后，将发生变化的结构体素转发给桥接层。桥接层遍历该体素的外部面，将每个面映射到相邻的宿主方块，并调用 `hostLevel.neighborChanged(hostBlock, structureBlock, null)`。

另外，`SignalGetterBoundaryMixin` 注入到 `SignalGetter` 默认的 `getSignal` / `getDirectSignal` 中。如果被查询的宿主位置是空气且属于某个结构体素，则信号会根据辅助 level 中实时的结构方块状态求值。这里刻意**不**覆写 `Level#getBlockState`：宿主的碰撞、AI、寻路和流体查询必须继续看到宿主世界的空气，否则结构碰撞会被计算两次。

覆盖：结构内的拉杆、按钮、中继器、侦测器、红石块，以及任何 `getSignal` 仅依赖自身状态的方块状态，均为**已完成**。

**局限（部分完成）：** 如果结构内的信号源会回调自己所在的 level 来获取邻居状态，那么它看到的是辅助副本，而不是宿主 level。桥接层会应答边界相邻的读取，但若某个自定义模组方块在构造时缓存了宿主 `BlockPos`/`Level` 引用，则需要真正的结构 level 外观（仍是一致性缺口）。

---

## 5. 结构 -> 结构

两个相互接触的结构拥有各自独立的辅助区域；它们的宿主方块位置相邻。有两种机制弥补这一间隔：

- 信号读取：`auxiliarySignal` 将区域外的位置映射到宿主方块并调用 `hostLevel.getSignal`，其 mixin 会解析出相邻的结构体素。`BoundaryUpdateGuard.beginSignal` 会限制递归的 A -> B -> A 链。
- 邻居投递：当某个结构体素发生变化时，`onAuxNeighborUpdate` 还会调用 `findStructureVoxel(hostBlock)`，并将 `neighborChanged` 直接投递到另一个物理体相接触的体素。

覆盖：能量/邻居交换为**已完成**。对于极小的 `blockScale`，一个宿主方块可能重叠两个以上的结构体素，此时为**部分完成**；信号采用最近体素规则。

---

## 6. 漏斗与容器

桥接层使用两条互补的路径，因此物品堆、数据组件和容器 NBT 永远不会从快照重新创建。

### 结构漏斗 -> 宿主容器

`AuxiliaryServerLevel` 会为其区域外侧的位置覆写 `getBlockState`、`getBlockEntity` 和 `getFluidState`。因此原版 `HopperBlockEntity#getContainerAt` 能看到真实的宿主箱子/木桶/熔炉/漏斗方块及其实时的 `Container`。原版漏斗的抽取、插入、槽位限制、物品组件以及 8 tick 冷却都保持不变地运行。漏斗自身的 NBT 由现有的方块实体镜像过程镜像回结构。

### 宿主漏斗 -> 结构容器

桥接层会扫描每个结构周围已加载的宿主区块中的 `HopperBlockEntity` 位置（按 20 tick / 每个内容修订缓存），并运行 `HopperTransfer`，每次只处理一个物品。它复用了公开的 `HopperBlockEntity.addItem` 例程，并通过 `HopperBoundaryAccessor` mixin 复用原版的冷却。宿主漏斗和结构容器都是实时对象；每次操作只移动一个物品，插入失败时会恢复原始物品堆。

覆盖：单个箱子、木桶、熔炉、漏斗、发射器、投掷器以及任何位于直面方向上的 `Container` 方块实体均为**已完成**。

**局限（部分完成）：**
- 跨越边界的双箱子不会被拼接；原版 `ChestBlock#getContainer` 在辅助 level 中运行，只能看到结构一侧；
- 围绕 level 构建包装器的 `WorldlyContainerHolder` 方块（例如堆肥桶）可能需要完整的结构 level 外观；
- 由结构漏斗掉落的物品实体会由现有的实体投影过程处理，而不是由本桥接层处理。

---

## 7. 边界处的流体

`StructureBoundaryBridge.tickFluidBoundary` 在每个 tick 的预算限制下，以轮询方式扫描缓存的外部壳层。`FluidBoundaryPolicy` 是一张纯决策表：

| 内部 | 宿主 | 桥接层持有的宿主流体 | 操作 |
|---|---|---|---|
| 流体 | 空气/可替换 | 否 | `FLUID_TO_HOST` |
| 空气/可替换 | 流体 | 否 | `FLUID_TO_STRUCTURE` |
| 流体 | 流体 | 是 | 无（已镜像） |
| 空气 | 流体 | 是 | `REMOVE_HOST_FLUID` |
| 固体 | 任意 | 任意 | 无 |

- 结构流体 -> 宿主：放置一个带更新标志的旧版流体方块，调度宿主流体 tick，并记录该位置为桥接层持有；
- 宿主流体 -> 结构：在辅助 level 中设置匹配的结构边界单元（它会镜像到体积/侧表中），并调度其流体 tick；
- 移除：当结构不再提供该流体时，只会移除仍然是桥接层所持有的那个精确流体方块的宿主方块。

两个方向都有上限（`MAX_FLUID_TO_HOST_PER_TICK`、`MAX_FLUID_TO_STRUCTURE_PER_TICK`、`MAX_FLUID_FACE_SCANS_PER_TICK`），并且会抑制循环。桥接层持有的宿主流体还会按 TTL 清理。

覆盖：暴露面上的水/岩浆源和流动流体均为**已完成**。

**局限（部分完成）：**
- 流体压力/流动方向在每个 level 中分别计算；桥接层以面为粒度传输流体，而不是共享的流动图；
- 自然宿主流体镜像到空气结构单元时，会在某一侧排空前重复源（每 tick 有上限，但并非物理守恒）；
- 含水（waterlogging）和流体浸没的模组方块，只有当其 `BlockState#canBeReplaced` / `getFluidState` 与原版一致时才会被处理。

---

## 8. 游戏事件

宿主 -> 结构的事件由 `ServerLevelBoundaryMixin` 转发到 `StructureBoundaryBridge.onHostGameEvent`，处理范围是结构内部或其周围一个体素内的点。现有的 `StructureGameEvents` 桥接层继续转发辅助层 -> 宿主的事件；边界守卫会抑制回声返回副本。

覆盖：幽匿/振动监听器、音符盒以及任何通过 `Level#gameEvent` 派发的 `GameEvent` 均为**已完成**。

**局限（部分完成）：** 只有当事件上下文中的来源实体属于目标 level 时才会保留它；结构副本从不会向宿主监听器暴露虚空实体。

---

## 9. 预算、循环与诊断

所有桥接工作都仅在服务器线程上执行，且不会加载区块。区块通过 `getChunkNow` 读取；桥接层从不调用 `getChunk` 来强制加载。

每个 tick：

| 预算 | 默认值 |
|---|---|
| 宿主邻居查询 | 4096 |
| 辅助邻居查询 | 4096 |
| 宿主漏斗传输 | 256 |
| 流体面扫描 | 2048 |
| 流体 -> 宿主 | 128 |
| 流体 -> 结构 | 128 |
| 游戏事件 | 256 |
| 每次宿主更新的接触体素 | 64 |
| 宿主漏斗扫描区块 | 512 |

`BoundaryUpdateGuard` 防止反馈：

- 宿主 -> 结构的派发会抑制结构 -> 宿主的返回路径；
- 结构 -> 宿主的派发会记录来源结构 id；双物理体链可以继续传递到另一个物理体，但不会弹回发送方；
- 每 tick 的去重集合会合并针对同一宿主/辅助位置的重复通知；
- 信号求值最多嵌套 32 层读取，派发最多嵌套 24 个物理体。

`LevelPhysics#voidTickStatus()` 现在包含一个 `boundary(...)` 段，其中带有邻居转发、漏斗拉取/推送、流体传输/移除、游戏事件、被丢弃的工作、守卫丢弃、缓存的宿主漏斗以及失败的计数器。`/crythst voiddebug` 会打印该状态行。

---

## 10. 文件

主要代码：

- `integration/minecraft/boundary/StructureBoundaryBridge.java` - tick 阶段、宿主/结构派发、流体/漏斗/游戏事件过程、诊断。
- `integration/minecraft/boundary/StructureBoundaryIndex.java` - 缓存的外部壳层和实时状态查询。
- `integration/minecraft/boundary/BoundaryFace.java`、`BoundaryFaceMapping.java` - 坐标/面映射。
- `integration/minecraft/boundary/BoundarySignals.java` - 纯信号公式。
- `integration/minecraft/boundary/HopperTransfer.java` - 与原版一致的单物品传输。
- `integration/minecraft/boundary/FluidBoundaryPolicy.java` - 纯流体决策表。
- `integration/minecraft/boundary/BoundaryUpdateGuard.java`、`BoundaryWorkBudget.java` - 循环抑制和有界工作。
- `integration/minecraft/EmptyPhysicsLevel.java` - 辅助方块状态/方块实体/流体/信号的边界回退，以及外部 `RegionView` 点映射；tick 阶段保持不变。
- `integration/minecraft/LevelPhysics.java` - 持有桥接层，并在编辑镜像之后 tick 它。
- `mixin/boundary/SignalGetterBoundaryMixin.java`、`ServerLevelBoundaryMixin.java`、`HopperBoundaryAccessor.java` - 宿主钩子。

测试：

- `BoundaryFaceMappingTest` - 壳层面、宿主体素中心、旋转方向的往返、方块缩放搜索半径。
- `BoundarySignalTest` - 红石块/拉杆/火把的信号与直接信号。
- `HopperTransferTest` - 单物品拉取、物品堆合并、目标已满、物品不匹配。
- `FluidBoundaryPolicyTest` - 所有策略行以及桥接层持有的移除。
- `BoundaryUpdateGuardTest` - 嵌套、深度上限、返回路径抑制和预算。

---

## 11. 该领域仍然缺失的部分

- 一个真正的 `Level`/`BlockGetter` 外观，使结构方块对原版 AI、矿车/船以及任意模组可见。边界桥接层刻意不覆写宿主的 `getBlockState`。
- 爆炸对结构施加冲量并伤害宿主实体。这部分由单独的爆炸桥接层负责。
- 跨边界的双箱子拼接和完整的 `WorldlyContainerHolder` 支持。
- 一个共享的红石/流体图，并在移动的面与其占据的宿主方块之间具有确定性的顺序。当前桥接层在宿主方块解析层面是事件驱动的。
- 在保存/加载之间持久化桥接层持有的宿主流体归属。该映射是临时的，仅用于在当前会话内移除镜像。
