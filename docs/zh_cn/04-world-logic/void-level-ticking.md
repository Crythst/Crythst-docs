# 虚空世界 tick 与实体策略

本文档记录了 P0 世界逻辑工作之后，辅助 `EmptyPhysicsLevel` 的端到端 tick 路径。

## 导致复制逻辑失效的根本原因

1. **只复制了碰撞方块。** `VoxelVolume#isSolid` 是碰撞查询，而不是“是否为方块”
   查询。红石线、火把、拉杆、按钮、绊线以及流体没有碰撞形状，因此旧的复制循环
   会跳过它们。`EmptyPhysicsLevel` 现在会复制每个非空气方块状态（仅对没有状态
   的实心单元回退到石头）。
2. **副本从未被唤醒。** 标志 `2`（`UPDATE_CLIENTS`）会有意跳过邻居更新。在区域
   不完整时这是正确的，但副本被永久留在了惰性状态。当所有方块都存在后，世界现在
   会调用 `BlockState#onPlace`、`Level#updateNeighborsAt`，并为每个复制的位置
   调度流体 tick。因此，中继器、侦测器、火把、红石和水/岩浆会以与实际放置相同的
   待处理工作开始。
3. **活动区块未被提升为方块 tick 状态。** 只添加 `PLAYER_SIMULATION` ticket 会
   更新 `shouldTickBlocksAt` 使用的模拟追踪器，但不会加载/提升区块 holder。世界
   现在会在 `ChunkLevel.byStatus(FullChunkStatus.BLOCK_TICKING)` 同时添加
   `PLAYER_SIMULATION` 和 `PLAYER_LOADING` ticket，运行原版区块生命周期
   （`ServerChunkCache#tick(..., false)`），解包/注册 tick 容器并注册方块实体
   ticker。实体 section 管理器通过 `ServerLevelEntityManagerAccessor` 为活动区块
   进行预热（仅加载，不 tick 实体），因为 `LevelChunk.isTicking` 也需要已加载的
   实体 section。没有这一点，计划 tick 就没有容器，方块实体也永远不会进入
   `tickBlockEntities`。
4. **持久化丢弃了非实心状态。** `SavedStructureVolume` 以前只为实心单元存储状态，
   因此恢复后的红石/流体结构会变回石头/空气。现在会捕获并恢复非实心状态。
5. **`LevelTicks#tick` 将到期 tick 留在了队列中。** 即使设置了
   `inBlockTickingRange=true`、`BLOCK_TICKING` 状态并注册了容器，辅助世界的
   `LevelTicks` 过程也没有排空计划工作。`EmptyPhysicsLevel` 现在直接排空每个
   活动区块的 `LevelChunkTicks` 容器，并受每 tick 预算限制。来自**所有**活动
   区块的到期 tick 会先被收集，然后按原版 tick 内顺序（先优先级，后 sub-tick）
   运行，而不是按 HashMap/区块顺序。因此，由当前正在运行的 tick 新调度的 tick
   会留到下一个游戏 tick，完全与原版的 `collect -> run -> cleanup` 一样。tick
   容器在 `wakeCopiedRegion` **之前**注册，因为 `LevelTicks#schedule` 会丢弃对
   容器尚未注册的区块的请求。当区域被移除时，容器会被注销，因此过期的 tick
   不会累积。
6. **方块实体注册仅以区块位置为键。** 一个卸载后又在相同键下被替换的区块会
   保留其“已初始化”标记，因此新 `LevelChunk` 的 tick 容器从未被注册。现在注册
   会比较实时的区块对象，并重新解包/重新注册替换后的区块。
7. **原版 `tickBlockEntities` 有两个额外的门槛。** 当区块不是 `BLOCK_TICKING`
   或其实体 section 未加载时，已注册的 ticker 会被跳过；而当两者都为真时，未
   注册的 ticker 仍会被跳过。在辅助世界中，实体 section 是手动提升的，恢复或
   新创建的方块实体可能会错过一次 tick（尤其是由方块事件创建的移动活塞，或从
   NBT 恢复的熔炉/漏斗）。虚空 tick 现在会对活动区块运行一个有界回退，**仅**对
   原版会跳过的条目直接调用状态 ticker，因此不会有任何东西被重复 tick。参见下文
   的 `blockEntityFallbackTicks` 以及 `loadedChunks`/`beTickers` 诊断。
8. **Refresh 丢弃了已捕获的 tick。** `LevelPhysics#refreshStructure` 在
   `EmptyPhysicsLevel#addStructure` 之前移除旧区域，因此后者“从现有区域捕获”的
   路径从未运行。现在 refresh 路径会在移除区域*之前*捕获计划 tick，并将它们传递
   给副本。区域移除还会清除该区域的待处理 tick，因此非活动区块不再保存过期的
   中继器/侦测器工作，从而避免在区块被复用时意外触发。
9. **Sub-tick 顺序被跨世界重放。** 实时 `ScheduledTick` 的 sub-tick 顺序仅在单个
   `Level` 实例内有意义。辅助世界计数器在重载时会从零重新开始，因此重放保存的
   较高顺序会让恢复后的中继器在同一游戏 tick 中*晚于*之后调度的工作运行。现在
   捕获会记录一个确定的优先级/顺序序列，恢复时分配新的单调顺序，模仿原版
   `SavedTick#unpack`（它也会给恢复的 tick 分配新顺序）。解包后的待处理 tick 会
   被纳入捕获，并在丢弃时清除。
10. **应用捕获的 tick 会删除新工作。** 以前恢复会在重新插入快照之前清除区域内的
    每个 tick，从而丢弃在复制区域时种下的流体/onPlace tick。现在恢复仅替换快照
    中存在的精确位置/类型；无关的新 tick 会保留。整个虚空 tick 也被限制为每个
    游戏时间只运行一次，因此手动 `/crythst step` 加上正常的 tick 结束回调不会
    重复 tick 计划/随机/方块实体工作。
11. **分裂丢弃了逻辑单元及其 tick。** 分裂归属仅覆盖碰撞体素。中继器、侦测器、
    火把、红石线和流体没有碰撞单元，因此在分裂期间它们的待处理 tick 会被丢弃
    （并且新组件会复制石头而不是真实状态）。分裂体积现在通过
    `StatefulVoxelVolume` 携带所有归属状态，将每个非实心状态/tick 分配给最近的
    组件，并为恢复保留原始的延迟、优先级和顺序标签。

## Tick 阶段

`EmptyPhysicsLevel#tick` 按顺序运行：

1. 活动区块的区块生命周期/提升；
2. 实体弹出（在任何实体逻辑之前）；
3. 计划方块 tick：从每个活动区块收集到期 tick，先按 `TickPriority` 再按
   `subTickOrder` 排序，然后才运行（预算 4096）。在此阶段新调度的 tick 等待下
   一个游戏 tick；
4. 计划流体 tick：相同的收集/排序/运行批次（预算 4096）；
5. 每个活动 section 的随机方块/流体 tick（配置的速度）；整个方块逻辑过程每个
   游戏时间最多运行一次；
6. 排队的方块事件（预算 4096，队列上限 8192）；
7. 原版 `tickBlockEntities()`，然后对因区块/实体 section 不可 tick 或 ticker
   未注册而被原版跳过的条目进行直接 ticker 回退；
8. 对由发射器/事件生成的实体进行第二次实体弹出；
9. 附加宿主镜像更新；
10. 方块实体 NBT 镜像和已变更状态镜像。

全局世界边界、天气、世界时钟/时间、袭击、自然生成和实体 AI 不会被 tick。区块
生命周期工作仅限于 ticket/future；使用 `ServerChunkCache#tick(..., false)`，因此
`tickChunks`/生成不会运行。

## Sub-tick 与游戏时间语义

辅助世界通过 `DerivedLevelData` 包装器读取游戏时间，该包装器将 `getGameTime()`
委托给宿主 `ServerLevel` 本身。因此它会与宿主时钟一比一推进（包括模组维度或
独立的宿主时钟），并且在服务器冻结时不会推进。在 `now + delay` 调度的 tick 会在
第一个满足 `gameTime >= now + delay` 的过程处理，与原版先递增再 tick 的顺序
一致。

`ScheduledTick.subTickOrder` **不是**持久的全局时钟。它只对一个 `Level` 实例内
的 tick 排序。因此：

- 捕获按优先级/顺序排序，但恢复会分配新的单调顺序；
- split/refresh 通过该排序列表保持原始相对序列；
- 延迟相对于捕获游戏时间存储，从不是绝对触发 tick，因此保存/加载往返不会让
  工作老化或复活；
- 每个游戏时间运行一次方块逻辑过程，由当前批次调度的 tick 会推迟到下一个游戏
  时间。

## 实体策略

- 活动区域中的每个非玩家实体都会被弹出。普通实体（物品、TNT、箭、矿车等）使用
  `StructureEntityProjection`，并应用结构姿态/速度/旋转。成功后移除虚空副本；
  失败会在 20 tick 冷却后重试并计数。
- 装饰物（`BlockAttachedEntity`/`HangingEntity`：物品展示框、荧光展示框、画、
  拴绳结）和可骑乘坐位**不会**作为普通实体弹出。它们由
  `StructureAttachedEntities` 领养为真实的宿主实体（因此它们的完整原版模型可以
  渲染），并带有结构局部锚点。
- 附加的宿主镜像会获得 `noPhysics`、无重力和无敌。`EntityStructureCollision` 已
  忽略 `noPhysics` 实体；骑乘者是乘客，因此两者都不会被弹出或被骑乘管理器重复
  携带。
- 可骑乘镜像保留原版骑乘。每个 tick，镜像会被移动到
  `structure.pose() * localAnchor`；骑乘者会被移动到它们各自存储的结构局部锚点，
  这会按完整结构旋转来旋转它们的偏移，同时保留骑乘者自身的偏航/俯仰。
- 分裂时，附加物会被重新分配给其实心体素或碰撞体最靠近锚点的组件。结构移除时，
  它会作为普通宿主实体就地释放；如果其宿主实体已被销毁，则附加物会被丢弃，原版
  会让任何骑乘者下马。

## 集成 API

`LevelPhysics#attachedEntities()` 返回每世界注册表。放置处理器（由交互代理拥有）
应在生成真实宿主物品展示框/座位之后调用：

```java
physics.attachedEntities().attachAtCurrentPosition(entity, structure,
        StructureAttachedEntities.Kind.DECORATION); // or Kind.RIDEABLE
```

显式形式包括 `attachDecoration`、`attachRideable` 以及带 `Vector3dc` 结构局部
锚点（米）加局部偏航的 `attach`。自定义座位物品可以通过 `registerRideableType`/
`registerRideableClassName` 注册其类型/类；包含 `seat` 的 id/类名会被自动识别。

## 诊断

- `/crythst voiddebug` 打印世界状态、区域、活动区块、待处理和累计的计划方块/
  流体 tick、随机 tick、事件、邻居、镜像/跳过的方块、被丢弃的工作、实体弹出以及
  附加失败。
- 专用的 tick 调度行会打印 `gameTime`、最后实际处理的游戏时间、tick/计划过程
  计数，以及每个区域的待处理 `block/fluid` 计数。主 tick 行会添加下一个到期
  触发器、它距现在的延迟、优先级和 sub-tick。
- 同一行现在包含方块实体计数器：实时方块实体、活动区块内以及世界级列表中的已
  注册 ticker、待处理 ticker、已加载/总活动区块、随机 tick 的 section、区块激活/
  重新初始化、排队事件以及回退方块实体 tick。具有随机 tick 作物的结构应显示
  `randomSections > 0`；仅红石结构正确地显示为零。
- `/crythst timing` 追加相同的虚空状态。
- `/crythst status` 包含弹出和附加计数。
- `EmptyPhysicsLevel#status()` 是单行累计摘要。
- 设置 `-Dcrythst.void.logTicks=true` 可每 100 个服务器 tick 记录一次相同状态。
  默认关闭。

## 测试覆盖与限制

单元测试覆盖纯逻辑部分：tick 预算/结果、按优先级/sub-tick 的全局到期 tick 排序、
捕获 tick 的标签排序、区域坐标映射、复制状态选择、镜像决策、区块对象重新注册、
相对延迟/顺序的持久化，以及包含非实心逻辑单元的分裂 tick 归属。实时路径（区块
ticket、实体 section 加载、原版 ticker 注册以及实际的红石/漏斗/移动活塞行为）
需要游戏内或专用服务器测试框架；它们不被 JUnit 套件覆盖。使用
`/crythst voiddebug` 和上述计数器来区分“未注册 ticker”、“ticker 已注册但区块/
实体 section 不可 tick”以及“ticker 已运行但没有到期工作”。仅红石结构合法地
报告 `randomTicks=0` 和 `randomSections=0`。
