# 结构方块实体渲染

状态：单人游戏实现。多人游戏方块实体 NBT 同步仍不完整。

## 为什么需要单独的渲染阶段

`BatchedStructureRenderer` 只绘制烘焙的方块模型。原版方块
（如告示牌、旗帜、头颅、床、箱子、潜影盒、钟和移动活塞）
要么没有方块模型，要么需要 `BlockEntityRenderer` 来呈现其可见
几何体或数据。

`StructureBlockSnapshots` 现在携带：

- 复制后的方块状态网格；
- 结构局部方块实体 NBT（`StructureBlockEntityData`）；
- `moving_piston` 的移动状态/进度/方向条目；
- 方块实体修订号，使得当物品栏/告示牌文本等变化时快照会重建，而不仅仅是方块变化时。

每当辅助方块实体镜像写入新 NBT 时，`PhysicsStructure.blockEntityRevision()` 都会递增。

## 原版方块实体渲染阶段

`client.render.structure.blockentity.StructureBlockEntityRenderer`：

1. 为每个被渲染的物理体读取结构快照。
2. 使用
   `BlockEntity.loadStatic(localWorldPos, state, nbt, registryAccess)` 重建客户端侧 `BlockEntity`。
3. 通过
   `BlockEntityRenderDispatcher` 提取原版 `BlockEntityRenderState`。
4. 使用 `StructureOutlineTransform.cameraRelativeMatrix` 提交它，使
   BER 模型跟随结构旋转和 `blockScale`。

因此，原版渲染器会保留它们自己的模型、物品堆叠、告示牌文本、旗帜图案、头颅配置和潜影盒颜色。

## 移动活塞

`StructureMovingBlockRenderer` 使用
`SubmitNodeCollector#submitMovingBlock`。快照存储来自
`PistonMovingBlockEntity` 的移动 `blockState`、`progress`、`facing`、`extending` 和 `source`。偏移遵循原版
`getExtendedProgress`：伸出时从 `-1` 移动到 `0`，收回时从 `+1`
移动到 `0`。移动方块不会被烘焙到静态 section 网格中。

## 限制

- 仅限单人游戏/集成服务器；远程客户端尚不会接收结构方块实体 NBT。
- `BlockEntityRenderDispatcher` 会在投影后的世界位置处针对宿主 `ClientLevel` 提取。查询相邻真实方块的 BER（例如双箱连接）可能会看到空气，而不是结构中的邻居。
- 每帧合成 `BlockEntity` 的创建会按快照修订号缓存；假设 `Level` 完全一致的模组 BE 仍可能失败。异常会跳过该实体，而不会破坏该帧。
