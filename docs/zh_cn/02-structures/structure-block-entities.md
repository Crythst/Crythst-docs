# 结构方块实体：动画、编辑与反馈

本说明涵盖结构化方块实体的交互/渲染方面。

## 箱子盖动画

箱子打开程度是由开启者计数器驱动的瞬态 `BlockEntity` 状态；它不属于保存的 NBT。因此，`StructureBlockSnapshots.Snapshot` 会在捕获的 NBT 旁边携带一个小型的逐体素 `openCountAt(...)` 映射：

- `EmptyPhysicsLevel#captureBlockEntityOpenCounts` 只读取已注册的方块实体位置，并且只保留 `ChestBlockEntity`。
- 即使 `contentRevision` 和 `blockEntityRevision` 未变化，开启者计数变化也会重建快照。
- `StructureBlockEntityRenderer` 会为仅动画重建复用合成的客户端方块实体，将计数提供给原版
  `ChestBlockEntity.triggerEvent(1, count)`，并且只在箱子打开或关闭期间 tick 盖子控制器。
- 方块状态（因此也包括 `ChestType.LEFT/RIGHT` 和 `FACING`）仍来自快照，所以双箱朝向得以保留。
- 箱子打开/关闭音效继续通过辅助维度现有的声音投影播放。

支持普通箱子和陷阱箱。末影箱和潜影盒有自己的私有动画控制器，目前尚未镜像。

## 告示牌编辑

原版会发送带有真实 `BlockPos` 的 `ClientboundOpenSignEditorPacket`/`ServerboundSignUpdatePacket`。结构告示牌位于辅助虚空维度中，因此宿主客户端无法解析它们。结构路径为：

1. 右键点击告示牌会运行服务器端的
   `SignBlock#useWithoutItem` 镜像，并使用结构局部的前/后计算。
2. `structure_sign_open`（S2C）携带物理体 id、结构局部体素、槽位、
   方块状态 id、告示牌 NBT 以及用于编辑器距离检查的近似宿主位置。
3. 客户端构建一个合成的 `SignBlockEntity`，并打开原版告示牌
   编辑器 UI。它绝不会发送原版告示牌更新数据包。
4. `structure_sign_update`（C2S）携带物理体 id、结构局部体素、槽位
   和四行文本。
5. 服务器重新检查编辑器 UUID、触及距离和视线，应用正常的
   文本过滤，写入辅助 `SignBlockEntity`，镜像 NBT，并
   立即刷新本地快照。

悬挂告示牌使用相同的路径和原版悬挂告示牌编辑器。蜜脾/荧光墨水果实通过相同的结构局部槽位计算应用，因此打蜡/发光会影响玩家正在看的那一面。

## 破坏粒子

破坏反馈不再使用原版维度事件 `2001`，因为它在整数
`BlockPos` 空间中工作。`StructureFeedback` 会在根据结构姿态、体素和局部比例计算出的精确点处发出 `BlockParticleOption` 样本，并使用按 `blockScale` 缩放、考虑旋转的速度。辅助维度的 `2001` 事件在重定向路径发出自己的爆裂粒子时会被抑制，否则会被拦截并转换为相同的姿态感知爆裂粒子，因此不会重复。

## 限制

- 方块实体快照桥接在单人和多人游戏中都有效。
  多人游戏 NBT/动画使用带版本的
  `crythst:structure_block_entities` 负载；参见
  [`multiplayer-block-entities.md`](../06-multiplayer-data/multiplayer-block-entities.md)。其渲染器需要实时世界状态的模组方块实体仍然无法仅从 NBT 重建。
- 碎屑样本使用完整体素体积，而不是方块的逐状态碰撞形状。
