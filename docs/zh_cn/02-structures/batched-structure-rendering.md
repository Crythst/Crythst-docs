# 批量结构渲染

本文档介绍 Crythst 的第二个结构渲染器，它使用 section 级顶点批次替代逐方块的 `submitBlockModel` 路径。它借鉴了 sable 的“方案 C”思路（`RENDER-NOTES.md` §2，
`SubLevelBatchedTerrainRenderer`）：避免每个方块一个提交节点，按渲染层将整个 section 分组，并在批次姿态中应用结构变换。

它是当前客户端入口点注册的渲染器。它与 `RealStructureBlockRenderer` 共享服务器快照生成器，并且还会渲染来自 `ClientStructureCache` 的多人游戏结构。

## 文件

| 文件 | 用途 |
| --- | --- |
| `src/main/java/io/mikaple/crythst/client/render/structure/batch/BatchedStructureRenderer.java` | 公共入口点、注册、帧剔除/排序/提交、统计。 |
| `.../batch/StructureBatchCache.java` | 按物理体的 16³ section 网格、快照内容差异比较、构建预算、缓存生命周期。 |
| `.../batch/SectionMesh.java` | 单个渲染层的扁平 section 局部顶点汤及其重放循环。 |
| `.../batch/SectionCulling.java` | 纯函数式保守 section AABB、封闭方块谓词以及遮挡开/关切换。 |
| `.../batch/SectionOcclusion.java` | 用于可选遮挡剔除的纯 section 图 BFS。 |
| `.../batch/SpecialBlockCell.java` | 由 `SpecialBlockRenderer` 绘制的方块的 section 局部引用。 |
| `.../batch/BlockGeometry.java` | 单个方块状态的姿态无关四边形，拆分为实心/镂空/半透明层。 |
| `.../batch/BlockGeometryCache.java` | 调色板缓存：`BlockState` → 带图集 UV、染色和发光的烘焙四边形。 |
| `.../batch/FallbackCuboids.java` | 为没有快照的物理体提供的有界彩色长方体回退。 |
| `.../batch/BatchStats.java` | 不可变的每帧计数器记录。 |
| `.../batch/StructurePoseMonitor.java` | 限流的帧间姿态差值诊断。 |
| `.../batch/StructureVoxelView.java` | 网格化使用的只读跨 section 占用/状态视图。 |
| `.../physics/tick/PoseTimeline.java` | 本地和网络路径共享的带时间戳、延迟一个 tick 的姿态采样器。 |
| `.../light/StructureLightOccluder.java` | 实心体素的不可变位集；公共遮挡 API。 |
| `.../light/VoxelLighting.java` | 纯面剔除和顶点 AO 规则，与测试共享。 |
| `02-structures/batched-structure-rendering.md` | 本文档。 |

## 注册

`BatchedStructureRenderer.register()` 是幂等的。在当前工作区中
`CrythstClient.onInitializeClient()` 已经调用它（紧邻
`SpecialBlockRenderManager.register()`）：

```java
BatchedStructureRenderer.register();
```

并导入
`io.mikaple.crythst.client.render.structure.batch.BatchedStructureRenderer`。
如果将此渲染器接入不同的客户端入口点，请在那里添加相同的两行。

该方法：

1. 调用 `StructureBlockSnapshots.register()`（幂等），
2. 在 `LevelRenderEvents.BEFORE_GIZMOS` 上注册 `BatchedStructureRenderer::render`，
3. 注册一个清除物理体网格和方块调色板的客户端资源重载监听器，
4. 调用 `RealStructureBlockRenderer.setEnabled(false)` 和
   `StructureBlockRenderer.setBlockRenderingEnabled(false)`，以免旧的
   逐方块渲染器和遗留长方体叠加绘制。

相对于现有的 `RealStructureBlockRenderer.register()` 的注册顺序
无关紧要：旧渲染器的 `enabled` 标志无论如何都是 false，而且它
自己的 `register()` 不会重新启用它。

## 架构

### 三级缓存

1. **调色板**（`BlockGeometryCache`）：每个 `BlockState` 一个 `BlockGeometry`。
   它解析 `BlockStateModelSet.get(state)`，调用一次
   `collectParts(RandomSource.create(0), parts)`，并将
   `BakedQuad` 展平为三个层数组。数组包含 `[0,1]` 范围内的方块局部
   位置、来自 `UVPair.unpackU/unpackV` 的图集 UV、来自
   `BakedQuad.direction()` 的法线（当方向为 null 时使用绕序回退）、染色
   颜色和发光。四边形存储的剔除面是其自身朝向，但
   仅当模型从某个方向桶返回它时才会存储：原版的
   `getQuads(null)` 桶是不可剔除的（内嵌的台阶/楼梯面保持可见）。
   从多个桶返回的重复四边形会按精确
   几何/材料签名合并。每帧不会对每个方块做任何解析。
2. **物理体/section**（`StructureBatchCache`）：每个物理体 id 一个 `Body`，
   按快照最小值对齐划分为 16×16×16 的 section。每个 section
   拥有一个裁剪后的 `BlockState[]`（仅包含与
   快照边界相交的立方体部分），因此 1×32768×1 的结构使用 2048 个微小数组，而不是
   2048 个完整的 4096 条目数组。section 相互独立，可以一次重建一个。
3. **section 网格**（`SectionMesh`）：每个 section 和
   渲染层一个扁平顶点数组。顶点存储位置（3 个 float）、UV（2 个 float）、带烘焙顶点 AO 的 ARGB 颜色
   （1 个 int）、发光（1 个 byte）以及到
   小型每网格法线调色板的 16 位索引。位置是 section 局部的，围绕
   section 原点。调色板让帧路径可以为每个 section 旋转少量法线，
   而不是每个顶点一条。每个四边形还会存储
   相邻体素单元格和缓存的 lightmap 值。

### 帧路径

对于每个通过结构 AABB/视锥体检查的物理体（随后会单独对 section 进行距离和视锥体剔除）：

1. 按维度 + 物理体 id 查找不可变快照。
2. 获取或创建物理体缓存；如果发布了新的快照对象，则刷新它。
3. 为脏 section 最多构建 `MAX_BUILD_VERTICES_PER_FRAME` 个顶点。
4. 准备每个 section：世界中心、距离，以及由全部八个变换后角点加上一个方块模型边距构成的保守视锥体
   AABB。
5. 可选地运行每个物理体的 section 遮挡 BFS（仅当摄像机位于物理体内部时），然后将具有实心/镂空网格的存活 section 放入
   不透明列表，将具有半透明网格的 section 放入半透明列表。普通网格仍在等待的 section 绝不会被
   BFS 拒绝；它会留在有界的逐方块回退路径上。
6. 将近到远排序不透明 section，将远到近排序半透明 section。
7. 每个非空 section/层提交一次 `SubmitNodeCollector.submitCustomGeometry(PoseStack, RenderType,
   VertexConsumer)`，最多
   `MAX_BATCHES_PER_FRAME`。

顶点重放使用每个 `SectionMesh` 缓存的 `CustomGeometryRenderer`；
每帧回退光照值会在提交前立即写入网格。每帧每个批次不会分配 lambda。

### Section 剔除

`SectionCulling` 有意将三个剔除阶段分离，以便每个阶段都可以在没有维度或视锥体的情况下测试：

* **边界/视锥体。** `sectionBounds(pose, min, max, margin)` 变换全部
  八个 section 角点并返回它们的 AABB。刚性变换将 section 盒映射到这些角点的凸包，因此 AABB 不会裁剪
  可见几何体；该测试是保守的，绝不激进。边距在结构局部米中为一个完整方块（`blockScale` 世界单位），覆盖栅栏、植物、模组模型以及超出其体素范围的特殊渲染器。物理体级视锥体剔除使用快照的渲染世界边界（而不是碰撞体 AABB，后者可能遗漏不可碰撞的边缘方块）加上相同的保守边距。旧的碰撞体 AABB 上的固定一方块边距对于放大后的结构来说太小，可能会在斜角处使物理体突然消失。
* **封闭方块。** 在网格化期间，如果一个完整实心方块
  （`BlockState.isSolidRender()`）的六个邻居也都是完整实心方块，
  则它不贡献任何四边形。`isSolidRender()` 比
  `canOcclude()` 更严格：楼梯、台阶、玻璃和其他异形状态永远不算，因此
  暴露的顶面或侧面绝不会被跳过。邻居查找使用
  缓存的每个物理体整体立方体占用掩码；现有的 `canOcclude()` 掩码
  仍是 AO 的来源。
* **section 可见性 BFS。** 当摄像机位于物理体的体素边界内时，
  BFS 从摄像机所在的 section 开始，仅穿过并非完全不透明的 section 面
  （`SectionOcclusion`）。因此实心墙会阻止传播，而孔洞或空 section 会保持邻居
  可见。如果摄像机在物理体外部，或遮挡被禁用，结果为“所有 section 可见”，只应用距离/视锥体剔除。
  BFS 惰性计算，每个物理体每帧最多一次。

可以通过 `-Dcrythst.render.occlusionCulling=false` 为 A/B 测试禁用遮挡剔除，或在运行时通过
`BatchedStructureRenderer.setOcclusionCullingEnabled(false)` 禁用。当前
计数器可在 `BatchStats` 以及附加到
`/crythst timing`（`poseDiagnosticsText()`）的文本中查看，包括被距离、视锥体和遮挡拒绝的 section，以及跳过的封闭方块数量。

### 内部面、AO 与面光照

结构像小型体素区块一样进行网格化，而不是像独立方块那样：

* **面剔除。** 在构建 section 时，只有当模型从某个方向桶返回四边形时
  （`BlockStateModelPart.getQuads(direction)`），即模型声明了
  `cullface`，该四边形才会被邻居剔除。四边形自身的朝向（`BakedQuad.direction()`，或当自定义部件将其留为 null 时从绕序推导出的基本
  方向）选择要测试的相邻体素；桶本身从不作为剔除
  方向。来自 `getQuads(null)` 的四边形是原版的未剔除桶，始终会被发出：这正是当相邻单元格为完整立方体时，台阶/楼梯的内嵌顶面、楼梯的内侧面和栅栏柱的侧面保持可见的原因。没有可推导基本朝向的四边形（交叉/植物
  模型）存储 `-1`，永远不会被邻居剔除。查找会跨越 section
  边界，因此跨越两个 section 的墙会丢失隐藏的接缝面。快照之外的单元格是空气，因此外壳永远不会被剔除。
  `Block.shouldRenderFace` 使用邻居的遮挡形状，因此台阶、
  楼梯、栅栏、玻璃和模组形状遮挡会像原版一样被精确处理，而不是只测试 `isSolid()`。同一个四边形可能由
  多个桶返回；调色板保留一份副本，在烘焙时选择。一个完整立方体方块（`isSolidRender()`）如果其六个邻居也都是完整立方体，
  则在考虑其任何四边形之前就会被跳过（见上文 section 剔除）；
  部分方块绝不会以这种方式跳过。
* **顶点 AO。** 对于完整立方体状态（`isSolidRender()`），每个四边形顶点会向占用掩码查询相邻空气单元格周围的两个边邻居和对角角点。经典规则给出 AO 等级 0–3；得到的明暗（`0.55 / 0.70 / 0.85 / 1.00`）在构建时乘入顶点
  ARGB 颜色。每帧不产生开销，即使 section 光照均匀也能使角落变暗。异形模型保持平面着色，而不是获得不正确的面中部变暗。
* **面光照采样。** 每个四边形会记住相邻单元格的打包体素。在提交期间，section 姿态和方块缩放将该单元格映射到
  世界位置，`LightCoordsUtil.getLightCoords(level, pos)` 在该处采样
  lightmap——而不是在实心方块中心。发光仍通过
  `lightCoordsWithEmission` 应用。样本按四边形缓存，并在面停留在同一世界单元格期间重复使用；每 16 帧一次的缓慢刷新会捕捉
  光照变化。如果单元格未加载、预算耗尽或采样
  失败，网格会回退到 section 光照值。
* **占用 API。** `Body` 拥有一个由 `BlockState.canOcclude()` 构建的不可变 `StructureLightOccluder`。它与用于剔除和 AO 的掩码相同，并通过
  `BatchedStructureRenderer.lightOccluder(dimension, bodyId)` 暴露：
  ```java
  StructureLightOccluder mask =
          BatchedStructureRenderer.lightOccluder(level.dimension(), bodyId);
  boolean solid = mask.isSolid(voxelX, voxelY, voxelZ);
  ```
  坐标是结构局部体素（在姿态/方块缩放之前），越界单元格读作空气。Minecraft 的全局光照引擎不会被修改。

重建在 section 边界处保持廉价且正确：变化的 section 会将与其边界相距一个体素内的所有 section 标记为脏，因为剔除和 AO 会跨边界读取一个
单元格。如果某个物理体有超过 16 个同时变化的 section，则会使它的所有 section 失效，而不是执行二次方邻居遍历。

### 姿态插值与精度

section 变换从带时间戳的 `PoseTimeline` 采样，而不是从
Minecraft 的客户端部分刻采样。服务器物理姿态在服务器 tick 边界发布，
而客户端 alpha 描述的是客户端 tick；两个循环没有相位锁定，因此当服务器 tick 落在客户端 tick 中间时，alpha 采样会使移动结构
跳跃。时间线采样
`now - 一个平滑后的发布间隔`，并进行钳制而不是外推。
传送、重新索引和拆分都会重置它。多人游戏姿态也走同一
时间线：`ClientStructureCache.applyPose` 记录时间戳，渲染器
调用 `ClientStructureCache#interpolatedPose(bodyId, frameNanos)`。

### 变换与精度

对于某个 section，PoseStack 为：

```text
T(position + R * (sectionOriginVoxel * blockScale) - camera)
* R
* S(blockScale)
```

缓存的顶点是 `(blockVoxel - sectionOriginVoxel) + quadLocal`，
即大致在 `[0,16]` 范围内。这与碰撞形状产生的世界空间点相同。
`position` 是结构姿态（物理体姿态减去 `R*COM`），因此
局部坐标中不应包含质心项。将结构姿态与减去 COM 的局部坐标混用
会使渲染相对于碰撞偏移 `-R*COM`。旧的逐方块路径实际上对每个方块使用
`T(worldBlock - camera) * R * S`；此渲染器对每个 section 计算一次相同的
约定。由于只有相对于摄像机的 section 原点经过 `float`，远离世界原点时精度仍然良好。`blockScale` 与碰撞体和调试 OBB 匹配，因此渲染的方块、碰撞
和边界保持对齐，包括旋转后的结构。

`/crythst align` 会为活动结构打印这种关系：物理体姿态、
结构姿态、COM、`R*COM`，以及一个同时按碰撞约定和渲染约定变换的示例体素中心。`conventionErr` 和 `offset`
都应为零。

### 特殊方块渲染器

通过 `SpecialBlockRenderers.register(block, renderer)` 注册的方块也由批量渲染器处理。

* **检测与缓存：** 在复制 section 的状态数组时（创建
  或快照刷新），每个已注册方块的非空气状态都会被添加
  到一个有界的 `SpecialBlockCell` 列表（每个 section 最多 512 个）。这些状态
  不会将普通
  `BlockGeometry` 添加到 section 网格中，逐方块回退也会跳过它们，因此特殊方块绝不会被绘制两次。
  `SectionMesh.build` 和 `Section.countVertices` 也会跳过已注册方块，
  从而保持顶点计数和全局预算正确。
* **注册表失效：** `StructureBatchCache.beginFrame` 会将
  `SpecialBlockRenderers.size()` 与上一帧比较。为之前普通的方块注册渲染器会改变大小，清除物理体缓存，并
  重建 section，使该方块的普通四边形消失。为已经是特殊的方块替换渲染器
  不需要重建；提交路径会读取当前渲染器。方块状态变化已由每个 section 的
  内容比较捕获。
* **提交：** 在普通 section 批次和回退方块之后，包含特殊单元格的可见
  section 会按近到远排序，每个单元格通过
  `SpecialBlockRenderer.submit(...)` 提交。姿态为
  `T(worldCenter - camera) * R * S(blockScale) * T(-0.5,-0.5,-0.5)`，因此遵循文档中 `+0.5` 约定的渲染器会将其单位立方体落在旋转后的方块中心。每帧最多运行 1,024 次特殊渲染器调用。
* **上下文：** `SpecialBlockRenderContext.pos()` 是一个代表性世界单元格
  （用于维度/光照查找和 `blockCenter()` 兼容性），而精确的旋转中心通过附加的
  `SpecialBlockRenderer.submit(context, worldCenter, ...)` 重载传入。现有
  渲染器通过默认实现获得旧方法，并且仍然收到
  精确姿态。结构感知渲染器可以覆盖该重载。
* **光照：** `SpecialBlockLight.getLightCoords(level, representativePos,
  state)` 采样最近的世界单元格，对于实心渲染方块还会包括六邻居最大值。如果采样失败，帧会回退到
  普通的按位置光照查找。

### 旧路径为什么看起来不对

`RealStructureBlockRenderer` 根据模型级材料标志为每个 `BlockState` 选择一个 `RenderType`：如果任何部分是半透明的，整个方块都会走
`translucentMovingBlock`，包括其实心和镂空面。这
会产生不正确的混合/排序，并可能使面消失或显得发白。它还会每帧为每个方块重新解析/遍历模型部件。

此渲染器**按四边形**拆分，使用
`BakedQuad.materialInfo().layer()`：实心面使用 `solidMovingBlock`，镂空
面使用 `cutoutMovingBlock`，半透明面使用
`translucentMovingBlock`。UV、法线、染色和发光都从
烘焙四边形复制，因此不会丢失任何面，也不会引入黑色/默认四边形。

## 缓存失效

| 事件 | 操作 |
| --- | --- |
| 每隔几个服务器 tick 出现新快照对象 | 逐 section 内容比较；只有变化的 section 会失效。未变化的快照对象不会重建任何内容。 |
| 结构中编辑了方块 | 变化的 section 无法通过内容比较，并会在下一个构建预算槽位重建。与变化 section 相距一个体素内的 section 也会失效，以保持边界剔除/AO 正确；超过 16 个变化的 section 会使整个物理体失效。占用掩码和缓存的每 section 面不透明度标志会从刷新后的 section 状态重建。 |
| 方块缩放改变 | 整个物理体缓存会重新创建。质心变化只会移动每帧结构姿态；section 几何体未平移，不需要重建。 |
| 快照边界改变 | 整个物理体缓存会重新创建。 |
| 客户端资源重载（纹理/模型） | 重载监听器先清除所有物理体网格，然后清除调色板；如果监听器运行之前触及了某个物理体，调色板生成计数器也会强制清除。 |
| 维度变更 | 当维度键变化时，所有物理体缓存都会被清除。 |
| 结构移除 / 快照消失 | 物理体缓存会在 `BODY_EXPIRY_NANOS`（2 秒）未被看到后修剪。 |
| 渲染器禁用 | `setEnabled(false)` 会清空驻留顶点缓存。 |
| 特殊渲染器注册/替换 | `SpecialBlockRenderers.size()` 变化会清除物理体缓存，从而移除普通四边形并重新收集特殊单元格。替换已经是特殊的渲染器不需要重建。 |
| 顶点缓存预算 | 无法容纳的 section 会被标记为 `overBudget`，并通过有界的逐方块回退绘制；一旦缓存降到预算的一半以下，它们会自动重试。 |

快照每 4 个 tick 在服务器线程上重建，即使没有方块变化，快照
对象也会被替换。这就是失效逻辑使用内容比较而不是仅使用 `Snapshot.revision()` 的原因：修订号在每次重建时都会变化，否则会每秒重建每个结构五次。

## 性能

设 `B` 为非空气方块数，`S` 为涉及的 16³ section 数量，`L` 为一个 section 使用的渲染层数（1–3）。对于典型结构：

* **提交节点：** `B`（旧）→ 最多 `S * L`（新）。一个占用大约 8–64 个 section 的 32,768 方块结构会提交 8–192 个节点，而不是
  32,768 个。这使提交节点数量减少 100–4000 倍。
* **模型解析：** `BlockStateModelSet.get` + `collectParts` 对每个不同的 `BlockState` 只执行一次，且仅在资源重载后执行，而不是每帧每个方块一次。
* **姿态计算：** 每个 section/层构建一次 `PoseStack`，而不是每个
  方块一次；每个方块一次 `submitBlockModel` 调用被顶点重放取代。
* **每帧顶点工作**仍然是 O(顶点数)，这对任何渲染器都是必然的，
  但每个顶点都是一次直接数组读取 + 矩阵变换 + 消费者写入，
  并且法线按小型调色板旋转一次。没有模型部件遍历，
  没有每个方块 `QuadInstance`/`PoseStack.Pose.copy()`，也没有每个方块的节点分配。

剩余的每帧开销是 section 剔除（8 次角点变换 + 每个可见 section 一次
AABB 测试）、顶点重放，以及缓存构建期间每个方块状态一次 `ConcurrentHashMap`
查找（不是每帧）。

结构光照会增加有界的工作：

* 面剔除和 AO 仅在 section 重建时运行。一次重建会遍历每个四边形
  一次，并对每个立方体面顶点最多执行三次占用查找。
* 面光照采样每帧最多进行 `MAX_FACE_LIGHT_SAMPLES_PER_FRAME`
  （16,384）次成功/尝试的维度查找。四边形会缓存其采样的世界
  单元格，因此静止或缓慢移动的结构每帧只重新采样一小部分面。最近的 section 会先提交，因此会先获得预算。
* 帧路径中不会进行逐顶点维度查找；重放循环只
  读取每个四边形的光照数组。

### 与 sable 地形路径的区别

Sable 的 `SubLevelBatchedTerrainRenderer` 更进一步：它复用原版 section 网格，并通过 `ChunkSectionsToRender` 发出 GPU 绘制，因此
CPU 完全不需要重放顶点。Crythst 结构不拥有
`SectionRenderDispatcher` 网格，而且 26.4.1 公共 API 没有暴露将任意结构 section 注册为地形区块的方法。因此此渲染器
使用次优但完全受支持的路径：缓存的 CPU 顶点通过
`submitCustomGeometry` 重放。它消除了逐方块模型解析和提交
节点（主要开销），但仍然每帧触及每个可见顶点一次。未来的自定义 GPU 缓冲后端也可以消除该重放。

## 统计与调优

`BatchedStructureRenderer.stats()` 返回一个 `BatchStats` 记录，包含：

* `cachedBodies`、`cachedSections`、`cachedBatches`、`cachedVertices`
* `submittedBatches`、`submittedVertices`（上一帧）
* `culledSections`、`pendingSections`、`overBudgetSections`
* `fallbackBodies`、`fallbackBlocks`
* `cachedSpecialCells`、`submittedSpecialBlocks`
* `modelCacheEntries`
* `buildMillisLastFrame`、`submitMillisLastFrame`

`statsText()` 将相同内容作为一行返回，供 HUD 或命令使用。
`poseDiagnosticsText()` 返回过去两秒内结构姿态的最大帧间差值（限流），参见
`01-basics/physics-timing.md` 中的 `/crythst timing` 片段。

运行时控制：

```java
BatchedStructureRenderer.setEnabled(false);   // clear + stop drawing
BatchedStructureRenderer.toggle();
BatchedStructureRenderer.setRenderDistance(384.0);
BatchedStructureRenderer.setVertexBudget(1_000_000L);
```

顶点预算默认为 1,000,000 个顶点（每个顶点 27 字节，约 27 MB，
再加上 section 状态数组和微小的法线调色板）。无法容纳的 section 使用回退路径。在内存受限的启动器上降低预算；如果你经常同时运行多个非常大的结构，则提高预算。

## 在渲染器之间切换

* **批量（此渲染器）：** 调用 `BatchedStructureRenderer.register()`。它会
  自动禁用另外两个。F9 关闭（默认）时绘制批量渲染。
* **逐方块真实渲染器：** 调用 `RealStructureBlockRenderer.register()`
  而不调用批量注册，或调用
  `RealStructureBlockRenderer.setEnabled(true)` 和
  `BatchedStructureRenderer.setEnabled(false)`。
* **遗留彩色长方体：** 按 F9（`StructureBlockRenderer.toggleBlockRendering()`）。
  当遗留模式开启时，两个真实渲染器都会暂停自身。F9 关闭后返回到
  已启用的真实渲染器。

这三条路径在构造上互斥：当遗留方块渲染启用时，批量渲染器
会提前返回，并且 `register()` 会禁用逐方块渲染器。

## 限制

* **随机模型变体使用固定种子。** 从
  `RandomSource` 选择变体的模型会以种子 0 按状态烘焙一次，因此该状态的每个实例看起来都相同。逐方块渲染器也是如此。
* **特殊方块有上限。** 每个 section 最多保留 512 个特殊单元格，
  渲染器每帧最多调用 1,024 个特殊渲染器。非常密集的特殊方块结构（例如由物品模型方块组成的墙）将只优先绘制最近的单元格。特殊渲染器还会每帧每个可见单元格调用一次，因此它们应保持自身的每帧工作很小。
* **`SpecialBlockRenderContext.blockCenter()` 对于结构是代表性的。**
  它是用于光照/维度查找的最近世界单元格。精确的旋转中心由附加的
  `SpecialBlockRenderer.submit(context, worldCenter, ...)` 重载提供；仅依赖姿态的现有渲染器已经是精确的。
* **AO 是体素网格 AO，不是平滑插值 AO。** 它根据
  结构自身的占用网格为完整立方体状态计算。异形模型（楼梯、
  栅栏、植物）保持平面着色，AO 不会渗到相邻的
  世界地形上。
* **结构内部没有天空光传播。** 面会在相邻单元格采样世界
  lightmap，但结构不会将阴影柱写入 Minecraft 的光照引擎。因此内部房间会继承其相邻单元格的世界光照；它不会作为封闭
  空腔重新计算。添加该功能需要结构局部光照传播过程，
  以及将其反馈到原版引擎的方法。
* **面光照缓存在时间上是近似的。** 缓存的面光照会在面停留在一个世界单元格期间重复使用，最多每 16 帧刷新一次，并
  受 `MAX_FACE_LIGHT_SAMPLES_PER_FRAME` 限制。快速的世界光照变化可能
  滞后零点几秒；当每帧预算耗尽时，会使用先前的值或 section 回退值。
* **染色使用客户端染色源，但不带世界位置。** 草/树叶
  获得其默认染色；生物群系特定染色不会被解析，因为
  快照中没有每个方块的世界位置。无法解析的染色源会回退到白色而不是黑色。
* **特殊模型渲染器、方块实体、烘焙四边形集之外的动画模型部件以及物品/实体特性不会被复现。**
  快照
  渲染器只有可用的烘焙方块四边形。
* **单人和多人使用不同的姿态来源。** 在单人游戏中，
  `ClientPhysicsView` 提供实时本地 `PhysicsStructure` 姿态；在
  多人游戏中，`ClientStructureCache` 提供同步后的快照。两者现在都通过 `PoseTimeline` 采样，并带有一个平滑后的发布间隔延迟。
  如果快照存在但对某个物理体不可用（过大/为空），则使用
  有界的彩色长方体回退。
* **回退有意保持很小。** 仍在构建或超出全局顶点预算的 section 每帧最多可提交
  `MAX_FALLBACK_BLOCKS_PER_FRAME` 个独立方块。回退使用
  模型级移动方块渲染类型，因此混合的实心/半透明方块在其 section 缓存准备好之前可能会表现出旧的层选择行为。
  在非常大的结构的第一两帧，远处的待处理 section 可能会突然出现。
* **没有 Sodium 专用路径。** 此渲染器仅使用原版 26.4.1 的
  `SubmitNodeCollector` API，因此可与原版渲染器配合使用；Sodium
  后端需要自己的集成。
* **半透明排序是 section 粒度的。** section 按远到近排序，
  移动方块半透明 `RenderType` 也具有
  `sortOnUpload`；section 内重叠的半透明几何体仍由原版排序/上传路径处理。
* **资源预算。** 默认的 1,000,000 顶点预算远高于正常
  结构，但几个同时存在的最坏情况 32,768 方块物理体可能会超过它并回退。预算和每帧构建上限是
  `StructureBatchCache`/`BatchedStructureRenderer` 中的常量。

## 26.4.1 API 说明

该实现使用与 sable 相同的 26.4.1 原语，但不使用
renderpearl 地形管线，因为 Crythst 结构不拥有
`SectionRenderDispatcher` 网格：

* `SubmitNodeCollector.submitCustomGeometry(PoseStack, RenderType,
  CustomGeometryRenderer)` 在提交时复制姿态，因此单个
  可复用的 `PoseStack` 是安全的。
* `BlockStateModel.collectParts(RandomSource, List<BlockStateModelPart>)` 和
  `BakedQuad.materialInfo().layer()/tintIndex()/lightEmission()` 提供
  按四边形的层拆分。
* `UVPair.unpackU/unpackV` 将 `BakedQuad.packedUV` 解码为图集 UV。
* `RenderTypes.solidMovingBlock()`、`cutoutMovingBlock()` 和
  `translucentMovingBlock()` 是正确的移动方块渲染类型；
  遗留渲染器只使用了后两个。
* `LightCoordsUtil.lightCoordsWithEmission(base, emission)` 保留每个四边形的
  发光。
* `VertexConsumer.addVertex(x, y, z, argb, u, v, overlay, light, nx, ny, nz)`
  让重放避免使用会分配内存的 `addVertex(Pose, ...)` /
  `setNormal(Pose, ...)` 默认实现。

没有发现 26.4.1 API 阻碍完整顶点缓存的实现。
