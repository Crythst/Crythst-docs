# 地形碰撞

状态：由 Minecraft 方块生成的、服务器权威的静态 Bullet 物理体，每个 tick 围绕每个动态物理体的世界 AABB 和运动可达范围刷新。

## 为什么结构会穿透地形

先前的缓存以 `body.aabb()` 为键，按固定的 `worldCollisionRadius`（8 个方块）扩展，并且仅每 `worldCollisionRefreshTicks`（10 个 tick）重新计算一次。这会产生三种彼此独立的结构与地形相交方式：

1. **运动超出了缓存范围。** 下落或被推动速度超过约 0.8 方块/tick 的结构可能进入一个从未构建过的 section。物理世界在那里的最长十个 tick 内没有碰撞体，因此物理体在能够生成接触之前就穿透了地形。
2. **上限是全局的，且先到先得。** `worldCollisionMaxSections` 为 64。加上半径余量后，一个中等大小的结构已经跨越 `4 x 4 x 4 = 64` 个 section；循环在遍历第一个物理体时就停止了，后续物理体完全得不到地形。大型或倾斜结构只会在一个角附近被覆盖。
3. **方块编辑会先删除碰撞。** `invalidateAt` 会立即移除该 section 的物理体，并且只在下次刷新时重建。任何在该 section 上方的物理体都会在一个 tick 内掉进空洞。

第四个较小的错误是形状保真度：每个具有非空碰撞形状的非空气方块都被折叠成一米完整立方体。因此物理体会停在台阶、地毯和雪上方的不可见立方体处，而视觉方块可能看起来与物理体相交。

## 当前设计

### 目标区域

`TerrainCollisionRegion`（纯逻辑，不导入 Minecraft）为每个非地形物理体计算：

```
current AABB
  + linear velocity * seconds until next physics advance
  + 1/2 * acceleration * seconds^2
  + angular speed * seconds * bounding-sphere radius
  + worldCollisionRadius static margin
  + worldCollisionLookahead along gravity
```

结果按轴封顶（`MAX_MOTION_EXPANSION = 64` 方块），因此异常速度无法请求数百万个 section。`seconds` 是 `LevelPhysics.tick` 传入的实际 `simulationDelta`，而不是硬编码的 1/20 秒。

当前 AABB 所包含的 section 会首先放入每个物理体的请求列表，然后是距离物理体最近的、按运动扩展后的 section。section 在物理体之间进行公平的轮询选择。配置的 `worldCollisionMaxSections` 是软目标：有效上限会提高到覆盖与当前 AABB 相交的所有 section，再加一份预期预算（至少八个、至多 32 个 section），最高不超过 512 的硬性安全限制。如果这仍然不够，则使用最近的 section，并记录一条限速警告。

### 刷新策略

`TerrainCollisionRegion.needsRefresh` 在以下情况下返回 true：

- 有方块编辑排队（`invalidateAt`），
- 某个需要的 section 缺失且其重试退避时间已过，
- 所需集合与缓存集合不同（物理体进入了新 section），
- 或 `worldCollisionRefreshTicks` 已过去（周期性验证/重试）。

所需集合**每个服务器 tick**都会重新计算，而不仅仅在周期性刷新时计算，因此进入新 section 会在下一次物理步进之前构建其物理体。

### 无删除/重建间隙

方块编辑和替换会立即构建：

1. 替换 section 的物理体在物理线程上创建，
2. 更新映射，
3. 只有在此之后才移除旧的本地物理体。

如果替换体尚无法构建（区块未加载或方块状态构建失败），旧物理体保持原位并重试构建。绝不会出现某个 section 已缺失而物理体仍需要它的刷新时刻。

空的已加载 section 会被缓存，因此天空行不会被重复扫描。

### 精确方块形状

`TerrainSectionVolume` 将完整立方体保留在贪心合并路径上（每个大矩形体积一个盒）。非完整状态（台阶、楼梯、栅栏、雪、地毯、模组形状）会存储 `BlockState#getCollisionShape(...).toAabbs()` 返回的盒，使用绝对体素坐标。它们会作为 `VoxelCellPart` 输出，因此 Bullet 碰撞的表面与玩家看到的表面相同。形状会被限制在其所属方块内，因此模组形状无法悄悄在未跟踪的相邻 section 中引入几何。

### CCD

`CcdMotionGuard` 在每次物理步进之前运行，并在动态物理体于预测范围内的位移超过其最小半尺寸的一半（最小 0.05 方块）时，为该物理体启用 Bullet CCD。CCD 永远不会被关闭：Bullet 的运动阈值会让静止物理体保持低开销，而再次禁用它会使单次快速 tick 永久削弱该物理体。显式配置的 CCD（`StructureDef#ccd`）会被保留。

### 坐标与原点处理

地形体素坐标是绝对方块坐标，`blockScale = 1.0`。`VoxelColliderData` 在这些体素坐标中存储其质心，而 `VoxelColliderData#toCompoundShape()` 输出相对于该质心的子盒。因此静态物理体位置就是质心本身：

```java
position = sectionOrigin * scale + (centerOfMass - sectionOrigin) * scale
         = centerOfMass * scale
```

`TerrainSectionGeometry.staticBodyPosition` 实现了这一点，并由负坐标测试覆盖。`rebaseOrigin` 会以相同增量平移每个 Bullet 物理体，因此地形物理体和结构保持对齐。

## 配置

| 字段 | 默认值 | 当前含义 |
| --- | --- | --- |
| `worldCollisionEnabled` | `true` | 总开关。禁用会移除所有地形物理体。 |
| `worldCollisionRadius` | `8.0` | AABB 周围的静态安全边距（方块）。 |
| `worldCollisionRefreshTicks` | `10` | 缓存的最大存活时间 / 重试间隔。区域变化和编辑会立即刷新；这不再是运动预测范围。 |
| `worldCollisionMaxSections` | `64` | 原生地形物理体的软目标。可提高以覆盖物理体当前的 AABB（硬上限 512）。 |
| `worldCollisionLookahead` | `32.0` | 沿重力方向的额外延伸范围，对下落结构有用。 |

`CcdMotionGuard` 没有配置项；阈值是 `physics/world/CcdMotionGuard.java` 中的常量。

## 诊断 API

`LevelPhysics` 暴露一个不可变快照：

```java
TerrainCollisionSnapshot snapshot = physics.terrainSnapshot();
// alias for render-thread call sites:
TerrainCollisionSnapshot renderSnapshot = physics.renderTerrainSnapshot();
```

`TerrainCollisionSnapshot`（`physics/world`）包含：

- `cachedSections`、`bodySections`、`emptySections`、`wantedSections`、
  `missingSections`、`boxCount`；
- `refreshCount`、`lastRefreshTick`、`lastRefreshReason`
  （`"region-changed"`、`"invalidation"`、`"missing-sections"`、`"periodic"`、
  `"ensure"`、`"never"`）；
- `sections`：键、世界空间 section 边界、静态 `bodyId`（空缓存 section 为 `-1`）、合并 `VoxelBox` 列表和精确 `VoxelCellPart` 列表；
- `regions`：每个非地形物理体一个条目，包含其当前 AABB、按运动扩展后的 AABB、所需/计划 section 数以及
  `outsideTerrain`（当当前 AABB 未被完全缓存时为 true）。

当物理体的 AABB 未被完全覆盖时，`TerrainCollision` 还会记录限速警告（每个物理体最多每 200 个 tick 一次）。

### F3+F6 `physics_terrain` 片段

调试渲染器文件由另一项改动负责。要添加该图层：

```java
// CrythstDebugEntries
public static final Identifier PHYSICS_TERRAIN =
        Identifier.fromNamespaceAndPath("crythst", "physics_terrain");
// add PHYSICS_TERRAIN to CrythstDebugEntries.ALL

// ClientPhysicsView
private static volatile TerrainCollisionSnapshot TERRAIN;
// in tick(), after DEBUG = physics.renderDebugSnapshot():
TERRAIN = physics.renderTerrainSnapshot();
// in clear(): TERRAIN = null;
public static TerrainCollisionSnapshot terrain() { return TERRAIN; }

// CrythstPhysicsDebugRenderer.emitGizmos
if (all || enabled(CrythstDebugEntries.PHYSICS_TERRAIN)) {
    PhysicsGizmoRenderer.emitTerrain(ClientPhysicsView.terrain(), partialTicks);
}
```

绘制建议：

- section 边界：淡白色轮廓；空 section 无需绘制；
- `section.boxes()`：`VoxelBox` 占据世界米、缩放为 1 时的
  `[minX, minX + sizeX] x [minY, ...] x [minZ, ...]`；绘制为盒轮廓，每个 `bodyId` 一种颜色；
- `section.parts()`：同上，但为非整格尺寸；使用不同颜色，以便部分碰撞形状可见；
- `Region.expanded*`：黄色轮廓；
- `Region.outsideTerrain`：红色轮廓，并在标签中包含 `bodyId`。

快照是原子替换的，因此渲染器可以直接读取；不要从渲染线程调用 `PhysicsWorld` 或 `TerrainCollision`。

## 测试

- `TerrainCollisionRegionTest` —— AABB 到 section 集合（包括负坐标和边界）、速度/角速度/重力扩展、扩展上限、最近 section 排序、刷新策略、方块编辑失效以及 section 边界。
- `TerrainSectionVolumeTest` —— 精确部分形状提取、多盒楼梯、完整立方体检测以及合并/部分单元的共存。
- `TerrainSectionGeometryTest` —— 现有的地板语义以及质心 / 物理体位置测试。
- `TerrainCollisionTest`（physics/world）—— 正负 section 的 Bullet 集成以及地形过滤。
- `CcdMotionGuardTest` —— 快速物理体获得 CCD，静止物理体不会。

## 限制

- 地形碰撞仍在服务器线程上从 `ServerLevel#getBlockState` 重建。一个大型结构在一个 tick 内进入许多新 section 可能消耗一帧时间；512 个物理体的硬上限限制了最坏情况。
- 未完全加载的区块不贡献碰撞；物理体的 `outsideTerrain` 标志和警告会暴露这一点，而不是悄悄假装该 section 为空。
- 碰撞依赖于超过一个方块距离之外邻居的方块，不会被 section 失效启发式跟踪；原版形状只依赖直接邻居。
- 精确形状路径会为每个非完整方块分配一个 `VoxelCellPart` 列表。主要由完整立方体组成的地形仍走快速合并路径。
- `UnstuckResolver` 仍是基于物理体中心的最后手段冲量；它不执行通用 OBB 去穿透。一旦地形 section 存在，正常接触路径就不需要它。
- CCD 可防止穿透现有几何；它无法在尚未构建的 section 中创建地形物理体。每个 tick 的区域检查正是让这一窗口保持关闭的机制。
