# World Generation

The world-generation module adds a small custom `ChunkGenerator` layer. You implement terrain logic through `WorldGenerator`, register it by id in code, and reference it from a normal dimension datapack.

Enable it in production:

```java
CrythstModules.enable(CrythstModule.WORLDGEN);
```

Development environments enable it automatically.

## The core API

`WorldGenerator` receives one chunk at a time:

```java
@FunctionalInterface
public interface WorldGenerator {
    void generate(WorldGenContext context);
}
```

`WorldGenContext` uses chunk-local X/Z in `0..15` and absolute world Y:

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

## A simple generator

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

Register it once during mod initialization:

```java
WorldGenRegistry.register(
        Identifier.parse("example:islands"),
        (id, settings, biomeSource, seed) -> generator);
```

The factory receives serialized settings, so a datapack can create different variants from the same code.

## Dimension JSON

Create `data/<namespace>/dimension/<name>.json`:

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

The matching `data/<namespace>/dimension_type/<name>.json` must use the same `min_y` and `height` so the dimension height and generator height agree.

## Settings

`WorldGenSettings` is an immutable typed string/boolean/int/double map with NBT round-trip. A factory can read custom keys:

```java
int islandCount = settings.getInt("island_count", 8);
boolean caves = settings.getBoolean("caves", true);
double rarity = settings.getDouble("rarity", 0.25);
String palette = settings.getString("palette", "minecraft:stone");
```

## Built-in generator

`SimpleWorldGenerator` supports:

- flat terrain
- deterministic value-noise height variation
- base/filler/surface blocks
- water fill below sea level
- custom height function
- biome selector
- a code-only decoration callback

It also implements `WorldGenTerrainSampler`, so `getBaseHeight` and `getBaseColumn` are exact for it.

## Current limits

- no cave or ravine carvers
- no custom structure placement
- decorator callbacks are code-only and not serialized
- block ids in settings do not include block-state properties
- custom generators that skip `WorldGenTerrainSampler` fall back to the simple height profile for base-height queries

## Module behavior

When `WORLDGEN` is disabled, `crythst:simple` is not registered into the chunk-generator registry and a datapack referencing it fails normally. When enabled, the module registers the built-in `crythst:simple` factory and codec.
