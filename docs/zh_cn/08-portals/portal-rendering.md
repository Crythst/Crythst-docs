# 传送门渲染与传送（同一 FBO 实现）

> 状态：2026-11-22 重写。
> 范围：`physics/portal`、`physics/portal/network`、`client/render/portal`，以及传送门专用的客户端 mixin。
> 设计背景：[`seamless-portal-replication.md`](seamless-portal-replication.md)。

## 1. 已实现的内容

默认路径现在是一个**世界渲染变换**，而不是每个传送门单独的离屏纹理：

1. 在 `LevelExtractor.extract` 末尾，每个可见的已链接传送门都会针对其变换后的相机提取一个目标 `LevelRenderState`。
2. 在 `LevelRenderer.addMainPass` 末尾，一个传送门渲染通道会被添加到原版 `FrameGraphBuilder`。
3. 该通道声明对**主**颜色+深度句柄的读写依赖，并将目标世界直接绘制到其中。
4. 开口是由真实传送门多边形构建的逐像素掩码。掩码之外先前的主动像素通过一个 RenderPearl 合成通道恢复。
5. 目标相机使用斜投影，其近平面为出口传送门平面，因此出口后方的几何体不会泄漏。当眼睛距该平面 10 cm 以内时（`PortalViewCamera.fuseWithMainProjection`），改用主相机的普通投影：此时已经没有需要遮挡的几何体，开口占满屏幕的那一帧与穿越后第一帧完全一致。
6. 第二递归层会提取/绘制在目标视图中看到的传送门。

除非设置了显式的 `-Dcrythst.portal.offscreenFallback=true` 调试标志，否则不再使用 `PortalRenderPass` 风格的离屏捕获。默认路径上没有纹理四边形表面。

## 2. 精确渲染路径

```text
LevelExtractor.extract (main camera)
  └─ @RETURN  PortalCaptureMixin
       └─ PortalRenderManager.onExtractEnd
            ├─ PortalViewCamera.build            T(mainCamera) + oblique exit clip
            ├─ PortalVisibility.extract
            │    ├─ swap LevelExtractor.levelRenderState -> new LevelRenderState
            │    ├─ swap LevelRenderer.visibleSections -> destination list
            │    ├─ point the real Camera at the destination (scoped)
            │    ├─ LevelExtractor.extract (nested, guarded)
            │    └─ restore every shared field
            ├─ PortalMaskGeometry.build          project + clip opening polygon
            └─ child portal (layer 2, same pipeline)

LevelRenderer.render
  └─ addMainPass
       └─ @RETURN  PortalLevelRendererMixin
            └─ PortalRenderManager.addFramePass
                 ├─ FrameGraphBuilder.addPass("crythst_portals")
                 ├─ disableCulling()
                 └─ readsAndWrites(LevelTargetBundle.main)

frame.execute
  └─ main pass (vanilla)
  └─ crythst_portals
       ├─ copy main colour+depth -> per-layer snapshot
       ├─ draw opening polygon -> per-layer RGBA8 mask
       │    (depth-tested against the snapshot depth, reverse-Z)
       ├─ draw the same polygon into main depth as far (WRITE_NONE colour)
       ├─ clear main colour to destination fog (full frame; composite restores)
       ├─ SkyRenderer.render (destination sky/fog)
       ├─ pre-prepared ChunkSectionsToRender + FeatureRenderDispatcher
       ├─ composite snapshot colour outside mask * parent mask
       └─ depth-restore pass: snapshot depth outside mask * parent mask only
```

区块绘制组在提取期间每帧准备一次，写入专用的映射 `DynamicGpuDataStorageMapped`，而不是在 framegraph 执行期间准备。这样避免了共享的 `DynamicGpuData` mapped/instanced 存储每帧以容量 2 关闭并重建。

目标通道使用以下 RenderPearl/Fabric API 接口：

- `FrameGraphBuilder` / `FramePass` / `ResourceHandle`
- `RenderPassDescriptor.builder(Supplier<String>, RenderPassLayout)`，通过 `withAttachment(...)` 绑定主 `GpuTextureView` 颜色和深度附件，以及限定到开口边界的 `RenderPass.RenderArea`；`RenderSystem.getCompiledPipeline(pipeline, subpass)` 通过 `RenderPassLayouts.COLOR_DEPTH` / `COLOR_ONLY` 选择管线布局
- `ChunkSectionsToRender.renderGroup` 和 `FeatureRenderDispatcher.PreparedFrame`
- `SkyRenderer.render`、`FogRenderer`、`GlobalSettingsUniform`、`ProjectionMatrixBuffer`
- `CommandEncoder.copyTextureToTexture` 和 `CommandEncoder.clearColorTexture`
- 自定义 `RenderPipeline`（`crythst:portal_mask`、`crythst:portal_depth_clear`、`crythst:portal_depth_restore`、`crythst:portal_composite`）
- 用于掩码只读深度测试和深度通道的 `DepthStencilState`

## 3. 为什么开口是掩码而非硬件模板

该指南首选的实现是使用模板附件，每个递归层使用 `GL_INCR`/`EQUAL`。在这个版本的 RenderPearl 中，该状态**未暴露**：

```java
public record DepthStencilState(
        CompareOp depthTest,
        boolean writeDepth,
        float depthBiasScaleFactor,
        float depthBiasConstant) { ... }
```

没有模板比较、参考值、写掩码或通道操作（pass-op）字段。`RenderPassDescriptor` 同样只有颜色和深度附件。`GpuFormat` 中存在模板格式，但没有任何管线状态可以使用它们。

已实现的等效方案是真正的逐像素、带深度测试的掩码：

- 传送门多边形在齐次空间中裁剪并三角化；每个顶点携带入口/父平面的 reverse-Z 深度；
- 三角形被光栅化到 RGBA8 掩码附件中，同时使用 `GREATER_THAN_OR_EQUAL` 针对每层深度快照进行深度测试；
- 同一个多边形以 reverse-Z 远值绘制到主深度中，只打开已验证的传送门像素；
- 目标世界被绘制到**主**颜色+深度附件中；
- 一个合成通道在掩码已设置的位置保留目标像素，并在其他位置恢复快照颜色；
- 一个深度恢复通道将快照深度放回最终掩码**之外**，在掩码内部保留目标深度。

这是一个掩码通道，而不是纹理四边形。代码和文档中都没有将其描述为硬件模板。

## 4. 目标状态与 section 可见性

`PortalVisibility` 创建一个**独立的** `LevelRenderState`；它从不复用主相机的状态。它交换：

- `LevelExtractor.levelRenderState`，
- `Camera` 的位置/旋转/剔除/捕获视锥体，
- `LevelRenderer.visibleSections` / `nearbyVisibleSections`，
- section 调度器的相机位置。

所有这些都在 `finally` 块中恢复。共享的 `ViewArea` 不会被重新居中。目标 section 由 `PortalSectionVisibility` 从现有的主相机存储中选择，并受 `MAX_VISIBLE_SECTIONS`/`MAX_SCANNED_SECTIONS` 限制。

后果：目标区域必须已被主相机的 `ViewArea` 和已加载区块覆盖。对于远距离或跨维度视图，仍需要单独的目标视图区域/区块 ticket。

## 5. 递归

- 默认 `-Dcrythst.portal.recursion=2`。
- 第 1 层 = 主相机中的传送门。
- 第 2 层 = 在第 1 层目标相机中可见的传送门。
- 祖先 id 会被排除；超出限制的子项不会被提取。
- 第 2 层将其掩码乘以第 1 层的掩码，因此无法绘制到外部开口之外。
- 第 2 层的掩码针对第 1 层的*目标*深度（层快照）进行深度测试，因此传送门 2 前方的墙壁会遮挡它，而不是被覆盖绘制。
- 深度仅在 `mask2 * mask1` 之外恢复；第 1 层的目标深度在外层开口内部保留，供第 2 层及后续深度使用方使用。
- 当前上限是 2 层。支持更深的链需要将完整的祖先掩码乘积烘焙到每一层，或使用模板栈；公共 RenderPearl 掩码路径只有一个父掩码采样器。

## 6. 传送与穿越

服务端（`PortalTeleporter`）：

- 扫掠的物理体中心线段与多边形求交（包括弹射物），
- 实体/玩家位置、速度、yaw/pitch、下落距离和着地状态，
- 载具乘客以相同的刚性偏移被携带，
- 物理体携带姿态、线速度、角速度、旋转以及每个物理体的重力/上方向覆盖，
- 跨维度实体传送通过 `Entity.teleport`，
- 链接两侧均有 10 tick 冷却（防止返回），
- 跨维度穿越时移除拴绳；同维度拴绳保留，用于原版拴绳 tick。

客户端（`PortalCrossingController`）：

- 同维度本地玩家在穿越时预测相同的刚性变换，且在每一渲染帧用插值后的眼睛位置扫掠（不再只每 tick 扫一次物理体中心），因此疾跑时相机不会在已经穿过的开口背面多停留一帧，
- 更新 `oldPosAndRot`，使插值不会拖影，
- 跨维度穿越等待权威服务端转换，
- 出口朝向按 Portal 2 的方式挑选：在源 pitch 上做 ±5、±10、…、±50° 搜索，保留出口视图最接近竖直的候选，每省 1° 滚转容忍 1.1° 的瞄准偏移（`PortalRollAvoidance`），因此大多数穿越交接的朝向无需任何旋转；`-Dcrythst.portal.rollAvoidance=false` 保留原始变换朝向，
- 相机姿态随后做交接而不是直接切换：穿门前最后一帧的姿态经链接映射后，在固定 300 ms 内缓动到当前帧原版计算的姿态（`PortalViewSettle`，由 `PortalViewSettleMixin` 应用；`-Dcrythst.portal.settleDuration=` 可按毫秒覆盖）。起始姿态就是开口渲染所用的姿态，因此穿门后第一帧延续开口内的画面；混合只消去原版无法表达的滚转和规避搜索换来的 pitch 偏移；固定时长使每次穿越的可感过程一致。夹角小于 1.5° 不混合，两个同朝向的开口不触发任何混合，
- 没有强制淡入淡出；遗留淡入淡出为可选启用（`-Dcrythst.portal.fade=true`）。

预测之后，客户端发送一个小型 `crythst:portal_traversal` 意图数据包，其中包含变换前的扫掠采样。服务端优先使用其根据 `xo/yo/zo` + 当前物理体中心重建的自身扫掠线段。如果服务端尚未收到该移动（延迟），仅当其交点位于权威物理体中心 2.5 方块范围内时，才接受客户端预测。放置、速度和旋转从服务端玩家读取（`getEyePosition`、`getKnownMovement`/delta movement、yaw/pitch），绝不来自客户端提供的目标。无法验证的预测会得到权威的 `player.connection.teleport(...)` 修正。

## 7. 同步与移动传送门

- `PortalManager` 是唯一权威。
- `PortalManager.revision()` 在创建/链接/移除/移动/重塑/加载时改变。
- `PortalSyncServer` 在加入、请求和 revision 变化时发送完整不可变注册表。
- `PortalSyncClient` 在客户端线程将其发布到 `PortalClientCache`。
- `PortalTraversalPayload` 是唯一的 C2S 传送门数据包：一个经过校验的穿越通知，而不是目标位置。
- `PortalManager.move(name, plane)` 更新姿态而不改变 UUID 或链接；客户端会在下一个完整快照中收到新姿态。
- 移动载体通过 `PortalManager.attach(name, structure)`（或 `/crythst portal attach <name> [bodyId]`）绑定。传送门随后存储一个 `PortalAnchor`——载体物理体 id 加上载体局部空间中的平面——而不是绝对平面。不会每 tick 重新广播任何内容：服务端在传送时从 `PhysicsStructure#pose()` 解析世界平面，客户端每帧通过 `PortalClientCache.effective(nowNanos)` 从 `ClientStructureCache#interpolatedPose(bodyId, nowNanos)` 解析。`detach` 会将传送门冻结在其当前世界平面。
- 载体物理体本身永远不会被其自身的传送门传送，从被携带传送门中走出的实体会继承出口载体的速度，因此不会被落下。

## 8. 功能开关

```text
-Dcrythst.portal.render=false             disable the portal renderer
-Dcrythst.portal.stencil=true             enable the mask/destination path (default)
-Dcrythst.portal.offscreenFallback=true   explicit legacy debug escape hatch
-Dcrythst.portal.debugMask=true           draw opening outlines
-Dcrythst.portal.debugClip=true           reserved for clip visualisation
-Dcrythst.portal.trace=true               one aggregated line per second
-Dcrythst.portal.recursion=2              max layers (1..2)
-Dcrythst.portal.fade=true                opt-in legacy debug fade
```

两个 F3 + F6 条目来自模组本身（默认均关闭）：

| 条目 | 显示内容 |
| --- | --- |
| `crythst:portal` | 开口轮廓、平面法线、右/上轴、目标轮廓 + 链接线（仅同维度）、穿越盒，以及包含名称、大小、链接和载体物理体 id 的标签。 |
| `crythst:portal_stats` | 已渲染传送门数、最深递归层、已提取的区块 section、提取和通道记录毫秒数，以及活动的递归/每轮/目标上限。 |

## 9. 对照指南第 10 节的验收

| 标准 | 状态 |
| --- | --- |
| 穿过开口的逐帧视差 | **已实现。** 目标状态每帧都被提取并绘制。 |
| 相机穿越无跳变 / 黑屏 | **同维度链接已实现**，通过客户端预测 + 服务端修正。跨维度等待服务端转换。 |
| 逐像素开口，而非矩形纹理 | **已实现**为裁剪多边形掩码，针对每层场景深度进行深度测试，再加上合成/深度恢复。硬件模板受 RenderPearl 限制无法使用。 |
| 目标实体 / 方块实体 / 粒子 / 天空 / 雾 | 实体、方块实体、粒子、天空、雾、云、天气和世界边界**已实现**。OIT/透视/始终置顶特性、方块破坏叠加层、瞬态方块和目标 gizmo 尚未提交。 |
| 至少 2 个递归层 | **已实现**（第 1 层 + 第 2 层）；第 2 层针对第 1 层的目标深度进行深度测试，深度仅在 `mask2 * mask1` 之外恢复。 |
| 同维度 + 跨维度 + 多人游戏 | 同维度渲染 + 传送、跨维度传送、多人游戏注册表同步。跨维度**渲染**受阻（只有一个 `ClientLevel`）。 |
| 移动传送门 | 通过 `PortalAnchor` **已实现**：服务端采样 `PhysicsStructure#pose()`，客户端每帧采样 `ClientStructureCache#interpolatedPose`（见 §7）。 |
| 开销随开口像素而非整个世界重绘缩放 | **部分实现。** 目标地形/实体被裁剪到开口边界，但目标 section 提取仍是完整可见集提取，天空/快照也是全帧。见 §10。 |
| 游戏内自动化测试 + 截图回归 | **本次更改中受阻。** 不允许运行客户端/gametest；纯测试覆盖数学部分。 |

## 10. 性能权衡

目标绘制本身是限定范围的：

- `RenderPass.RenderArea` 将地形/实体/BE 填充以及掩码/深度清除通道限制在传送门的屏幕矩形内，
- 多边形深度清除只写入裁剪后的开口，
- 区块绘制组在提取期间每帧准备一次，使用专用的预分配映射存储（不会每帧重建 UBO/刷屏日志）。

仍有三个操作是全帧的：

1. **快照颜色+深度**，每个渲染层都需要，因为合成/深度恢复需要层之前的像素/深度；
2. **目标天空**，因为 `SkyRenderer.render` 会创建自己的全屏 `RenderPass`，且没有暴露渲染区域参数；
3. **合成和深度恢复全屏三角形**（深度恢复会在掩码内部丢弃，但仍会访问屏幕）。

目标 section 提取还会从主导 `ViewArea` 遍历目标可见集，因此其 CPU 开销随目标 section 数量而不是开口像素缩放。在声称达到 M2 的 3 ms 目标之前，需要在目标机器上进行性能分析；trace 行会报告提取/绘制耗时。

## 11. 有证据的剩余阻碍

1. **硬件模板无法表达。**
   `com.mojang.renderpearl.api.pipeline.DepthStencilState` 只有 `depthTest`、`writeDepth`、`depthBiasScaleFactor`、`depthBiasConstant`。`RenderPassDescriptor` 只有颜色/深度附件列表。掩码路径是最接近的真正逐像素实现。
2. **跨维度渲染需要第二个客户端层级。**
   客户端只有一个 `Minecraft.level`/`ClientLevel`；`PortalSnapshot.viewableIn` 会过滤跨维度目标。传送可用；渲染不可用。
3. **远距离目标 section 需要单独的视图区域/ticket。**
   在 26.4.1 中移动共享 `ViewArea` 会重置 section 网格。本次重写刻意不这样做；单独的目标 `ViewArea` 属于未来工作。
4. **限定范围的天空需要原始 GL 或重写的天空通道。**
   `SkyRenderer.render` 在其私有目标周围硬编码了一个全屏渲染通道。因此该通道保留全帧快照/合成。
5. **OIT 和高级特性阶段未镜像到目标通道。**
   传送门通道使用经典的不透明/半透明组以及实心 / 半透明 / 地形后处理特性阶段。
6. **没有自动化游戏内视觉回归。**
   此仓库中没有 Fabric 客户端 gametest 设置，且本次更改不允许启动 `runClient`。纯测试覆盖掩码裁剪、递归、穿越扫掠、相机连续性、变换和持久化。

## 12. 测试

纯测试（无需 Minecraft 启动）：

- `PortalMaskGeometryTest`：正面掩码、相机后方拒绝、近平面裁剪、屏幕外边界、reverse-Z 平面深度和深度分类。
- `PortalMaskPolicyTest`：层掩码乘积、目标保留/丢弃和快照深度恢复策略。
- `PortalTraversalAuthorityTest`：服务端线段优先，以及客户端预测的 2.5 方块延迟回退。
- `PortalTeleportMathTest`：有限采样、服务端物理体半径和变换数学。
- `PortalRecursionTest`：层递增、限制、祖先排除。
- `PortalCrossingSweepTest`：扫掠的弹射物风格线段、多边形拒绝、出口安全区。
- `PortalCameraMathTest`：刚性相机姿态、平面上的投影恒等、跨接缝的路径连续性、斜出口裁剪。
- `PortalTeleportMathTest`：姿态/速度/角速度/上方向变换、逆向往返、玩家脚部、出口偏置、扫掠平面参数。
- `PortalShapeTest`：矩形/多边形包含与穿越。
- `PortalPersistenceTest`：v1→v2 矩形迁移、多边形轮廓往返。
- `PortalTraversalTest` 和 `PortalCameraSanityTest` 保持通过。
- `PortalCaptureSchedulerTest` 为已降级的遗留捕获调度器保留。
