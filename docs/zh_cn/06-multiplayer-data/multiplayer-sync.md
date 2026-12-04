# 多人结构同步（v3）

Crythst 可以将服务端物理结构镜像到客户端。服务器拥有权威的物理体和体素体积；
客户端接收不可变快照，并在不接触服务端 `Level`、Bullet 世界或原生物理体的情况下
渲染它们。

这个初始协议版本有意保持务实：

- 加入 / 维度切换 / 显式请求时发送完整快照，
- 每个 tick 结束时发送新增、移除、体积变化和姿态的差异，
- 紧凑调色板 + VarInt 体素单元，
- 在原版约 1 MiB 自定义负载限制内批量发送快照，
- 在单独的脏更新负载中同步方块实体 NBT/动画。参见
  [`multiplayer-block-entities.md`](multiplayer-block-entities.md)。

## 文件

| 区域 | 文件 |
| --- | --- |
| 线上记录和编解码器 | `io.mikaple.crythst.network.structure.*` |
| 服务端广播器 / 注册 | `io.mikaple.crythst.integration.fabric.network.StructureSync`、`StructureSyncServer`、`StructureSyncClient`、`StructureSnapshotFactory` |
| 客户端缓存 | `io.mikaple.crythst.client.network.ClientStructureCache`、`ClientStructureSnapshot`、`ClientBlockEntitySnapshot` |
| 编解码器测试 | `src/test/java/io/mikaple/crythst/network/structure/StructurePayloadCodecTest.java` |

## 通道

所有通道都在两端的 `StructureSyncProtocol.registerPayloads()` 中注册。

| 通道 | 方向 | 记录 | 用途 |
| --- | --- | --- | --- |
| `crythst:structure_snapshot` | S2C | `StructureSnapshotPayload` | 完整或增量快照，一个或多个结构 |
| `crythst:structure_block_entities` | S2C | `StructureBlockEntityPayload` | 脏/完整方块实体 NBT 和箱子动画 |
| `crythst:structure_pose` | S2C | `StructurePosePayload` | 已知物理体 id 的批量姿态更新 |
| `crythst:structure_remove` | S2C | `StructureRemovePayload` | 从客户端缓存移除物理体 id |
| `crythst:structure_request` | C2S | `StructureRequestPayload` | 请求新的完整快照 |

编解码器针对 `FriendlyByteBuf` 注册，因此也可用于 `RegistryFriendlyByteBuf`
（它继承自前者）。

## 线上格式

### `StructureSnapshotPayload`

```text
VarLong    syncId             // fresh per-player session for each full sync
Identifier dimension          // dimension the structures belong to
boolean    replaceAll         // first packet of a full sync only
VarInt     batchIndex         // 0-based
VarInt     batchCount         // >= 1
VarInt     structureCount
  repeated StructureSnapshot
```

空的完整同步是单个数据包，带有 `batchCount = 1`、`batchIndex = 0`、
`replaceAll = true`、`structureCount = 0`；它会清空客户端缓存并采用新的会话/
维度。增量快照、姿态和移除必须携带相同的 `syncId` 和维度，否则客户端会忽略
它们。

### `StructureSnapshot`

```text
VarLong   bodyId
double[3] pose position
double[4] pose rotation quaternion (x,y,z,w, normalized on decode)
VarInt    bounds minX, minY, minZ, maxX, maxY, maxZ   // inclusive min, exclusive max
VarInt    paletteSize
VarInt[]  palette        // Minecraft block-state registry ids
VarInt    cellCount      // must equal bounds volume
VarInt[]  cells          // 0 = empty, n = palette[n - 1]
double    blockScale     // metres per voxel
double    massScale
double    colliderMass   // unscaled collider mass
double[3] centerOfMass   // voxel coordinates
```

单元顺序为 `((y - minY) * sizeZ + (z - minZ)) * sizeX + (x - minX)`，与
`MutableVoxelVolume` 和碰撞体构建器一致。只有实心方块会进入调色板；在常见情况
下，空单元是单字节 `0`。

### `StructurePosePayload`

```text
VarLong   syncId
VarInt    updateCount
  repeated:
    VarLong bodyId
    double[3] position
    double[4] rotation quaternion
```

客户端会忽略过期会话的更新，以及针对它尚未见过的物理体 id 的更新。

### `StructureRemovePayload`

```text
VarLong   syncId
VarInt    bodyIdCount
VarLong[] bodyIds
```

### `StructureRequestPayload`

空负载（`StreamCodec.unit`）。

## 服务端广播器

`StructureSyncServer` 挂钩：

- `ServerPlayConnectionEvents.JOIN` —— 发送玩家当前世界的完整快照。
- `ServerTickEvents.END_SERVER_TICK` —— 对比每个世界的 `LevelPhysics` 结构，并向
  该世界中的玩家发送增量。
- `ServerPlayConnectionEvents.DISCONNECT` —— 丢弃每个玩家的追踪。
- `ServerLevelEvents.UNLOAD` / `ServerLifecycleEvents.SERVER_STOPPED` —— 清除状态。
- `StructureRequestPayload` 接收器 —— 重新发送完整快照。

差异会按物理体 id 追踪 `(pose, volume identity, collider identity)`：

| 变化 | 数据包 |
| --- | --- |
| 出现物理体 id | 快照批次 |
| 消失物理体 id | 移除 |
| `volume()` 或 `collider()` 对象变化 | 新快照 |
| 姿态平移或旋转超过极小阈值 | 批量姿态更新 |

姿态阈值为平移 1 mm，四元数点积约为 `1e-8`。这避免为静止物理体的浮点噪声发送
数据包。

如果增量无法送达（玩家断开、通道未就绪），玩家会被标记为未同步，并在下一个
tick 收到完整快照。如果某个结构在之前已发送后变得无法表示，服务器会发送移除，
以免客户端保留过期方块。

广播器在 `ServerLifecycleEvents.SERVER_STARTED` 上注册其 `END_SERVER_TICK`
监听器。这发生在所有模组初始化器运行之后，因此差异总会在 `PhysicsTicker` 之后
运行，并读取当前物理 tick 产生的姿态，与初始化器顺序无关。

## 负载限制与批处理

常量位于 `StructureSyncLimits`。

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `PROTOCOL_VERSION` | 3 | 布局变化时递增 |
| `MAX_CELLS` | 1,048,576 | 单个结构中的最大体素数 |
| `MAX_PALETTE` | 4,096 | 最大不同方块状态数 |
| `MAX_STRUCTURES_PER_BATCH` | 4,096 | 每个数据包的结构/移除数 |
| `MAX_POSE_UPDATES` | 4,096 | 每个数据包的姿态更新数 |
| `TARGET_BATCH_BYTES` | 512 KiB | 软快照数据包目标 |
| `MAX_STRUCTURE_BYTES` | 768 KiB | 超过此值的单个结构会被跳过 |
| `MAX_PAYLOAD_BYTES` | 1 MiB | 原版自定义负载上限 |

快照以**结构为粒度**批处理：在下一个结构会超过 `TARGET_BATCH_BYTES` 之前刷新
批次。v3 中没有结构内分块，因此大于 `MAX_STRUCTURE_BYTES`（或大于 `MAX_CELLS`）
的单个结构会被跳过并由服务器记录日志，而不是断开客户端连接。如果以后添加结构
内分块，应通过体积块索引扩展 `StructureSnapshotPayload`，而不是静默更改现有
字段。

## 客户端缓存

`ClientStructureCache` 是一个被动的不可变映射缓存。`StructureSyncClient` 中的
接收器会调用 `context.client().execute(...)`，因此所有变更和读取都发生在客户端
线程上。它从不读取服务端世界。

API：

```java
ClientStructureCache.snapshots();     // Collection<ClientStructureSnapshot>
ClientStructureCache.byId();          // immutable Map<Long, ClientStructureSnapshot>
ClientStructureCache.get(bodyId);
ClientStructureCache.size();
ClientStructureCache.revision();      // changes when the map changes
ClientStructureCache.clear();         // disconnect
StructureSync.requestFullSync();       // optional client-side resync
```

`ClientStructureSnapshot` 暴露：

```java
long bodyId();
Transform3d pose();
IntBounds3 bounds();
BlockState blockStateAt(int x, int y, int z);
boolean isSolid(int x, int y, int z);
int cellAt(int x, int y, int z);
double blockScale();
double massScale();
double colliderMass();
double mass();                        // colliderMass * massScale
Vector3d centerOfMass();              // voxel coordinates
Vector3d centerOfMassOffset();        // metres
```

`palette()` / `cells()` 返回的数组是副本。姿态更新共享内部体积数组，因此是
O(1)，而不是复制整个网格。`pose()` 是最近收到的线上姿态；渲染器通常应改为调用
`ClientStructureCache#interpolatedPose(bodyId, frameNanos)`，它会采样本地结构也
使用的每物理体 `PoseTimeline`。

### 渲染器示例

```java
final long frameNanos = System.nanoTime();
for (ClientStructureSnapshot structure : ClientStructureCache.snapshots()) {
    // Sample the timestamped timeline, not the raw wire pose.
    final Transform3d pose = ClientStructureCache.interpolatedPose(
            structure.bodyId(), frameNanos);
    final double scale = structure.blockScale();
    final IntBounds3 bounds = structure.bounds();

    for (int y = bounds.minY(); y < bounds.maxY(); y++) {
        for (int z = bounds.minZ(); z < bounds.maxZ(); z++) {
            for (int x = bounds.minX(); x < bounds.maxX(); x++) {
                final BlockState state = structure.blockStateAt(x, y, z);
                if (state.isAir()) {
                    continue;
                }
                // The wire pose is the structure-origin pose: voxels are
                // unshifted. Do not subtract the centre of mass again.
                final Vector3d local = new Vector3d(
                        (x + 0.5) * scale,
                        (y + 0.5) * scale,
                        (z + 0.5) * scale);
                final Vector3d world = pose.transformPoint(local);
                // draw state at `world`
            }
        }
    }
}
```

对于移动中的结构，姿态更新每个服务器 tick 到达一次。客户端会将每个收到的姿态
送入每物理体的 `PoseTimeline`，它会把最新姿态延迟一个平滑接收间隔，并且从不
外推。因此本地和网络结构使用相同的时间戳采样器；传送和完整重新同步会直接跳变，
而不是在间断处进行插值。

## 注册

添加到通用初始化器（`CrythstFabric.onInitialize()`）中，位于
`PhysicsTicker.register()` 之后：

```java
import io.mikaple.crythst.integration.fabric.network.StructureSync;

// existing:
PhysicsTicker.register();
// add:
StructureSync.registerCommon();
```

添加到客户端初始化器（`CrythstClient.onInitializeClient()`）中，位于渲染器
注册之前：

```java
import io.mikaple.crythst.integration.fabric.network.StructureSync;

@Override
public void onInitializeClient() {
    StructureSync.registerClient();
    // existing renderer registrations...
}
```

`registerPayloads()` 是幂等的，因此两个入口点都可以安全地通过 `StructureSync`
调用。

## 诊断

使用以下方式启用数据包级日志：

```text
-Dcrythst.debug.structureSync=true
```

状态字符串始终可用，无需启用日志：

```java
StructureSync.serverStatusText(); // levels, tracked/sent counts, sessions, skipped bodies, last error
StructureSync.clientStatusText(); // structures, revision, syncId, dimension, last batch, stale counts
StructureSync.logClientStatus();  // logs the client status once
```

命令或调试叠加层可以直接调用这些方法。它们包含计数、修订、最后批次、维度和
跳过物理体诊断，用于判断客户端是否与服务端处于相同会话/维度。

## 注意事项

- **方块状态注册表 id 不可跨版本或模组集移植。** 调色板使用
  `Block.getId(state)` / `Block.stateById(id)`。客户端和服务端必须具有相同的
  方块注册表。未来版本应发送方块注册表名称及属性值，以实现跨版本兼容。
- **方块实体有自己的 v3 负载。** 当服务器能够捕获其 NBT 时，箱子、告示牌、刷怪
  笼等会使用真实方块实体渲染器渲染。极大或不可序列化的模组状态会回退到方块
  模型；参见 [`multiplayer-block-entities.md`](multiplayer-block-entities.md)。
- **可变体积状态来自交互边表。** `MutableVoxelVolume` 只暴露实心性，因此在
  `BlockVoxelVolume` 情况下，`StructureSnapshotFactory` 会读取
  `StructureBlockStates`，并对没有记录状态的单元回退到 `Blocks.STONE`。持久化
  会将 `RestoredStructureVolume` 状态镜像到该边表中，因此恢复的结构会保留其
  外观；既不是 `BlockVoxelVolume` 也未被镜像的自定义 `StatefulVoxelVolume` 会
  回退到石头。
- **体积变化检测使用对象身份。** `PhysicsStructure.reindex` 现在会安装替换体积
  并重建碰撞体，差异会观察到两者。原地修改体积而**不**重新索引仍不会被检测到，
  并且还会让物理碰撞体保持陈旧；编辑后请调用 `PhysicsStructure.reindex(...)`
  （以及 `LevelPhysics.refreshStructure(...)`）。
- **结构 id 是每世界的，而非全局的。** 每次完整同步都会携带每玩家的 `syncId`
  以及维度。来自另一个会话的姿态/移除/增量数据包会被忽略，并且客户端在客户端
  世界维度变化时会清空缓存，即使新的完整同步被延迟。
- **结构姿态已经包含质心偏移。** 客户端批次渲染器通过线上结构姿态映射未偏移的
  体素坐标；再次减去线上质心会导致几何体双重偏移。
- **渲染和碰撞采样不同的网络姿态。** 渲染和选择使用延迟的 `PoseTimeline` 采样，
  而客户端移动碰撞源直接使用 `ClientStructureSnapshot.pose()`。对于快速移动的
  远程结构，碰撞表面可能比渲染轮廓领先一个同步间隔。
- **没有安装 Crythst 的客户端会被跳过。** `ServerPlayNetworking.canSend` 会限制
  所有发送，因此原版/其他客户端不受影响。
- **C2S 请求没有速率限制。** 恶意客户端可以刷 `structure_request` 并强制重复
  发送完整快照。如果服务器暴露给不受信任的客户端，请添加冷却或权限检查。
- **没有压缩。** 调色板和 VarInt 单元让常见情况保持较小，但大型异构结构可能
  接近上限。如果经过协商，压缩可以作为新的负载标志添加，而不会破坏 v3 解码。
- **每个变化的结构只发送一个快照。** tick 期间的编辑会在下一个
  `END_SERVER_TICK` 合并；中间状态永远不会被发送。

## 测试

```bash
./gradlew test --tests 'io.mikaple.crythst.network.structure.StructurePayloadCodecTest' --no-daemon
```

该测试是纯编解码器往返测试（`FriendlyByteBuf` + `Unpooled`），不会启动服务器或
客户端。它覆盖快照、姿态、移除和请求负载以及防御性验证。
