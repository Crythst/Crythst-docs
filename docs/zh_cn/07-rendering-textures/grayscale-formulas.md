# 灰度公式

本文介绍由 `io.mikaple.crythst.client.textures.SmoothGrayscaleColorizer` 和 `GrayscaleFormula` 实现的其他灰度到颜色映射。原有的 `GrayscaleColorizer` 及其公式保持不变；`GrayscaleFormula.LEGACY` 委托给它们，结果逐位相同。

目标是回答一个实际问题：原公式是分段的，且有可见跳变，那么能否在不破坏现有调用方的前提下，用不同的映射生成更平滑和/或更接近原版 Minecraft 外观的纹理？

**简短回答：**

* **原版风格装备与盔甲的推荐默认值：使用四个色带的 `VANILLA_BANDS`。** 它将遮罩量化为黑色、暗主色、主色和带色调的近白色高光，这比连续渐变更接近 Minecraft 的调色板渐变明暗。对于非常小的图标或低对比度遮罩，使用三个色带。
* **当目标是平滑而非原版还原度时的推荐默认值：`SMOOTH_RAMP`。** 它是 C1 连续的，并消除了旧公式的两处跳变。
* 为兼容性和现有资源保留 `LEGACY`。
* 当遮罩是明暗渐变，且其最亮的手工明暗就是基色（而非白色）时，使用 `MULTIPLY`。
* 如需具有白色端点的线性、对比度更高的渐变，使用 `LINEAR_LIGHT`。

## 1. 通用假设

对每个公式：

```text
h in [0, 255]      grayscale mask value
H = 255
t = h / H
R                  one channel of the base colour, in [0, 255]
```

每个输出 RGB 通道都根据对应的基色通道独立计算。源 alpha 原样复制。基色的 alpha 被忽略。像素按**直通（非预乘）alpha**处理；不会进行预乘或除以 alpha 的操作。

遮罩的预期解读为：

| 遮罩 | 含义 |
| --- | --- |
| `h = 0` | 最暗的明暗 |
| `h ≈ 127.5` | 基色/主色 |
| `h = 255` | 最亮的明暗 |

## 2. 各公式

### 2.1 `LEGACY` — 原公式，未更改

```text
f_legacy(R, h) = (1 - |2h/H - 1|) * R + floor(2h/H) * (h - H/2)
```

整数 `h` 的分段形式：

| `h` | 结果 |
| --- | --- |
| `0..127` | `(2h/255) * R` |
| `128..254` | `(2 - 2h/255) * R + (h - 127.5)` |
| `255` | `255`，因为 `floor(2) = 2` |

这就是用户指定的公式，原样保留，包括 `h = 127/128` 处的 `+0.5` 跳变以及 `h = 254/255` 处的大幅跳变。它在高半段还是非单调的：对于基色通道 `R = 255`，输出从 `h = 128` 的 `255` 下降到 `h = 254` 的 `129`，然后在 `h = 255` 处跳回 `255`。

`SmoothGrayscaleColorizer.tintChannel(..., LEGACY, ...)` 直接调用 `GrayscaleColorizer.tintChannel`，因此不存在会产生偏差的第二份实现。

### 2.2 `SMOOTH_RAMP` — C1 连续的 smoothstep 渐变

定义三次 smoothstep

```text
S(u) = u^2 * (3 - 2u),   0 <= u <= 1
S'(u) = 6u(1 - u)
```

则

```text
f_smooth(R, h) = S(2t) * R                       for t <= 1/2
               = R + S(2t - 1) * (255 - R)       for t >  1/2
```

性质：

* `f_smooth(R, 0) = 0` —— 黑色。
* `f_smooth(R, 255) = 255` —— 对每个 `R` 都是白色。
* `f_smooth(R, 127) = f_smooth(R, 128) = R` —— 基色，且中间没有跳变。
* `S'(0) = S'(1) = 0`；因此两半在连接处的导数均为零，所以渐变在 `h = 127.5` 处是 C1 的。端点也是平坦的。
* 该渐变是单调的。相邻整数遮罩值之间的最大输出步长为 sRGB 空间中的 3 个级别（在线性 sRGB 混合中为 5 个，包含舍入），而 `LEGACY` 在接近白色处的跳变可达 128 个级别。

对于 `R = 255`，高半段为恒定白色。这是有意为之：基色已经是最亮的可能值，因此没有进一步提升到白色的空间。

### 2.3 `VANILLA_BANDS` — 量化的调色板渐变

原版盔甲和装备通常是调色板替换：由少量平坦的明暗色调（`PalettedPermutations`、纹饰调色板）组成的小型调色板，而不是平滑的解析渐变。本公式复现了这种特征。

对于 `n` 个色带：

```text
band = min(n - 1, floor(h * n / 256))
```

除法使用 `256` 而不是 `255`，因此最后一个色带包含 `h = 255`，且各色带宽度相等。使用默认值 `n = 4` 时：

| 色带 | `h` 范围 | 输出 |
| --- | --- | --- |
| 0 | `0..63` | 黑色（`0`） |
| 1 | `64..127` | 暗主色（`0.5 * R`） |
| 2 | `128..191` | 主色（`R`） |
| 3 | `192..255` | 高光（`R + 0.75 * (255 - R)`） |

使用 `n = 3` 时：

| 色带 | `h` 范围 | 输出 |
| --- | --- | --- |
| 0 | `0..85` | 黑色 |
| 1 | `86..170` | 主色 |
| 2 | `171..255` | 高光 |

接受 3 到 8 个色带。对于 `n >= 4`，中间色带从 `0.5R` 逐步过渡到 `R`；例如 `n = 5` 使用 `0.5R`、`0.75R`、`R`。顶部色带始终是向白色混合 75% 的结果，因此它保留主色的色相，而不会变成纯白。纯白主色会产生纯白高光。

为什么使用带色调的高光而不是纯白？原版最亮的明暗通常是材质颜色的极浅色调（钻石为浅蓝色、金为淡金色），而非中性白。75% 的混合是一种折中：接近白色，但仍能辨认出青色、紫色等。如果需要平坦的纯白顶部色带，请使用白色主色或修改 `VANILLA_HIGHLIGHT_MIX`。

四色带映射是 16×16 物品图标和盔甲层的推荐默认值。当遮罩的不同级别很少或图标非常小时，三色带映射更好；否则黑色色带可能会吞掉过多细节。对于有噪点或抗锯齿的遮罩，量化按设计就是可见的；此时应改用 `SMOOTH_RAMP`。

### 2.4 `MULTIPLY` — 保留色相的盔甲明暗

```text
f_multiply(R, h) = round(R * t)
```

`h = 0` 为黑色，`h = 255` 正好是基色。没有白色高光。当灰度图像本身已经是明暗渐变（从暗缝到受光表面）且主色为受光颜色时，这很有用。由于每个通道都按相同因子缩放，色相被精确保留。如果主色较浅，则在满遮罩值处结果自然接近白色。

对于“为盔甲着色但保留手工明暗”的工作流，这是最佳选择；在这种情况下，添加白色顶部色带会冲淡材质颜色。

### 2.5 `LINEAR_LIGHT` — 带加性白色高光的线性渐变

```text
f_linear_light(R, h) = 2t * R                       for t <= 1/2
                     = R + (2t - 1) * (255 - R)     for t >  1/2
```

它在低半段是 `MULTIPLY`，随后在高半段叠加加性白色高光。它在 `h = 255` 处达到白色，没有 floor 跳变，并且比 smoothstep 渐变保留更多对比度。代价是在基色处存在斜率变化（C0，而非 C1），这在小型纹理中通常不可见，但对于大型渐变可能有影响。

`LINEAR_LIGHT` 比 `SMOOTH_RAMP` 更接近原公式的形状（尤其是在 `h = 128` 附近），同时仍消除了 `h = 254/255` 处的不连续性。

## 3. 示例值

下表展示了青色（`#00FFFF`）在代表性遮罩值下的 RGB 输出。对比图包含紫色和白色的相同行。

| `h` | `LEGACY` | `SMOOTH_RAMP` | `VANILLA3` | `VANILLA4` | `MULTIPLY` | `LINEAR_LIGHT` |
| --- | --- | --- | --- | --- | --- | --- |
| `0` | `0,0,0` | `0,0,0` | `0,0,0` | `0,0,0` | `0,0,0` | `0,0,0` |
| `64` | `0,128,128` | `0,128,128` | `0,0,0` | `0,128,128` | `0,64,64` | `0,128,128` |
| `127` | `0,254,254` | `0,255,255` | `0,255,255` | `0,128,128` | `0,127,127` | `0,254,254` |
| `128` | `1,255,255` | `0,255,255` | `0,255,255` | `0,255,255` | `0,128,128` | `1,255,255` |
| `192` | `65,191,191` | `130,255,255` | `191,255,255` | `191,255,255` | `0,192,192` | `129,255,255` |
| `255` | `255,255,255` | `255,255,255` | `191,255,255` | `191,255,255` | `0,255,255` | `255,255,255` |

### 视觉对比

青色、`sword` / `chestplate` / `humanoid` 遮罩以及传递曲线：

![青色对比图](/assets/grayscale/comparison_sheet_cyan.png)

紫色：

![紫色对比图](/assets/grayscale/comparison_sheet_purple.png)

白色主色（原版顶部色带变为纯白）：

![白色对比图](/assets/grayscale/comparison_sheet_white.png)

传递曲线使不连续性更容易观察。`LEGACY` 在中间附近有一个小台阶，在最右侧有一个大台阶；`SMOOTH_RAMP` 是干净的 S 形曲线；原版各行是平坦的色带：

![传递曲线](/assets/grayscale/transfer_curves.png)

两个连续公式的伽马对比（青色到白色渐变，sRGB 与线性空间混合）：

![伽马对比](/assets/grayscale/gamma_comparison.png)

## 4. 伽马感知混合

`SmoothGrayscaleColorizer.BlendSpace` 选择向黑色或白色插值的方式：

* `SRGB`（默认）直接混合存储的 8 位 sRGB 值。
* `LINEAR` 使用标准 IEC 61966-2-1 sRGB 传递函数解码两个端点，在线性光空间中混合，然后重新编码为 8 位 sRGB。

辅助函数为：

```text
decode(c) = c / 12.92                                if c <= 0.04045
          = ((c + 0.055) / 1.055)^2.4                otherwise

encode(x) = 12.92 * x                                if x <= 0.0031308
          = 1.055 * x^(1/2.4) - 0.055                otherwise
```

其中 `c = channel / 255`，`x` 为线性光。端点和基色不变；中间调会变亮（例如，`h = 64` 处的 `R = 128` 在线性空间中变为 `93`，而在 sRGB 空间中为 `64`）。

伽马感知混合仅应用于 `SMOOTH_RAMP` 和 `LINEAR_LIGHT`。旧公式、量化原版色带和乘法公式定义在 8 位 sRGB 空间中，会忽略混合空间。这是有意为之：

* `LEGACY` 必须保持逐位精确。
* 原版调色板以具体的 8 位颜色制作；将其线性化会改变调色板，并不再匹配原版外观。
* `MULTIPLY` 是直接的通道缩放，而不是两种颜色之间的混合。

对于发光、淡出或大型平滑渐变的物理正确合成，使用 `LINEAR`。当需要匹配手工调色板值和现有资源时，使用 `SRGB`。它是可选的：默认值会重现简单、可预测的 8 位结果。

## 5. 选择公式

| 目标 | 公式 | 说明 |
| --- | --- | --- |
| 现有纹理与兼容性 | `LEGACY` | 精确的旧值；保留 127/128 和 254/255 跳变。 |
| 原版风格盔甲/装备 | `VANILLA_BANDS`，4 个色带 | 原版外观的推荐默认值。带色调的近白色顶部色带。 |
| 非常小或低对比度的图标 | `VANILLA_BANDS`，3 个色带 | 比四个色带的细节损失更少。 |
| 平滑渐变、发光、实体皮肤 | `SMOOTH_RAMP` | C1、单调、无跳变。 |
| 为手工明暗着色且不引入白色 | `MULTIPLY` | 保留色相；`h = 255` 为基色。 |
| 具有白色端点的高对比度渐变 | `LINEAR_LIGHT` | 在基色处为 C0，但没有 floor 跳变。 |

实用规则：

1. 如果源纹理已经看起来像原版调色板美术（少量平坦色调），使用四个色带的 `VANILLA_BANDS`。
2. 如果源是照片式或抗锯齿的渐变，使用 `SMOOTH_RAMP`。
3. 如果源是明暗遮罩且白色高光看起来不对，使用 `MULTIPLY`。
4. 仅在需要与旧输出兼容时使用 `LEGACY`。

## 6. API 示例

单个通道：

```java
int red = SmoothGrayscaleColorizer.tintChannel(
        baseRed, mask, GrayscaleFormula.SMOOTH_RAMP);

int vanillaRed = SmoothGrayscaleColorizer.tintChannel(
        baseRed, mask, GrayscaleFormula.VANILLA_BANDS, 4);
```

单个像素：

```java
int tinted = SmoothGrayscaleColorizer.tintArgb(
        sourceArgb, 0xFF00FFFF, GrayscaleFormula.VANILLA_BANDS);
```

整张图像：

```java
int[] tinted = SmoothGrayscaleColorizer.tint(
        sourcePixels, 0xFF8000FF, GrayscaleFormula.SMOOTH_RAMP);
```

带描边色：

```java
int[] tinted = SmoothGrayscaleColorizer.tintWithOutline(
        sourcePixels, width, height,
        primaryColor, outlineColor,
        GrayscaleFormula.SMOOTH_RAMP,
        OutlineMask.Mode.FOUR_NEIGHBOURS);
```

带伽马感知混合和显式色带数量：

```java
int[] tinted = SmoothGrayscaleColorizer.tint(
        sourcePixels, 0xFF00FFFF,
        GrayscaleFormula.SMOOTH_RAMP, 4,
        SmoothGrayscaleColorizer.BlendSpace.LINEAR);
```

所有 `tint` 和 `tintWithOutline` 重载都会分配新数组，并且不修改其输入。完全透明的像素由描边重载逐字节复制。

## 7. 测试与生成的资源

测试：

* `SmoothGrayscaleColorizerTest` 覆盖端点、基色中点、旧公式精确性、单调性、相邻步长连续性、色带边界、可配置色带数量、alpha 保留、非变异、描边处理和伽马感知混合。
* `SmoothGrayscaleColorizerAssetsTest` 加载每个生成的 PNG 并与 Java 公式比较，因此 Python 资源生成器与 Java 实现不会产生偏差。

资源生成器：

```bash
python3 tools/grayscale_formula_assets.py
```

它读取 `textures/test/grayscale/` 中已提交的遮罩，并写入 `textures/test/color_smooth/`：

* 三个遮罩（`sword`、`chestplate`、`humanoid`）；
* 三种颜色（`cyan`、`purple`、`white`）；
* 六种公式变体（`legacy`、`smooth`、`vanilla3`、`vanilla4`、`multiply`、`linear_light`）；
* 每种颜色的对比图、`transfer_curves.png` 和 `gamma_comparison.png`。

这些资源有意从现有灰度遮罩生成，而不是从 Minecraft jar 生成，因此该工具无需游戏安装即可运行。

## 8. 与原版调色板的关系

原版的装备纹理、纹饰和盔甲层通常使用 `PalettedPermutations` 或硬编码的调色板渐变：索引图像被重新映射为一小组材质颜色。这就是它们看起来像少数平坦明暗色带而非连续渐变的原因。

`VANILLA_BANDS` 是本包中最接近的匹配。它仍然是标量映射，而不是真正的调色板替换：它无法知道两个不同的遮罩值属于两个不同的手工调色板条目。若要与原版调色板精确匹配，真正的索引调色板路径仍然更可取。对于生成或由灰度派生的装备，`VANILLA_BANDS` 以少得多的机制提供了相同的视觉语言。

对于需要其精确输出的调用方，原公式仍然可用且未更改。
