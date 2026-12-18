# 玩家 ↔ 物理结构交互

本文档描述 Crythst `PhysicsStructure` 内部（而非 Minecraft 方块网格）中方块的第一版交互层。

状态：**服务端权威核心 + 真实原版裁剪**。`ClientLevel` 通过 `ClientLevelClipMixin` 覆盖 `clip(ClipContext)`，因此 `Minecraft.pick`、原版轮廓提取器和每条点击路径都读取同一个 `StructureBlockHitResult`。Fabric 的交互回调和一个自定义动作 payload 仍是权威服务端路径；服务端会针对 `LevelPhysics` 重新运行相同的结构射线检测。命中类型、合并规则和轮廓交接在 [selection-targeting.md](selection-targeting.md) 中描述。

---

## 1. 可用的功能

| 需求 | 已实现的路径 |
| --- | --- |
| 左键点击结构方块将其破坏 | `START_MINE`/`TICK_MINE`/`STOP_MINE` 驱动 `StructureMiningSessions`：服务端持有的原版进度通过原版 `destroyBlock` 完成；创造模式破坏使用原版五 tick 破坏冷却 |
| 破坏会对物理体施加反作用冲量 | 遗留的自定义破坏回退保留 `structure.applyImpulseAt(-look * 400 * miningImpulseScale, hitPoint)`；重定向的原版路径不会伪造冲量 |
| 破坏进度叠加层 | `StructureBreakOverlay` 使用结构体素旋转/缩放后的姿态提交原版破坏模型；实际破坏由服务端负责 |
| 右键点击结构方块放置方块 | `StructureOperationRedirector.useOn(...)` 在虚空层级中运行原版 `BlockItem`/`BlockPlaceContext`；体积之外的目标回退到 `StructureInteraction.placeBlock(...)` 以进行扩展 |
| 右键点击结构方块使用它（空手、工具、桶、食物） | `StructureOperationRedirector.useOn(...)` 使用显式辅助 `UseOnContext` 运行原版 `BlockState.useItemOn`/`useWithoutItem`/`ItemStack.useOn`，因此菜单、按钮、发射器和物品使用都是原版行为 |
| Shift + 右键且主手非空 | 跳过方块使用，优先运行原版物品放置/使用，与原版 `ServerPlayerGameMode.useItemOn` 一致 |
| 手臂挥动 | 服务端权威：客户端不发送本地挥动，`handleAction` 仅在动作成功后挥动；失败的距离/遮挡/放置检查不会产生挥动 |
| 放置/使用音效 | 投影到宿主坐标，**不排除执行操作的玩家**，因为客户端会为结构点击取消本地预测 |
| 使用刷怪蛋 / 物品展示框 / 已注册实体物品右键 | `StructureEntityPlacement.place(...)`：服务端重新射线检测、表面点数学、原版实体生成，不需要真实支撑方块 |
| 中键点击结构方块拾取它 | `StructureInteraction.pickBlock(...)`，通过客户端 `PICK` / `PICK_WITH_DATA` payload 和原版 `tryPickItem` |
| 放置校验 | 体积内放置使用原版 `BlockItem.canPlace`（`canSurvive`、阻挡、可替换性）；扩展体积的回退在任何变更之前使用 `StructurePlacementValidation` |
| 结构局部朝向 | 对于重定向的方块放置，玩家经重力调整后的视线会临时以结构 yaw/pitch 表示，因此原版 `BlockPlaceContext` 会选择局部的楼梯/台阶/原木/柱；回退使用带局部点击点/面的 `StructurePlacementContext` |
| 选择轮廓 | 由同一个 `StructureBlockHitResult` 构建的原版轮廓状态；没有自定义白盒 |
| 真实选择目标 | `ClientLevel.clip(ClipContext)` 将最近的结构命中合并到原版裁剪结果中；`Minecraft.hitResult` 是权威的，无需拾取后覆盖 |
| 铲子 + 左键点击水会施加玩家后坐力 | `StructureInteraction.shovelWater(...)`，通过客户端 `SHOVEL_WATER` payload |
| 默认行为不变 | 除非结构确实位于真实方块前方 / 射线是水且手持铲子，否则每个钩子都返回 `PASS` |
| 已恢复的结构可被编辑 | `RestoredStructureVolume.setBlock(...)` 加上交互适配器 |
| 在外侧面上建造 | 体积会向外扩展一个单元格，形成新的可变体积 |

结构命中仅是客户端预测。现有的 Fabric 回调已经在正确的 `START_DESTROY_BLOCK` / `useItemOn` / `useItem` 点于服务端运行，服务端会在改变物理状态前重新进行射线检测。

### 1.1 点击计数陷阱

Fabric 的 `ClientPreAttackCallback` 由 `Minecraft.handleKeybinds` 在*原版消耗攻击键之前*调用，其第三个参数是 `KeyMapping.clickCount`。因此新按下时 `clickCount != 0`；按住时则为 `0`。挖掘控制器不需要点击计数来推进进度：只要按键保持按住，它就会在每个客户端 tick 推进一次。`clickCount` 仍可用作诊断，但不得被视为“唯一可以挖掘的 tick”。

### 1.2 挖掘进度算法

服务端拥有挖掘进度；客户端只发送一个小协议：

| 数据包 | 服务端行为 |
| --- | --- |
| `START_MINE` | 重新射线检测、距离/遮挡检查、将体素映射到虚空层级。创造模式在带原版五 tick 冷却的队列中安排一次 `destroyBlock`。生存模式启动一个进度为零的服务端会话。 |
| `TICK_MINE` | 仅心跳。它不携带进度值。服务端 tick 会为该会话推进原版 `BlockState#getDestroyProgress`。 |
| `STOP_MINE` | 中止/移除会话。四个 tick 未收到心跳具有相同效果。 |

当服务端进度达到 `1.0` 时，会话会针对辅助层级调用原版 `ServerPlayerGameMode.destroyBlock`，因此它提供掉落物、经验、统计、耐久度和工具/游戏模式规则。每个服务端 tick 还会重新校验距离、真实方块遮挡、手持物品类型、活动辅助方块状态和游戏模式；目标改变或辅助区块未加载会丢弃该会话。客户端的 `MiningProgress`/`MiningMath` 仅作为裂纹叠加层的本地视觉估计，绝不决定方块何时破坏。

原版 `handleBlockBreakAction` 刻意不用于开始/停止转换。它要求玩家处于目标 `BlockPos` 的交互范围内，但目标是一个远离玩家的辅助区域坐标；调用它会静默拒绝每个会话，使长按挖掘失效。进度和完成仍使用原版 `getDestroyProgress` / `destroyBlock` 规则。

纯 `VoidMiningSession` 状态机（开始/重启/心跳/过期/完成、创造模式瞬时、不重复破坏）已在无服务端的情况下进行单元测试。

### 1.3 破坏叠加层

`StructureBreakOverlay` 监听 Fabric 的 `LevelRenderEvents.COLLECT_SUBMITS`。当会话有进度时，它会收集原版用于该状态的相同 `BlockStateModelPart`，通过 `StructureOutlineTransform` 应用结构体素的相机相对变换（姿态旋转和 `blockScale`），并使用原版裂纹阶段 `0..9` 调用 `SubmitNodeCollector#submitBreakingBlockModel`。真正的 `blockDestruction` 映射从未被触碰，因此旋转或缩放的体素无法在无关的轴对齐 `BlockPos` 上绘制裂纹。

具有 `RenderShape.INVISIBLE` 的状态（箱子、告示牌和其他方块实体渲染器）没有方块模型可叠加；它们的进度仍会被跟踪，破坏也会正常完成。该叠加层在纹理/深度上与原版一致，因为它使用原版破坏提交；只有变换不同。

---

## 2. 文件

新增的服务端/集成文件：

- `src/main/java/io/mikaple/crythst/integration/minecraft/selection/StructureSelection.java`
  — 合并的原版 + 结构裁剪和权威服务端射线检测
- `.../selection/StructureRaycaster.java` — 共享体素 DDA 以及精确的
  `BlockState#getShape` 单元格测试
- `.../selection/StructureVoxelShapes.java` — 供选择使用的只读结构局部
  `VoxelShape` 查询，与轮廓的查询一致
- `.../selection/StructureBlockHitResult.java` — 携带物理体 id、姿态、体素、局部面、方块缩放和方块状态的原版 `BlockHitResult`
- `.../selection/StructureVoxelView.java` — 服务端 / 集成 / 网络视图
  抽象
- `.../selection/PhysicsStructureView.java`
- `.../interaction/StructureInteraction.java`
- `.../interaction/StructureBlockStates.java`
- `.../interaction/StructureAction.java`
- `.../interaction/StructureActionPayload.java`
- `.../interaction/StructureInteractionEvents.java`
- `.../interaction/StructureInteractionCommand.java`
- `.../interaction/StructureMiningSessions.java` — 服务端权威的
  START/TICK/STOP 会话，使用原版进度和 `destroyBlock` 完成
- `.../operation/StructureOperationRedirector.java` — 虚空层级
  `useItemOn`/`destroyBlock` 重定向与回退路由
- `.../operation/VoidMiningSession.java` — 纯会话状态机
- `.../interaction/StructureFeedback.java` — 共享的服务端破坏粒子
  和位置性破坏/放置音效（放置仅音效）
- `.../interaction/StructureRayMath.java`
- `.../interaction/StructurePlacementMath.java` — 由放置诊断共享的纯世界/局部面、
  视线/yaw/pitch 和点击几何
- `.../interaction/StructurePlacementContext.java` — 用于朝向解析的结构局部
  `BlockPlaceContext`
- `.../interaction/StructurePlacementLevel.java` — 虚拟 `LevelReader`，
  映射结构局部邻居以及体积之外的真实世界
- `.../interaction/StructurePlacementValidation.java` — 可替换性、
  支撑、`canSurvive`、精确形状实体阻挡以及旋转/缩放
  世界形状辅助方法
- `.../interaction/StructureItemUse.java` — 方块物品、刷怪蛋、物品展示框和已注册实体物品的共享客户端/服务端决策
- `.../entity/placement/StructureEntityPlacement.java` — 实体放置
  注册表以及内置刷怪蛋和物品展示框处理器
- `.../entity/placement/StructureEntityPlacementHandler.java` — 面向 Create 座椅和其他模组实体物品的公共处理器
  接口
- `.../entity/placement/StructureEntityPlacementContext.java` — 处理器上下文
- `.../entity/placement/StructureEntityPlacementMath.java` — 六个面的纯表面
  点、法线和物品展示框几何，旋转/缩放姿态

新增的客户端辅助文件：

- `.../interaction/client/ClientStructureSelection.java` — 将集成渲染
  快照 + 多人游戏 `ClientStructureCache` 作为单个候选列表
- `.../interaction/client/ClientStructureInteraction.java`
- `.../interaction/client/StructureMiningController.java` — 按住攻击路由、
  限制、目标重置和 `MINE` 阈值
- `.../interaction/client/MiningMath.java` — 纯原版进度公式和
  裂纹阶段映射
- `.../interaction/client/MiningProgress.java` — 纯每个目标会话状态
  机（创造模式瞬时、生存累积、重置、无陈旧重复）
- `.../interaction/client/StructureBreakProgress.java` — 不可变叠加层
  快照
- `.../client/render/structure/breakoverlay/StructureBreakOverlay.java` —
  在体素姿态处进行结构感知的原版裂纹提交
- `.../client/render/structure/selection/StructureSelectionOutline.java` —
  原版轮廓渲染状态覆盖
- `.../mixin/client/ClientLevelClipMixin.java` — 向
  `ClientLevel` 添加 `clip(ClipContext)`
- `.../mixin/client/StructurePlacementMixin.java` — 在 `MultiPlayerGameMode.useItemOn` 中的客户端预测之前消费结构
  右键，并将其路由到 `PLACE` 或 `USE`
- `.../mixin/client/StructurePickBlockMixin.java` — 为结构命中重定向中键
  拾取方块
- `.../mixin/AuxiliaryMenuPositionMixin.java` — 将辅助方块实体
  位置映射到宿主结构方块，以进行容器菜单有效性校验
- `.../mixin/ServerGamePacketListenerImplInvoker.java` — 为服务端拾取方块
  暴露原版 `tryPickItem`

修改的支撑文件：

- `.../integration/minecraft/storage/RestoredStructureVolume.java` — 添加了
  交互适配器使用的完整 `setBlock(...)` 编辑入口点。
- `.../integration/minecraft/storage/SavedStructureVolume.java` — 持久化
  现在从 `StatefulVoxelVolume`（已恢复的结构）读取显式状态，因此
  编辑不会在下次保存时回退为石头。

相关的客户端 mixin 条目是 `crythst-client.mixins.json` 中的 `StructurePickBlockMixin`、`StructurePlacementMixin`、`StructureBlockOutlineMixin` 和 `ClientLevelClipMixin`；`crythst.mixins.json` 中是 `ServerGamePacketListenerImplInvoker` 和 `AuxiliaryMenuPositionMixin`。已废弃的拾取后命中 mixin 已移除。

---

## 3. 主集成负责人所需的接线

### 3.1 公共入口点

在 `CrythstFabric.onInitialize()` 中，在 `MinecraftPhysics.init(config);` 之后：

```java
io.mikaple.crythst.integration.minecraft.interaction.StructureInteractionEvents.registerCommon();
```

这会注册：

- `crythst:structure_action` C2S payload 类型，
- `ServerPlayNetworking` 接收器（在服务端线程执行），
- `AttackBlockCallback`、`UseBlockCallback` 和 `UseItemCallback`，
- 诊断命令 `/crythstinteraction ...`、`/crythstmine` 和
  `/crythstplace`。

### 3.2 客户端入口点

在 `CrythstClient.onInitializeClient()` 中：

```java
io.mikaple.crythst.integration.minecraft.interaction.client.ClientStructureInteraction.register();
```

这会注册 `ClientPreAttackCallback` 和原版轮廓覆盖。`ClientLevelClipMixin` 添加 `ClientLevel.clip(ClipContext)`；原版拾取、轮廓提取和交互现在都在 `Minecraft.hitResult` 中观察同一个 `StructureBlockHitResult`。攻击前钩子通过 `ClientStructureSelection.current(...)` 读取该命中；它不会再次射线检测第二个目标。前方有真实方块或实体意味着当前命中不是结构命中，原版会保留该点击。当没有活动的结构目标时，`SHOVEL_WATER` 仍会回退到真实流体裁剪。

右键由 `StructurePlacementMixin` 在 `MultiPlayerGameMode.useItemOn` 头部拦截，位于 26.4.1 的客户端预测运行之前。当命中是 `StructureBlockHitResult` 时，点击会被消费并发送一个 payload：方块物品、刷怪蛋、物品展示框和已注册实体物品发送 `PLACE`，空手、工具、桶、食物和其他物品发送 `USE`。原版从不在客户端运行 `BlockItem.place`/`SpawnEggItem.useOn`，也从不为结构位置发送使用方块数据包，从而避免一 tick 的真实世界幽灵方块和重复的本地音效。

中键由 `StructurePickBlockMixin` 在 `Minecraft.pickBlockOrEntity` 头部拦截。结构命中会发送 `PICK` 或 `PICK_WITH_DATA` 并取消原版逻辑，因此不会为空气位置发送 `ServerboundPickItemFromBlockPacket`。

旧的定制白盒渲染器及其 `StructureSelectionRenderer` 类已移除。轮廓使用原版提取/提交路径：

```java
LevelExtractionEvents.AFTER_BLOCK_OUTLINE_EXTRACTION.register(
        StructureSelectionOutline::afterBlockOutlineExtraction);
```

`StructureSelectionOutline.register()` 从 `ClientStructureInteraction.register();` 调用，因此不需要额外的入口点代码行。`StructureBlockOutlineMixin` 只替换 `StructureSelectionOutline` 所发布状态的提交；真实方块轮廓不受影响。姿态数学参见 [structure-outline.md](structure-outline.md)。

### 3.3 命令

交互命令会自动注册：

- `/crythstinteraction ray` — 打印服务端射线检测结果、体积类、
  可编辑性、体素、面、距离和存储状态
- `/crythstinteraction mine` / `/crythstinteraction place`
- `/crythstinteraction water` — 测试铲子后坐力
- `/crythstmine` 和 `/crythstplace` — 简短别名

要将它们暴露在现有的 `/crythst` 命令树下，请将这些节点添加到 `CrythstCommand.register(...)`：

```java
.then(Commands.literal("mine")
        .executes(io.mikaple.crythst.integration.minecraft.interaction.StructureInteractionCommand::mine))
.then(Commands.literal("place")
        .executes(io.mikaple.crythst.integration.minecraft.interaction.StructureInteractionCommand::place))
```

这些方法是公共的，并接受 Brigadier `CommandContext<CommandSourceStack>`。

---

## 4. 服务端 API

所有方法仅限服务端线程，并且对于正常的游戏玩法失败返回结果记录而不是抛出异常。

所有交互射线检测都使用 `PlayerGravity.lookDirection(player)`，因此准星方向与重力旋转后的相机一致。当没有方向性重力时，这就是普通的原版视线向量。

```java
// Raycast the player's eye/look against all live PhysicsStructure bodies.
StructureBlockHitResult hit = StructureInteraction.raycast(ServerPlayer player);
StructureBlockHitResult hit = StructureInteraction.raycast(ServerPlayer player, double reach);

// Break the hit voxel. Applies the mining reaction impulse.
StructureInteraction.BreakResult br = StructureInteraction.breakBlock(player, hit);
// br.success(), br.structureRemoved(), br.previousState()

// Place the held stack's block on the face adjacent to the hit. The server
// resolves orientation from the current look/face; no state crosses the wire.
StructureInteraction.PlaceResult pr = StructureInteraction.placeBlock(
        player, hit, player.getMainHandItem());

// Entity items (spawn egg, item frame, registered modded item). The result is
// success once the handler added an entity; consume one stack only on success.
StructureEntityPlacementHandler.Result er = StructureEntityPlacement.place(
        player, player.getMainHandItem(), hit, InteractionHand.MAIN_HAND);
if (er.success()) {
    player.getMainHandItem().consume(1, player);
}

// Register a modded entity item from common initialization. Handlers add the
// entity themselves and must not consume the stack.
StructureEntityPlacement.register(MyItems.SEAT, context -> {
    // context.spawnPoint(), context.face(), context.spawnBlockPos() ...
    return StructureEntityPlacementHandler.Result.placed(seat);
});

// Lower-level overload when a state is already known.
StructureInteraction.PlaceResult pr = StructureInteraction.placeBlock(
        player, hit, Blocks.STONE.defaultBlockState());

// The resolved placement state (also applies the stack's BLOCK_STATE
// component, if present).
BlockState placement = StructureInteraction.placementState(
        player, player.getMainHandItem(), hit);

// Right-click use. Re-raycasts, reads the live auxiliary block entity/state,
// opens a container menu or runs vanilla useItemOn/useWithoutItem, and projects
// sounds/particles to the host world. Returns PASS when the live block is
// unavailable; only consumesAction() results cancel vanilla and item use.
InteractionResult use = StructureInteraction.interactBlock(player, hit);

// Shovel + water recoil. Returns whether recoil was applied.
boolean recoiled = StructureInteraction.shovelWater(player);

// Entry point used by the C2S payload.
boolean handled = StructureInteraction.handleAction(player, StructureAction.MINE);

// Right-click duplicate guard shared by UseBlock/UseItem/PLACE.
boolean firstPlacementThisClick = StructureInteraction.beginPlacement(player);
```

`StructureBlockHitResult` 的有用部分：

```java
hit.structure();        // backing PhysicsStructure, or null for a client snapshot
hit.bodyId();           // physics body / synced snapshot id
hit.structurePose();    // structure pose used by the raycast
hit.voxelX();           // resolved structure-local voxel
hit.voxelY();
hit.voxelZ();
hit.localFace();        // structure-local cardinal direction
hit.worldFace();        // transformed world-space cardinal face
hit.blockScale();       // metres per voxel
hit.blockState();       // state of the hit voxel
hit.getBlockPos();      // real world BlockPos containing the hit
hit.getLocation();      // world-space hit point
hit.adjacentX();        // voxel + local-face step (placement target)
hit.adjacentY();
hit.adjacentZ();
hit.distance();         // world-space distance from the ray origin
```

轮廓渲染器可以直接使用同一个对象：`bodyId()`、`structurePose()`、`voxelX/Y/Z`、`blockScale()` 和 `blockState()` 在命中的生命周期内都是公共且不可变的。

### 4.1 破坏行为

`handleAction(MINE)` 从玩家的眼睛/视线重新射线检测，拒绝更近的真实方块，应用每个服务端 tick 一次破坏的 `beginMine(player)` 健全性保护，然后才调用 `breakBlock`。客户端无法指定物理体、体素或进度值。

1. 通过内部编辑适配器接受 `MutableVoxelVolume` 和 `RestoredStructureVolume`（`BlockVoxelVolume` 仍为只读）。
2. 读取并移除存储的方块状态（先查有状态体积，再查侧表）。
3. 清除该体素的实心性和质量。
4. 如果体积现在为空，则调用 `LevelPhysics.removeStructure(structure)` 而不是 `reindex`，因为 `PhysicsStructure.reindex` 会拒绝空体积。
5. 否则调用 `structure.reindex(volume)` 和 `levelPhysics.refreshStructure(structure, volume)`。reindex 失败会回滚该体素。
6. 通过 `PhysicsStructure.applyImpulseAt` 在射线命中点施加 `-look * 400 * miningImpulseScale`。
7. 在移除体素的世界中心触发原版破坏方块事件：
   `ServerLevel.levelEvent(null, LevelEvent.PARTICLES_AND_SOUND_DESTROY_BLOCK,
   BlockPos.containing(centre), Block.getId(state))`（id 2001）。客户端
   会将其展开为原版破坏方块粒子爆发（完整方块为 4×4×4）加上该状态的破坏音效。选择退出地形粒子的状态使用小型 `sendParticles(...)` 回退。该事件在刷新过程可能拆分/关闭物理体之前触发。
8. 通知已注册的 `BlockChangeListener`。

### 4.2 放置行为

1. 接受 `MutableVoxelVolume` 和 `RestoredStructureVolume`。
2. 目标是 `voxel + localFace`，从结构局部空间中的射线法线解析。目标必须与所点击的结构体素正好相邻。
3. 服务端根据玩家主手和权威命中构建 `StructurePlacementContext`。它将世界点击点变换到结构局部体素米（`pose^-1(worldPoint) / blockScale`），将世界视线向量变换到局部坐标系（`pose^-1(lookDirection)`），然后推导局部 yaw/pitch、水平朝向、最近视线方向和点击位置。不会分配伪造的 `Player`，也不会修改真实玩家。`Block#getStateForPlacement(context)` 只看到局部朝向，因此对于旋转/缩放的结构和有方向重力的相机，楼梯（`FACING`/`HALF`）、原木/柱（`AXIS`）、台阶（`TYPE`）和活板门都是正确的。物品堆的 `minecraft:block_state` 组件随后会完全按原版方式应用。
4. 校验在任何变更之前运行：
   - 目标必须是空气或可替换状态（标签、方块规则、水或草）。已占用的实心单元格会被拒绝；
   - 所点击的体素必须是实心，或者目标本身必须是非空气的可替换单元格（水/草）且仍接触实心结构。这可以拒绝来自畸形射线的任意内部空单元格；
   - `placedState.canSurvive(virtualLevel, localTarget)` 必须通过。虚拟 `LevelReader` 从体积回答结构局部邻居，只将边界之外的位置映射到真实世界，因此火把不能仅因为真实世界下方有空气而“漂浮”；
   - 已放置状态的精确碰撞形状经结构姿态和缩放变换后，不得与阻挡实体相交。玩家/生物使用原版 `blocksBuilding`；物品展示框等悬挂实体也包含在内。形状测试是定向盒与世界 AABB 的 SAT，因此旋转的台阶/楼梯/栅栏不会因为外包立方体而被过度拒绝。
   任何失败都会返回 `PlaceResult.FAILED`，体积、物理体、物品堆、音效、粒子和监听器均不受影响。
5. 如果目标在外部（外侧面），边界会扩展一个单元格，所有现有实心/质量/材质/状态都会复制到新的 `MutableVoxelVolume`，并重新索引结构。因此，已恢复的体积在首次外部放置后变得可编辑和可扩展。相同的局部坐标系和校验仍然适用。
6. 质量和材质来自 `MinecraftPhysics.blockPhysics().properties(state)`。
7. 将有状态体积或 `StructureBlockStates` 中的状态存储起来。
8. 重新索引并刷新辅助方块 tick 层级。
9. 施加一个小的反作用冲量（`400 * 0.3 * miningImpulseScale`）。
10. 在新体素中心恰好播放一次该状态的放置音效。不会发出放置粒子；只有破坏使用原版破坏爆发。
11. 通知监听器并消耗一个物品（`ItemStack.consume`，因此创造模式不受影响）。

`StructurePlacementMixin` 在 `MultiPlayerGameMode.useItemOn` 头部消费结构右键，因此客户端不会执行预测性的 `BlockItem.place`，也不会发送 `ServerboundUseItemOnPacket`。同一个 mixin 还通过 `StructureItemUse.shouldHandleStructureUse(...)` 消费刷怪蛋、物品展示框和已注册实体物品；服务端重新射线检测，并根据权威主手物品堆选择方块或实体路径。Fabric 的 `UseBlockCallback`/`UseItemCallback` 在 `ServerPlayerGameMode.useItemOn`/`useItem` 头部作为回退运行，位于原版 `BlockItem.place` 或 `SpawnEggItem.useOn` 之前，因此每条入口路径要么取消原版使用，要么直接走结构路径。只会产生一次放置和一次放置音效。

`beginPlacement(player)` 仍会在两个服务端 tick 内合并重复的右键路径（原版 `UseBlockCallback`/`UseItemCallback` 加上客户端 `PLACE` payload）。

### 4.3 铲子 + 水

- 主手必须匹配 `ItemTags.SHOVELS`（26.4.1 中没有 `ShovelItem` 类）。
- 服务端使用 `PlayerGravity.lookDirection(player)`、`ClipContext.Block.OUTLINE` / `ClipContext.Fluid.ANY` 重新射线检测流体。
- 需要非空的水流体（`fluid.is(FluidTags.WATER)`）。
- 后坐力为 `-look * 0.55 * shovelWaterReaction` 加上
  `world.up() * 0.18 * shovelWaterReaction`。
- 新速度通过 `ClientboundSetEntityMotionPacket` 镜像，因为服务端玩家位置是客户端权威的。
- 播放 `SoundEvents.GENERIC_SPLASH`。

### 4.4 拾取方块

1. `StructurePickBlockMixin` 在 `HEAD` 处拦截 `Minecraft.pickBlockOrEntity`。当 `Minecraft.hitResult` 是 `StructureBlockHitResult` 时，它取消原版逻辑，并根据 `Minecraft.hasControlDown()` 发送 `PICK` 或 `PICK_WITH_DATA`。原版绝不会为虚拟位置发送 `ServerboundPickItemFromBlockPacket`。
2. 服务端权威地重新射线检测，并应用正常的“结构位于真实方块前方”检查。真正更近的真实方块会保留原版拾取路径。
3. `StructureInteraction.pickBlock(...)` 从结构命中中读取存储的 `BlockState`（带回退到侧表），调用 `BlockState#getCloneItemStack(level, pos, includeData && player.hasInfiniteMaterials())`，并将非空物品堆通过 `ServerGamePacketListenerImplInvoker` 交给原版私有的 `ServerGamePacketListenerImpl#tryPickItem`。
4. 因此，创造模式会在快捷栏/物品栏中添加/拾取该物品；生存模式会选择现有的匹配物品堆，否则不拾取任何东西，完全与原版一致。
5. Ctrl+中键的数据是结构安全的：只有当真实世界确实在命中位置包含相同方块时，才会读取真实方块实体；否则会使用结构局部体素坐标从 `StructureBlockEntityData` 加载结构捕获的方块实体 NBT。

### 4.5 在结构上放置实体

原版刷怪蛋和悬挂实体使用真实世界的 `BlockPos` 和方块状态。结构体素在该网格中是空气，因此原版要么在所指方块内部生成实体，要么因缺乏支撑而丢弃展示框。实体路径在不信任客户端坐标的前提下修复了这个问题：

1. 客户端：`StructureItemUse.shouldHandleStructureUse(...)` 接受方块物品、每个 `SpawnEggItem`、`Items.ITEM_FRAME`、`Items.GLOW_ITEM_FRAME` 以及任何已注册处理器的物品。`StructurePlacementMixin` 消费点击并发送现有的 `PLACE` payload；不会运行原版使用数据包，也不会运行本地预测。
2. 服务端：`StructureInteraction.handleAction(..., PLACE)` 重新射线检测，应用相同的真实方块遮挡和重复点击检查，然后分派到 `StructureInteraction.placeBlock` 或 `StructureEntityPlacement.place`。
3. `StructureEntityPlacementMath.surfacePoint(hit)` 计算：
   - `faceCenter`：所点击结构体素面中心，经结构姿态和 `blockScale` 变换；
   - `normal`：真正的向外世界法线（旋转物理体为非基本方向）；
   - `facePoint` / `hitPoint`：同一点向外移动 0.05–0.2 方块
     （`DEFAULT_SURFACE_EPSILON = 0.05`），因此位于体素之外；
   - `spawnBlockPos`：正好位于面外侧的真实世界空气单元格。
4. 内置刷怪蛋调用 `EntityType.spawn(..., SPAWN_ITEM_USE, ...)`，保留 `minecraft:entity_data`（幼年/变种/自定义名称）、随机 yaw 和 `finalizeSpawn`，然后将实体移动到 `facePoint`。
5. 内置展示框通过实体类型工厂创建正确的 `ITEM_FRAME`/`GLOW_ITEM_FRAME` 实体，通过正常的 NBT 加载路径设置原版 `Fixed` 标志，将展示框放置在表面外 1/32 方块处，并设置朝向感知的包围盒。这绕过了 `survives()`，因为真实支撑方块是空气，并防止周期性支撑检查丢弃展示框。
6. 成功后调用方使用 `ItemStack.consume(1, player)` 消耗一个物品；创造模式玩家不受影响。处理器必须自行添加实体，且不得消耗物品堆。

模组实体物品在公共/服务端初始化中注册处理器：

```java
StructureEntityPlacement.register(MyItems.SEAT, context -> {
    SeatEntity seat = new SeatEntity(context.level());
    seat.moveTo(context.spawnPoint().x, context.spawnPoint().y, context.spawnPoint().z);
    context.level().addFreshEntity(seat);
    return StructureEntityPlacementHandler.Result.placed(seat);
});
```

处理器上下文暴露 `player()`、`level()`、`stack()`、`hit()`、`surface()`、`hand()`、`hitPoint()`、`spawnPoint()`、`face()` 和 `spawnBlockPos()`。画作目前有意留给原版处理：`Painting.create` 通过扫描真实墙壁方块来选择变体，没有结构感知的等价实现。

现有 `PLACE` payload 的序数不变；服务端根据当前权威物品堆选择方块还是实体。不发送坐标，因此修改过的客户端无法选择实体位置。



`crythst:structure_action` 是一个带一个字节的 C2S `CustomPacketPayload`：

- `0` = `MINE`
- `1` = `PLACE`（方块物品、刷怪蛋、物品展示框或已注册实体物品）
- `2` = `SHOVEL_WATER`
- `3` = `PICK`
- `4` = `PICK_WITH_DATA`

最初的三个序数不变；拾取动作追加到枚举中，因此单字节 payload 仍可与现有 action id 一起工作。

它不携带坐标，也不携带方块状态。服务端根据玩家服务端眼睛位置和视线向量重新运行权威射线检测，因此修改过的客户端无法指定任意结构/体素或强制朝向。`PLACE` 会根据服务端当前主手物品堆、服务端视线方向和服务器解析的命中面重新计算放置状态，然后应用与方块回调相同的占位/遮挡检查。

注册使用 26.4.1 签名：

```java
PayloadTypeRegistry.serverboundPlay().register(
        StructureActionPayload.TYPE, StructureActionPayload.STREAM_CODEC);

ServerPlayNetworking.registerGlobalReceiver(StructureActionPayload.TYPE,
        (payload, context) -> context.server().execute(
                () -> StructureInteraction.handleAction(context.player(), payload.action())));
```

---

## 6. 方块状态

有状态体积（`RestoredStructureVolume` 以及未来的任何 `StatefulVoxelVolume`）会先被读取：

```java
StatefulVoxelVolume stateful = (StatefulVoxelVolume) volume;
stateful.blockState(x, y, z);
```

`MutableVoxelVolume` 只存储实心性、质量和材质，因此其 Minecraft 方块状态保存在侧表中：

```java
StructureBlockStates.get(structure, x, y, z);
StructureBlockStates.set(structure, x, y, z, state);
StructureBlockStates.remove(structure, x, y, z);
StructureBlockStates.clear(structure);
StructureBlockStates.size(structure);
StructureBlockStates.describe(structure); // diagnostics
```

该表以 `PhysicsStructure` 为弱键。使用 `VoxelVolumes.filled(...)` 创建的体积没有初始状态；破坏这些体素可以工作，但没有依赖状态的音效，也没有掉落物。`RestoredStructureVolume` 已存储自己的状态，因此侧表只是普通可变体积的回退/镜像。

`StructureInteraction.addBlockChangeListener(...)` 接收先前状态和新状态，这是用于掉落物、统计、粒子或玩法模组的预期钩子。

---

## 7. 配置

使用现有字段；未做配置更改：

- `structureBlockInteractionEnabled` — 总开关。为 false 时所有 API 和钩子返回无操作/失败。
- `miningImpulseScale` — 同时缩放挖掘反作用和较小的放置反作用。
- `shovelWaterReaction` — 缩放水后坐力。`0` 会禁用它。

触及距离不是新的配置字段。它使用 `ServerPlayer.blockInteractionRange()`（以及等效的客户端方法），因此原版触及距离属性和修饰符仍然生效。

---

## 8. 限制 / 完整客户端权威挖掘仍缺少的内容

1. **多人游戏依赖结构同步。** `ClientStructureSelection` 首先使用单人游戏 `ClientPhysicsView` 快照，然后回退到 `ClientStructureCache`。后者由 `StructureSync` 提供；如果同步被禁用或结构超出同步限制，客户端就无法看到虚拟方块。`StructureSnapshotFactory` 先读取 `BlockVoxelVolume` 状态，再读取 `StructureBlockStates` 侧表。持久化会将已恢复状态镜像到该侧表，因此已恢复的结构保持其外观；未被镜像且不是 `BlockVoxelVolume` 的自定义 `StatefulVoxelVolume` 在网络调色板中仍会回退为石头。
2. **挖掘进度由客户端计算。** 客户端拥有视觉进度，并仅在完成时发送 `MINE`；服务端重新射线检测，并通过 `StructureInteraction.beginMine(...)` 应用每 tick 一次破坏的速率保护，但无法独立证明客户端按住按键多久。因此修改过的客户端最多每个服务端 tick 破坏一个结构体素，且仍受距离、遮挡和占用检查限制。不使用 `START/STOP/ABORT_DESTROY_BLOCK` 数据包，线上也不发送任何进度。冒险模式的 `blockActionRestricted` 和依赖世界的 `Block#getDestroySpeed` 覆盖会在真实 `BlockPos` 处求值，因为这些原版 API 接受真实 `Level` 而不是结构的虚拟网格；常见的固定硬度情况是精确的。
3. **某些状态没有模型裂纹。** `StructureBreakOverlay` 使用原版破坏方块模型，因此 `RenderShape.INVISIBLE` 状态（箱子、告示牌、带方块实体渲染器的旗帜）仅通过动作和最终破坏效果显示进度。未来版本可以添加屏幕空间进度条或逐状态粒子。
4. **无掉落物或统计。** 状态侧表和 `BlockChangeListener` 是钩子，但默认实现不会生成物品、调用 `Block.getDrops`、授予统计或损坏工具。
5. **放置朝向是局部的，但 `getLevel()` 仍是真实的。** `StructurePlacementContext` 提供局部 yaw/pitch、面、点击位置和最近视线方向，校验使用虚拟 `StructurePlacementLevel`。然而 `BlockPlaceContext.getLevel()` 返回 `Level` 而不是 `LevelReader`，因此询问 `context.getLevel()` 获取邻居状态的模组 `getStateForPlacement`（或原版栅栏/墙连接/含水辅助方法）仍会在结构局部坐标处看到真实世界。物品堆携带的栅栏连接和方块实体未被建模。局部坐标系也意味着期望世界空间 `getClickedPos()`/`getClickLocation()` 的模组放置钩子将按设计收到结构局部坐标。
6. **扩展会复制整个网格。** 在外侧面建造会创建新的扩展 `MutableVoxelVolume` 并复制每个实心单元格/状态。对于当前结构尺寸这没问题，但它是 O(volume) 的，并且会改变体积身份（同步层随后会发送新快照）。
7. **只读体积无法编辑。** `BlockVoxelVolume` 是真实方块的实时视图；破坏/放置会正确失败。通过结构 API 编辑真实地形不在范围内。
8. **右键使用在辅助虚空层级中运行。** `interactBlock` 读取活动辅助方块实体/状态并在那里运行原版方块使用。按钮、拉杆、门、活板门、钟和类似方块会更新辅助副本；状态镜像随后更新结构体积/侧表并重新索引碰撞体。辅助区块从不强制加载：未加载的区块返回 `PASS`。容器菜单绑定到辅助方块实体，因此菜单有效性 mixin 会将方块位置映射回结构的当前宿主位置；序列化自己 `BlockPos` 的自定义菜单仍可能看到辅助坐标。交互音效、层级事件和粒子在使用运行期间投影到宿主层级；交互之外的周围方块逻辑保持静默。除 `RestoredStructureVolume` 之外的自定义有状态体积只接收侧表镜像，物品栏只存在于辅助方块实体中（它们被镜像到持久化，而不是真实宿主方块）。
9. **遮挡使用小容差。** 仅当结构命中严格比真实方块/流体命中更近时，`ClientLevel.clip` 才会安装结构命中。服务端从玩家眼睛重新射线检测，并使用 0.02 方块容差与服务器端 `ClipContext` 比较，以吸收独立射线量化。服务端 payload 路径不考虑实体。
10. **水后坐力不会推动结构物理体。** 它仅作用于玩家。如果水在结构内部/相邻，未来版本可以对物理体施加相反冲量。
11. **右键仅限主手。** `StructurePlacementMixin` 在客户端预测之前消费主手 `MultiPlayerGameMode.useItemOn` 调用。方块物品、刷怪蛋、物品/发光展示框和已注册实体物品发送 `PLACE`；其他所有物品发送 `USE`。副手点击保持原版行为，因此不会编辑或使用结构。
12. **已放置实体不会附着到移动结构。** 刷怪蛋和物品展示框会稳定生成在表面，但携带/乘客运动和结构局部锚定不在范围内。物品展示框使用原版 `Fixed` 标志，因为结构体素在真实层级中是空气；如果结构移动或消失，展示框会留在原位。未来的附着层可以使用 `StructureAttachment`/骑乘管理器。
13. **画作不具备结构感知。** `Painting.create` 搜索真实墙壁方块以寻找合适的变体。物品展示框和发光展示框受支持；画作回退到原版行为。自定义实体物品需要注册 `StructureEntityPlacementHandler`；处理器不得信任客户端坐标，也不得自行消耗手持物品堆。
14. **轮廓姿态是精确的，但它仍是选择叠加层。** 方块局部 `VoxelShape` 经结构姿态和 `blockScale` 变换，因此任意旋转和缩放不会被转换为外包 AABB。线条样式、颜色和屏幕空间宽度都是原版。剩余限制是同步：在多人游戏中，轮廓使用客户端插值的结构姿态和方块状态快照，因此可能比快速移动的服务端物理体滞后一个同步/渲染间隔。如果客户端没有该物理体的快照，形状会回退为完整立方体。

### 完整客户端权威挖掘的建议下一步

进度记录、客户端阈值数据包和结构感知裂纹叠加层现已实现。剩余工作：

1. 扩展网络快照工厂以直接读取 `StatefulVoxelVolume`（而不仅是 `BlockVoxelVolume` 加 `StructureBlockStates`），使每个自定义有状态体积都能在多人游戏中保持真实方块外观，而无需依赖侧表镜像。
2. 可选地发送经过校验的 `START/STOP/ABORT` 进度 payload，携带物理体 id + 体素 + 序列号，如果服务端将来需要验证时序而不仅仅是限制最终破坏的速率。
3. 从服务端的权威破坏中发出掉落物、统计和工具耐久度损坏，使用现有的 `BlockChangeListener` 钩子。

---

## 8.1 限制

- 客户端裂纹叠加层是本地视觉估计。实际破坏在服务端，可能比叠加层提前或延后一个 tick 完成；叠加层从不触发破坏。
- 原版挖掘进度和完成针对辅助层级使用原版 `BlockState#getDestroyProgress` / `ServerPlayerGameMode.destroyBlock` 规则。不使用 `handleBlockBreakAction`，因为它的交互范围检查指向遥远的辅助坐标；结构裂纹叠加层才是可见裂纹。
- 容器菜单从辅助方块位置打开。`AuxiliaryMenuPositionMixin` 将该位置映射回宿主结构体素以进行范围校验，但菜单的方块实体坐标在内部仍是辅助坐标。
- 实体物品（刷怪蛋、物品展示框、已注册处理器）保留自定义表面放置路径；在虚空中进行原版放置会使用复制的方块单元格，而不是旋转/缩放后的结构表面。
- 如果辅助区域/区块不可用，挖掘/放置/使用会回退到遗留的自定义编辑。此时挖掘会在 START 时破坏，而不是在按住进度会话之后。

## 9. 诊断与测试

- `/crythstinteraction ray` 将服务端射线检测/体积问题与客户端输入问题隔离。
- `/crythstinteraction mine|place|water` 直接测试服务端 API。
- `StructureRayMathTest` 对体素遍历使用的纯台阶射线/AABB 数学和入口法线进行单元测试。
- `StructureRaycasterTest` 驱动共享结构 DDA：最近单元格、入口面、负坐标、`blockScale`、旋转姿态、触及距离，以及 `StructureSelection.clip` 的真实方块优先规则。它还覆盖精确的台阶/楼梯形状命中（包括部分单元格的空半部分）、全部六个面、旋转/缩放命中、非单位 `blockScale` 的形状表面距离，以及轮廓目标的体素/世界命中等于射线检测结果。
- `StructurePlacementMathTest` 验证世界空间面变换（包括 90 度 yaw）、合成点击保持在所点击体素内部、楼梯/台阶点击分数、柱轴来源和精确网格轮廓谓词。
- `StructurePlacementVanillaRulesTest` 使用合成点击调用真实的 `StairBlock`/`SlabBlock`/`RotatedPillarBlock#getStateForPlacement` 钩子，并断言楼梯朝向/半部分、台阶类型和原木轴。
- `StructureUseRoutingTest` 检查 `USE` 与 `PLACE` 物品路由（空手、工具、桶和食物使用 `USE`；方块物品和实体物品使用 `PLACE`）、真实方块优先的遮挡规则，以及空命中/活动辅助方块不可用时不消耗物品的失败。它还覆盖结构局部上下文：旋转/缩放的楼梯、全部六个局部原木轴、`blockScale != 1` 的台阶分数，以及局部 yaw/pitch 与世界 yaw 不同的重力旋转视线。
- `StructurePlacementValidationTest` 是纯校验矩阵：完整方块与玩家 AABB、底部台阶精确形状、来自结构邻居的火把支撑、水/草替换与实心或不可替换单元格、暴露与内部空单元格，以及旋转/缩放阻挡。
- `StructureEntityPlacementMathTest` 覆盖六面表面点和向外法线、旋转/缩放结构、生成点保持在所点击体素之外、物品展示框朝向/偏移/包围盒，以及共享的客户端/服务端物品处理决策（包括已注册的自定义物品）。
- `StructureFeedbackTest` 锁定仅音效的放置契约和原版破坏方块破坏效果。
- `StructureSelectionMathTest` 验证正坐标、负坐标和旋转姿态的体素选择及局部面解析。
- `MiningMathTest` 覆盖纯原版公式：石头在有/无正确工具时、工具/效果速度并入 `Player#getDestroySpeed`、不可破坏/瞬时方块、钳制和裂纹阶段。
- `MiningProgressTest` 覆盖纯会话：生存仅在 1.0 时破坏、完成的陈旧目标不会重复发出、目标/工具变化会重置进度、创造模式立即破坏一次、丢失目标会清除会话。
- `StructureMiningRoutingTest` 验证结构对水的路由，以及没有目标时保持原版攻击处理不变。
- `VoidMiningSessionTest` 覆盖服务端会话状态机：创造模式在 START 时恰好完成一次、生存长按累积到 BREAK、STOP 中止、缺少心跳会过期、目标/工具变化会从零重启、重复 START 保持进度、已完成目标永不发出第二次破坏。
- `StructureOperationRedirectorTest` 验证重定向/回退路由（`HANDLED`/`FAILED` 消费，`DISABLED`/`NOT_HANDLED` 回退，`OUT_OF_BOUNDS` 使用体积扩展）、默认启用的配置标志和辅助命中几何。
- `StructureActionTest` 保持原始 action id 稳定，并覆盖追加的 START_MINE/TICK_MINE/STOP_MINE id。
- `RestoredStructureVolumeEditTest` 验证已恢复体积支持破坏和放置编辑（包括质量/材质）。

使用的编译/测试命令：

```bash
./gradlew compileJava compileTestJava --rerun-tasks --no-daemon
./gradlew test --tests 'io.mikaple.crythst.integration.minecraft.interaction.client.*' \
                --tests 'io.mikaple.crythst.integration.minecraft.interaction.StructureRayMathTest' \
                --tests 'io.mikaple.crythst.integration.minecraft.storage.RestoredStructureVolumeEditTest' \
                --rerun-tasks --no-daemon
```
