# 多人方块实体同步（协议 v3）

Crythst 会为物理结构复制方块实体 NBT 和瞬态动画状态。因此，远程客户端可以用
真实的 `BlockEntityRenderer` 渲染告示牌、旗帜、床、头颅、箱子和模组方块实体，
并且箱盖会跟随服务端的开启者数量。

本页是 [`multiplayer-sync.md`](multiplayer-sync.md) 的方块实体扩展。几何、姿态、
会话和移除语义保持不变；协议版本现在为 **3**。

## 发送内容

| 数据 | 通道 | 时机 |
| --- | --- | --- |
| 物理体的完整方块实体映射 | `crythst:structure_block_entities` | 新物理体、几何/体积变化、玩家加入或完整重新同步 |
| 脏新增/NBT 变化 | `crythst:structure_block_entities` | 方块实体 NBT 变化 |
| 箱子开启者计数 | `crythst:structure_block_entities` | 箱盖打开/关闭（省略 NBT） |
| 移除的位置 | `crythst:structure_block_entities` | 方块实体被销毁或被过滤掉 |
| 无方块实体 | 无数据包 | 几何快照清除客户端映射 |

方块实体数据**绝不会每 tick 发送**。服务器仅在 `PhysicsStructure#blockEntityRevision()`
变化时，或箱子开启者计数变化时，才捕获实时映射，然后发送最小的脏集合。

## 线上格式

### `StructureBlockEntityPayload`（S2C）

```text
VarInt   protocolVersion      // must equal 3
VarLong  syncId               // same session as the geometry snapshot
VarInt   updateCount
  repeated StructureBlockEntityUpdate
```

### `StructureBlockEntityUpdate`

一个物理体某个修订版本的一个片段。

```text
VarLong  bodyId
VarLong  baseRevision         // ignored for replace; required to match on dirty
VarLong  revision             // new revision
boolean  replace              // true on every fragment of a full replacement
VarInt   partIndex            // 0-based
VarInt   partCount
VarInt   entryCount
  repeated entry:
    VarInt   x, y, z          // structure-local voxel, relative to bounds.min
    boolean  hasNbt
    NBT      data             // omitted for animation-only updates
    VarInt   openCount + 1    // 0 = no animation; 1.. = chest opener count
VarInt   removedCount
  repeated removed:
    VarInt   x, y, z
```

局部坐标使用与 `StructureSnapshot.bounds()` 和体素单元数组相同的空间：
`(0,0,0)` 是 `bounds.min`。`hasNbt == false` 的条目仅更新瞬态状态，并保留客户端
现有的 NBT（用于箱子打开/关闭）。

大型物理体会按条目粒度拆分为 `partCount` 个片段。完整替换会在每个片段上设置
`replace = true`；第 0 部分启动累加器，最后一部分提交新的不可变映射。脏更新
通常具有 `partCount = 1` 和 `replace = false`；如果脏集合大到需要分片，所有
部分共享相同的 `baseRevision`，并在最后一部分原子性应用。

## 服务端脏追踪

`StructureSyncServer` 会为每个世界和物理体保留：

- 最后一次成功发布的方块实体映射，
- 其全局单调递增的修订版本，
- 结构的 `blockEntityRevision` 和箱子开启者计数（每个 tick 检查，除非有变化，
  否则不重新读取 NBT）。

`StructureBlockEntityDelta.compute(...)` 产生：

- **新增**条目：完整 NBT；
- **NBT 变化**条目：完整 NBT；
- **仅动画变化**条目：开启者计数，`hasNbt = false`；
- 不再存在的方块实体的**移除**位置。

源映射从 `EmptyPhysicsLevel#captureBlockEntities` 和
`#captureBlockEntityOpenCounts` 捕获，在没有辅助世界时以持久化边表
（`StructureBlockEntityData`）作为回退。捕获是非加载式的，只访问已注册的方块
实体位置。

如果结构的几何发生变化或获得新的物理体 id（分裂/合并），服务端会丢弃旧的方块
实体状态，并在几何快照之后发送完整替换。当 `structure_remove` 或替换几何到达
时，结构移除会移除客户端上该物理体的 NBT。

## 客户端缓存

`ClientStructureCache` 为每个物理体 id 存储一个不可变的
`ClientBlockEntitySnapshot`。每个条目以 `StructureVoxelPos`（物理体 id + 局部
体素）为键，并包含：

- NBT 的防御性副本，
- 瞬态开启者计数，
- 该映射所代表的物理体修订版本，
- 一个单独的 `dataRevision`，仅在 NBT 或条目集合变化时改变。渲染器会为仅动画
  更新复用合成方块实体，因此正在运动的箱盖不会突然关闭。

渲染器只读取此缓存；数据包处理和渲染线程读取都发生在客户端线程上。API 可通过
`ClientStructureContainer#blockEntities(bodyId)` 和
`#blockEntityAt(bodyId, x, y, z)`，以及静态 `ClientStructureCache` 访问器使用。

应用规则：

- 具有另一个 `syncId` 的更新会被忽略；
- 未知物理体 id 会被忽略；
- 仅当 `baseRevision` 等于缓存修订版本时，才应用脏更新；
- 不匹配时会丢弃该物理体缓存的 NBT，并请求受速率限制的完整重新同步，而不是
  混合渲染新旧物品栏/告示牌数据；
- 物理体的几何快照会先清空其方块实体映射；
- `structure_remove` 和完整快照重置会清除方块实体以及任何进行中的片段累加器。

## 渲染

`StructureBlockEntityRenderer` 使用两个来源：

- 单人：`StructureBlockSnapshots.Snapshot`（集成服务器）；
- 多人：几何/姿态使用 `ClientStructureSnapshot`，NBT/动画使用
  `ClientBlockEntitySnapshot`。

它会用 `BlockEntity.loadStatic(...)` 重建合成的原版/客户端 `BlockEntity`，在
旋转和缩放后的结构体素处提交原版渲染状态，并根据联网的开启者计数驱动
`ChestBlockEntity.triggerEvent(1, ...)`。箱盖控制器仅在箱盖实际移动时才会被
tick。

## 限制与带宽

`StructureSyncLimits` 中的新常量：

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `MAX_BLOCK_ENTITY_ENTRIES` | 4,096 | 每个结构保留的条目数 |
| `MAX_BLOCK_ENTITY_ENTRIES_PER_UPDATE` | 2,048 | 一个片段中的条目数 |
| `MAX_BLOCK_ENTITY_REMOVALS_PER_UPDATE` | 4,096 | 一个片段中的移除数 |
| `MAX_BLOCK_ENTITY_PARTS` | 1,024 | 一个物理体修订版本的片段数 |
| `MAX_BLOCK_ENTITY_UPDATES_PER_PAYLOAD` | 1,024 | 每个数据包的片段数 |
| `MAX_BLOCK_ENTITY_ENTRY_BYTES` | 64 KiB | 超过此值的单个 NBT 标签会被跳过 |
| `MAX_BLOCK_ENTITY_BYTES_PER_STRUCTURE` | 256 KiB | 每结构 NBT 预算 |
| `MAX_BLOCK_ENTITY_UPDATE_BYTES` | 256 KiB | 超过此值的单个片段会被拒绝 |
| `TARGET_BLOCK_ENTITY_BATCH_BYTES` | 512 KiB | 软负载目标 |

超大条目会被跳过并计数（`StructureSync.serverStatusText()` 中的
`blockEntitySkipped`）；结构其余部分仍会同步。无法容纳的物理体绝不会作为单个
超大包发送。脏集合通常只有少量条目，打开/关闭循环只有几个字节，因为箱子 NBT
不会被重新发送。

## 诊断

`StructureSync.clientStatusText()` 现在报告：

```text
blockEntityBodies= blockEntityEntries= blockEntityRevision=
blockEntityPayloads= blockEntityEntriesApplied=
blockEntityDesyncs= unknownBlockEntityIds=
```

`StructureSync.serverStatusText()` 报告 `blockEntityPayloads`、
`blockEntityFragments`、`blockEntityEntries` 和 `blockEntitySkipped`。

## 限制

- **模组方块实体只能在其 NBT 可移植的范围内移植。** 如果某个方块实体的渲染器
  需要实时的世界/等级状态、已注册能力、打开的菜单，或 `saveWithFullMetadata`
  中不存在的数据，那么仅靠 NBT 无法复现。无效或未知 NBT 会被渲染器跳过，并
  回退到方块模型。
- **没有方块实体通道的客户端会被跳过。** 服务器会检查
  `ServerPlayNetworking.canSend(player, StructureBlockEntityPayload.TYPE)`，并为
  旧客户端省略方块实体；几何和姿态同步继续进行。
- **没有实时容器交互。** 此同步让箱子物品栏、告示牌文本和类似数据能够正确
  渲染；它不是服务器权威的远程容器 GUI。从远程客户端移动物品不在范围内。
- **每条目/每结构上限可能省略非常大的方块实体**（例如带有巨量写入内容的书，
  或超大模组标签）。这些条目会在诊断中报告，并回退到方块模型。
- **除箱子开启者计数之外的瞬态状态未建模。** 末影箱和潜影盒使用私有动画控制
  器，并保持静态。
- **NBT 修订版本是按服务器会话的。** 完整重新同步会以当前修订版本重新发送每个
  已发布的方块实体映射；客户端绝不会跨会话插值或合并方块实体状态。
- **C2S 请求仍是唯一的恢复通道。** 基础修订版本不匹配会触发现有的速率限制
  `structure_request`；没有单独的仅方块实体重新同步请求，因此恢复需要一次完整
  几何同步。

## 测试

```bash
./gradlew test --tests 'io.mikaple.crythst.network.structure.StructureBlockEntitySyncTest' \
  --tests 'io.mikaple.crythst.client.network.ClientBlockEntityCacheTest' --no-daemon
```

测试覆盖编解码器往返（NBT、仅动画条目、移除）、协议版本拒绝、脏集合差异、
分片/部分上限、超大条目拒绝、过期基础修订版本处理、过期物理体移除以及几何重置
清除。
