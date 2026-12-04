# StructureLevelView 设计与实现

状态：**已实现（P2，轻量级视图外加实体/元数据/区块）**。
完整的 `Level` 子类、AI / 寻路集成以及宿主↔结构
邻接图均推迟。

原始设计面向 Sable/CA 兼容。本文档现在记录
具体实现及其边界。

## 问题

Sable 的 `SubLevel` 被 Create Aeronautics 当作 **Level** 使用：方块/流体/方块
实体访问、方块写入、粒子、声音、区块/注册表访问、实体
生成以及地块局部坐标。Crythst 结构是世界空间中的刚体，
带有一个辅助虚空 `ServerLevel`，其中存储了用于 tick 的重映射方块副本。
该副本是实现细节，而非可用的按结构 `Level`。

`StructureLevelView` 通过将结构的局部体素映射到该辅助虚空 level 中
按结构划分的区域，把单个结构呈现为类似 level 的对象。
区域基准偏移保持内部；游戏逻辑针对虚空 level 运行，
写入则通过 P0 编辑传播阶段镜像回结构体积。

## 公共 API

包：`io.mikaple.crythst.api.sublevel.view`

```java
public interface StructureLevelView {
    @Nullable PhysicsStructure structure();   // null for a network snapshot
    @Nullable Level level();                   // host dimension
    default boolean isClientSide();
    default long bodyId();
    double blockScale();
    IntBounds3 bounds();
    Transform3d pose();

    default int minBuildHeight();
    default int maxBuildHeight();
    default int getMinBuildHeight();
    default int getMaxBuildHeight();
    default int height();
    default boolean isWritable();
    default long epoch();
    default boolean isCurrent();

    BlockState getBlockState(BlockPos localPos);
    default FluidState getFluidState(BlockPos localPos);
    default @Nullable BlockEntity getBlockEntity(BlockPos localPos);
    default boolean isEmptyBlock(BlockPos localPos);
    default Stream<BlockState> getBlockStates(AABB localBox);
    RegistryAccess registryAccess();

    default @Nullable BlockState setBlock(BlockPos local, BlockState state, int flags, int recursion);
    default @Nullable BlockState setBlockAndUpdate(BlockPos local, BlockState state);
    default @Nullable BlockState removeBlock(BlockPos local, boolean moving);

    // native void-level target for future vanilla-operation redirection
    default @Nullable StructureOperationTarget operationTarget(BlockPos localPos);
    default @Nullable StructureOperationTarget operationTarget(BlockHitResult localHit);
    default @Nullable StructureOperationTarget operationTarget(BlockPos localPos,
            Vec3 localHitLocation, Direction direction);

    // local metres/voxels <-> world; sound/particle positions; play/add helpers
    Vector3d localToWorld(Vector3dc localMetres, Vector3d dest);
    Vector3d worldToLocal(Vector3dc world, Vector3d dest);
    Vector3d voxelCenterToWorld(int x, int y, int z, Vector3d dest);
    Vector3d worldToVoxel(Vector3dc world, Vector3d dest);
    BlockPos localBlockToWorld(BlockPos local);
    BlockPos worldBlockToLocal(BlockPos world);
    Vec3 soundPosition(BlockPos local);
    Vec3 particlePosition(Vector3dc localMetres);

    // metadata / entities / chunks
    default @Nullable ResourceKey<Level> dimension();
    default @Nullable Identifier dimensionId();
    default long gameTime();
    default long dayTime();
    default RandomSource random();
    default boolean addFreshEntity(Entity entity);
    default boolean addFreshEntityAtLocal(Entity entity, Vector3dc localMetres);
    default List<Entity> getEntitiesInLocalBox(AABB localVoxelBox,
            @Nullable Predicate<? super Entity> filter);
    default AABB localVoxelBoxToWorldAabb(AABB localVoxelBox);
    default @Nullable LevelChunk getChunkIfLoaded(int chunkX, int chunkZ);
    default boolean isChunkLoaded(int chunkX, int chunkZ);
    default boolean isKeptLoaded();

    // exact shapes / collisions in local voxel coordinates
    VoxelShape localShape(...);
    VoxelShape localCollisionShape(...);
    List<VoxelShape> getBlockCollisions(@Nullable Entity entity, AABB localBox);
    List<VoxelShape> getCollisions(@Nullable Entity entity, AABB localBox);
    StructureBlockGetter blockGetter();
    StructureCollisionGetter collisionGetter();
}
```

`StructureLevelViews` 是工厂/生命周期接口：

```java
StructureLevelView view = StructureLevelViews.of(container, bodyId); // server or client
StructureLevelView view = StructureLevelViews.of(structure);        // server only
StructureLevelView view = StructureLevelViews.server(structure, host, physics);
StructureLevelView view = StructureLevelViews.client(structure, level, renderPose);
StructureLevelView view = StructureLevelViews.snapshot(networkSnapshot, level);
long epoch = StructureLevelViews.epoch(structure);
```

`StructureContainer.view(long bodyId)` 是推荐的入口点：

```java
StructureLevelView view = container.view(bodyId);
BlockState state = view.getBlockState(new BlockPos(x, y, z));
```

`CrythstApi.view(container, bodyId)` 与 `CrythstApi.view(structure)` 转发到
相同的工厂。

`StructureOperationTarget` 是原生钩子：

```java
StructureOperationTarget target = view.operationTarget(localPos);
// target.level()       -> auxiliary void ServerLevel
// target.auxiliaryPos() -> internal void block position (opaque)
// target.localPos()    -> public structure-local voxel
// target.hitResult()   -> hit rebuilt in auxiliary coordinates, or null

// Future redirector, deliberately not implemented here:
serverPlayerGameMode.useItemOn(player, target.level(), stack, hand,
        target.hitResult());
```

仅当其虚空区块已加载时才会返回 target。因此原版操作
无法强制同步加载区块。

### 坐标模型

- 局部体素 `(x,y,z)` 恰好是结构体积网格；负值和非零的
  边界最小值均有效。
- 局部米 = `voxel * blockScale`；世界 = `structurePose * localMetres`。
  体素中心为 `((x + 0.5) * blockScale, ...)`。
- 体积之外的查询返回空气。服务端查询从不加载区块：若
  辅助副本的区块未加载，该方块读作空气。
- 视图通过 `EmptyPhysicsLevel.regionView(structure)` 映射局部体素：
  `RegionView.toAuxiliaryVoxel(x,y,z)` 与 `RegionView.toLocalVoxel(aux)` 是
  唯一的重映射。辅助坐标是不透明的实现细节。
- 服务端视图返回的方块实体位置在内部是辅助位置；
  调用方只能将其用于结构局部方块逻辑，绝不能将其
  作为世界坐标暴露。

## 服务端实现

`io.mikaple.crythst.integration.minecraft.structure.view.ServerStructureLevelView`

这是对辅助虚空 level 的视图，而非并行的方块抽象。

- 读取委托给 `LevelPhysics.liveBlock(structure, x, y, z)`，即
  `voidLevel.getBlockState(region.toAuxiliaryVoxel(...))` 的非加载等价物。
  `liveBlock` 与原版方块逻辑所 tick 的是同一副本；对空气和未加载区块返回 `null`，
  视图将其报告为空气。
- `getFluidState` 由该实时状态派生。`getBlockEntity` 返回
  实时的辅助方块实体。碰撞/轮廓形状通过那些状态解析出精确的
  `BlockState#getShape`/`#getCollisionShape`。
- 写入在**虚空**方块网格上调用 `ServerLevel#setBlock`，并传入
  调用方的 flags/recursion，使原版邻居和红石更新在
  虚空维度内运行。随后 P0 编辑传播阶段
  （`LevelPhysics.flushAuxiliaryBlockStates()` →
  `EmptyPhysicsLevel.flushBlockStateChanges()`）会：
  1. 将新状态镜像到结构体积和两个副表；
  2. 重建碰撞体索引；
  3. 刷新/重新复制辅助区域，并可能拆分物理体。
  之后视图会使 actor/碰撞/地形缓存失效并推进
  纪元。
- 返回值是**先前的方块状态**；当视图只读、
  越界、区域/区块不可用或写入失败时返回 `null`。
  越界写入会被拒绝；体积扩展仍由
  交互/装配层负责。
- 若移除最后一个实心单元格的写入，会通过 P0
  传播/`StructureSplitter` 路径将其移除。
- 若物理世界存在但没有辅助 level（虚空 level 被禁用
  或失败），视图会回退到直接的可编辑体积写入，以便独立
  和降级部署仍能工作。

## 客户端实现

`io.mikaple.crythst.integration.minecraft.structure.view.ClientStructureLevelView`

- 单人游戏：对集成客户端的 `PhysicsStructure`、
  体积/状态副表以及由 `ClientPhysicsView` / 客户端容器提供的采样渲染姿态进行只读访问。
- 多人游戏：对不可变的 `ClientStructureSnapshot` 调色板和
  单元格进行只读访问。
- 写入和移除始终返回 `null`；`isWritable()` 为 `false`。
- `operationTarget` 始终返回 `null`；客户端视图无法重定向
  原版服务端操作。
- 在方块实体 NBT 被完全镜像之前，`getBlockEntity` 返回 `null`；它
  绝不会回退到投影位置上的宿主世界方块实体。

## 碰撞与射线检测适配器

- `StructureBlockGetter` 在视图之上实现原版 `BlockGetter`。位置
  是局部体素，因此 `BlockState#getShape`、`canSurvive`、BER 风格的查询以及
  `BlockGetter#clip` 都针对结构自身的邻居工作。
- `StructureCollisionGetter` 实现 `CollisionGetter`。它以局部米空间返回精确的
  `BlockState#getCollisionShape` 结果，不包含宿主世界
  或实体碰撞。`getChunkForCollisions` 返回视图自身，因此
  局部区块坐标始终在范围内。
- `ViewStructureVoxelView` 将视图适配到现有 selection 包的
  `StructureVoxelView`。现有的 `StructureRaycaster` / `StructureVoxelShapes`
  代码无需更改算法即可消费新视图。
- `StructureLevelView.localShape` / `localCollisionShape` 直接使用相同的精确
  状态形状规则。

## 生命周期与纪元

视图是对单个结构对象的薄封装，而非缓存。

- 在另一个视图写入、索引重建、拆分或
  移除之后，视图会变为陈旧。
- `epoch()` 是每个结构的进程内单调修订号。
  `StructureLevelViews.advanceEpoch` 由服务端写入调用。写入的视图
  会更新自身的纪元，从而保持最新；所有更旧的视图都会变为陈旧。
- `isCurrent()` 将视图的纪元与结构当前纪元比较，
  并将已关闭的结构报告为陈旧。调用方应通过
  `container.view(bodyId)` 重新获取。
- 纪元不会持久化，也不会通过网络发送。网络快照是
  不可变的，在被替换之前一直报告 `isCurrent() == true`。

## 容器集成

- `StructureContainer.view(id)` 是规范访问器。
- 服务端容器返回可写的权威视图。
- 客户端容器优先使用单人游戏的实时渲染结构，其次是
  具有相同 body id 的网络快照。
- `MinecraftPhysics.levelPhysicsSnapshot()` 使 `StructureLevelViews.of(structure)`
  能够在不创建世界的情况下定位所属世界。该重载仅在服务端可用；
  客户端代码应使用容器，以免从渲染线程对
  集成服务端世界尝试写入。

## 测试

`src/test/java/io/mikaple/crythst/integration/minecraft/structure/view/StructureLevelViewTest.java`

- 在旋转且 `blockScale = 0.5` 的
  结构上，局部点/体素 ↔ 世界往返；
- 辅助 `RegionView` 的局部↔虚空体素往返以及区域外
  拒绝；
- 越界以及未加载实时方块时返回空气/空流体/null 方块实体；
- 通过实时辅助源查找流体和方块实体；
- `setBlock`/`setBlockAndUpdate`/`removeBlock` 更新体积、副表、
  碰撞体和纪元，包括越界拒绝（回退路径）；
- 精确的台阶碰撞形状与局部邻居形状解析，包括
  selection 适配器和射线检测器；
- 客户端实时视图和网络快照的只读拒绝以及无操作
  target。

## 推迟项

1. **完整的 `Level` 门面。** 该视图不是 `Level` 子类，不
   提供光照、tick 列表、寻路或宿主 level 实体容器。
   维度、游戏时间、随机、实体生成/查询、粒子/声音辅助方法
   以及非加载区块查询均可用。
2. **玩家操作重定向器。** `operationTarget` 为未来的重定向暴露虚空
   `ServerLevel`/位置，但尚无 mixin 对其调用
   `ServerPlayerGameMode`、`useItemOn` 或 `destroyBlock`。玩家
   交互仍使用 `StructureInteraction`。
3. **AI / 寻路集成。** 未实现 `PathNavigationRegion` / 生物导航
   桥接。该视图和 `CollisionGetter` 适配器是
   预期的构建块。
4. **宿主 ↔ 结构邻接图。** 邻居更新在虚空
   维度内运行（包括视图写入），但跨边界的红石、漏斗、
   流体、游戏事件和爆炸尚未接线。
5. **实体投影。** `addFreshEntity`/`addFreshEntityAtLocal` 生成到
   宿主世界，`getEntitiesInLocalBox` 返回粗粒度的宿主世界 AABB
   超集。没有结构局部实体容器；现有的虚空 level
   实体投影仍是服务端逻辑路径。
6. **方块实体网络同步。** 客户端视图尚无法返回方块实体。
7. **命令/选择器集成。** 原版选择器和命令仍看到
   宿主世界方块，而非结构局部方块。
8. **结构轮廓替换。** Selection/渲染可以选择启用该适配器，
   但现有轮廓算法尚未被替换。
9. **增量视图失效。** 纪元是按进程和按结构的；
   尚无持久化世代或网络同步的修订号。
10. **加载 ticket。** `StructureLoadingTickets` 固定结构 AABB 覆盖的
    宿主区块；它不是地块区域 ticket，且不会持久化。

## 兼容边界

- 此视图使**移植的** CA 风格代码成为可能；未经修改的 CA 仍导入
  `dev.ryanhcode.sable.*` 并使用 `SubLevel`、`LevelPlot`、`PlotChunkHolder`、
  渲染数据和 mixin 接口。这些均未覆盖。
- 在地块/装配/渲染/网络层存在之前，不要声称这是
  Sable 的直接替代品。
