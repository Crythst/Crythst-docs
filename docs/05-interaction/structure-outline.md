# 结构方块轮廓

物理结构体素的准星轮廓由 Minecraft 自身的方块轮廓路径渲染。没有自定义白盒，也没有单独细分的线几何。

## 提取

`StructureSelectionOutline`（位于 `client/render/structure/selection/`）订阅 `LevelExtractionEvents.AFTER_BLOCK_OUTLINE_EXTRACTION`。

- 如果 `Minecraft.hitResult` 是 `StructureBlockHitResult`，它会根据该命中构建一个 `StructureOutlineTarget`（物理体 id、结构姿态、体素坐标、`blockScale`、方块状态、世界命中点）。
- `StructureOutlineShape` 使用 `BlockState#getShape` 解析方块局部 `VoxelShape`。查询通过一个坐标是结构局部体素的小型只读 `BlockGetter` 进行，因此楼梯/台阶使用其状态属性，栅栏/墙则能看到结构自身的邻居。
- 它发布一个 `BlockOutlineRenderState`，其形状就是该方块局部形状。原版渲染状态在 `StructureOutlineState` 中与目标配对（按身份匹配）。

当命中结果是真实方块、实体或未命中时，处理器不做任何事，原版渲染不受影响。

## 提交

`StructureBlockOutlineMixin` 注入到 `LevelRenderer#submitBlockOutline` 的头部。如果当前 `BlockOutlineRenderState` 是为结构体素发布的那个，它会：

1. 构建 `translate(voxelWorld - camera) * rotate(structureQuaternion) * scale(blockScale)`（`StructureOutlineTransform`），然后
2. 通过 invoker 将未改变的方块局部形状提交给原版私有的 `submitHitOutline`。

invoker（`LevelRendererOutlineInvoker`）保留原版渲染类型、轮廓颜色、`appropriateLineWidth`、半透明/地形后处理以及高对比度分支（`secondaryBlockOutline` + `linesDepthBias`）。注入随后取消默认的轴对齐提交。

由于*姿态矩阵*应用于未改变的方块局部形状，任意结构旋转或 `blockScale` 都是精确的：线顶点会与渲染体素经历相同的旋转和缩放变换。只有线宽本身保持在屏幕空间，不随 `blockScale` 缩放，这与原版对缩放方块的行为一致。

## 选择一致性

`StructureRaycaster` 以与 `StructureOutlineShape` 相同的结构局部查找语义，通过 `BlockState#getShape` 解析相同的方块局部形状，然后让射线与其盒体求交。因此 `StructureBlockHitResult` 携带的体素和世界命中是可见形状被命中的单元格，而不仅仅是 DDA 的第一个完整单元格。台阶、楼梯和栅栏无法通过其空半部分被选中，而根据命中点构建的轮廓目标正好指向该单元格。

## 选择层的契约

`StructureOutlineTarget` 是轮廓唯一需要的东西：

```java
record StructureOutlineTarget(
    long bodyId,
    Transform3d pose,       // structure-origin pose, not the COM body pose
    int voxelX, int voxelY, int voxelZ,
    double blockScale,      // metres per voxel
    BlockState state,
    Vector3d worldHit)
```

当前适配器是 `StructureOutlineTarget.from(StructureBlockHitResult)`。如果选择命中类型改变，请添加一个具有相同字段的适配器；mixin 和姿态数学无需更改。

## 限制

- 轮廓是一个 `VoxelShape` 单元格。它与体素的状态形状匹配，但视觉模型与其轮廓形状不同的方块仍会显示轮廓形状，正如原版一样。
- `CollisionContext` 是本地玩家的上下文，与原版一致。会查询实体世界位置的上下文相关形状在移动结构内部可能不准确。
- 在准星比较中胜出的真实方块或实体会抑制结构轮廓；该决定在选择层中只做一次。
- mixin 会为已发布的结构状态取消原版默认的 `LevelRenderer#submitBlockOutline` 调用，因为定向提交会替代它。真实方块轮廓仍通过原始方法运行。
- 在多人游戏中，轮廓遵循用于选择的相同插值姿态。客户端缺少方块状态快照的结构会回退为完整立方体形状（`Shapes.block()`）；必须启用结构同步才能获得正确的状态形状和邻居。
- 轮廓仅用于视觉。它不会将结构加入原版方块碰撞、寻路或方块放置检查。
