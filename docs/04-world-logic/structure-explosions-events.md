# 结构上的爆炸、游戏事件与玩家进度

状态：已实现爆炸、辅助层→宿主游戏事件以及自定义交互统计/进度回退的 P3 一致性切片。

本文档是 [`world-logic-parity.md`](world-logic-parity.md) 的补充。它描述用于连接辅助虚空层与真实宿主世界的各个钩子；它并不声称红石、漏斗、寻路或完整的结构 `Level` 外观已经存在。

---

## 1. 爆炸

### 模式与去重

`ServerExplosionMixin` 在 `ServerExplosion#explode` 结束时调用一次 `StructureExplosions.afterVanillaExplosion`。`EmptyPhysicsLevel.ofLevel(level)` 会选择恰好一种模式：

| 爆炸归属方 | 模式 | 桥接层的操作 |
|---|---|---|
| 宿主 `ServerLevel` | host | 执行结构本地的爆炸追踪，移除选中的体素，掉落战利品，施加冲量 |
| 辅助虚空层 | void | 使用原版已从副本中移除的方块，施加冲量，镜像分裂/移除，并对宿主实体造成伤害 |

这两种模式从不会同时移除结构体素。一个弱身份集合（`StructureExplosions.HANDLED`）还会拒绝重放的 `ServerExplosion` 对象。这就是宿主+虚空去重；位于同一世界位置的*宿主*方块与*结构*方块重叠时，仍然是两个独立的方块网格，并且有意地两者都会受到影响。

### 宿主模式

1. `ServerExplosion#interactWithBlocks` 仅在 `HEAD` 处注入，用于**为辅助爆炸**捕获原版的破坏列表。宿主爆炸不使用该列表。
2. 宿主模式会先快速排除扩展 AABB 无法包含爆炸中心的结构，然后将该中心转换到结构姿态的本地度量空间。
3. `ExplosionBlast` 复现原版的 16×16×16 壳层射线、0.3 方块的步长以及 `(resistance + 0.3) * 0.3` 的强度衰减。探测器通过除以 `blockScale` 再向下取整，将本地度量坐标映射到体素。
4. 抗爆值优先来自实时的辅助方块，其次来自结构状态侧表，对于无类型的固体单元则使用石头。调用 `ExplosionDamageCalculator#shouldBlockExplode` 时会传入宿主方块位置，因此自定义爆炸计算器和方块特定的拒绝规则都会被遵守。
5. 被选中的体素会在重新索引/分裂**之前**，于其世界中心获得一个径向的 `ExplosionImpulse`，因此线速度和角速度会传播到分裂出的组件。
6. 如果存在实时的辅助区域，则通过 `EmptyPhysicsLevel#removeBlocksForExplosion` 清除体素，并由常规的编辑冲刷过程镜像状态、移除过期的方块实体 NBT、重新索引、分裂并移除无质量的物理体。若没有实时区域，则直接修改可编辑体积并重新索引一次。
7. 战利品在宿主位置使用 `Block#getDrops` 和 `Block#wasExploded` 获取。`wasExploded` 会触发 TNT 连锁反应：结构中的 TNT 方块会生成一个已点燃的**宿主** TNT 实体。

只有 `DESTROY` 和 `DESTROY_WITH_DECAY` 交互会编辑结构体素。`KEEP`（不破坏方块）和 `TRIGGER_BLOCK`（仅红石/风弹式触发）不会移除体素。

### 虚空模式

原版已经针对被复制的方块运行过了。桥接层会：

- 在原版移除副本之前捕获破坏列表；
- 使用移除前的质量和世界中心，对所属结构施加近似的径向冲量；
- 立即冲刷编辑过程，使分裂/移除和宿主碰撞状态在下一个 tick 之前就绪；
- 通过 `ServerLevel#explode(..., ExplosionInteraction.NONE)` 在宿主世界重跑爆炸的实体部分，使宿主玩家/生物在变换后的中心受到伤害和击退。

`NONE` 映射到 `KEEP`，因此递归的宿主爆炸会被宿主结构过程有意忽略。

### TNT 与下落的方块

- 宿主 TNT/苦力怕/床的爆炸会通过宿主模式伤害结构。
- 在结构内部被摧毁的 TNT 方块会通过 `TntBlock#wasExploded` 生成一个已点燃的宿主 TNT；该宿主爆炸随后又会反馈到宿主模式中。
- 已点燃的 TNT、下落的沙子/沙砾以及虚空层中方块逻辑生成的其他实体会由现有的 `StructureEntityProjection` 过程投影到宿主。它们的引信/重力和爆炸随后会作为普通宿主实体运行，因此结构中的 TNT 已经能够影响宿主地形/实体。
- 从结构中弹出的下落方块**不会**再次成为结构体素。这仍然是一个有记录的世界逻辑局限。

### 不安全/延后的部分

- 非 `ServerExplosion` 的自定义 `Explosion` 实现不会被拦截。原版以及所有标准的 `Level#explode` 调用方都会构造 `ServerExplosion`。
- 宿主结构的追踪独立于宿主地形遮挡。即使爆炸与结构之间隔着一堵宿主墙，结构体素仍可能被选中；宿主方块本身仍然使用原版自己的射线行走。
- `DESTROY_WITH_DECAY` 的战利品使用与普通破坏相同的战利品表调用，而不是原版按物品堆进行的爆炸衰变掷骰。
- 重叠在同一宿主方块位置上的结构会被视为独立的世界；一次爆炸可能同时伤害两者。
- 体积为只读 `BlockVoxelVolume` 的结构无法通过直接回退进行编辑。当存在实时辅助区域时，副本仍会被清除并通过常规编辑过程镜像；否则结构物理体保持不变。
- 分裂组件保留了现有的 `ComponentVolume` 局限：方块状态和侧表编辑有效，但在未来的体积重写之前，碰撞体可能无法反映它们。这是已有的结构体积局限，并非爆炸特有。

---

## 2. 游戏事件

`EmptyPhysicsLevel.AuxiliaryServerLevel#gameEvent` 首先将事件派发给副本内部的监听器（结构中的幽匿传感器/红石继续工作），然后调用 `StructureGameEvents.forwardFromAuxiliary`。

- 位置映射使用 `EmptyPhysicsLevel#projectAuxiliaryPoint`：本地体素 → `blockScale` → 结构姿态。这与实体/声音投影使用相同的映射，因此方块放置/破坏、幽匿传感器/振动、音符盒以及结构 TNT 点燃事件都会落在可见的结构位置上。
- 每个已复制区域之外的事件会留在虚空 level 中；它们永远不会被丢到任意的宿主坐标。
- 一个线程局部的桥接深度会在宿主监听器于桥接层投递期间引发另一个辅助事件时抑制可重入转发。这就是反馈循环守卫。
- `GameEventDedup` 会在同一 tick 内丢弃相同的 `(事件 id、映射后的方块位置、来源实体 id)`（窗口可配置）。这可以防止某条原版路径发出两个等价事件时重复触发宿主的幽匿传感器或音符监听器。
- 属于辅助 level 的来源实体不会传递给宿主监听器；受影响的方块状态和事件身份会被保留。

现有的声音/粒子/level 事件投影仍然只作用于交互范围（`beginAuxiliaryAudioProjection`）。游戏事件会为所有辅助方块逻辑转发，而不仅仅是玩家交互。

---

## 3. 统计与进度

`StructurePlayerProgress` 是旧式自定义体积编辑回退的唯一辅助工具。被重定向的交互已经运行原版 `ServerPlayerGameMode`/`BlockItem`/`ItemStack` 路径，因此会保留原版的统计和触发器。

| 路径 | 行为 |
|---|---|
| 重定向的破坏/使用/放置 | 原版统计与进度触发器 |
| 自定义破坏 | `Stats.BLOCK_MINED`、掉落物/工具耐久/饥饿消耗 |
| 自定义放置 | `Stats.ITEM_USED` + 在宿主位置触发 `CriteriaTriggers.PLACED_BLOCK` |
| 自定义方块使用 | 在宿主位置触发 `ITEM_USED_ON_BLOCK` 或 `DEFAULT_BLOCK_USE` |
| 重定向的使用辅助方法（`performUse`） | 与原版 `ServerPlayerGameMode#useItemOn` 相同的 `ITEM_USED_ON_BLOCK`/`DEFAULT_BLOCK_USE` 触发器 |

原版 `ServerPlayerGameMode` 不会单独授予方块破坏统计；它来自 `Block#playerDestroy`。自定义回退会镜像该调用点，而不是发明第二个触发器。原版没有可触发的方块破坏进度触发器，因此破坏方面的一致性就是统计加上战利品/工具规则。

---

## 4. 测试

纯测试，不启动 `runClient`/世界引导：

- `ExplosionBlastTest` — 射线选择、抗爆吸收、唯一单元、方块特定的否决以及非正半径。
- `ExplosionImpulseTest` — 径向方向、中心回退、质量/强度缩放以及距离衰减。
- `GameEventBridgeTest` — 姿态/缩放/锚点事件映射、打包的方块键、重复窗口、键区分以及有界去重存储。

---

## 5. 钩子清单

| 钩子 | 用途 |
|---|---|
| `mixin/explosion/ServerExplosionMixin` | 捕获辅助破坏列表；在 `explode` 之后运行宿主/虚空桥接层 |
| `mixin/explosion/ServerExplosionAccessor` | 读取来源特定的爆炸伤害计算器 |
| `EmptyPhysicsLevel.AuxiliaryServerLevel#gameEvent` 覆写 | 本地派发，然后转发到宿主 |
| `EmptyPhysicsLevel#removeBlocksForExplosion` | 在实时副本中清除被爆炸选中的体素 |
| `EmptyPhysicsLevel#regionViewAt` | 将辅助位置映射回区域本地体素 |
| `integration.minecraft.gameevent.*` | 纯爆炸/冲量/事件/去重/进度辅助工具 |
