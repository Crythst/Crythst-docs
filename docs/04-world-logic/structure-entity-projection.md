# 辅助层实体投影

本文档说明为什么发射器、投掷器以及其他方块逻辑在物理结构上会显得失效，以及它们生成的实体是如何被移回宿主世界的。

实现位置：

- `io.mikaple.crythst.integration.minecraft.entity.projection.StructureEntityProjection`
  （纯映射、投影 API、诊断），
- `EmptyPhysicsLevel`（区域/区块视图和非加载式实体枚举），
- `LevelPhysics`（tick 后的投影过程以及重试/清理策略）。

## 根本原因

物理结构的方块逻辑在一个辅助虚空 `ServerLevel`（`EmptyPhysicsLevel`）中运行。交互和红石派发使用该 level 中被复制的方块实体，因此发射器或投掷器在那里表现正常——但 `ServerLevel.addFreshEntity` 会把生成的物品、TNT、箭、矿车、船、盔甲架等放入**虚空 level**。虚空 level 没有玩家，也永远不会被渲染，因此从宿主世界看，该方块“无法使用”：什么都不会出现，或者物品在区域刷新或清除时消失。

Crythst 结构不是第二个方块网格；虚空 level 只是一个用于 tick 的实现细节。因此，生成的实体必须被投影到宿主 level，就像方块本身绘制在 `structure.pose() * voxel * blockScale` 处一样。

## 坐标映射

每个结构会被复制到一个预留区域中。该区域存储：

```text
auxiliaryPos = regionBase + (voxel - volume.bounds().min())
```

投影使用其逆运算：

```text
localVoxel = voidPosition - region.localOrigin
           = voidPosition - (regionBase - volume.bounds().min())

worldPosition = structure.pose() * (localVoxel * blockScale)
worldDirection = structure.pose().rotation * voidDirection
worldRotation  = project rotation of the transformed look vector
```

`RegionView.localOriginX/Y/Z` 已经包含了体积最小值。这一点在分裂（`StructureSplitter`）之后很重要：分裂出的物理体可能具有非零的体积最小值，忽略它会使被投影的实体偏移分裂量。

速度只做旋转，不做缩放：Minecraft 的速度单位是米每 tick，而要求是让结构姿态旋转它们。然而位置会按 `blockScale` 缩放。

对于旋转，实体的 yaw/pitch 会被转换为观察向量，经结构旋转变换后，再转换回 yaw/pitch。完整的 3D 结构旋转会被投影到最接近的可表示 yaw/pitch 组合上。

## 在 tick 中的位置

`LevelPhysics.tick()` 和 `LevelPhysics.step(count)` 会先 tick 辅助 level（原版 `tickChunk` + `tickBlockEntities`），然后调用投影过程。顺序是：

1. 物理步进并发布渲染姿态，
2. 辅助区块/方块实体 tick（发射器开火），
3. 将活跃区域中的每个实体投影到宿主 level。

投影也会在区域被移除或刷新之前运行，因此上一个 tick 生成的实体不会随方块一起丢失。

## 扫描边界

投影过程从不加载区块：

- `EmptyPhysicsLevel.collectRegionEntities` 以该区域的活跃区块集合作为过滤器（`RegionView` 为测试暴露相同的边界）。
- 它遍历 `ServerLevel.getAllEntities()`，而后者只能看到已加载的实体 section。
- 不活跃/空的辅助区块永远不会被查询。

## 实体类别

除下面明确列出的跳过类别外，所有实体都会被投影。原版的跨维度传输会序列化并恢复完整的 NBT，因此各类型特有的数据得以保留：

| 类别 | 行为 |
| --- | --- |
| `ItemEntity` | 被投影；物品堆、数量、存在时间和拾取延迟均保留 |
| `PrimedTnt` | 被投影；引信和所有者均保留 |
| `AbstractArrow` / 投掷物（雪球、鸡蛋、药水、附魔之瓶） | 被投影；所有者、伤害和存活时间均保留 |
| 矿车、船、箱子/漏斗/熔炉矿车 | 被投影；类型和内容物均保留 |
| 盔甲架、生物、下落的方块、烟花 | 被投影；NBT 保留 |
| 乘客 | 不单独投影；由根载具一并转移 |
| 玩家 | 永不投影（虚空 level 中没有任何玩家） |
| 附着于方块的实体（物品展示框、画、拴绳结） | 留在虚空 level 中并上报；它们所依附的支撑方块在宿主世界中并不存在 |
| 带有 `crythst.plot_only` 标签的实体 | 留在虚空 level 中并上报 |

`crythst.plot_only` 记分板标签是用于仅绘图或调试实体的公开退出机制。它会作为普通实体 NBT 保存。

## 重复与失败处理

- 如果宿主 level 中已存在相同 UUID，则丢弃虚空副本，而不是添加重复项。
- 投影失败时实体会留在辅助 level 中，并在 20 tick 后重试。首次失败在每个物理世界中只记录一次。
- 当某个结构区域被移除时，仍停留在其区块中的实体会被丢弃，这样无存档的辅助 level 就不会累积孤立实体。
- 最近一次投影过程和累计数量由
  `LevelPhysics.lastEntityProjection()`、`projectedEntityCount()`、
  `subLevelEntityCount()` 和 `entityProjectionStatus()` 暴露。`/crythst status`
  会打印 `projectedEntities` 和 `voidEntities`。

## 公开 API

```java
StructureEntityProjection.RegionAnchor anchor =
        StructureEntityProjection.RegionAnchor.ofRegion(baseX, baseY, baseZ, volume.bounds());

Vec3 world = StructureEntityProjection.projectPosition(pose, blockScale, anchor, voidPos);
Vec3 motion = StructureEntityProjection.projectDirection(pose, voidMotion);
Vec2 rotation = StructureEntityProjection.projectRotation(pose, yaw, pitch);

StructureEntityProjection.Result result =
        StructureEntityProjection.project(hostLevel, structure, anchor, entity);
```

`project(...)` 是 tick 过程使用的单实体入口。`projectAll(...)` 投影一个可迭代集合，并返回带有各结果计数的 `Batch`。

## 局限

- 附着于方块的实体刻意不被投影。结构的方块在宿主世界中是虚拟的，因此原版的支撑检查会立即弹掉物品展示框或画。未来的结构附着层可能使这些实体变得可投影。
- 速度会被旋转，但不会乘以 `blockScale`；这遵循 Minecraft 的米每 tick 约定和有文档记录的仅姿态映射。
- 投影过程不会强制加载目标区块。如果宿主区块未加载，由原版的添加路径决定如何排队该实体；投影过程本身从不扫描或加载区块。
- 如果某个方块在辅助区块中生成实体，而该区块不属于任何活跃区域（例如远在已复制方块边界之外），这些实体会落在扫描边界之外，不会被投影。
