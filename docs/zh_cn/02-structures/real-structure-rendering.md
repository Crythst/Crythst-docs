# 真实结构方块渲染

本文档介绍 Crythst 物理结构的逐方块真实模型渲染器。它使用实际的
`BlockState` 模型和纹理替代了遗留的彩色调试长方体。

当前客户端的**默认**渲染器是 `BatchedStructureRenderer`，
它使用相同的真实方块模型，但将它们分组为 section 网格，
并且还会读取多人游戏快照。`RealStructureBlockRenderer` 仍然是一种替代的逐方块路径；
它会被 `BatchedStructureRenderer.register()` 禁用，
并且仅限本地/`ClientPhysicsView`。

## 文件

| 文件 | 用途 |
| --- | --- |
| `src/main/java/io/mikaple/crythst/integration/minecraft/structure/StructureBlockSnapshots.java` | 按维度和物理体 id 索引的服务器线程方块状态快照。 |
| `src/main/java/io/mikaple/crythst/client/render/structure/RealStructureBlockRenderer.java` | 在插值后的结构姿态处提交真实方块模型的客户端渲染器。 |
| `02-structures/real-structure-rendering.md` | 本文档。 |

## 注册

`RealStructureBlockRenderer.register()` 是幂等的。它会注册：

1. 通过 `StructureBlockSnapshots.register()` 注册服务器 tick 快照生成器，
2. 将 `RealStructureBlockRenderer::render` 注册到 `LevelRenderEvents.BEFORE_GIZMOS`，
3. 一个清除模型部件缓存的客户端资源重载监听器，
4. `StructureBlockRenderer.setBlockRenderingEnabled(false)`，以免同时绘制遗留的彩色长方体。

当前客户端入口点**不会**调用此渲染器的 `register()`。它会调用
`BatchedStructureRenderer.register()`，后者注册相同的快照生成器并禁用此路径。要改用逐方块渲染器，请显式注册它，并且不要注册批量渲染器：

```java
RealStructureBlockRenderer.register();
```

### F9 行为

F9 键用于切换 `StructureBlockRenderer`（遗留的彩色长方体）。真实渲染器会与之配合：

* F9 关闭：启用哪个真实渲染器（默认是批量渲染器）就由它绘制。
* F9 开启：绘制遗留的彩色调试长方体；两个真实渲染器都会暂停自身。
* 再次关闭 F9：启用中的真实渲染器恢复。

这可以防止重复渲染，并将遗留视图保留为诊断回退。

## 服务器端快照

`StructureBlockSnapshots` 在 `ServerTickEvents.END_SERVER_TICK` 上运行。对于每个
拥有 `LevelPhysics` 实例的 `ServerLevel`，它会遍历
`physics.structures()`，并将实心体素复制到不可变的
`Snapshot` 中。快照按维度命名空间划分，然后以
`structure.body().id()` 为键，因为 Bullet 物理体 id 是按物理世界分配的，可能在不同维度之间重复。

状态选择：

* `BlockVoxelVolume` -> `BlockVoxelVolume.blockState(x, y, z)`。
* `MutableVoxelVolume` -> `StructureBlockStates.get(...)`，当交互
  层已存储视觉状态时，否则为 `Blocks.STONE`。
* 非实心体素 -> `Blocks.AIR`。

快照存储其体素边界、一个 `BlockState[]`、非空气方块计数和一个单调递增的修订号。该数组是私有的，构造后从不修改，并通过 `stateAt(x, y, z)` 读取，因此客户端可以在不加锁的情况下读取它。

生命周期与限制：

* 一旦 `PhysicsStructure#contentRevision()` 发生变化（虚空 tick 编辑和玩家编辑会重新索引结构），快照就会重建，因此方块纹理会与内容在同一个服务器 tick 更新。仅姿态更新不会复制方块。新结构会立即生成快照。
* 未在某个 tick 中出现的物理体 id 会被移除，这也会处理结构移除和维度关闭。
* `SERVER_STOPPED` 会清空映射表。
* `MAX_BLOCKS_PER_STRUCTURE = 32_768` 个单元格（包括空气）。
* `MAX_TOTAL_BLOCKS = 131_072` 个非空气方块（跨所有快照）。
* `MAX_STRUCTURES = 64`。

超过每个结构上限的体积仍使用遗留长方体回退。总上限是软上限：保留现有快照，跳过新的或扩大的替换。

## 26.4.1 渲染 API

渲染器从 `LevelRenderEvents.BEFORE_GIZMOS` 调用。该事件提供一个单位
`PoseStack` 和一个 `SubmitNodeCollector`；几何体是相对于摄像机的，
不得使用绝对世界坐标。

对于每个方块状态，26.4.1 路径为：

1. `Minecraft.getInstance().getModelManager().getBlockStateModelSet().get(state)`
   以解析 `BlockStateModel`。
2. `BlockStateModel.collectParts(RandomSource, List<BlockStateModelPart>)` 以
   获取模型部件。
3. `SubmitNodeCollector.submitBlockModel(PoseStack, RenderType, List,
   int[] tintLayers, int lightCoords, int overlayCoords, int outlineColor)` 以
   提交缓存的部件。

该渲染器使用原版用于下落方块的移动方块渲染类型：

* `RenderTypes.cutoutMovingBlock()` 用于不透明/镂空模型，
* 当 `materialFlags()` 报告半透明位（`1`）时使用 `RenderTypes.translucentMovingBlock()`。

模型部件按 `BlockState` 缓存在 `ConcurrentHashMap` 中。它们不会每帧重新烘焙。客户端资源重载会清空缓存。部件使用固定的 `RandomSource` 种子收集，因此变体模型（例如草或树叶）始终使用相同的变体。

姿态数学使用与批量渲染器相同的渲染约定。结构姿态已经指向结构原点，因此体素坐标是**未平移的**：

```
world = structurePose.position
      + structurePose.rotation * (voxel * blockScale)
```

方块模型范围为 `0..1`，因此 `PoseStack` 接收：

```java
pose.translate(worldMin - cameraPos);
pose.rotate(structureRotation);
pose.scale(blockScale, blockScale, blockScale);
```

世界位置先以双精度计算，然后再转换为相对于摄像机的浮点数。这避免了远离原点的结构出现精度损失。

光照是在结构姿态位置处每个结构采样一次，使用
`LightCoordsUtil.getLightCoords(client.level, pos)`；如果失败，则使用全亮。没有逐方块或逐面的环境光遮蔽/光照。

## 回退路径

如果本地结构没有快照（体积过大、快照被禁用，或生成器从未注册），渲染器会使用 `RenderTypes.debugFilledBox()` 为每个合并后的碰撞体盒绘制一个带颜色、经过深度测试的长方体。这与旧的
`StructureBlockRenderer` 视觉语言相同，但由新文件发出。在多人游戏中
不存在 `ClientPhysicsView` 结构，因此不会走到此路径。

## 限制

* **此路径中没有多人游戏快照。** 此渲染器读取
  `ClientPhysicsView`，它仅在连接集成服务器时存在。对于
  `ClientStructureCache` 网络快照，请使用
  `BatchedStructureRenderer`。
* **没有服务器端纹理或模型。** 只复制方块状态。客户端从自己的资源包集合中解析模型。仅服务器端的模组方块没有客户端模型，会渲染为缺失模型。
* **不渲染方块实体。** 告示牌、箱子、旗帜等只显示其方块模型，而不显示其方块实体渲染器。
* **不渲染流体。** 非实心流体体素会被视为空气。
* **`MutableVoxelVolume` 默认为石头。** 通过交互层放置的状态在可用时会被使用；否则体素为石头。
* **没有逐面光照或环境光遮蔽。** 整个结构使用一个光照值，四边形不会根据相邻结构方块重新打光。
* **没有内部面剔除。** 每个缓存的模型四边形都会被提交，包括被相邻结构方块遮挡的面。深度测试会在视觉上隐藏它们，但它们仍会消耗 GPU 工作。
* **没有逐方块随机变体。** 同一类型的所有方块都使用相同的烘焙变体，因为模型部件是按状态缓存的。
* **半透明排序是近似的。** 移动方块渲染类型会批量处理半透明几何体，但单个结构内的方块不会按从后到前排序。
* **不评估染色源。** 未染色的方块渲染正确；依赖生物群系/方块染色（草、树叶）的方块会使用中性染色渲染。
* **大型结构会回退到调试长方体**，超过快照上限时。
* **快照延迟。** 视觉上的方块编辑会在结构内容修订号变化时出现（下一个服务器 tick），而不是以前的四 tick 节流。
