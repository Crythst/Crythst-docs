# Blueprints and Schematics

The blueprint module reads common Minecraft project formats into an immutable volume. It does not write blocks itself; the world runtime backend performs the actual paste.

Enable it with:

```java
CrythstModules.enable(CrythstModule.BLUEPRINT);
```

Reading is content-based and does not require the module to be enabled. The module switch controls commands and the optional paste path.

## Supported formats

| Format | Extensions | Notes |
| --- | --- | --- |
| Sponge Schematic v1/v2/v3 | `.schem`, `.schematic` | gzip or raw NBT, nested `Schematic` root, palette and VarInt block data |
| MCEdit legacy | `.schematic` | numeric IDs, `Blocks`, `Data`, `AddBlocks`, tile entities |
| Litematica | `.litematic` | multiple regions, negative sizes, packed `BlockStates` |
| Axiom Blueprint | `.bp` | magic `182827830`, header NBT, thumbnail, gzip or raw block NBT |
| Vanilla structure NBT | `.nbt` | `size`, `palette`, `blocks` and per-block `nbt` |
| Crythst volume NBT | `.nbt` | compatibility path through the existing schematic decoder |

Format detection checks the payload, not only the file extension.

## Reader API

```java
Blueprint blueprint = BlueprintReader.read(path, registryAccess);
```

Other entry points:

```java
BlueprintReader.read(InputStream input, String name, RegistryAccess registries)
BlueprintReader.read(byte[] data, String name, RegistryAccess registries)
BlueprintReader.detect(path)
```

Optional limits and legacy mapping:

```java
BlueprintReader.read(path, registryAccess, BlueprintLimits.DEFAULT,
        LegacyBlockMapper.classic());
```

## Blueprint model

```java
blueprint.name()
blueprint.format()
blueprint.sizeX(); blueprint.sizeY(); blueprint.sizeZ()
blueprint.minX(); blueprint.minY(); blueprint.minZ()
blueprint.maxX(); blueprint.maxY(); blueprint.maxZ()
blueprint.blockCount()
blueprint.palette()
blueprint.blockEntities()
blueprint.stateAt(x, y, z)
blueprint.hasBlock(x, y, z)
```

Coordinates are absolute blueprint coordinates and already include the source file's minimum offset.

Iteration:

```java
blueprint.forEachBlock(block -> {
    BlockState state = block.state();
    CompoundTag nbt = block.blockEntity();
});
```

`blockEntities()` and `blockEntityAt(...)` return defensive NBT copies.

## Limits and diagnostics

`BlueprintLimits` checks axis size, total cells, block count and NBT bytes before allocating large arrays.

```java
blueprint.unknownStateCount()
blueprint.skippedBlockCount()
blueprint.warnings()
```

Unknown palette entries are skipped and reported instead of crashing the decoder. The legacy numeric-ID mapper is deliberately conservative; callers can supply a complete `LegacyBlockMapper`.

## Pasting

`BlueprintPaster` converts a blueprint into world-runtime `BlockChange` batches:

```java
WorldEditResult result = BlueprintPaster.paste(
        blueprint,
        serverLevel,
        targetMin,
        WorldEditOptions.defaults().withReplaceAir(false));
```

The paste uses the active `WorldEditBackend`. A native backend such as Crythst-boost therefore receives the same batch as a normal `/world fill`.

Behavior:

- `replaceAir == false` writes only non-air blueprint cells
- `replaceAir == true` writes empty cells as air to clear the target volume
- block-entity NBT is copied when `updateBlockEntities()` is enabled
- max-block and chunk-batch limits are enforced by the world editor

## Commands

`/blueprint` and `/schem` are available when the module is enabled.

```text
/blueprint list
/blueprint read <file>
/blueprint paste <file> <pos> [skip-air|replace-air|silent|no-updates|all-updates]
```

Files are resolved from:

```text
<server>/schematics
<server>/blueprints
<server>/config/crythst/blueprints
```

Absolute paths are accepted. The command never calls `ServerLevel#setBlock` directly.
