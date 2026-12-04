# 结构分裂

当一个物理结构被破坏成互不相连的实心块时，剩余的方块应当成为各自独立的刚体，
而不是一个碰撞形状中包含浮空岛屿的单一物理体。实现位于：

```
io.mikaple.crythst.integration.minecraft.structure.split.StructureSplitter
```

它是一个服务端线程工具。它不注册事件，也不修改任何现有包；由调用方决定何时
分裂，以及何时移除无质量的物理体。

## 公开 API

```java
// Pure flood fill: deterministic, bounded, ignores air.
List<StructureSplitter.Component> findComponents(VoxelVolume volume);

// True when the volume has no solids or VoxelColliderBuilder reports mass <= 0.
boolean isMassless(VoxelVolume volume);

// Removes the structure (and its side-table entries) when it is massless.
boolean removeIfMassless(LevelPhysics physics, PhysicsStructure original, VoxelVolume volume);

// Splits into one body per component. Returns List.of(original) when at most one
// component exists, an empty list when the body was removed as massless, and the
// new structures otherwise.
List<PhysicsStructure> splitIfNeeded(LevelPhysics physics, PhysicsStructure original, VoxelVolume volume);
```

`Component` 暴露：

* `bounds()` —— 组件的紧凑边界（包含式最小值，排除式最大值）；
* `cells()` —— 按确定的 Y、Z、X 顺序排列的实心单元；
* `boxes()` —— 供诊断使用的贪心合并后的 `VoxelBox` 列表；
* `cellCount()`。

组件本身也按相同的确定扫描顺序返回。连通性为 **26 邻接**：面、棱和角接触都会
让两个实心单元保留在同一个物理体中。只有在某个组件在周围各个方向上都被至少
一个空单元分隔开时，物理体才会分裂。

执行洪泛填充的范围受 `StructureSplitter.MAX_CELLS` 限制（即默认的体素碰撞体上限，
当前包含空气在内为 4,000,000 个单元）。更大的体积会抛出 `IllegalArgumentException`，
而不是去扫描无界的网格。

## 接线

分裂器已经接入 `LevelPhysics.refreshStructure`：

```java
public List<PhysicsStructure> refreshStructure(PhysicsStructure structure, VoxelVolume volume) {
    // ... refresh the auxiliary void level ...
    return StructureSplitter.splitIfNeeded(this, structure, volume);
}
```

对于非空的剩余体积，每次交互编辑都会调用 `structure.reindex(volume)`，然后调用
`physics.refreshStructure(structure, volume)`。最后一个体素 / 零质量的体积会在
reindex（它会拒绝空体积）之前被检测到，并通过 `removeIfMassless` 移除。因此，
refresh 会自动完成以下操作：

* 移除剩余总质量为零的物理体；
* 将剩余单元按 26 邻接组件分裂为每个组件一个物理体；
* 返回现在代表被编辑结构的那些物理体。

当原始结构被分裂或被移除时，返回值就很重要。在这种情况下，原始的 `structure`
会被关闭，因此调用方不得继续使用它：

```java
final List<PhysicsStructure> bodies =
        levelPhysics.refreshStructure(structure, volume);
if (bodies.size() == 1 && bodies.get(0) == structure) {
    // still one body
} else if (!bodies.isEmpty()) {
    // original was split; reaction impulse targets the nearest split
}
```

`StructureInteraction.breakBlock` 已经处理了这一点：它在编辑前捕获反馈点，在
refresh 之前发出破坏反馈，并将挖掘冲量施加到中心最靠近命中点的分裂物理体上。
`removeIfMassless` 和 `splitIfNeeded` 都是公开的，因此其他调用方可以显式使用
同一套策略。

## 保留的内容

对于每个组件，`splitIfNeeded` 都会构建一个 `MutableVoxelVolume`，其**边界与原始
结构相同**，并复制：

* 实心标志；
* 每个单元的 `blockMass`；
* 每个单元的 `PhysicsMaterial`；
* 所有归属的方块状态，包括非碰撞的逻辑方块（红石线、火把、中继器、侦测器、
  流体），通过内部的 `StatefulVoxelVolume` 传递，以便辅助 tick 世界能立刻看到它们；
* 待处理的方块/流体 tick，分配给拥有该 tick 位置的组件。非实心位置使用最近的
  组件，因此中继器或流体 tick 绝不会仅仅因为没有碰撞体单元而被丢弃；
* 来自 `StructureBlockEntityData` 的方块实体 NBT，筛选出该组件所拥有的单元。

每个 `StructureDef` 复用：

* 实时的结构姿态（`original.pose()`），因此方块不会跳动；
* 实时的物理体类型（动态、运动学或静态）；
* 物理体材质；
* `original.massScale()`；
* 方块缩放；
* 来自实时物理体的 CCD；
* 原始结构的线速度和角速度、重力缩放以及重力覆盖。

新的 `PhysicsStructure` 会根据自身的碰撞体重新计算质心和惯性，因此非对称分裂
也会自动获得正确的质心（COM）。

新的物理体在原始结构移除之前创建。如果任何创建失败，已部分完成的分裂会被
关闭，并保留原始结构。

## 限制

* **边界相同，而非紧凑边界。** 所有分裂后的体积都保留原始边界。这样能保持
  体素/世界坐标和姿态完全一致，代价是每个分裂体积中都保留原始网格的尺寸。
* **碰撞体选项只能部分重建。** `PhysicsStructure` 不暴露其 `VoxelColliderOptions`
  或碰撞过滤器。分裂时使用
  `VoxelColliderOptions.DEFAULT.withBlockScale(original.blockScale())` 和
  `CollisionFilter.DEFAULT`；阻尼被重置为零。因此贪心合并、合并材质和自定义
  过滤器无法被精确沿用。但最终的碰撞表面和质量仍然正确。
* **方块实体 NBT。** NBT 按单元归属进行拆分；位于非实心位置的方块实体（例如
  告示牌或悬挂方块）会跟随最近的组件，而不会被丢弃。
* **零质量单元。** 对于非正数的已存储质量，`MutableVoxelVolume.blockMass` 会回退
  到 1000 kg。整体零质量的物理体仍会在复制前被检测并移除，但正质量物理体内部
  的单个零质量单元会按可变体积的默认值复制。
* **确定性依赖于每个体积的内容。** 结果不依赖于哈希迭代顺序，但调用方仍必须在
  服务端线程上运行；方块状态和边表是同步映射，而不是事务。

## 测试

`src/test/java/io/mikaple/crythst/integration/minecraft/structure/split/StructureSplitterTest.java`
包含不启动 Minecraft 服务器的纯测试：

* 一个完整立方体是一个组件；
* 两个分离的岛屿按确定顺序成为两个组件；
* 对角和仅角接触的方块保持在同一个物理体中；
* 连通的 L 形是一个组件，并具有多个合并后的盒子；
* 仅含空气的体积不产生任何组件；
* 空体积和零质量体积会被报告为无质量；
* 实心和非实心逻辑单元上的 tick 都会进入正确的组件，并保留延迟/优先级/顺序；
* 未解析（空气）单元会以确定方式回退到最近的组件。
