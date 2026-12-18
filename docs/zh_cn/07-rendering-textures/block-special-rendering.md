# 不借助 `BlockEntityRenderer#submit` 实现方块特殊渲染

本文介绍 `io.mikaple.crythst.client.render.block`，这是一个小型纯客户端 API，用于使用自定义模型/着色器绘制方块，同时让方块本身对区块网格生成器不可见。

该设计基于 EnderTech 的 Enderite 方块渲染器，但用客户端刻位置扫描器加上一次关卡渲染提交过程取代了方块实体路径。使用该 API 时，方块**不需要** `BlockEntity`、`BlockEntityType` 或 `BlockEntityRenderer`。

## 文件

| 文件 | 用途 |
| --- | --- |
| `SpecialBlockRenderer.java` | 单个方块提交的功能回调。 |
| `SpecialBlockRenderContext.java` | 不可变的逐方块数据（位置、状态、关卡、部分刻、相机位置、距离）。 |
| `SpecialBlockRenderers.java` | `Block -> SpecialBlockRenderer` 注册表。 |
| `SpecialBlockRenderManager.java` | 客户端刻扫描器、缓存清理、相机相对 `BEFORE_GIZMOS` 提交。 |
| `SpecialBlockLight.java` | 带 EnderTech 实心方块邻接修正的光照采样。 |
| `ItemModelBlockRenderer.java` | 示例渲染器：通过方块自身的物品模型绘制方块。 |

## 注册

在客户端初始化器中注册一次管理器：

```java
public final class ExampleClient implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        // Installs the client-tick scanner and the level render hook.
        SpecialBlockRenderManager.register();

        // Pick one:
        ItemModelBlockRenderer.register(MyBlocks.STAR_BLOCK);
        // or, equivalently:
        // SpecialBlockRenderers.register(MyBlocks.STAR_BLOCK,
        //         new ItemModelBlockRenderer(MyBlocks.STAR_BLOCK));
    }
}
```

对于 Crythst 模组，该调用应放在 `io.mikaple.crythst.integration.fabric.client.CrythstClient#onInitializeClient` 中：

```java
SpecialBlockRenderManager.register();
ItemModelBlockRenderer.register(MyBlocks.STAR_BLOCK);
```

`SpecialBlockRenderManager.register()` 是幂等的。在管理器之后注册渲染器也没问题；下一次扫描会将其纳入。

## 不可见/仅粒子方块模型

普通区块网格绝不能绘制该方块，否则特殊模型会与原版立方体重叠（z-fighting、亮度翻倍、透明度错误）。

1. 将方块的渲染形状设为不可见：

```java
public final class StarBlock extends Block {
    public StarBlock(Properties properties) {
        super(properties);
    }

    @Override
    protected RenderShape getRenderShape(BlockState state) {
        return RenderShape.INVISIBLE;
    }
}
```

2. 为方块状态提供一个**仅粒子**模型：零个元素以及一个粒子纹理。破坏粒子以及适用时的移动方块回退渲染仍会使用该粒子纹理。

`assets/<namespace>/blockstates/star_block.json`：

```json
{
  "variants": {
    "": { "model": "<namespace>:block/star_block" }
  }
}
```

`assets/<namespace>/models/block/star_block.json`：

```json
{
  "textures": {
    "particle": "<namespace>:block/star_block"
  },
  "elements": []
}
```

3. **物品**模型是独立的，仍可以是普通立方体或自定义特殊模型。`ItemModelBlockRenderer` 会解析 `new ItemStack(block)` 的物品模型，因此在世界中呈现的是物品形态。

这与 EnderTech 采用的拆分方式相同：方块模型使用 `createParticleOnlyBlock`，物品形态则使用普通/特殊立方体物品模型。

## 为何能避开 `BlockEntityRenderer#submit`

`BlockEntityRenderer` 由方块实体提取驱动，并有自己的视距/剔除规则。配合不可见方块模型时，当 BER 不再被提取，方块就可能消失。EnderTech 中的变通方案是设置一个非常大的 `getViewDistance()`。

而本 API 则：

- 不存储方块实体，也不注册 BER；
- 仅在客户端刻扫描玩家周围已加载的区块；
- 维护一个不可变的 `BlockPos -> BlockState` 缓存，并在提交期间从注册表查找渲染器；
- 通过一个 `LevelRenderEvents.BEFORE_GIZMOS` 监听器，使用关卡的 `SubmitNodeCollector` 提交每个已缓存方块。

每帧恰好有一个钩子和一次提交过程，与方块实体簿记无关。方块可以是普通的 `Block`。

## 示例渲染器：`ItemModelBlockRenderer`

`ItemModelBlockRenderer` 复现了 EnderTech 的 Enderite 方块概念：

1. 使用 `ItemModelResolver#updateForNonLiving(..., ItemDisplayContext.NONE, player)` 解析方块的物品模型。
2. 在所有轴上平移 `+0.5`。物品路径会将模型居中于原点；管理器的姿态已经位于方块的最小角，因此结果正好占据该方块单元。
3. 调用 `ItemStackRenderState#submit(poseStack, collector, light, overlay, 0)`。

渲染状态每帧都会重新解析，与原版物品展示框类似，因此在资源重载后仍保持正确。`ItemStack` 在渲染线程上延迟创建，而不是在静态初始化器中创建：早期资源重载代码可能在物品数据组件绑定之前运行，此时静态的 `new ItemStack(...)` 会永久失败并报出 "Components not bound yet"。

`ItemModelBlockRenderer.register(block)` 是一个便捷方法，可在一次调用中创建渲染器并注册它。

### 自定义渲染器

对于任何不是物品模型的内容，直接实现 `SpecialBlockRenderer`：

```java
SpecialBlockRenderers.register(MyBlocks.HOLOGRAM,
        (context, poseStack, collector, lightCoords, overlayCoords) -> {
            poseStack.pushPose();
            poseStack.translate(0.5, 0.5, 0.5);
            // submit quads/geometry through collector here
            poseStack.popPose();
        });
```

姿态已经是相机相对的，并已平移到方块角点。不要再减去相机位置。

## 与自定义着色器结合

有两种路径。

### 1. 复用物品特殊模型管线（推荐）

如果方块物品的物品模型使用了 `minecraft:special` 模型渲染器，`ItemModelBlockRenderer` 就会自动使用它。这正是 `io.mikaple.crythst.client.render.star.StarItemModelRenderer` 中星星着色器渲染器的预期接入点：

- 物品模型 JSON 指向一个 `minecraft:special` 模型，其渲染器为星星特殊模型。
- 同一模型用于 GUI、手持、物品展示框、掉落物以及已放置的方块。无需额外的方块渲染器代码。
- 星星渲染器先提交真实模型，然后提交具有相同几何体的、带深度测试的星星叠加层。由于 `ItemModelBlockRenderer` 调用了 `ItemStackRenderState#submit`，方块会获得与手持物品完全相同的两遍深度行为。叠加层读取真实方块模型写入的深度，因此星星不会穿透方块、相邻方块或更靠近相机的地形。
- `ItemModelBlockRenderer` 在提交前会在所有轴上平移 `+0.5`。两个星星渲染遍都接收相同的姿态，因此它们的深度值相匹配，无需逐方块调整深度。

方块 API 有意不引用该类，因此它可以在物品渲染器存在之前编译。一旦物品渲染器注册完成，现有的 `ItemModelBlockRenderer.register(block)` 接线会在下一次资源加载时将其纳入。

如果需要方块专属的几何体，请为方块物品使用单独的物品模型，或直接提交自定义四边形。

### 2. 使用自定义 `RenderType` 提交自己的几何体

在 `SpecialBlockRenderer` 中，使用与原版相同的收集器 API：

- `SubmitNodeCollector#submitItem(...)` 用于提交物品四边形（`ItemQuads`），`StarItemModelRenderer` 就是这么做的；
- `SubmitNodeCollector#submitCustomGeometry(...)` 用于提交任意顶点数据；
- 如果你已经有烘焙好的 `BlockStateModelPart` 和 `RenderType`，则使用 `SubmitNodeCollector#submitBlockModel(...)`。

让着色器的光照/叠加层输入与传给 `SpecialBlockRenderer#submit` 的值保持一致。管理器提供打包的世界光照和 `OverlayTexture.NO_OVERLAY`。

## 限制

- **半径：** 只在玩家周围 `SCAN_RADIUS`（64 格）范围内查找方块。如有需要可增大该常量。扫描从不加载区块；它只能看到客户端已经加载的区块。
- **刷新频率：** 每 `SCAN_INTERVAL_TICKS`（20 刻，约一秒）执行一次完整扫描。缓存条目每刻都会被清理，因此卸载、破坏或替换方块会立即消失。新放置的方块会在下一次完整扫描时出现。
- **无逐面剔除：** 每个被跟踪的方块都会提交其完整模型。没有邻接遮挡或逐面可见性测试。密集的特殊方块区域的提交开销呈线性增长。
- **暂无视锥剔除：** 相机渲染状态包含剔除视锥，但本实现有意让第一版保持简单。如有需要，在 `render` 中添加 `CameraRenderState#cullFrustum.isVisible(AABB)` 检查。
- **光照是近似值：** 方块光照来自 `LightCoordsUtil#getLightCoords(level, pos)`。对于实心渲染方块，该辅助方法会取方块自身光照与其六个邻居中的最大值，因为不透明完整立方体在自身位置存储的光照为零。这不是逐面或平滑光照。如果精确的原版面光照很重要，请烘焙方块模型并提交带逐面光照的 `BlockStateModelPart`。
- **仅支持静态位置：** 跟踪器以真实的 `BlockPos` 为键。它不跟随活塞、移动方块或物理/子层级刚体变换。对于移动的结构，请从该结构自己的渲染器提交。
- **星星深度来自物品路径：** 星星方块继承物品渲染器的两遍设计（真实模型遍 + 带深度测试、不写深度的叠加层）。RenderPearl 没有模板缓冲，因此真实模型的深度缓冲就是轮廓遮罩。这对标准 cutout/半透明物品渲染类型是正确的。使用不写深度的渲染类型的自定义特殊模型会失去该遮罩；参见 `07-rendering-textures/item-special-rendering.md` 中的限制。
- **改进的透明效果：** 半透明星星四边形需要物品渲染器的 OIT 管线集。`ItemModelBlockRenderer` 本身不添加 OIT 支持；它依赖于特殊模型的渲染类型具备完整的 OIT 支持。
- **上限：** `MAX_TRACKED_BLOCKS`（8192）防止无界增长。一旦达到上限，后续方块将被忽略，直到缓存缩小。
- **无方块实体数据：** 上下文只暴露方块状态。如果渲染器需要方块实体数据，可以自行查找，但这会重新引入方块实体依赖，并非预期路径。
- **仅客户端：** 扫描器和 `SubmitNodeCollector` 代码必须只在客户端运行。common/server 代码不引用该包。

## 线程与生命周期

- 扫描器从 `ClientTickEvents.END_CLIENT_TICK` 运行。
- 缓存是 `ConcurrentHashMap`，键和值均不可变。渲染线程在无锁的情况下迭代它；并发扫描不会破坏迭代。
- 当 `Minecraft#level` 变化时（包括世界/维度变化），缓存会自动清空。`SpecialBlockRenderManager.clear()` 也为诊断目的公开。
- `ItemModelBlockRenderer` 的 `ItemStackRenderState` 是渲染线程状态。不要从其他线程调用 `submit`。
- 当没有关卡、没有缓存方块或没有已注册渲染器时，管理器会跳过提交。

## 26.4.1 API 说明

- `LightCoordsUtil` 是 `net.minecraft.util.LightCoordsUtil`（common jar）。此处使用了 `getLightCoords(BlockAndLightGetter, BlockPos)` 和 `max(int, int)`。在 26.4.1 中，`BlockState#isSolidRender()` 是无参数形式。
- `ItemModelResolver#updateForNonLiving` 需要一个 `Entity`；这里使用的是 `LocalPlayer`。如果你有 `Level`、`ItemOwner` 和种子，`updateForTopItem` 是替代方案。
- `ItemStackRenderState#submit` 在 26.4.1 中的签名是五参数形式 `(PoseStack, SubmitNodeCollector, int light, int overlay, int outlineColor)`。
- `ClientChunkCache#getChunkNow(int, int)` 返回可为空的 `LevelChunk`，且从不强制加载。`ChunkAccess#findBlocks` 使用 `LevelChunkSection#maybeHas` 跳过调色板不可能包含已注册方块的区段。
- 在 Fabric API 中，`LevelSubmitContext#poseStack()` 可为空，但 Fabric 的 `LevelRendererMixin` 会在 `BEFORE_GIZMOS` 运行之前安装 `submitFeatures` 开始时创建的单位 `PoseStack`。收集器是关卡的 `SubmitNodeStorage`。
- Fabric 在 `submitFeatures` 中间、gizmo 最终化之前注入 `BEFORE_GIZMOS`。`COLLECT_SUBMITS` 是文档中用于添加提交节点的通用钩子（在 `submitFeatures` 返回时注入）。两者使用相同的收集器，都能提交物品/方块几何体；如果未来的 Fabric 版本改变了 `BEFORE_GIZMOS`，只需将 `SpecialBlockRenderManager` 中的注册切换到 `COLLECT_SUBMITS`，而无需更改渲染器。
- 相机相对提交使用 `LevelRenderState#cameraRenderState.pos`（该帧的渲染相机），仅在回退时使用 `Minecraft#gameRenderer.mainCamera().position()`。这与原版实体提交约定相同：事件姿态栈是单位矩阵，几何体通过 `blockPos - cameraPos` 平移。
