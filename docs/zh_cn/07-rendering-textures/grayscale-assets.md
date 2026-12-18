# 原版钻石灰度资源

本文介绍 `src/main/resources/assets/crythst/textures/test/` 下的测试资源集。其中包含转换为严格灰度遮罩的原版 Minecraft 26.4.1 钻石装备与武器纹理、若干运行时着色公式的输出，以及一张总览图（contact sheet）。

这些遮罩是实体与装备渲染所使用的运行时纹理缓存的输入格式：单个灰度遮罩会在内存中按调色板着色并缓存结果，而不是为每种颜色各附带一张纹理。像素运算位于 `io.mikaple.crythst.client.textures.GrayscaleColorizer`；公式的深入说明参见 [`grayscale-colorization.md`](grayscale-colorization.md)。

## 1. 目录结构

```text
src/main/resources/assets/crythst/textures/test/
├── grayscale/
│   ├── sword.png
│   ├── spear.png
│   ├── ...
│   ├── humanoid.png
│   └── humanoid_leggings.png
├── color/
│   ├── sword_cyan.png
│   ├── sword_purple.png
│   ├── sword_gold.png
│   ├── chestplate_cyan.png
│   ├── humanoid_cyan.png
│   ├── sword_cyan_outline_magenta.png
│   └── humanoid_cyan_outline_magenta.png
└── grayscale_contact_sheet.png
```

所有图像均为 8 位 RGBA PNG，使用直通（非预乘）alpha。物品遮罩为 16x16，人形盔甲层为 64x32，可选的马和鹦鹉螺身体层分别为 64x64 和 128x128。

## 2. 源纹理

源文件从映射后的 26.4.1 jar 中的 `assets/minecraft/textures/...` 读取：

| Minecraft jar 中的源文件 | 灰度输出 | 尺寸 |
| --- | --- | --- |
| `item/diamond_sword.png` | `grayscale/sword.png` | 16x16 |
| `item/diamond_spear.png` | `grayscale/spear.png` | 16x16 |
| `item/diamond_pickaxe.png` | `grayscale/pickaxe.png` | 16x16 |
| `item/diamond_axe.png` | `grayscale/axe.png` | 16x16 |
| `item/diamond_shovel.png` | `grayscale/shovel.png` | 16x16 |
| `item/diamond_hoe.png` | `grayscale/hoe.png` | 16x16 |
| `item/diamond_helmet.png` | `grayscale/helmet.png` | 16x16 |
| `item/diamond_chestplate.png` | `grayscale/chestplate.png` | 16x16 |
| `item/diamond_leggings.png` | `grayscale/leggings.png` | 16x16 |
| `item/diamond_boots.png` | `grayscale/boots.png` | 16x16 |
| `entity/equipment/humanoid/diamond.png` | `grayscale/humanoid.png` | 64x32 |
| `entity/equipment/humanoid_leggings/diamond.png` | `grayscale/humanoid_leggings.png` | 64x32 |
| `item/diamond_horse_armor.png` | `grayscale/horse_armor.png` | 16x16 |
| `item/diamond_nautilus_armor.png` | `grayscale/nautilus_armor.png` | 16x16 |
| `entity/equipment/horse_body/diamond.png` | `grayscale/horse_body.png` | 64x64 |
| `entity/equipment/nautilus_body/diamond.png` | `grayscale/nautilus_body.png` | 128x128 |

最后四项是可选的额外内容，用于测试非人形装备路径。

## 3. 灰度转换

每个像素保留其直通 alpha；只重写 RGB。遮罩值 `h` 为 BT.601 亮度：

```text
h = round(0.299 * R + 0.587 * G + 0.114 * B)
```

舍入方式为四舍五入（half-up）。生成器使用精确整数运算，因此不会混入浮点舍入误差：

```text
h = (299 * R + 587 * G + 114 * B + 500) / 1000   // integer division
```

规则：

* **严格灰度：** 每个像素（包括完全透明像素）都满足 `r == g == b == h`，因此 `GrayscaleColorizer.grayOf` 可以读取任意通道。
* **Alpha 逐字节保留。** 原版纹理使用二值 alpha（0 或 255），但转换过程并不假设这一点。
* **不做预乘。** RGB 与 alpha 独立存储。透明像素保留其转换后的（隐藏）RGB，这没有影响，因为着色会复制源 alpha，透明像素仍不可见。
* 不应用任何颜色配置或伽马校正。PNG 样本被视为 sRGB 字节，与运行时读取 `NativeImage` 的方式一致。

测试资源集有意使用灰度而非法线贴图：公式只需要一个强度通道，而单个通道足以重建每种调色板的明暗层次。

## 4. 着色公式

对于基础颜色的输出通道 `R` 和 `0..255` 范围内的遮罩值 `h`：

```text
H = 255
f(R, h) = (1 - |2h/H - 1|) * R + floor(2h/H) * (h - H/2)
```

计算后的通道会四舍五入并钳制到 `0..255`。源 alpha 原样复制，从不参与公式。简而言之：黑色遮罩为黑色，中灰为基色，白色遮罩始终为白色。

## 5. 双色描边处理

`GrayscaleColorizer.tintWithOutline` 会应用两次相同公式：

1. `OutlineMask` 读取**源 alpha**，当一个被覆盖像素的至少一个四邻域（或八邻域）像素为空时，将其标记为描边像素。图像外的像素视为空，因此轮廓会被描边，而透明像素绝不会被描边。
2. 内部像素使用主色着色；描边像素使用第二种颜色着色。第二种颜色并非平涂：它同样经过 `f(R, h)`，因此其自身的明暗遮罩层次得以保留。
3. 完全透明的像素原样复制。

仓库中的示例使用青色（`0x00FFFF`）作为主色、洋红色（`0xFF00FF`）作为描边色：

```text
color/sword_cyan_outline_magenta.png
color/humanoid_cyan_outline_magenta.png
```

## 6. 运行时纹理缓存

每帧渲染装备时不能重新对 PNG 着色。运行时纹理缓存以 `(遮罩标识, 调色板)` 为键，存储已着色的 `NativeImage`/纹理句柄：

* 每个装备槽位/层对应一个灰度遮罩（头盔、胸甲、护腿、靴子、马身体、鹦鹉螺身体）。
* 每种材质/颜色变体对应一个调色板。主色为材质颜色；可选的描边色用于轮廓处理。
* 缓存在渲染线程上首次使用时填充，同一张着色纹理会被所有穿戴该组合的实体复用。
* 由于遮罩带有原版 alpha，缓存纹理可以完全像原版装备纹理那样合成，包括 `humanoid` 与 `humanoid_leggings` 的层拆分。

`GrayscaleColorizer` 有意不依赖 Minecraft。客户端适配器将 `NativeImage` 的 RGBA 字节转换为 ARGB，调用着色工具，然后再转换回来；通道顺序的陷阱参见 [`grayscale-colorization.md`](grayscale-colorization.md) 第 7 节。

## 7. 测试颜色与期望值

测试输出使用以下基础颜色：

| 名称 | ARGB |
| --- | --- |
| 青色 | `0xFF00FFFF` |
| 紫色 | `0xFF8000FF` |
| 金色 | `0xFFFFD700` |
| 洋红色（描边） | `0xFFFF00FF` |

在选定遮罩值下的期望通道值（来自 `GrayscaleColorizer.tintChannel`，并在 `GrayscaleAssetsTest` 中加以断言）：

| 颜色 | `h = 0` | `h = 64` | `h = 128` | `h = 192` | `h = 255` |
| --- | --- | --- | --- | --- | --- |
| 青色 `#00FFFF` | `#000000` | `#008080` | `#01FFFF` | `#41BFBF` | `#FFFFFF` |
| 紫色 `#8000FF` | `#000000` | `#400080` | `#8001FF` | `#8041BF` | `#FFFFFF` |
| 金色 `#FFD700` | `#000000` | `#806C00` | `#FFD701` | `#BFAB41` | `#FFFFFF` |

测试中的精确校验和来自原版源文件：宽度、高度、alpha 总和、被覆盖像素数，以及被覆盖像素上 BT.601 遮罩值的总和。这样无需嵌入原版纹理字节即可验证 alpha 通道和转换公式。

## 8. 重新生成资源

`tools/grayscale_assets.py` 无第三方依赖（仅使用标准库），可自行解码调色板、灰度、RGB 和 RGBA PNG：

```bash
# Write all grayscale, colour and contact-sheet images.
python3 tools/grayscale_assets.py

# Only decode and print the checksum table (no files written).
python3 tools/grayscale_assets.py --check
```

当映射后的 jar 位于其他位置时，使用 `--jar <path>`。默认路径是本项目使用的 26.4.1 Fabric Loom 缓存。

最后运行资源测试：

```bash
./gradlew test --no-daemon --tests '*GrayscaleAssetsTest*'
```

`grayscale_contact_sheet.png` 将 16 个遮罩按字母顺序排列成 4 列网格，置于深色棋盘格背景上，以便看清透明像素；每个单元格按能容纳 128x128 的最大整数倍缩放。
