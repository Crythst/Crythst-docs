# 结构持久化

Crythst 可以保存某个维度的物理结构，并在该维度再次加载时重建它们。实现位于
`io.mikaple.crythst.integration.minecraft.storage`，有意与实时物理/渲染代码分离。

## 接入

`CrythstFabric.onInitialize()` 已经调用：

```java
StructurePersistence.register();
```

`register()` 是幂等的，并做三件事：

* `ServerLevelEvents.LOAD` – 读取该维度保存的记录，并重建缺失
  的结构。
* `ServerLifecycleEvents.BEFORE_SAVE` – 自动发现所有存活结构，并在原版写入该维度的已保存数据文件之前对其进行捕获。
* 记录一条注册消息。

不需要 mixin、配置键或 `fabric.mod.json` 更改。

## 数据文件

`StructureSavedData` 是注册为 `crythst:structures` 的普通 `SavedData`。原版按维度将其存储在：

```
<world>/data/crythst/structures.dat
```

该文件由原版的 `SavedDataStorage` 写入；Crythst 只将数据标记为脏。当前 NBT 格式版本为 `1`。

顶层：

```
Version     int
Structures  list of structure compounds
```

单个结构复合标签：

```
Id              int[4]   stable UUID (not the Bullet body id)
Pose            X,Y,Z, QX,QY,QZ,QW
Volume          bounds, solid mask, mass/material palettes, optional states
Parameters      body type, material, collision filter, collider options,
                mass scale, damping, CCD
BlockEntities   optional list of {X,Y,Z,Data} structure-local voxels
```

`SavedStructureVolume` 存储：

* 包含/排除边界的 `IntBounds3` 边界；
* 每个单元格一个实心标志；
* 每个单元格的质量和 `PhysicsMaterial`，编码为调色板加索引数组；
* 可选的方块状态调色板，使用
  `NbtUtils.writeBlockState(BlockState)` 写入，并使用
  `NbtUtils.readBlockState(HolderGetter<Block>, CompoundTag)` 读取；
* 对于没有显式状态的单元格，状态索引为 `-1`。没有状态的实心单元格在被查询时会报告 `Blocks.STONE`。

## 捕获内容

`SavedStructureVolume.fromStructure(PhysicsStructure)` 会复制：

* `BlockVoxelVolume` – 来自源维度的真实 `BlockState` 以及每个单元格的质量/材料；
* `MutableVoxelVolume` – 实心单元格、每个单元格的质量/材料，以及 `StructureBlockStates` 中保存的任何状态（玩家编辑使用的侧表）。没有侧表状态的单元格会回退到 `Blocks.STONE`。

`StructureSavedData.capture(ServerLevel, LevelPhysics)` 还会为 `BlockVoxelVolume` 结构捕获方块实体 NBT。对于每个带有方块实体的实心体素，它会精确调用：

```java
BlockEntity be = blockVoxelVolume.level().getBlockEntity(new BlockPos(x, y, z));
CompoundTag nbt = be.saveWithFullMetadata(blockVoxelVolume.level().registryAccess());
```

`saveWithFullMetadata(HolderLookup.Provider)`（26.4.1）包含 `id`、`x`、`y`、`z`
以及方块实体的自定义数据。`saveCustomOnly` 对于未来的原地重新附加来说已经足够，但会丢失自描述元数据；Crythst 使用完整形式。`MutableVoxelVolume` 没有方块实体来源。

## 恢复行为

加载时，每条记录都会使用该维度的方块注册表（`Registries.BLOCK`）解码，并通过 `LevelPhysics.createStructure(...)` 重建。保存的姿态会再次通过 `PhysicsStructure.teleport(...)` 应用，以重置两个渲染缓冲区（遗留的 `InterpolatedPose` 和 `PoseTimeline`）。碰撞体根据保存的单元格重建，因此质量、惯性和质心都与快照一致。

恢复后的体积是 `RestoredStructureVolume` 实例，由保存的快照支撑。体积本身是 `StatefulVoxelVolume`，因此在辅助 ticking 维度复制结构之前，精确的方块状态就可用，交互层也可以直接编辑它。在外表面上建造会将其扩展为新的 `MutableVoxelVolume`（见下方增长部分）。方块状态还会镜像到 `StructureBlockStates`，以兼容只读取侧表的代码。

重复保护：

* 每条记录都有一个持久 UUID；恢复的结构会在数据对象中按该 UUID 跟踪，且绝不会由同一数据实例创建两次；
* 作为第二重保护，如果某个存活结构已经具有完全相同的边界和姿态，则跳过该记录。

移除：

* `capture` 只保留 `LevelPhysics.structures()` 当前返回的结构；
* 如果某个已恢复结构从该列表中消失，它会从保存的记录中移除，并且如果其物理体仍然打开，则会关闭该物理体；
* 因此，普通的 `LevelPhysics.removeStructure(...)` 会在下一次保存时持久化为删除。

## 未持久化 / 已知限制

### 标识与生命周期

* 持久化的 UUID 是 Crythst 自己的标识。Bullet 物理体 id 和 `PhysicsStructure` 的 Java 对象标识在重新加载之间并不稳定。
* 持久化是保存时 `LevelPhysics.structures()` 中内容的快照。如果外部模组从物理世界中移除一个结构却没有关闭它，那么它会在下一次捕获时被关闭。
* 在 `ServerLevelEvents.LOAD` 之后创建的结构会在下一次保存时被捕获，但它们不会与无法恢复的记录合并。损坏或无法恢复的记录会被记录日志，然后在下次捕获时被丢弃。
* 没有跨维度链接，也没有“结构地块”所有权模型。每个维度都有自己的文件和记录。

### 方块实体

* 方块实体 NBT 会被捕获并存储，但在加载时**不会重新附加**到存活的方块实体上。恢复的结构是一个分离的体素快照，而不是插入 Minecraft 网格中的方块，因此目前没有地方可以附加它。数据仍然可以通过 `SavedStructure.blockEntities()` 获取，供未来的原地重新附加或自定义方块实体代理使用。
* 仅客户端的方块实体状态（仅渲染字段、客户端动画/tick 状态、客户端侧方块数据）不属于服务器的 `saveWithFullMetadata` 输出，也永远不会被持久化。
* 对于 `MutableVoxelVolume`，根本不存在方块实体。

### 方块状态与 ticking

* 真实状态来自 `StatefulVoxelVolume`（`BlockVoxelVolume`、`RestoredStructureVolume`）或 `StructureBlockStates` 侧表。一个侧表为空的普通 `MutableVoxelVolume` 没有状态，对于需要状态的消费者而言会被视为石头。
* `EmptyPhysicsLevel` 会先读取 `StatefulVoxelVolume.blockState`，因此恢复结构的辅助虚空维度副本会保留保存的状态。只有侧表的逻辑仍然可以通过 `StructureBlockStates` 看到相同的状态。

### 参数保真度

存活的 `PhysicsStructure` 不会暴露其碰撞过滤器、阻尼、贪婪合并或最大单元格选项。因此，`StructureParameters.from(PhysicsStructure)` 在自动发现结构时会回退到 `CollisionFilter.DEFAULT`、零阻尼和 `VoxelColliderOptions.DEFAULT`（使用结构的方块缩放）。从那时起这些值会被序列化，但无法从首次捕获之前就已存在的结构中恢复。`userData` 有意从不序列化。

### 玩家放置导致的体积增长

交互层可以在外表面上建造。它会将结构复制到一个新的 `MutableVoxelVolume` 中，其边界扩展一个单元格，重新索引物理体并刷新维度。下一次保存会捕获扩展后的体积及其新边界，因此增长在重新加载后仍然存在。

限制在于效率，而不是支持：每次向外放置都会复制整个网格并改变体积标识，这会使同步层发送新的快照。

### 多人游戏

结构快照、姿态更新和移除由 `StructureSync` / `ClientStructureCache` 同步（参见
[multiplayer-sync.md](../06-multiplayer-data/multiplayer-sync.md)）。方块状态调色板是快照的一部分，因此当 `StructureBlockStates` 中存在编辑过的 `MutableVoxelVolume` 状态时，这些状态会到达客户端。

方块实体 NBT 仍然不会通过网络发送：远程客户端看到的是方块状态，而不是保存文件中存储的方块实体负载。

### 保存开销

捕获会遍历每个存活结构的每个体素，以读取状态、质量/材料和方块实体。对于非常大的结构，这是一项保存时开销，并可能产生很大的 `.dat` 文件。第一个版本中没有大小上限或限流。

## 测试

`src/test/java/io/mikaple/crythst/integration/minecraft/storage` 包含不启动 Minecraft 服务器的纯测试：

* `SavedStructureVolumeTest` – 实心/质量/材料快照往返、NBT
  往返、边界处理，以及重建 `StructureDef` 后姿态/质量/质心的保持。
* `StructureSavedDataTest` – 通过 `NbtOps` 的 `SavedDataType` 编解码往返、
  稳定 UUID 替换、姿态和方块实体 NBT 保持、空数据，
  以及无注册表体积。

方块状态 NBT 需要真实的方块注册表，因此只由实时服务器路径覆盖，而不是这些纯测试。
