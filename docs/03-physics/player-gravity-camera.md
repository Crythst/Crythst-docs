# 玩家重力：相机与碰撞参考系

本文档描述有向玩家重力场（一个非向下的“向下”向量）如何旋转客户端相机、代码库其余部分通过什么 API 获取玩家的重力参考系，以及哪些内容有意留给原版处理。

该功能由以下文件实现：

| 文件 | 用途 |
| --- | --- |
| `integration/minecraft/PlayerGravity.java` | 每个玩家的重力方向以及重力参考系数学（`up`、`viewRotation`、`lookDirection`、`rotationForUp`、`rotateOffset`、`hasDirectionalGravity`）。 |
| `integration/minecraft/player/PlayerRenderFrame.java` | 供相机、角色模型、名称标签和测试共享的纯足部参考系辅助方法。 |
| `mixin/client/CameraGravityMixin.java` | 将提取的相机视点/位置和朝向放入足部参考系。 |
| `mixin/client/AvatarRendererGravityMixin.java` | 围绕双脚旋转第三人称角色模型。 |
| `mixin/client/AvatarNameTagGravityMixin.java` | 将名称标签锚点移入同一参考系。 |
| `integration/fabric/client/PlayerObbDebugRenderer.java` | 绘制有向的 F3 + B 碰撞箱。 |
| `mixin/client/EntityHitboxDebugRendererMixin.java` | 对这些玩家抑制原版的轴对齐 F3 + B 碰撞箱。 |
| `resources/crythst-client.mixins.json` | 上述类的客户端 mixin 配置。 |

## 启用

相机侧由 `CrythstConfig#playerCameraGravity` 控制（默认 `true`）。重力本身通过 `/crythst playergravity ...` 或 `PlayerGravity.setFixed/setWorldDirection/setLook` 安装。在没有覆盖（或覆盖在数值上垂直向下）时，**不会改变任何东西**：每个客户端注入都会在触及渲染状态之前返回，因此默认向下重力的体验与原版逐位一致。

## 重力参考系 API

`PlayerGravity` 暴露相机和碰撞代码都必须达成一致的参考系：

```java
Vector3d down = PlayerGravity.direction(player);          // null = vanilla
Vector3d up   = PlayerGravity.up(player);                 // -down, or (0,1,0)
boolean  active = PlayerGravity.hasDirectionalGravity(p); // safe guard
Quaterniond q = PlayerGravity.viewRotation(player);       // +Y -> up
Vector3d look = PlayerGravity.lookDirection(player);      // q * vanilla look
```

* `direction(Player)` 保持不变：它返回向下的单位向量，或在适用原版重力时返回 `null`。
* `up(Player)` 始终是可用单位向量，并回退到世界向上方向 `(0,1,0)`。
* 对于 `null` 以及与 `(0,-1,0)` 相差在 `1e-4 rad` 以内的方向，`hasDirectionalGravity(Player)` 为 `false`。在任何否则会改变原版行为的客户端或游戏逻辑代码中，将它用作提前返回条件。
* `viewRotation(Player)` 是将世界 `+Y` 映射到 `up` 的最短弧旋转，即把原版空间映射到玩家的重力参考系。在没有有向重力时它是单位旋转。其纯核心为 `rotationForUp(Vector3dc)`。
* `lookDirection(Player)` 是将 `viewRotation` 应用于 `player.getLookAngle()` 的结果，用于交互射线检测以及其他必须与旋转后相机所见一致的游戏逻辑代码。在没有有向重力时，它只是原版视线向量的普通副本。
* `rotateOffset(rotation, eye, cameraPosition)` 对相机偏移应用相同旋转：`eye + Q * (cameraPosition - eye)`。零偏移（第一人称）保持不变。实时客户端相机使用足部参考系下的等价形式（`PlayerRenderFrame`：`feet + Q * (vanillaCameraPosition - feet)`），因此其视点会随角色模型和 OBB 一起移动；参见 [相机数学](#camera-math)。

### `LOOK` 模式是快照

`/crythst playergravity look`（以及 `PlayerGravity.setLook`）在**被调用的那一刻**对玩家的视线方向采样**一次**，并将其存储为重力向下向量。它有意**不会**持续跟随鼠标。

实时跟随视线会形成反馈循环：当 `Q = rotationTo(worldUp, -look)` 时，渲染出的前向 `Q * look` 在零俯仰角下不随偏航角变化（它保持为世界向上），因此世界只会滚转，相机永远不会转向。冻结 `Q` 后，之后的每次鼠标移动都会成为重力参考系内的正常旋转。重新执行命令即可采样新方向。

如果在正视下方时执行该命令，采样得到的向下向量就是原版向下 `(0,-1,0)`，`hasDirectionalGravity` 保持 `false`，并且不会发生相机、角色模型或碰撞箱旋转。**启用 `look` 模式时请水平观察（例如看向一面墙）**，以看到效果。采样会记录为：

```text
Crythst player gravity look snapshot: down=(x, y, z)
```

### 碰撞盒

非默认重力碰撞处理流程使用 `PlayerGravity.up(player)` 作为其局部 `+Y`（等价地，使用 `PlayerGravity.direction(player)` 作为局部向下）来构建玩家 OBB。`up()` 永远不会返回 `null`，因此默认路径会自然产生原版的轴对齐盒。该移动后处理流程参见 [player-obb-collision.md](player-obb-collision.md)；它与集成移动的 `EntityStructureCollision` 路径相互独立。

## 相机数学 {#camera-math}

原版 `Camera` 根据偏航角/俯仰角构建其朝向：

```
R = rotationYXZ(pi - yaw, -pitch, 0)
```

`R` 将相机局部坐标映射到世界坐标；`R * (0,1,0)` 是相机的世界向上方向。`Camera.getViewRotationMatrix` 是 `R` 的逆，构建方式为 `Matrix4f().rotation(conjugate(R))`。

`CameraGravityMixin` 在 `Camera.extractRenderState(CameraRenderState, DeltaTracker)` 末尾注入，并且仅当 `hasDirectionalGravity(player)` 为 true 时计算：

```java
Quaternionf Q = viewRotation(player);              // +Y -> player up
Quaternionf R = ((Camera) (Object) this).rotation(); // authoritative vanilla
state.orientation.set(Q * R);
```

数据来源是 `Camera` 自身的旋转，而不是 `state.orientation`。传送门捕获及其他嵌套提取路径可能会对已经过重力旋转的状态再次调用 `extractRenderState`；读取 `Camera#rotation()` 可使注入具有幂等性，并防止 `Q` 被应用两次。

这会精确得到所请求的参考系：

```
forward'  = Q * R * (0,0,-1) = Q * vanillaLook
local up' = Q * (0,1,0)      = gravity up
```

在零俯仰角下，渲染视图在重力参考系内是水平的。在其他俯仰角下，其沿 `up` 的分量与原版保持不变（俯仰角得以保留）。视图矩阵的重新构建方式与原版完全一致：

```java
state.viewRotationMatrix.rotation(conjugate(state.orientation));
```

### 相机位置：足部参考系

原版将相机放置在世界向上参考系中的 `position + (0, eyeHeight, 0) + thirdPersonOffset`。Crythst 使用与角色模型和 OBB 相同的足部锚点，并围绕 `position` 旋转整个向量：

```java
state.pos = position + Q * (vanillaCameraPosition - position);
state.blockPos = BlockPos.containing(state.pos);
```

这精确等价于：

```text
eye'    = position + Q * (0, eyeHeight, 0)
camera' = eye' + Q * thirdPersonOffset
```

对于第三人称；在第一人称中 `camera' = eye'`。因此第一人称视点也会移动：它不再是原版的垂直视点。这是保持一致性的必要条件——（不可见的）角色模型及其碰撞 OBB 围绕双脚旋转，所以相机必须围绕同一点旋转，否则当重力倾斜时视图会偏离身体。

随后由旋转后的前向向量推导 `state.xRot`/`state.yRot`。剔除视锥会根据旋转后的视图矩阵、`state.projectionMatrix` 和 `state.pos` 重建。相机的 `forwardVector()`、`upVector()` 和 `leftVector()` 也会被旋转，从而让声音、粒子及其他依赖相机基向量的使用方与画面保持一致。朝向仍独立于位置旋转；这正是该功能的要点。

客户端每秒记录一次所应用的参考系：

```text
Crythst gravity camera: q=(x, y, z, w) up=(x, y, z) forward=(x, y, z) posOffset=(x, y, z)
```

`posOffset` 是 `state.pos - eye'`，因此第一人称下为 `(0.000, 0.000, 0.000)`，第三人称下为旋转后的相机偏移。当重力为有向、`playerCameraGravity` 已启用且相机属于本地玩家时，该行最多每秒输出一次。

### 角色模型与 F3 + B

`AvatarRendererGravityMixin` 以 `LivingEntityRenderer.setupRotations` 为目标（声明类，并过滤到 `AvatarRenderState`），并在其头部注入。此时姿态栈已经平移到实体双脚并进行了均匀缩放，因此将当前矩阵右乘 `rotation(Q)` 会得到

```text
T_feet * S(state.scale) * Q * R_bodyYaw
       * S(-1, -1, 1) * S_model * T(0, -1.501, 0)
```

整个模型围绕双脚旋转，在矩阵顺序上位于原版偏航/姿态变换之前，但与相机处于同一世界参考系。`(-1,-1,1)` 翻转和 `-1.501` 平移位于 `Q` 内部，因此它们不会移动轴心。手持物品和盔甲是该姿态栈内的图层，会随之旋转。

`AvatarNameTagGravityMixin` 单独移动名称标签附着点，因为它是在模型栈弹出之后提交的。`submitNameTag` 会在附着点之后添加自己的世界空间 `+0.5`，因此 mixin 存储 `Q * (attachment + (0, 0.5, 0)) - (0, 0.5, 0)`。最终世界锚点则为 `position + Q * (attachment + (0, 0.5, 0))`，位于旋转后的头顶上方。文本仍保持面向相机的公告板效果。

对于 F3 + B，`EntityHitboxDebugRendererMixin` 会取消有向重力玩家的原版轴对齐 `showHitboxes`，而 `PlayerObbDebugRenderer` 则绘制由同一 `PlayerGravity.up(player)` 向量构建的 OBB。OBB 中心为 `position + up * (bbHeight / 2)`，其足部点就是实体位置。调试框会按实体的渲染插值进行平移，使其贴合渲染出的角色模型，而不是落后一个 tick。

## 鼠标视角与视线方向

鼠标输入仍写入原版玩家偏航角/俯仰角，而这些值会由上述组合在重力局部参考系中解释。重力安装时 `Q` 被冻结，因此偏航角会让视图围绕重力向上轴转动，俯仰角会正常倾斜。渲染出的视线方向为

```
viewDirection = Q * player.getLookAngle()
```

这恰好是 `PlayerGravity.lookDirection(player)`。在射线检测、方块交互以及任何必须与相机一致的游戏方向中，请使用该方法；当有向重力启用时，不要直接使用 `player.getLookAngle()`。

请注意，存储的 `player.getYRot()`/`getXRot()` 仍是原版值。未来某个输入层 mixin 可以将鼠标增量重新映射到重力参考系，使偏航角围绕 `up` 而不是世界 `+Y` 累积；这不属于本次改动的范围。

## 注册

`fabric.mod.json` 必须在现有配置旁列出客户端 mixin 配置：

```json
"mixins": [
  "crythst.mixins.json",
  "crythst-client.mixins.json"
]
```

`crythst-client.mixins.json` 使用包 `io.mikaple.crythst.mixin.client`、`compatibilityLevel` `JAVA_25` 以及 `client` 列表（因此它永远不会在专用服务器上加载）。

## 范围与限制

* 只有本地玩家的相机会被旋转。如果相机附着到其他实体（旁观者跟随、全景图），渲染状态保持不变。
* 第三人称视图也会被旋转：朝向、视点偏移、角色模型、名称标签锚点和 F3 + B OBB 都使用相同的 `Q`，从而使整个场景与玩家的重力参考系保持一致。
* 未实现专用服务器重力同步；在单人游戏中，客户端和集成服务器共享 `PlayerGravity` 映射。
* `LOOK` 重力模式是快照，而不是实时跟随。重新执行 `/crythst playergravity look` 可采样新方向。正视下方时采样会得到原版重力，因此请水平瞄准。
* 第三人称相机碰撞（`Camera#getMaxZoom`）仍在偏移被旋转之前的原版参考系中运行。结果位置会被刚性旋转，因此距离得以保留，但障碍物裁剪射线不会在旋转后的参考系中重新投射。
* 本次改动未运行客户端（有意跳过 `runClient`）；验证通过编译和 `PlayerGravityFrameTest` 中的纯参考系测试完成。
