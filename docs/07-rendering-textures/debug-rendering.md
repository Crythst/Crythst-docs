# 调试渲染（F3 + F6）

Crythst 不再无条件绘制物理线框，也不再使用 `/crythst debug` 作为叠加层总开关。叠加层现在是普通的原版调试条目，在 **F3 + F6 → Debug Renderers** 中配置。

## 条目与默认值

`DebugScreenEntriesMixin` 在 `DebugScreenEntries` 中注册这些条目。`crythst:physics*` 条目属于渲染器类别，没有默认配置档（profile），因此在玩家启用之前，原版会将它们报告为 `NEVER`。`crythst:structure_target` 作为 `IN_OVERLAY` 添加到每个配置档中。

| 条目 | 类别 | 默认值 | 绘制内容 |
| --- | --- | --- | --- |
| `crythst:physics` | 渲染器 | `NEVER` | 总开关：启用下方每一层。 |
| `crythst:physics_colliders` | 渲染器 | `NEVER` | 每个结构的每个合并碰撞体 `VoxelBox`，按材质着色，外加自定义分数碰撞体部件。 |
| `crythst:physics_bounds` | 渲染器 | `NEVER` | 结构的有向包围盒、其世界 AABB，以及带 `active`/`sleeping` 的 `crythst #id` 标签。 |
| `crythst:physics_dynamics` | 渲染器 | `NEVER` | 结构原点、质心、原点→质心连线，以及结构局部的前/上/右轴。 |
| `crythst:physics_contacts` | 渲染器 | `NEVER` | 物理原点、重力/向上箭头，以及来自调试快照的接触点/法线。 |
| `crythst:physics_bodies` | 渲染器 | `NEVER` | 为非结构、非地形、非静态的松散动态/运动学物理体绘制填充 OBB。 |
| `crythst:structure_target` | 屏幕文本 | `IN_OVERLAY` | 准星所指结构体素的 F3 文本。 |

`crythst:physics` 严格来说是一个总开关。各个层也可以单独启用；同时启用总开关和单层是幂等的，因为每层每帧只会输出一次。

## `structure_target` 显示什么

当 `Minecraft.hitResult` 为 `StructureBlockHitResult` 时，该文本条目会添加：

```text
Crythst structure body #<body id>
Structure voxel: <x>, <y>, <z>          (structure-local)
Structure block: <BlockState>
Structure pose: (<x>, <y>, <z>) scale <blockScale>
World hit: (<x>, <y>, <z>) face <world face>
```

它不绘制几何体，并且只要客户端拥有已同步的结构命中，就能在多人游戏中工作。

## 每个物理层绘制什么

- **碰撞体。** `PhysicsGizmoRenderer.emitColliders` 遍历 `StructureRenderState.collider().boxes()`，并以结构的插值姿态绘制每个合并盒。它还会用黄色绘制 `customParts()`，这些是具有分数碰撞形状方块的精确 Bullet 复合子体。
- **包围盒。** `emitBounds` 绘制外部 OBB（青色边缘/填充）、世界空间 AABB（蓝绿色）以及一个公告板标签。标签后缀来自调试快照中匹配的 `BodyDebugInfo`。
- **动力学。** `emitDynamics` 绘制结构原点、质心以及三条局部轴。轴长度由碰撞体高度推导，因此小结构也能保持可读。
- **接触点。** `emitContacts` 绘制物理原点、世界 `up` 和重力方向，然后绘制 `PhysicsDebugSnapshot#contacts()` 中的每个 `ContactPoint` 及其法线。
- **物理体。** `LooseBodyRenderer.emit` 从调试快照中为非结构、非地形且非静态的物理体绘制 OBB。`/crythst cube` 是创建此类物理体的常见方式。

所有结构层都通过 `PhysicsStructure#renderStateAt(frameNanos)` 采样 `StructureRenderState`，即与普通结构渲染和选择相同的时间戳 `PoseTimeline`。

## 数据来源与限制

`CrythstPhysicsDebugRenderer` 仅在 `crythst:physics` 启用期间被加入原版的活动渲染器列表。它读取 `ClientPhysicsView`，后者每个客户端刻由 `LevelPhysics.renderStructures()` 和 `LevelPhysics.renderDebugSnapshot()` 填充一次。

- **物理层仅限单人游戏。** `ClientPhysicsView` 需要集成服务器。专用多人客户端没有本地 `LevelPhysics`，因此 `crythst:physics*` 层不会绘制任何内容。结构渲染、选择和实体碰撞仍可通过 `ClientStructureCache` 工作；调试叠加层则不行。
- **接触点通常为空。** 当前集成始终发布调试快照，但不会自动调用 `PhysicsWorld#setDebugContactCapture(true)`。因此，除非调用方显式启用捕获，`contacts` 为空；接触点层仍会显示原点以及重力/向上轴。
- **`/crythst debug` 是遗留开关。** 它在运行时翻转 `CrythstConfig#debug`（不保存配置），但 F3 + F6 条目会忽略该字段，快照无论如何都会发布。请使用 F3 + F6 控制叠加层。
- **调试层不进行逐方块状态渲染。** 碰撞体显示的是合并后的物理盒，而非单个方块模型。若要查看可视方块网格，请使用普通结构渲染器。
- **调试层是只读的。** 它们从不修改物理体、姿态或碰撞体。

## F3 + B 玩家碰撞箱

原版的 `EntityHitboxDebugRenderer` 总是绘制一个轴对齐盒。对于具有方向重力的玩家，该盒是错误的：碰撞形状是一个 OBB，其局部 `+Y` 跟随 `PlayerGravity.up(player)`。

`EntityHitboxDebugRendererMixin` 会为这些玩家取消 `showHitboxes`，而 `PlayerObbDebugRenderer`（在 `ENTITY_HITBOXES` 启用时注册）会绘制与碰撞处理相同的 OBB。其脚部锚点就是实体位置，因此其中心为 `position + up * (bbHeight / 2)`，并会按实体的渲染插值进行偏移，使其与渲染出的角色模型重合。相机、角色模型和该 OBB 都使用同一脚部坐标系以及 `PlayerGravity.viewRotation` / `up`；参见 [player-gravity-camera.md](../03-physics/player-gravity-camera.md)。

## 相关诊断

`/crythst timing`、`/crythst align` 和 `/crythst entitydebug` 是命令行诊断工具，不需要启用任何调试条目。参见 [physics-timing.md](../01-basics/physics-timing.md) 和 [entity-physics-collision.md](../03-physics/entity-physics-collision.md)。
