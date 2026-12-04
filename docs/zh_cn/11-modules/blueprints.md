# 蓝图与投影

蓝图模块把常见 Minecraft 项目格式读成不可变体积数据。它本身不写世界；实际粘贴由世界运行时后端完成。

启用方式：

```java
CrythstModules.enable(CrythstModule.BLUEPRINT);
```

读取按内容识别，不要求模块启用；模块开关主要控制命令和可选粘贴链路。

## 支持格式

| 格式 | 扩展名 | 说明 |
| --- | --- | --- |
| Sponge Schematic v1/v2/v3 | `.schem`、`.schematic` | gzip 或原始 NBT、嵌套 `Schematic`、palette 与 VarInt 方块数据 |
| MCEdit legacy | `.schematic` | 数字 ID、`Blocks`、`Data`、`AddBlocks`、方块实体 |
| Litematica | `.litematic` | 多 region、负尺寸、打包 `BlockStates` |
| Axiom Blueprint | `.bp` | magic `182827830`、header NBT、缩略图、gzip 或原始方块 NBT |
| 原版结构 NBT | `.nbt` | `size`、`palette`、`blocks` 以及逐方块 `nbt` |
| Crythst volume NBT | `.nbt` | 通过已有 schematic 解码器兼容 |

格式检测根据文件内容判断，不仅依赖扩展名。

## 读取 API

```java
Blueprint blueprint = BlueprintReader.read(path, registryAccess);
```

其他入口：

```java
BlueprintReader.read(InputStream input, String name, RegistryAccess registries)
BlueprintReader.read(byte[] data, String name, RegistryAccess registries)
BlueprintReader.detect(path)
```

可选限制与旧 ID 映射：

```java
BlueprintReader.read(path, registryAccess, BlueprintLimits.DEFAULT,
        LegacyBlockMapper.classic());
```

## 蓝图模型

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

坐标是蓝图绝对坐标，已经包含源文件的最小偏移。

遍历：

```java
blueprint.forEachBlock(block -> {
    BlockState state = block.state();
    CompoundTag nbt = block.blockEntity();
});
```

`blockEntities()` 和 `blockEntityAt(...)` 返回 NBT 的防御性副本。

## 限制与诊断

`BlueprintLimits` 在分配大数组前检查轴长、总 cell 数、方块数和 NBT 字节数。

```java
blueprint.unknownStateCount()
blueprint.skippedBlockCount()
blueprint.warnings()
```

无法解析的 palette 项会被跳过并报告，不会让整个解码器崩溃。旧数字 ID 映射故意保守；调用方可以提供完整的 `LegacyBlockMapper`。

## 粘贴

`BlueprintPaster` 把蓝图转换成世界运行时的 `BlockChange` 批次：

```java
WorldEditResult result = BlueprintPaster.paste(
        blueprint,
        serverLevel,
        targetMin,
        WorldEditOptions.defaults().withReplaceAir(false));
```

粘贴使用当前 `WorldEditBackend`。Crythst-boost 这类原生后端会收到与普通 `/world fill` 相同的批次。

行为：

- `replaceAir == false` 只写非空气方块
- `replaceAir == true` 把空 cell 写成空气，以清空目标区域
- `updateBlockEntities()` 开启时复制方块实体 NBT
- 最大方块数和 chunk 批次限制由世界编辑器执行

## 命令

模块启用后可使用 `/blueprint` 和 `/schem`。

```text
/blueprint list
/blueprint read <file>
/blueprint paste <file> <pos> [skip-air|replace-air|silent|no-updates|all-updates]
```

文件搜索目录：

```text
<server>/schematics
<server>/blueprints
<server>/config/crythst/blueprints
```

也接受绝对路径。命令不会直接调用 `ServerLevel#setBlock`。
