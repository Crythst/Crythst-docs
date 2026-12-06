# 世界运行时

世界运行时模块提供持久化区域、有界限的方块操作、区域 tick 调度和可插拔的方块写入后端。

启用方式：

```java
CrythstModules.enable(CrythstModule.WORLD_RUNTIME);
```

## 区域范围使用 XZ 平面的 WN-ES

`RegionBounds` 用 West/North 到 East/South 存储水平范围：

```text
north = -Z
west  = -X          east = +X
south = +Z
```

```java
RegionBounds bounds = new RegionBounds(
        west, north, east, south, minY, maxY);

// 默认命令形式使用无 Y 范围的区域：
RegionBounds columns = RegionBounds.xzOnly(
        west, north, east, south);
```

构造器会自动规范化，保证 `west <= east`、`north <= south`。Y 轴仍由 `minY`、`maxY` 单独表示。用 `xzOnly(...)` 创建的区域 `hasYRange() == false`，`contains(...)` 忽略 Y，`sizeY()` 为 0。

常用方法：

```java
RegionBounds.fromCorners(x1, z1, x2, z2, minY, maxY)
RegionBounds.fromCorners(firstBlockPos, secondBlockPos)
bounds.contains(x, y, z)
bounds.intersects(other)
bounds.intersection(other)
bounds.expand(amount)
bounds.chunkMinX(); bounds.chunkMaxX();
bounds.chunkMinZ(); bounds.chunkMaxZ();
bounds.toAabb()
```

## 运行时入口

```java
WorldRuntime runtime = WorldRuntime.get(serverLevel);

WorldRegion region = runtime.create(
        "spawn_edit",
        new RegionBounds(-32, -32, 31, 31, -64, 128));

List<WorldRegion> regions = runtime.regions();
Optional<WorldRegion> one = runtime.region("spawn_edit");
```

`WorldRegion` 包含名称、维度、范围、启用状态、字符串属性和 tick 设置。区域数据保存在该 level 的 `SavedData` 中，重启后仍然存在。

## 方块编辑

`WorldEditOptions` 控制邻居更新、客户端更新、粒子、声音、掉落、方块实体数据、保留已有方块和空气替换。

```java
WorldEditor editor = runtime.editor(WorldEditOptions.silent());

editor.set(new BlockPos(0, 64, 0), Blocks.STONE.defaultBlockState());
editor.fill(bounds, Blocks.GLASS.defaultBlockState(), FillMode.HOLLOW);
editor.clear(bounds);
RegionSnapshot snapshot = editor.copy(bounds);
editor.paste(snapshot, targetMin);
editor.clone(bounds, targetMin);
```

预设：

| 预设 | 行为 |
| --- | --- |
| `WorldEditOptions.defaults()` | 不触发邻居更新，保持客户端同步 |
| `WorldEditOptions.noUpdates()` | 与默认相同 |
| `WorldEditOptions.silent()` | 不触发邻居更新，也不同步客户端 |
| `WorldEditOptions.allUpdates()` | 原版式完整更新和反馈 |

限制：

```java
options.withMaxBlocks(1_000_000)
options.withChunkBatch(256)
```

`WorldEditResult` 返回 changed、visited、skipped、failed、耗时以及是否触发限制。

## 原生方块写入后端

除了 fallback 后端，世界操作不会直接调用 `ServerLevel#setBlock`。所有批次都经过 `WorldEditBackend`。

```java
public interface WorldEditBackend {
    String id();
    boolean available();
    WorldEditResult apply(ServerLevel level,
                          List<BlockChange> changes,
                          WorldEditOptions options);
    default String description();
}
```

原生模块实现该接口并注册：

```java
WorldEditBackends.installBackend(new BoostWorldEditBackend());
```

也可以通过 service 文件注册：

```text
META-INF/services/io.mikaple.crythst.api.world.WorldEditBackendProvider
```

```java
public final class BoostProvider implements WorldEditBackendProvider {
    @Override
    public WorldEditBackend createBackend() {
        return new BoostWorldEditBackend();
    }

    @Override
    public int priority() {
        return 100;
    }
}
```

Crythst 不引用任何具体原生模块类。没有可用后端时会使用 `VanillaWorldEditBackend`。

后端必须遵守：

- 只在服务端线程执行
- 遵守全部 `WorldEditOptions` 开关
- 只在要求时写入方块实体 NBT
- 未开启时不得掉落物品或播放反馈
- 返回准确的 changed/visited/skipped/failed 统计

## 区域 tick

区域 tick 默认不启用。`RegionTickSettings` 包含：

```java
intervalTicks
autoTick
randomTicks
blockTicks
fluidTicks
blockEntityTicks
maxChunksPerTick
```

当前版本只执行有界限的 random tick，作用于与区域相交且已加载的 chunk。原版仍负责全局 scheduled block tick、fluid tick 和 block entity ticker。显式 tick 可通过 API 和命令执行。

```java
RegionTickService.TickResult result = runtime.tickNow("spawn_edit");
```

## 命令

模块启用后可使用 `/world` 和 `/crythstworld`。

```text
/world region create <name> <from> <to>
/world region create-exact <name> <west> <north> <east> <south> <minY> <maxY>
/world region list
/world region info <name>
/world region remove <name>
/world region setattr <name> <key> <value>
/world region enable <name>
/world region disable <name>
/world set <pos> <block> [silent|no-updates|all-updates]
/world fill <from> <to> <block> [mode] [options]
/world clone <from> <to> <target> [options]
/world clear <from> <to> [options]
/world backend
/world status
/world saves list
/world saves delete <name> confirm
```

`region create` 接受两个 XZ 列坐标，补全方式与 fill 的坐标参数一致。生成区域**没有 Y 范围**：判定时忽略 Y，区域覆盖整条垂直列。需要显式 Y 范围时使用 `create-exact`。

区域 tick 由独立的 `/regiontick` 命令控制，语义与原生 `/tick` 对齐，但作用域是单个区域：

```text
/regiontick <region> freeze
/regiontick <region> unfreeze
/regiontick <region> rate <rate>
/regiontick <region> sprint <ticks>
/regiontick <region> sprint stop
/regiontick <region> step <ticks>
/regiontick <region> step stop
/regiontick <region> micro on|off|reset|query
/regiontick <region> micro order <phase,...>
/regiontick <region> micro substeps <n>
/regiontick <region> micro offset <phase> <substep>
/regiontick <region> micro step [count]
/regiontick <region> visualize [on|off]
/regiontick <region> blockmicro start|stop|clear|query
/regiontick <region> blockmicro step [count]
/regiontick <region> query
```

`freeze` 会阻止区域内的原版 random chunk tick、scheduled block/fluid tick、block entity ticker 和非玩家实体 tick；玩家不会被冻结。`rate` 默认 20；低于 20 时会按确定性比例跳过完整的区域 level tick，高于 20 时仍限制为每个服务端 tick 最多一个完整 level tick。`sprint` 在指定数量内增加区域 random tick pass。`step` 要求区域已冻结，每次 step 会推进一个完整的原版 level tick，包括该区域的 scheduled block/fluid tick、block entity 和非玩家实体。第一次执行会修改状态的 `/regiontick` 命令时，会为该区域启用自动 random tick。

`micro` 为区域启用子 tick 阶段计划。计划把 `entity`、`block_entity`、`random`、`block`、`fluid` 映射到重复 `substeps` 周期内的偏移；每个服务端 tick（或每次 `micro step`）只执行偏移匹配当前步的阶段。`micro on` 启用默认计划并冻结区域，使原版不再推进它；`micro step [count]` 立即推进一个或多个切片；`micro order`、`micro substeps`、`micro offset` 用于编辑计划。`block` 和 `fluid` 可以写入计划但当前是保留项：scheduled block/fluid tick 仍由原版全局负责，不会被重放。同步的区域状态包含 `microEnabled`、`microStep`、`microSubSteps`、`microOrder`、`microDue`、`microLast`。Crythst 客户端会为每个启用 micro 的区域绘制世界叠加层：区域轮廓颜色随当前 step 变化，`microDue` 包含 `entity` 时给区域内实体加框，并在区域中心显示 step、due 和 last。`F8` 打开区域微时序面板，`F7` 让第一个启用 micro 的区域前进一步。`visualize` 对启用的区域默认开启；需要关闭时使用 `/regiontick <region> visualize off`。开启后，区域内的每个非玩家实体都会显示成半透明彩色玻璃方块。没有安装 Crythst 的客户端由服务端生成普通 `block_display` 标记实体，携带对应颜色的染色玻璃，通过正常实体包同步；安装了 Crythst 的客户端会隐藏这些标记，改用同色的客户端侧 gizmo 叠加层。颜色由实体 UUID 稳定派生。

`blockmicro` 记录区域内方块更新的原版执行顺序，但不改变执行：`start`、`stop`、`clear`、`query`、`step [count]`、`back [count]`、`jump <row>`。它观察 neighbor 更新、shape 更新、scheduled block/fluid tick、`set_block`、`add_scheduled_tick`、block event、entity tick、block entity tick 和 game event，并为每条事件附带 phase/depth/detail。`start` 会自动冻结区域，`stop`/`clear` 恢复之前的冻结状态。每次 step 会把下一条更新画成略大于方块的半透明染色玻璃外壳，并在上方显示 `#序号`、更新类型和 tick；颜色对应它在本 tick 内的序号，最近 32 步保留显示。当前 tick 的记录用完后，step 会自动推进一个游戏 tick。`F10` 打开方块微时序时间线（phase 标题、depth 缩进、光标详情面板显示类型/顺序/位置），`[` / `]` 后退/前进，点击行跳转，`G` 切换计划刻叠加层（类型、trigger、priority、sub-order）。Crythst 客户端会隐藏服务端外壳和文字并改用客户端标记叠加层；vanilla 客户端看到带标签的外壳。

Crythst 与 Crythst-boost 一起使用时，请保持 `config/crythst-boost.json` 中的 `nativeWireGraph=false`。这个实验性导线图会让简单的 lever → wire → lamp 电路保持 power 0；新版 boost 默认会强制关闭它，除非显式设置 `allowExperimentalWireGraph=true`。native 邻居引擎本身（`nativeEngine=true`、`nativeWireGraph=false`）不受影响，红石行为与 vanilla 一致。

删除存档会拒绝当前运行中的存档、路径穿越、符号链接和缺少 `level.dat` 的目录。必须提供完整存档名和字面量 `confirm`。


## 客户端预测与区域动画

服务端会把同一维度内每个区域的 tick 状态同步给客户端。客户端维护一个预测动画时钟，并在每个服务端包到达时校正。

预测只覆盖 tick 状态，不预测方块编辑、scheduled tick 或实体碰撞。

客户端已覆盖：

- 冻结区域跳过非玩家实体 tick 和客户端方块实体 ticker
- 冻结实体保留自身年龄且不叠加逐帧 partial tick，避免跳变和抖动
- rate 区域按预测节奏跳过客户端实体/方块实体 tick
- rate/sprint 生效时，实体动画年龄改由区域动画时钟驱动
- 生物行走动画速度按区域倍率缩放
- 玩家不会被冻结或减速
- 没有匹配区域，或区域为普通速度且未冻结时，保持原版动画路径
- 自定义渲染器可以使用 `ClientRegionAnimationClock` 和 `ClientRegionTickCache.animationTicksAt(...)`

限制：

- rate/sprint 不会全局改变任意方块实体 ticker 的速度；冻结时会停止 tick，其他动画字段需要渲染器自行使用时钟
- 方块模型、粒子和声音不会全局变速
- 不读取 `EntityRenderState.ageInTicks` 的自定义实体渲染器需要显式接入时钟
