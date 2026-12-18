# 运行时实体纹理

本文介绍 `io.mikaple.crythst.client.textures.runtime` 中的运行时灰度纹理管线。它将灰度 PNG 转换为已着色的 GPU 纹理，通过原版 `TextureProvider` 立即注册到 `TextureManager`，并以 `Identifier` 或现成的 `RenderType` 形式提供给实体渲染使用。

该管线复用 [`GrayscaleColorizer`](grayscale-colorization.md) 中的纯 Java 遮罩运算。它从不触发资源包或数据包重载。

## 1. 文件

| 文件 | 作用 |
| --- | --- |
| `client/textures/runtime/RuntimeTextureKey.java` | 纯 record：规范化颜色并构建确定性的动态标识符路径。不依赖 Minecraft。 |
| `client/textures/runtime/RuntimeTextureCache.java` | 加载灰度 PNG、通过 `TextureProvider<TintedState, TextureResources>` 着色并注册，管理其生命周期。 |
| `client/textures/runtime/EntityGrayscaleTextures.java` | 面向实体的门面：`textureFor(...)` 以及 `armor`、`entityCutout`、`entitySolid`、`entityTranslucent`、物品变体。 |
| `client/textures/runtime/RuntimeArmorTextures.java` | 可选的钻石盔甲演示；除非设置 JVM 属性，否则禁用。 |
| `client/textures/runtime/mixin/EquipmentLayerRendererRuntimeTextureMixin.java` | 可选的 26.4.1 盔甲钩子，仅由 `crythst-texture.mixins.json` 加载。 |
| `resources/crythst-texture.mixins.json` | 独立的 mixin 配置，由本仓库的 `fabric.mod.json` 注册。除非设置 JVM 属性，否则其中的演示保持禁用。 |
| `test/.../RuntimeTextureCacheTest.java` | 纯键/标识符及着色工具集成测试。 |

演示使用的内置遮罩位于 `assets/crythst/textures/test/grayscale/` 下：

| 遮罩 | 尺寸 | 用途 |
| --- | --- | --- |
| `humanoid_diamond.png` | 64x32 | 人形盔甲层 1 |
| `humanoid_leggings_diamond.png` | 64x32 | 人形盔甲层 2 |
| `horse_body_diamond.png` | 64x64 | 马身体盔甲 |
| `nautilus_body_diamond.png` | 128x128 | 鹦鹉螺身体盔甲 |
| `*.png` | 16x16 | 物品遮罩 |

## 2. 快速开始

为实体层生成标识符和渲染类型：

```java
Identifier mask = Identifier.fromNamespaceAndPath(
        "crythst", "textures/test/grayscale/humanoid_diamond.png");

Identifier texture = EntityGrayscaleTextures.textureFor(mask, 0xFF55DDDD);
RenderType armorType = EntityGrayscaleTextures.armor(mask, 0xFF55DDDD);

// Two-colour variant: primary fill + outline derived from source alpha.
RenderType outlined = EntityGrayscaleTextures.armor(
        mask, 0xFF55DDDD, 0xFF0B6666);
```

对于相同的 `(source, primary, outline)` 元组，标识符是稳定的。第二次调用会返回现有标识符，不会上传另一张纹理。

`textureFor` 必须在客户端/渲染线程上运行。从其他线程使用时：

```java
EntityGrayscaleTextures.textureForAsync(mask, 0xFF55DDDD)
        .thenAccept(texture -> { /* render-thread completion */ });
```

## 3. 无重载保证

该实现有意不包含对以下内容的调用：

* `Minecraft.reloadResourcePacks()`
* `TextureManager.reload(...)`
* `ResourceManager` 重载机制
* `TextureManager.registerForNextReload(...)`

客户端 `ResourceManager` 的唯一用途是通过 `getResource(sourceId)` 读取灰度 PNG。读取资源不会启动重载。注册是直接、即时的 `TextureManager.registerProvider(id, provider)` 加 `getTexture(id)`。

这与资源包重载不同：

| 操作 | 作用 | 对生成纹理的影响 |
| --- | --- | --- |
| `/reload` 或资源包变更 | 重新读取包资源、模型、图集、着色器；原版纹理重载会重新运行纹理 provider | 运行时 provider 不在重载快照中，因此生成的纹理保持注册状态。 |
| `RuntimeTextureCache.get(...)` | 读取一张灰度 PNG、为像素着色、创建一个 GPU 纹理并注册 | 即时生效；下一帧可见 |
| `RuntimeTextureCache.clear()` / `releaseAll()` | 注销并关闭生成的纹理 | 它们消失；下一次 `get` 会创建新纹理 |

由于生成的纹理不可重载，它们在重载后也不会被重新上传。如果调用方在更改自己的调色板/配置后希望重新生成输出，则必须显式调用 `release(...)` 或 `clear()`。

## 4. 26.4.1 上传细节

Minecraft 26.4.1 移除了 `DynamicTexture` 和 `AbstractTexture`；纹理改为通过 `TextureProvider<State, Handle>` 解析，并由 `TextureHandle` 表示。

* `RuntimeTextureCache` 通过 `TextureManager.registerProvider(dynamicId, provider)` 注册 `TextureProvider<TintedState, TextureResources>`，并调用 `getTexture(dynamicId)` 强制解析，从而仍在下一渲染帧前完成上传。
* provider 在 `prepareState(...)` 中加载灰度源、着色，并通过 `TextureResources.from2dImage(label, image)` 返回 RGBA 图像；`releaseTexture(...)` 关闭该 handle，CPU 侧 `NativeImage` 在 GPU 纹理创建后即被关闭。
* `NativeImage.read(InputStream)` 始终返回 `Format.RGBA`，因此读取灰度或索引 PNG 时已经完成规范化。
* `NativeImage.getPixels()` 返回 **ARGB** int（它从内部 ABGR 布局转换而来）。因此着色直接采用 `GrayscaleColorizer` 使用的约定。
* `NativeImage.setPixel(x, y, argb)` 在 GPU 上传前将 ARGB 转换为内部 ABGR 字节顺序。
* `TextureResources.from2dImage` 使用原版 NEAREST/REPEAT 采样器分配单 mip 的 **`RGBA8_UNORM`** 纹理。**没有 mipmap**，也没有图集拼接；请绘制 UI 尺度或像素风格的盔甲遮罩，而不要期望 mip 过滤后的细节。
* 源 PNG 自身的格式不会在 GPU 上保留，因此缓存会显式重新编码为 `NativeImage.Format.RGBA`。

缓存在着色后关闭解码后的源图像。已注册的 handle 负责持有 GPU 纹理直到释放。

## 5. 缓存键与标识符

`RuntimeTextureKey` 是一个普通 record：

```java
record RuntimeTextureKey(String sourceId, int primaryColor, int outlineColor)
```

* 颜色通过 `GrayscalePalette` 规范化，因此 `0xRRGGBB` 和 `0xFFRRGGBB` 是同一个键。部分透明的调色板条目会被拒绝。
* `get(source, color)` 与 `get(source, color, color)` 是同一个键，因此单色调用和描边色相同的调用共享一张纹理。
* 动态 id 路径为 `crythst` 命名空间下的 `dynamic/entity/<sha256(source + primary + outline)>`。它在不同 JVM 和不同缓存生命周期之间都是确定性的，因此 `clear()` 之后用相同请求会产生相同标识符。
* 重复调用由 `ConcurrentHashMap` 加上创建锁保护。并发调用方无法为一个键注册两张纹理。

## 6. 线程与生命周期

`RuntimeTextureCache` 可以安全共享，但纹理创建与 GPU 交互时并非线程安全：

* `get(...)`、`release(...)` 和 `releaseAll()` 必须在 Minecraft 客户端/渲染线程上调用。否则它们会抛出 `IllegalStateException`。
* `getAsync(...)` 会检查 `Minecraft.isSameThread()`；在渲染线程上会立即完成，否则通过 `Minecraft.submit` 提交。
* `clear()` 是异步安全的形式：它会在客户端线程上调度 `releaseAll()`。

释放使用 `TextureManager.release(id)`，它会移除条目并调用 provider 的 `releaseTexture(...)` 一次。缓存不会第二次关闭 handle。

如果你的模组生成许多纹理，请注册关闭钩子：

```java
ClientLifecycleEvents.CLIENT_STOPPING.register(client ->
        EntityGrayscaleTextures.clear());
```

## 7. 26.4.1 中的钻石盔甲集成

盔甲渲染基于渲染状态。`HumanoidArmorLayer` 提取 `HumanoidRenderState`，选择 `ArmorModelSet` 模型，并在 `submit` 中调用 `EquipmentLayerRenderer.renderLayers(...)`。没有可覆盖的 `bindTexture` 调用。

`ArmorModelSet` 只选择头/胸/腿/脚模型几何体；它不包含纹理。因此钩住 `ArmorModelSet` 无法更改纹理。`HumanoidArmorLayer.renderArmorPiece` 是私有的，只在委托前选择 `EquipmentClientInfo.LayerType`。纹理查找本身发生在 `EquipmentLayerRenderer` 中，这是稳定的切入点。

有用的切入点是一对 `EquipmentLayerRenderer.renderLayers` 重载：

```java
// 9 arguments: vanilla forwards to the 11-argument method with texture = null.
renderLayers(layerType, assetId, model, state, stack, poseStack,
        collector, light, outlineColor);

// 11 arguments: explicit texture override.
renderLayers(layerType, assetId, model, state, stack, poseStack,
        collector, light, texture, outlineColor, order);
```

已经掌控提交路径的调用方可以直接传入生成的标识符：

```java
Identifier generated = EntityGrayscaleTextures.textureFor(
        Identifier.fromNamespaceAndPath(
                "crythst", "textures/test/grayscale/humanoid_diamond.png"),
        0xFF55DDDD, 0xFF0B6666);

equipmentRenderer.renderLayers(
        layerType, assetId, model, state, stack, poseStack, collector,
        light, generated, outlineColor, 1);
```

当 `generated` 为 `null` 时，这正是原版的查找路径。本仓库中的可选 mixin 在转发调用上使用 `@Redirect` 来实现这一点，而无需修改模型或原版类。

### 7.1 可选演示 mixin

该演示通过 JVM 属性选择启用；mixin 本身已在本仓库的 `fabric.mod.json` 中注册。如果你将该包复制到未列出它的模组中，请添加配置：

```json
"mixins": [
  "crythst.mixins.json",
  "crythst-texture.mixins.json"
]
```

然后设置：

```text
-Dcrythst.runtimeTextures.diamondArmor=true
```

该配置使用 `"required": false` 和 `"defaultRequire": 0`，因此如果 26.4.1 目标发生变化，钩子会记录警告而不是崩溃。未设置该属性时，钻石盔甲会通过完全原版的路径渲染。

此时 `RuntimeArmorTextures` 仅为 `minecraft:diamond` 人形盔甲层返回生成的纹理：

* `HUMANOID` / `HUMANOID_BABY` -> `humanoid_diamond.png`
* `HUMANOID_LEGGINGS` -> `humanoid_leggings_diamond.png`
* 其他所有情况 -> `null`，即原版

每次查找时都会通过 `Boolean.getBoolean` 读取该属性，因此可以在首次使用前（或由启动器）更改，而无需修改代码。演示使用 `0xFF55DDDD` 作为主色、`0xFF0B6666` 作为描边色。

在生产环境中，请将 `RuntimeArmorTextures.textureFor` 替换为以 `EquipmentClientInfo.LayerType` 和 `ResourceKey<EquipmentAsset>` 为键的自有查找，或从自定义层直接调用 `EntityGrayscaleTextures.armor(mask, color)`。

## 8. 实体渲染器与物品

对于自定义实体渲染器，在提交路径中选择生成的渲染类型：

```java
@Override
public void submit(EntityRenderState state, PoseStack poseStack,
                   SubmitNodeCollector collector, CameraRenderState camera) {
    RenderType type = EntityGrayscaleTextures.entityCutout(mask, 0xFF55DDDD);
    collector.order(0).submitModel(model, state, poseStack, type, light, ...);
}
```

可用的辅助方法：

| 辅助方法 | 原版渲染类型 |
| --- | --- |
| `armor(...)` | `armorCutoutNoCull` |
| `armorGlint(...)` | `armorCutoutNoCullGlint` |
| `entityCutout(...)` | `entityCutout`（原版中不剔除） |
| `entityCutoutCull(...)` | `entityCutoutCull` |
| `entitySolid(...)` | `entitySolid` |
| `entityTranslucent(...)` | `entityTranslucent` |
| `entityTranslucentEmissive(...)` | `entityTranslucentEmissive` |
| `itemCutout(...)` | `itemCutout` |
| `itemTranslucent(...)` | `itemTranslucent` |

原版会缓存这些渲染类型工厂的结果，因此重复调用开销很低。

**物品与实体不同。** 普通物品模型通过物品图集（`minecraft:item/...`）解析 `layer0`；模型 JSON 无法指向独立的动态纹理。要为物品使用生成的纹理，必须采取以下方式之一：

1. 编写自定义特殊模型渲染器，使用 `RenderTypes.itemCutout(dynamicId)` / `itemTranslucent(dynamicId)` 提交几何体，或
2. 构建自己的图集/精灵绑定。

`EntityGrayscaleTextures.itemCutout(...)` 为第一种方式提供渲染类型；它不会修改物品图集。

## 9. 内存开销

对于 `W x H` 像素的纹理：

* GPU：`W * H * 4` 字节（一个 RGBA8 mip 级别）。
* CPU：在着色/上传期间临时占用 `W * H * 4` 字节；`NativeImage` 在 `TextureResources.from2dImage` 上传后关闭。
* 不分配图集页；每个唯一的 `(source, colours)` 都是独立的 GPU 纹理对象。

示例：

| 尺寸 | 每张纹理的 GPU | 保留的 CPU |
| --- | --- | --- |
| 16x16 | 1 KiB | 1 KiB |
| 64x32 | 8 KiB | 8 KiB |
| 64x64 | 16 KiB | 16 KiB |
| 128x128 | 64 KiB | 64 KiB |

缓存不会自动淘汰。如果颜色是数据驱动的（玩家染料、队伍颜色等），请限制调色板数量，或在某种颜色不再使用时调用 `release(...)`/`clear()`。

## 10. 26.4.1 限制与注意事项

* **仅限渲染线程。** GPU 上传和注册不能在 worker 线程上进行；请在那里使用 `getAsync`。
* **没有 mipmap 或图集拼接。** 动态纹理是单级别的，不属于任何图集。动画纹理和 `.mcmeta` 数据不会应用。
* **没有逐帧更新。** `get` 每个键只生成一次。动画输出需要自定义 `TextureProvider`/handle；缓存 API 有意不暴露该能力。
* **无持久化。** 生成的纹理仅存在于内存中，不会写入磁盘或发送到客户端。
* **无自动资源重载。** 更改磁盘上的源 PNG 不会生效，直到资源管理器看到它（通常在资源包重载后），并且缓存条目被释放并重新生成。
* **标识符确定性基于输入。** id 仅取决于源标识符字符串和规范化颜色，而不取决于文件内容。
* **资源管理器读取可能访问磁盘。** 每个源的首次请求可能会在渲染线程上执行 I/O。如果卡顿敏感，请在需要该纹理的第一帧之前用 `getAsync` 预热。
* **演示 mixin 默认禁用。** mixin 配置已注册，但除非设置 `-Dcrythst.runtimeTextures.diamondArmor=true`，否则 `RuntimeArmorTextures` 返回 `null`。未设置该属性时，原版钻石盔甲不受影响。

## 11. 测试

纯测试在无需启动 Minecraft 的情况下覆盖键相等性、颜色规范化、标识符确定性和着色工具集成：

```bash
./gradlew test --tests 'io.mikaple.crythst.client.textures.runtime.RuntimeTextureCacheTest'
```

依赖 Minecraft 的上传路径由 `compileJava` 进行编译检查。
