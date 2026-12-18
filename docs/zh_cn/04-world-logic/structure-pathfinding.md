# 结构感知的生物 AI 与寻路

状态：已实现，通过 `PathNavigationRegion` 桥接层支持原版地面导航。完整的 `Level` 外观 AI 和模组导航器仍不在范围内。

Crythst 物理结构是世界空间中的刚体。它们的方块不属于宿主区块网格，因此原版寻路过去只能看到宿主世界：

- `PathNavigation` 通过 `ChunkSource#getChunkNow` 构建 `PathNavigationRegion`。
- `WalkNodeEvaluator` 向该区域询问 `getBlockState`、`getFluidState`、`getBlockCollisions` 和地板高度。
- 该区域在结构下方的每个世界位置都返回宿主空气（或宿主地形），因此生物看不到平台地板、墙、台阶、楼梯、水或危险方块。
- 在 26.4.1 中，`PathfindingContext` 还会查询 `ServerLevel#getPathTypeCache()`，这是一个仅按方块位置键控的 4096 项缓存。即使结构已经到达，先前为宿主空气缓存的 `OPEN` 仍然会胜出。

桥接层修复了这两层，同时不把结构方块移入宿主区块网格，也不加载区块。

## Mixin 目标

所有目标都与客户端无关，位于 `crythst.mixins.json`（`io.mikaple.crythst.mixin.ai`）。

| 目标 | 注入点 | 用途 |
|---|---|---|
| `net.minecraft.world.level.PathNavigationRegion` | `getBlockState(BlockPos)` RETURN | 如果宿主方块是空气，则返回该世界位置上的结构方块。 |
| 同上 | `getFluidState(BlockPos)` RETURN | 如果宿主流体为空，则返回结构的水/岩浆。 |
| 同上 | `getChunkForCollisions(int,int)` HEAD | 返回区域自身，使 `BlockCollisions` 读取结构感知的状态和形状，而不是原始的宿主区块。 |
| `net.minecraft.world.level.pathfinder.PathfindingContext` | `getPathTypeFromState(int,int,int)` HEAD | 当区域中存在结构时，绕过服务器范围、仅按位置键控的 `PathTypeCache`。 |
| `net.minecraft.world.entity.ai.navigation.GroundPathNavigation` | `findSurfacePosition(LevelChunk, BlockPos, int)` HEAD | 在回退到原版地形之前，先扫描结构感知的列。 |
| `net.minecraft.world.entity.ai.navigation.PathNavigation` | `getGroundY(Vec3)` HEAD | 将移动控制的目标对准结构地板，而不是其下方的地面。 |
| 同上 | `isStableDestination(BlockPos)` HEAD | 让 AI 目标将结构表面视为稳定目的地。 |
| `net.minecraft.world.entity.ai.navigation.WalkNodeEvaluator` | `prepare(...)`、`done()`、`getPathTypeOfMob(...)` | 仅用于诊断；所有节点语义已经通过区域流转。 |
| `net.minecraft.world.entity.Mob` | 接口 + 缓存来源 | 每个生物的 `StructurePathSource` 和扩展点。 |

不需要仅客户端的 mixin。在物理客户端上，受保护的 `ClientStructurePathSource` 会读取实时的单人游戏结构或网络快照，但服务器仍然是权威。

## 数据流

```
PathNavigation.createPath
  -> new PathNavigationRegion(level, from-radius, to+radius)
     -> PathNavigationRegionMixin builds a per-region StructurePathIndex
        -> StructurePathSources.forLevel(level)
           -> ServerStructurePathSource  (authoritative LevelPhysics structures)
           -> ClientStructurePathSource  (live client view / network snapshots)
  -> PathFinder -> WalkNodeEvaluator
     -> PathfindingContext.getPathTypeFromState
        -> bypass global PathTypeCache when structure-aware
        -> WalkNodeEvaluator.getPathTypeFromState(region, pos)
     -> region.getBlockState / getFluidState / getBlockCollisions
        -> host value first, structure value only when host is air/empty
```

`StructurePathIndex` 按世界区块列分桶。一次方块查询只会测试宽相世界 AABB 与该列相交的结构；非常大的结构使用一个小的全局列表，而不是分配数千个桶。`StructurePathSource#snapshot` 在建立索引之前，按导航区域的 AABB 过滤结构。

## 坐标映射

对于每个结构，世界位置会在世界方块的中心处采样：

```
localMetres = inverse(structure.pose) * (blockX + 0.5, blockY + 0.5, blockZ + 0.5)
localVoxel  = floor(localMetres / blockScale)
```

如果 `localVoxel` 位于结构的整数边界内，则使用结构视图的方块/流体状态。这支持：

- 一个区域中有多个结构；
- 任意旋转和缩放；
- 每个物理 tick 都在变化的平移；
- 台阶、楼梯、栅栏、墙、门以及其他对邻居敏感的形状，因为形状解析会接收到相同的结构感知 getter 并看到结构的邻居。

该映射是一种网格近似。对于缩小或倾斜的结构，世界单元中心可能落在空气体素中，而某个角却与固体体素重叠，因此这些结构还会额外采样单元的八个角。如果某个体素严格位于单元内部且不接触其中心/角，仍可能被遗漏。实体移动仍然使用精确的 OBB/体素碰撞路径；寻路只需要一个保守、廉价的可行走网格。

## 缓存与失效

- 索引按 `PathNavigationRegion` 缓存；区域是短命的（一次路径计算）。
- 来源会报告一个 `stamp`，它派生自游戏时间、结构数量、物理体 id、内容 epoch 和姿态位。
- 每隔 `VALIDATION_INTERVAL`（128）次查询，索引会比较 stamp，并最多重建 `MAX_REBUILDS`（4）次。之后它会在该路径的剩余部分禁用结构采样，保留原版世界方块。
- `StructurePathVolume#isCurrent` 还会丢弃已关闭/过期的结构视图。

## 区块加载与服务器权威

- 服务器路径视图由体积/侧表支撑（`ServerStructureLevelView`，没有辅助 level）。它们从不调用 `getChunk` 或创建区块。
- `StructurePathProbe` 中的世界回退使用 `ChunkSource#getChunkNow`；未加载的区块会被视为空气。
- 当目标宿主区块未加载时，`GroundPathNavigation.createPath` 仍会与原版一样返回 `null`，因此路径请求永远不会触发同步区块加载。
- 所有读取都是只读的。这套 mixin 不会写入方块、生成实体或修改物理体。

## 性能上限

`StructurePathLimits` 中的常量：

| 上限 | 默认值 | 溢出时的行为 |
|---|---|---|
| 每个区域的结构数 | 64 | 跳过多余的结构（计入诊断计数器）。 |
| 每个结构的区块桶数 | 4096 | 结构改为全局索引。 |
| 每次方块查询的候选数 | 32 | 该次查询跳过剩余的候选。 |
| 每个区域的结构查询数 | 262,144（系统属性 `crythst.pathfinding.maxStructureQueries`） | 停止结构采样；原版寻路继续进行。 |
| 验证间隔 | 128 次查询 | 比较 stamp，每个区域最多重建 4 次。 |
| 表面扫描 | 128 个垂直步 | 返回 `null`；原版 `findSurfacePosition` 开始运行。 |

没有结构的区域会构建一个空索引，然后走原版代码路径。当中心是空气时，缩放或倾斜的结构每个世界方块最多采样九个本地体素（中心加八个角）。诊断计数器由 `StructurePathDiagnostics.snapshot()` / `describe()` 暴露。

## 测试

`src/test/java/io/mikaple/crythst/integration/minecraft/ai/StructurePathIndexTest.java`
覆盖：

- 单位、旋转和缩放姿态的世界/本地映射；
- 多个结构以及世界方块优先；
- 台阶/楼梯碰撞形状选择与台阶地板高度；
- 结构地板、水、岩浆、仙人掌、栅栏和墙的原版节点类型；
- 扫描结构表面而不是其下方的地形；
- 姿态/内容 stamp 变化时的缓存失效；
- 查询预算回退。

## 仍未完成的部分

- 完整的 `Level` 外观：在区域桥接层之外调用 `Level#getBlockState`、`Level#clip`、`Level#getEntities` 或 `Level#getFluidState` 的 AI 仍会看到宿主世界。真正的结构 level 视图/专属区域是长期的修复方案。
- 模组导航器（`FlyingPathNavigation`、`AmphibiousPathNavigation`、`WallClimberNavigation`、Create/其他模组的路径求值器）如果构建自己的区域或直接读取 level，则不在覆盖范围内。只有它们经由原版 `PathNavigation` 时才会使用相同的区域桥接层。
- 结构移动时不会强制重新计算现有路径。下一次路径计算会看到新的姿态；已经在沿现已失效路径移动的生物依赖原版的卡住/超时处理。
- 旋转/缩放路径采样基于中心（见上文局限）。
- 结构上的自然生物生成、矿车/船导航，以及结构感知的生物破坏行为仍然是单独的缺口。
- 未添加客户端路径调试渲染；现有的原版调试路径订阅会显示服务器计算出的节点。
