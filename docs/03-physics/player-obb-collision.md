# 非默认重力下的玩家 OBB 碰撞

## 概述

原版 Minecraft 使用 **Y 轴向上的轴对齐包围盒（AABB）** 解析玩家移动。Crythst 的玩家重力功能允许重力指向任意方向，但 Minecraft 的移动扫掠仍按 Y 轴向上的 AABB 进行预测。这会导致侧向或倒置的玩家陷入地板并穿墙，即使重力正在正确拉动他们。

玩家 OBB 碰撞处理流程是一种**移动后校正**：

1. 原版 `Player` / `LivingEntity` 移动先运行，使用原版 AABB。
2. 在每个玩家 tick 结束时，`PlayerObbCollision` 构建一个有向盒（OBB），其局部 `+Y` 跟随玩家的重力向上方向。
3. 它查找与附近地形方块和 Crythst 物理结构的最浅穿透。
4. 它沿最小平移向量（MTV）将玩家移出，然后移除仍然指向表面的那部分速度。
5. 在服务器上，校正后的位置通过 `ServerPlayer.connection.teleport` 发送。

在默认重力下（`PlayerGravity` 不返回任何内容，或世界重力恰好为 `(0,-1,0)`），整个处理流程会被跳过，因此原版行为保持不变。

该处理流程**不是**通用实体/结构碰撞路径。普通实体（包括默认重力下的玩家）通过 `EntityStructureCollision` 在原版 `Entity.move` 内与结构碰撞（参见 [entity-physics-collision.md](entity-physics-collision.md)）。`PlayerObbCollision` 只补充原版 Y 轴向上移动在非默认重力下无法表达的倾斜盒校正。

## 文件

| 文件 | 用途 |
| --- | --- |
| `integration/minecraft/player/PlayerObb.java` | 构建玩家 OBB 并计算 SAT 最小平移向量。 |
| `integration/minecraft/player/PlayerObbCollision.java` | tick 协调器：地形 + 结构查询、校正、速度清理、服务器传送。 |
| `mixin/player/ServerPlayerObbMixin.java` | 在 `ServerPlayer.tick` 尾部运行该处理流程（通用 mixin，因此也会在集成服务器中运行）。 |
| `mixin/player/LocalPlayerObbMixin.java` | 在 `LocalPlayer.tick` 尾部运行该处理流程，用于客户端预测。 |
| `resources/crythst-player.mixins.json` | 两个玩家 mixin 的 mixin 配置。 |

`fabric.mod.json` 必须注册新配置（该文件归其他改动所有）：

```json
"mixins": [
  "crythst.mixins.json",
  "crythst-player.mixins.json"
]
```

## 几何

### OBB 构建

Minecraft 的实体位置是重力参考系的**足部锚点**：身体从 `position` 沿重力向上方向延伸。对于玩家重力向上方向 `u`（单位向量，与 `PlayerGravity.direction(player)` 相反），OBB 为：

```text
half extents: (bbWidth / 2, bbHeight / 2, bbWidth / 2)
centre:       position + u * (bbHeight / 2)
feet:         centre - u * (bbHeight / 2) == position
rotation:     shortest quaternion mapping local +Y to u
```

渲染角色模型和单一视点位置 `position + Q * (0, eyeHeight, 0)` 使用相同的足部锚点，因此当 `u` 变化时，三者会保持在一起。

由于玩家宽度同时应用于局部 X 和 Z，旋转中的任意滚转分量不会影响碰撞形状。

### SAT 与最小平移向量

`PlayerObb.penetration(boxA, boxB)` 运行标准的 15 轴分离轴测试：

- `boxA` 的 3 条面轴，
- `boxB` 的 3 条面轴，
- 9 条边-边轴（`axisA × axisB`），跳过退化叉积。

对于每条单位长度轴 `n`，令 `d = centerA - centerB`：

```text
radiusA = Σ |n · axisA[i]| * halfExtentsA[i]
radiusB = Σ |n · axisB[j]| * halfExtentsB[j]
overlap = radiusA + radiusB - |d · n|
```

如果任一 `overlap <= 0`，则两盒分离，没有推出量。否则，重叠最小的轴就是 MTV 轴，推出量为：

```text
push = sign(d · n) * (minOverlap + ε) * n
```

符号从障碍物指向玩家，因此加上 `push` 会将玩家移出。地形方块形状和结构体素盒都会被转换为 `OrientedBox` 实例；AABB 情况就是单位旋转的 OBB。这与 `io.mikaple.crythst.math.OrientedBox.intersects` 已使用的 SAT 公式相同，只是扩展了最小穿透深度。

### 地形采样

玩家 OBB 会被转换为世界 AABB，扩展 0.25 个方块，并传给 `Level.getBlockCollisions(player, query)`。每个返回的 `VoxelShape` 都会用 `toAabbs()` 拆分；每个得到的世界空间 AABB 都会与玩家 OBB 进行测试。这复用了原版的已加载区块、世界边界和碰撞上下文处理，而不是手工编写方块遍历。

### 物理结构

在服务器上，`MinecraftPhysics.getIfPresent(serverLevel)` 提供该维度的 `PhysicsStructure` 列表。当结构的物理体 AABB 不与玩家扩展后的 AABB 相交时，会在宽相阶段被剔除。否则，`structure.collider().boxes()` 中的每个合并 `VoxelBox` 都会由 `structure.pose()` 变换：

```text
localCentre = voxelCentre * blockScale
worldCentre = pose.transformPoint(localCentre)
halfExtents = (voxelSize * blockScale) / 2
rotation    = pose.rotation()
```

体素中心是**未偏移**的，与渲染约定及主 `Entity.move` 碰撞路径一致。`structure.pose()` 已经是结构原点姿态；再次减去质心会使每个盒偏移 `-R*COM`。

随后玩家 OBB 会与每个有向体素盒进行测试。结构盒是物理碰撞体盒，而不是单个方块状态，因此合并盒会被视为一个实心矩形障碍物。

## 扫掠接触

移动后校正只能看到 tick 结束时的姿态。当一个旋转后的物理体在一个 tick 内完全越过薄障碍物时——例如穿过一格厚地板的 5 方块坠落，或高速冲过墙壁——旧盒和新盒都是自由的，没有任何东西报告穿透。

`PlayerObbSweep` 补上了这个漏洞。在校正循环运行之前，如果当前盒已经无碰撞，则 tick 内的运动 `oldPosition -> position` 会与扫掠体积附近的地形盒进行扫掠：

```text
for every face normal of the Minkowski sum (3 + 3 + 9 axes):
    gap      = |delta·n| - radiusA(n) - radiusB(n)
    if gap <= 0:  the pair overlaps on this axis now -> no entry time
    closing  = -(motion·n) * sign(delta·n)
    if closing <= 0:  this axis never closes -> the tick cannot touch
    entry    = gap / closing
contact time = max(entry)        # every axis must overlap at once
contact normal = the axis that produced that max, oriented out of the obstacle
```

足部锚点会被钳制到 `oldPosition + motion * time + SKIN * normal`，因此身体会在距表面一个 skin 厚度处停下，接触法线会加入速度投影，使向内速度不会累积。起始盒已经重叠的障碍物会被跳过——那属于上面的恢复情况，在此处解析会每个 tick 把玩家向后拖。

测试套件覆盖了直接情况：快速水平跑向墙壁、穿过一格厚地板的高速坠落、旋转重力下的墙壁、远离障碍物的运动、自由移动、已经重叠的障碍物（留给校正循环处理）以及两个障碍物中较近的一个（`PlayerObbSweepTest`）。

## 校正循环

`PlayerObbCollision.tick` 每个玩家 tick 最多运行三次迭代：

```text
push = shallowest penetration among all terrain and structure boxes
delta = push * playerObbCollisionStrength   (clamped to 0..1)
delta is capped at 1.5 blocks per iteration
player.setPos(player.position + delta)
```

三次迭代用于处理解析一个接触后又暴露另一个接触的拐角（地板 + 墙壁、两个结构盒等）。短于 `1e-4` 方块的推出会被忽略，以防止抖动。

循环结束后，指向表面的速度分量会被移除：

```text
outward = normalize(totalCorrection)
intoSurface = deltaMovement · outward
if intoSurface < 0: deltaMovement -= outward * intoSurface
```

这不会取消切向运动；它只是防止在移动后校正将玩家保持在表面上时向内速度持续累积。

### 服务器/客户端行为

- **客户端（`LocalPlayer`）**：相同的地形校正在客户端 tick 之后本地运行，提供即时的本地预测。
- **服务器（`ServerPlayer`）**：会检查地形和 Crythst 结构。如果进行了校正，权威位置会通过 `connection.teleport(x, y, z, yaw, pitch)` 发送给客户端。
- **集成服务器**：`ServerPlayerObbMixin` 位于通用 mixin 列表中，因此它既会在专用服务器上运行，也会在集成服务器内部运行。

## 配置

来自 `CrythstConfig`：

```json
{
  "playerObbCollision": true,
  "playerObbCollisionStrength": 0.6
}
```

- `playerObbCollision` 禁用整个处理流程。
- `playerObbCollisionStrength` 是每次迭代应用的 MTV 比例。`1.0` 会在一次迭代中直接弹出；较低的值看起来更柔和，但会在数个 tick 内恢复。
- 全局 `enabled` 开关也会禁用该处理流程。

## 限制

这是有意为之的务实首版，而不是原版移动的替代品：

1. **原版移动仍按 AABB 预测。** 玩家的 `getBoundingBox()` 和 `Entity.move` 仍为 Y 轴向上。倾斜 OBB 接触只会在原版移动已经发生之后被校正。
2. **移动后校正可能看起来像下陷或弹出。** 快速移动的玩家可能在一个 tick 内深度穿透，然后才运行校正；每次迭代 1.5 方块的上限也意味着极端穿透需要数个 tick 才能解析。本会在一个 tick 内*穿过*障碍物的运动会被 `PlayerObbSweep` 在第一次接触处截断，但该钳制是停止而非滑动：沿接触平面没有上台阶或斜坡跟随。
3. **服务器校正可能产生橡皮筋。** 服务器会将客户端传送到校正后的位置。本地预测不同（尤其是在结构周围，该特定处理流程仅在服务器查询结构）的客户端可能会被拉回。
4. **结构使用合并碰撞体盒。** 结构内的台阶、楼梯、栅栏及其他非完整方块由 `VoxelColliderBuilder` 生成的合并体素盒近似；不会逐方块重新读取。
5. **该处理流程仅在服务器查询结构。** `PlayerObbCollision` 没有自己的客户端结构数据源，因此其客户端预测只覆盖地形。单独的 `Entity.move` 碰撞路径*确实*会在客户端针对本地或网络快照运行；此限制仅适用于非默认重力的 OBB 移动后校正。
6. **速度处理是投影，而不是完整的接触求解器。** 只移除向内分量；没有摩擦、恢复系数或沿倾斜表面的角色控制器步进。
7. **没有实体、流体或世界边界的 OBB 测试。** 地形使用 `getBlockCollisions`，其中包含方块/边界碰撞；普通实体/玩家结构碰撞由 `Entity.move` 内的 `EntityStructureCollision` 处理，而不是此处理流程。
8. **乘客、旁观者、睡觉和死亡玩家会被跳过。** 他们的原版处理保持不变。

## 实现真正 OBB 移动求解器的后续步骤

1. 用 OBB 扫掠移动例程替换移动后处理流程：
   - 在玩家的重力参考系中确定期望移动向量的方向，
   - 使用保守推进或二分搜索撞击时间，让 OBB 与方块 AABB 和结构 OBB 进行扫掠，
   - 沿接触平面滑动，而不是仅在事后推出。
   `PlayerObbSweep` 现在已完成其中的地形部分（在 15 条 Minkowski 轴上进行扫掠 SAT）；剩余工作是将它扩展到结构 OBB，并把停止转换为滑动。
2. 添加合适的角色控制器步骤：沿 `-up` 的地面检测、上台阶高度、斜坡限制，以及包含摩擦的速度投影。
3. 为该 OBB 处理流程提供与 `EntityStructureCollision` 已使用的相同客户端结构数据源（`ClientPhysicsView` / `ClientStructureCache`），以便倾斜重力下的结构接触也能在本地预测。
4. 用小型校正协议（服务器校正增量 + 客户端重放）替换 `connection.teleport` 校正，以避免橡皮筋。
5. 一旦实体碰撞工作流暴露其 OBB 数据，将该处理流程扩展到实体碰撞和流体体积。
6. 使用纯数学辅助类为 SAT 边界情况（包含、面接触、边-边接触、反平行重力）添加单元测试。
