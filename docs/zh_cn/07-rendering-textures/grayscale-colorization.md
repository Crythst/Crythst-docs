# 灰度着色

本文介绍 `io.mikaple.crythst.client.textures.GrayscaleColorizer`，这是一个纯 Java 工具，可将灰度遮罩转换为使用一种或两种基色着色的图像。它只做像素运算：不涉及渲染器、`NativeImage` 或 Minecraft 类，因此可以直接进行单元测试。

关于构建在此兼容实现之上的其他更平滑、原版风格的映射（`SMOOTH_RAMP`、`VANILLA_BANDS`、`MULTIPLY`、`LINEAR_LIGHT`），参见 [`grayscale-formulas.md`](grayscale-formulas.md)。

## 1. 公式

对于一个输出 RGB 通道 `R` 和灰度遮罩值 `h`：

```text
H = 255
f(R, h) = (1 - |2h/H - 1|) * R + floor(2h/H) * (h - H/2)
```

该表达式会针对基础颜色的红、绿、蓝通道分别独立计算。源 alpha 原样复制；它不是公式的输入。

实现使用 `double` 计算权重和提升项（lift）。仅在将结果转换回整数时进行一次舍入和钳制：

```java
final double ramp = (2.0 * gray) / H;
final double weight = 1.0 - Math.abs(ramp - 1.0);
final double lift = Math.floor(ramp) * (gray - HALF_H);
final double value = weight * colorChannel + lift;
return clampToByte((int) Math.round(value));
```

对于此处产生的非负值，`Math.round(double)` 采用四舍五入（half-up）；例如 `254.5` 变为 `255`。输出始终在 `0..255` 范围内。超出 `0..255` 的输入会抛出 `IllegalArgumentException`，而不是回绕。

### 1.1 整数 h 的分段行为

令 `t = 2h/255`。则 `weight = 1 - |t - 1|`，`lift = floor(t) * (h - 127.5)`。

| `h` 范围 | `weight` | `floor(2h/255)` | 结果 |
| --- | --- | --- | --- |
| `0..127` | `2h/255` | `0` | `(2h/255) * R` |
| `128..254` | `2 - 2h/255` | `1` | `(2 - 2h/255) * R + (h - 127.5)` |
| `255` | `0` | `2` | `2 * 127.5 = 255` |

`R = 255` 和 `R = 0` 的端点与示例值：

| `h` | `f(255, h)` | `f(0, h)` | 说明 |
| --- | --- | --- | --- |
| `0` | `0` | `0` | 黑色 |
| `64` | `128` | `0` | 低段 |
| `127` | `254` | `0` | 略低于中点 |
| `128` | `255`（254.5 向上舍入） | `1`（0.5 向上舍入） | 略高于中点 |
| `192` | `191`（190.5 向上舍入） | `65` | 中段 |
| `254` | `129`（128.5 向上舍入） | `127` | 中段、接近末尾 |
| `255` | `255` | `255` | `floor(2) = 2` 强制为白色 |

因此预期的解读是：**黑色遮罩 → 黑色，中间遮罩 → 基色，白色遮罩 → 白色**。低半段将基色向黑色压暗。高半段添加越来越大的提升项，最终值使用 `floor(2) = 2`，正好落在 255。

### 1.2 127/128 不连续性

`floor(2h/255)` 在 `h = 127` 到 `h = 128` 之间从 `0` 变为 `1`。因此公式在该边界处有一个刻意的 `+0.5` 跳变：

```text
f(0, 127)   = 0.0
f(0, 128)   = 0.5
f(255, 127) = 254.0
f(255, 128) = 254.5
```

从 `h = 254` 到 `h = 255` 还有一个较大的跳变，因为 floor 项只在最后一个值处才变为 `2`。这些是所要求公式的固有特性。实现不会平滑或“修正”它们，测试会断言精确值。

## 2. 从灰度 PNG 读取 `h`

严格灰度遮罩的每个像素都满足 `r == g == b`；此时任意一个通道都是有效的 `h`。如果图像可能包含意外颜色（例如绘图软件产生的抗锯齿），请使用最大通道，以保持遮罩保守：

```java
static int grayOf(int argb) {
    int r = (argb >>> 16) & 0xFF;
    int g = (argb >>> 8) & 0xFF;
    int b = argb & 0xFF;
    return Math.max(r, Math.max(g, b)); // identical to r on a strict mask
}
```

`GrayscaleColorizer.grayOf` 正是这样实现的。当资源管线保证为严格遮罩时，也可以直接使用红色通道。

使用 ImageIO 加载时，转换为 `TYPE_INT_ARGB`，以便 `getRGB` 返回标准 ARGB，并且不要重复应用颜色配置或伽马：

```java
BufferedImage image = ImageIO.read(path);
if (image.getType() != BufferedImage.TYPE_INT_ARGB) {
    BufferedImage converted = new BufferedImage(
            image.getWidth(), image.getHeight(), BufferedImage.TYPE_INT_ARGB);
    Graphics2D g = converted.createGraphics();
    g.drawImage(image, 0, 0, null);
    g.dispose();
    image = converted;
}
int[] pixels = image.getRGB(0, 0, image.getWidth(), image.getHeight(),
        null, 0, image.getWidth());
```

Alpha 与 `h` 是分离的。遮罩值决定如何为像素着色；alpha 决定像素是否可见。两者都要保留。通常应将透明像素排除在遮罩处理之外，或原样复制。

## 3. 为遮罩着色

单个像素：

```java
int tinted = GrayscaleColorizer.tintArgb(0xFF808080, 0xFFCC4422);
```

整张图像：

```java
int[] tinted = GrayscaleColorizer.tint(sourcePixels, 0xFFCC4422);
```

`tint` 总是分配新数组。`tint` 和描边重载都不会修改其输入。

## 4. 描边处理

`tintWithOutline` 对接触空白区域的被覆盖像素使用第二种颜色，对内部使用第一种颜色：

```java
int[] result = GrayscaleColorizer.tintWithOutline(
        sourcePixels, width, height,
        primaryColor, outlineColor,
        OutlineMask.Mode.FOUR_NEIGHBOURS);
```

三参数便捷重载假设图像为正方形，并根据数组长度推断边长：

```java
int[] result = GrayscaleColorizer.tintWithOutline(sourcePixels, primary, outline);
```

### 4.1 边缘检测

`OutlineMask` 基于源 alpha 工作：

* 当像素的 alpha 大于 `alphaThreshold`（默认 `0`，即只有完全透明像素被视为空）时，该像素为**被覆盖**。
* 当被覆盖像素的至少一个邻居的 alpha 小于等于阈值时，该像素为**描边**像素。
* `Mode.FOUR_NEIGHBOURS` 检查上/下/左/右。
* `Mode.EIGHT_NEIGHBOURS` 还会检查四个对角方向。对于加号等形状，这会有所区别：其中心有四个被覆盖的正交邻居，但对角角点为透明。
* 图像外的邻居被视为透明，因此图像边框会被描边。形状内部的孔洞也会被描边。
* 完全透明的像素绝不会被描边。

你可以将遮罩复用于不同的调色板：

```java
boolean[] outline = OutlineMask.detect(
        sourcePixels, width, height, OutlineMask.Mode.EIGHT_NEIGHBOURS, 0);
```

### 4.2 为什么在着色前检测描边

从**源覆盖遮罩**而非着色结果中检测边缘：

1. 着色会改变 RGB，因此颜色差异不再可靠地表示遮罩。
2. 描边色是一种*派生*颜色。先进行边缘检测，可以更改任一调色板而不改变哪些像素是描边像素。
3. 同一 alpha 遮罩可以一致地驱动多个输出（法线贴图、自发光贴图、阴影遮罩）。

描边处理仍然由公式驱动。第二种颜色并非平涂；其通道会经过相同的 `f(R, h)`。在中灰处它呈现为描边色，而暗遮罩区域会使其变暗、亮区域会使其变亮。如果需要完全平涂的描边，那是另一种合成操作，而非本公式。

## 5. 调色板记录

`GrayscalePalette` 保存主色和描边色：

```java
GrayscalePalette palette = GrayscalePalette.of(0xFFCC4422, 0xFF221100);
int[] result = GrayscaleColorizer.tintWithOutline(
        sourcePixels, width, height, palette, OutlineMask.Mode.FOUR_NEIGHBOURS);
```

该记录会校验 alpha。`0xRRGGBB` 字面量会被规范化为不透明的 `0xFFRRGGBB`；完全不透明的值会被接受；部分透明的调色板条目会被拒绝。着色本身从不使用调色板 alpha，因为源 alpha 会被保留。

## 6. 预乘 alpha 与直通 alpha

公式假设**直通（非预乘）alpha**：RGB 与 alpha 独立存储。如果像素是预乘的：

1. 将 RGB 除以 alpha 以获得直通 RGB（当 alpha 为 `0` 时结果为 `0`）。
2. 读取 `h` 并着色。
3. 再次将 RGB 乘以 alpha。

直接对预乘 RGB 着色会产生更暗且不一致的边缘。如果源在 alpha 为 `0` 处已经丢失 RGB，则无法恢复；当这一点很重要时，请保留单独的覆盖遮罩。

## 7. Minecraft `NativeImage` 注意事项

该工具刻意不依赖 `NativeImage`。如果你要适配它，请先检查通道打包方式并解包为 ARGB。Minecraft 的 `NativeImage` 在内存中以 RGBA 存储字节；在小端机器上，`getPixel` 通常返回 `0xAABBGGRR` 形式的 int，而不是本包使用的 `0xAARRGGBB`。在未交换红蓝通道之前，不要将该 int 直接传给 `tintArgb`。

同时按上文所述转换直通/预乘 alpha。着色过程应生成直通 ARGB，与输入约定保持一致。
