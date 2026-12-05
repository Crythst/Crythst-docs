# 世界生成

世界生成模块提供一个简单的自定义 `ChunkGenerator` 抽象。你通过 `WorldGenerator` 实现地形逻辑，在代码里按 id 注册，然后从普通维度 datapack 里引用它。

生产环境启用：

```java
CrythstModules.enable(CrythstModule.WORLDGEN);
```

开发环境会自动启用。

## 核心 API

`WorldGenerator` 每次接收一个区块：

```java
@FunctionalInterface
public interface WorldGenerator {
    void generate(WorldGenContext context);
}
```

`WorldGenContext` 使用区块内 X/Z（`0..15`）和绝对世界 Y：

```java
context.seed()
context.chunkPos()
context.minY()
context.maxY()
context.seaLevel()
context.random()
context.heightAt(localX, localZ)
context.setBlock(localX, y, localZ, state)
context.fill(x1, y1, z1, x2, y2, z2, state)
context.fillColumn(localX, localZ, fromY, toY, state)
context.setBiome(localX, y, localZ, biome)
context.setBlockEntity(localX, y, localZ, tag)
```

## 简单生成器

```java
WorldGenerator generator = SimpleWorldGenerator.builder(64)
        .base(Blocks.STONE.defaultBlockState())
        .filler(Blocks.DIRT.defaultBlockState())
        .surface(Blocks.GRASS_BLOCK.defaultBlockState())
        .heightVariation(12)
        .heightScale(48)
        .seaLevel(63)
        .minY(-64)
        .maxY(319)
        .decorator(context -> {
            context.setBlock(0, context.heightAt(0, 0) + 1, 0,
                    Blocks.OAK_LOG.defaultBlockState());
        })
        .build();
```

在模组初始化时注册一次：

```java
WorldGenRegistry.register(
        Identifier.parse("example:islands"),
        (id, settings, biomeSource, seed) -> generator);
```

factory 会收到序列化后的 settings，因此同一份代码可以生成多个 datapack 变体。

## 维度 JSON

创建 `data/<namespace>/dimension/<name>.json`：

```json
{
  "type": "crythst:simple",
  "biome_source": {
    "type": "minecraft:fixed",
    "biome": "minecraft:plains"
  },
  "generator": "example:islands",
  "settings": {
    "min_y": -64,
    "height": 384,
    "sea_level": 63,
    "base_height": 64,
    "height_variation": 12,
    "height_scale": 48,
    "base_block": "minecraft:stone",
    "filler_block": "minecraft:dirt",
    "surface_block": "minecraft:grass_block",
    "fluid_block": "minecraft:water",
    "filler_depth": 3,
    "spawn_mobs": true
  }
}
```

配套的 `data/<namespace>/dimension_type/<name>.json` 必须使用相同的 `min_y` 和 `height`，否则维度高度与生成器高度会不一致。

## 配置

`WorldGenSettings` 是不可变的字符串/布尔/整数/浮点映射，并支持 NBT 往返。factory 可以读取自定义键：

```java
int islandCount = settings.getInt("island_count", 8);
boolean caves = settings.getBoolean("caves", true);
double rarity = settings.getDouble("rarity", 0.25);
String palette = settings.getString("palette", "minecraft:stone");
```

## 内置生成器

`SimpleWorldGenerator` 支持：

- 平坦地形
- 确定性的 value-noise 高度变化
- base/filler/surface 方块
- 海平面以下自动填水
- 自定义高度函数
- biome selector
- 仅代码可用的 decoration callback

它还实现了 `WorldGenTerrainSampler`，因此 `getBaseHeight` 和 `getBaseColumn` 是精确的。

## 当前限制

- 未实现洞穴/峡谷 carver
- 未实现自定义结构放置
- decorator callback 只存在于代码中，不会序列化
- settings 里的方块 id 不包含方块状态属性
- 不实现 `WorldGenTerrainSampler` 的自定义生成器在基础高度查询时会回退到简单高度配置

## 模块行为

`WORLDGEN` 禁用时不会把 `crythst:simple` 注册进 chunk generator registry，引用它的 datapack 会按原版未知注册项失败。启用后模块会注册内置 `crythst:simple` factory 和 codec。
