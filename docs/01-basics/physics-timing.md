# 物理计时与结构渲染插值

本文档记录了“结构明显抖动/颤动”这一 bug 的根本原因，以及 Minecraft 集成目前采用的计时策略。

## 症状

大型移动物理结构会闪烁或颤抖，即使碰撞结果看起来合理。该现象在下落/翻滚的结构上以及摄像机移动时最为明显。

## 根本原因

`LevelPhysics.tick()` 过去会将 **`END_SERVER_TICK` 回调之间的墙钟时间**传给 `world.advance()`：

```java
double delta = (System.nanoTime() - lastTickNanos) / 1e9;
world.advance(delta);
for (PhysicsStructure structure : structures) {
    structure.syncRenderPose();
}
```

渲染姿态每个服务器 tick 发布一次，渲染器使用 Minecraft 的 tick 部分刻（`DeltaTracker#getGameTimeDeltaPartialTick`）对其进行采样。只有当每个服务器 tick 推进相同的模拟时间量时，这种插值才是正确的。墙钟时间差无法保证这一点：

- 在帧卡顿之后，集成服务器可能会连续运行多个 tick，
- 调度器可能会提前或延后几毫秒交付 tick，
- `0.05 / (1/60)` 可能落在浮点边界上，从而运行 2 步而不是 3 步。

结果是每个渲染 tick 的步数呈现类似 3、2、4、3、2 的序列。渲染器仍以恒定速率将 alpha 从 0 扫到 1，因此结构会在某个 tick 中移动缓慢，而在下一个 tick 中移动很快。这就是可见的颤抖。将固定步长从 1/60 改为 1/120 可以减小相对误差，但无法消除根本原因，而且会使 CPU 开销翻倍。

`rebaseOrigin` 与此无关：它只在结构距离原点 2048 个方块之后运行，并保留世界空间姿态。Bullet 中也存在每个结构的接触/休眠抖动，但它并不是这里的主要因素；稳定的步数消除了 tick 速率这一分量。

## 选定策略

**与 tick 锁定的模拟 + 每个服务器 tick 发布一次带时间戳的渲染姿态 + 客户端延迟一个 tick 的姿态时间线。**

- `FixedStepClock` 每 tick 恰好接收一个服务器 tick 的游戏时间：
  `1 / level.getServer().tickRateManager().tickrate()`。
- 在 20 TPS 且默认 `fixedTimeStep = 1/60` 的情况下，每个 tick 恰好运行三个子步。
- `syncRenderPose()` 每 tick 运行一次，且在**整个子步批次之后**运行。它会将姿态连同 `System.nanoTime()` 一起记录到 `PoseTimeline`（`physics/tick`）中。
- 物理时钟的累加器（`world.interpolationAlpha()`）**不是**渲染 alpha。它描述的是到下一个子步的剩余量，而子步是成批执行的。在只发布 tick 边界姿态的情况下使用它，会使结构在 tick 的大部分时间里缓慢爬行，然后突然跳跃。
- `/tick` 速率变更会被遵循：每 tick 都会读取预算。
- 当 tick 速率管理器被冻结（且未手动步进）时，物理和方块逻辑会被跳过，但当前渲染姿态会被保留。

## 剩余的移动抖动：服务器 tick 与客户端部分刻

第一个修复使模拟与 tick 锁定，从而消除了静止/步数抖动。移动结构仍然会颤抖，因为渲染姿态是使用 Minecraft 的**客户端**部分刻采样的，而姿态是在**服务器** tick 上发布的：

- 集成服务器运行自己的 tick 线程；其 20 Hz 的 tick 边界与客户端的 20 Hz tick 边界并未相位锁定；
- 当服务器 tick 落在客户端 tick 中间时，前一个/当前姿态对会推进，而客户端 alpha 仍从其旧值继续上升。渲染姿态会跳跃大约半个 tick 的运动量，然后 alpha 重新开始。这在速度上形成锯齿波，在结构或摄像机移动时表现为颤抖；
- 在多人游戏中，渲染器过去直接读取 `ClientStructureSnapshot.pose()`，因此同样的问题更严重：原始约 20 Hz 的姿态完全没有插值。

修复方法是停止为结构使用 tick 时钟 alpha，并改为按帧率采样**带时间戳的时间线**：

- `PoseTimeline` 存储前一个和当前姿态，以及它们各自发布时的单调时间。渲染采样使用 `now - delay`，其中 `delay` 是发布间隔的平滑（EMA）估计，并被限制在 `[10 ms, 250 ms]` 内。在 20 TPS 下，这相当于一个 tick（50 ms）。
- 采样点始终位于前一个和当前姿态之间。时间线从不进行外推：如果发布延迟，它会保持当前姿态，直到下一次更新到达。
- 显式传送（`PhysicsStructure#teleport`）、直接设置姿态、重新索引以及结构拆分（新的物理体 id）都会重置时间线。隐式跳变（一次更新中移动 `> 16` 个方块或旋转 `> 120°`，或存在移动的过期间隔）也会直接跳变而不进行插值。
- 本地单人姿态（`PhysicsStructure#renderStateAt`）和网络姿态（`ClientStructureCache#interpolatedPose`，由 `applyPose` 时间戳提供）使用同一个采样器。
- 所有调用 `PhysicsStructure#renderState(double)` 的渲染器现在都会收到带时间戳的帧时间采样。`alpha` 参数为源代码兼容性而保留，但不再用于姿态选择。`PhysicsStructure#interpolatedPose(double alpha)` 仍作为遗留的确定性 tick-alpha 采样器提供。

这确保了每个游戏 tick 恰好执行一次物理步进，并增加了与原版实体插值相同的一姿态延迟，而不是固定额外一个 tick 的滞后。当 tick 速率变化时，EMA 会在几个 tick 内收敛到新的间隔。

## 固定步长选择：1/60 与 1/120

默认值仍为 **1/60 秒（16.67 ms）**。

- 一旦步数稳定，1/60 在 Minecraft 的 20 TPS 和典型的 60–240 FPS 渲染帧率下都是平滑的。
- 1/120 会使每个结构的 Bullet 计算和接触求解开销翻倍。它有助于极快的旋转或薄/快速的碰撞，但并不是消除颤抖所必需的。
- 希望使用 1/120 的用户可以设置 `fixedTimeStep = 0.008333333333333333`。`CrythstConfig#sanitised()` 会将 `maxSubSteps` 提高到至少 7（针对 20 TPS），因此过时的 `maxSubSteps = 4` 不会在不知不觉中使模拟速度减半。
- 如果使用 `/tick rate` 更改服务器 tick 速率，请优先选择能整除 tick 持续时间的固定步长（例如 20 或 30 TPS 下用 1/60，20、40 或 60 TPS 下用 1/120）。否则每 tick 的步数必须交替相差 1，这是整数子步的固有特性。

## 配置

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `fixedTimeStep` | `1/60` | 物理子步长度，单位为秒。 |
| `maxSubSteps` | `8` | 每 tick 的追赶上限。当 `fixedTimeStep` 较小时，清理逻辑会提高该值。 |
| `serverTickTiming` | `true` | 使用一个服务器 tick 的游戏时间，而不是墙钟时间差。 |
| `maxFrameSeconds` | `0.25` | 墙钟时间追赶上限；仅在 `serverTickTiming = false` 时使用。 |

## 诊断

运行：

```text
/crythst timing
```

示例：

```text
Crythst timing | mode=server-tick tick=1420 wallDt=50.01ms simDt=50.00ms
steps=3 fixedAlpha=0.000 poseDelta=0.0184m poseAngle=0.0012rad
stepJitter=0.00 poseJitter=0.00003m | render pose = timestamped, one-tick delay
```

服务器端命令只知道 tick 与 tick 之间的姿态差值。当前的 `/crythst timing` 实现还会附加批量渲染器的限流计数器。它通过反射解析 `BatchedStructureRenderer.poseDiagnosticsText()`，因此该命令在专用服务器上（客户端类不存在时）仍然可用，并且仅在该类可用时才附加文本。

`BatchedStructureRenderer.poseDiagnosticsText()` 报告过去两秒内结构姿态的最大帧间差值以及被跟踪的物理体数量。当差值超过 5 cm/帧时，它还会以 `DEBUG` 级别最多每两秒记录一次日志。

字段：

- `wallDt`：自上一个 tick 以来测得的墙钟时间（在服务器 tick 模式下仅用于诊断）。
- `simDt`：实际交给 `FixedStepClock` 的时间。
- `steps`：本 tick 运行的固定子步数。
- `fixedAlpha`：`FixedStepClock` 的剩余量（不是渲染 alpha）。
- `poseDelta` / `poseAngle`：遗留 tick-alpha 缓冲区中两个服务器 tick 姿态之间的最大变化（平移单位为米，旋转单位为弧度）。这些是模拟侧的值；渲染帧差值来自 `BatchedStructureRenderer#poseDiagnosticsText()`。
- `stepJitter`：40 个 tick 内步数的平均绝对偏差。稳定的 3 步 tick 报告 `0.00`；交替的 2/4 报告 `1.00`。
- `poseJitter`：40 个 tick 内每 tick 姿态差值的平均绝对 tick 间变化。恒定运动接近零；变化的子步数则明显非零。

`/crythst status` 和 `/crythst align` 保持不变。

## 多人游戏路径

服务器仍然只在结构发生移动时发送姿态更新（1 mm / 1e-8 四元数阈值），因此静止的结构不会产生网络流量。

`ClientStructureCache.applyPose` 现在会将每个接收到的姿态打上时间戳，存入与本地结构相同的 `PoseTimeline`。`BatchedStructureRenderer` 会采样 `ClientStructureCache#interpolatedPose(bodyId, frameNanos)`，而不是读取原始快照姿态。完整同步/重新同步会被视为一个跳变点，物理体移除则会丢弃时间线。结果是远程结构在帧率下保持平滑，并带有一个平滑后的接收间隔延迟；超过该窗口的网络到达抖动会被保持（钳制），绝不会外推。
