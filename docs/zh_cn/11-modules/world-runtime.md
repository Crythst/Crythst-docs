# 世界运行时

Crythst 的世界运行时模块提供持久化区域、有界限的方块操作和可插拔的方块写入后端。区域 tick 调度、受控 tick、subtick 步进、tick 计时工具及其客户端/网络同步位于独立的 **TickUtils** 库（`tickutils`）中，TickUtils 依赖 Crythst。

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

区域 tick 由独立的 TickUtils 库（`tickutils`）负责；`RegionTickSettings` 仍属于 Crythst 的区域数据模型。TickUtils 提供 `TickRuntime`（`WorldRuntime` 的每维度 tick 伴随对象）、`RegionTickManager`、`RegionTickService` 和 `RegionTickControl`。它会以与原版一致的顺序为冻结区域执行计划方块/流体 tick、方块事件、实体和方块实体 ticker，并提供显式 tick 与命令：

```java
RegionTickService.TickResult result = TickRuntime.get(level).tickNow("spawn_edit");
```

## 命令

模块启用后可使用 `/world` 和 `/crythstworld`；`/regiontick` 由 TickUtils 注册。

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

区域 tick 由 TickUtils 的独立 `/regiontick` 命令控制，语义与原生 `/tick` 对齐，但作用域是单个区域：

```text
/regiontick <region> freeze
/regiontick <region> unfreeze
/regiontick <region> rate <rate>
/regiontick <region> sprint <ticks>
/regiontick <region> sprint stop
/regiontick <region> step <ticks>
/regiontick <region> subtick start|stop|clear|query
/regiontick <region> subtick step [count]
/regiontick <region> subtick autostep
/regiontick <region> subtick autodelay <seconds>
/regiontick <region> subtick autostop
/regiontick <region> visualize [on|off]
/regiontick <region> query
```

`freeze` 会阻止区域内的原版 random chunk tick、scheduled block/fluid tick、block entity ticker 和非玩家实体 tick；玩家不会被冻结。`rate` 默认 20；低于 20 时会按确定性比例跳过完整的区域 level tick，高于 20 时仍限制为每个服务端 tick 最多一个完整 level tick。`sprint` 在指定数量内增加区域 random tick pass。`step` 要求区域已冻结，并由该维度的 `RegionTickManager` 立即同步执行：它会推进本区域的一次 tick（scheduled block/fluid tick、random chunk tick、block event、非玩家实体和 block entity），不等待下一个原版服务端 tick。第一次执行会修改状态的 `/regiontick` 命令时，会为该区域启用自动 random tick。


`subtick` 是 `RegionTickManager` 掌管的实时观察模式，不记录历史，也没有回放游标。`start` 冻结区域并开始实时会话，`stop` 会先把尚未执行的待处理 neighbor/shape 更新执行完毕再恢复之前冻结状态，`clear` 清空当前实时快照，`query` 列出最新事件。`subtick step [count]` 让管理器立即逐个执行更新，而不是逐个 tick：每个 count 单位是一条具体的更新，可以是 neighbor 更新、shape 更新、scheduled block/fluid tick、block event、实体 tick 或 block entity ticker tick；subtick 步进不再包含随机刻。执行阶段明确区分为 `scheduled_block`、`scheduled_fluid`、`block_event`、`entity_tick`、`block_entity_tick`，以及执行过程中产生的 `neighbor_update`、`shape_update`、`schedule_enqueue`、`set_block`、`game_event`。某次更新触发的 neighbor/shape 更新会进入管理器待执行栈并作为后续逐个更新步骤执行，保持原版更新顺序。冻结的 subtick 会话激活期间，在区域内放置或修改方块所触发的 neighbor/shape 更新也会被加入待执行队列而不是立即执行，下一次 `subtick step` 会逐个推进它们；`subtick query` 会显示待执行数量。每次真实方块/方块状态变化都会实时记录为带旧状态与新状态的 `set_block` 事件，实时快照会立即显示更新类型、明确阶段、序号、depth 和 detail。会话激活但区域未冻结时，每个服务端 tick 会用该 tick 的实时事件替换快照。`autostep` 不带参数，用于切换自动步进开关；默认间隔为 `0.1s`。`autodelay <seconds>` 修改自动步进间隔（0.01–60s）。当前受控 tick 的更新耗尽后，下一次 `step` 或 autostep 会自动开始下一受控 tick。受控 tick 使用每区域独立的虚拟 tick 时钟推进：执行期间 `getGameTime()` 返回受控 tick 时间，因此即使 autostep 把一个受控 tick 分散到多个真实服务端 tick，计划刻延迟、优先级以及活塞进度判断等原版记录逻辑仍保持一致。区域解冻或会话停止时会重新对齐到世界时间。默认情况下，单次更新产生方块或方块状态变化（`set_block`）时自动步进会立即停下；`autostop` 用于切换该行为，关闭后遇到方块更改也会继续步进。`F10` 打开 Subtick 界面，`]` 让当前区域执行一条更新，`G` 切换计划刻叠加层（类型、trigger、priority、sub-order）。界面也会显示 autostep、间隔和遇更改停止状态。Crythst 客户端会为每条实时事件绘制 gizmo 方块和包含更新类型、phase 与 detail 的标签；原版客户端会看到服务端生成的染色玻璃外壳及同样的带标签信息。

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
- 自定义渲染器可以使用 TickUtils 提供的 `ClientRegionAnimationClock` 和 `ClientRegionTickCache.animationTicksAt(...)`

限制：

- rate/sprint 不会全局改变任意方块实体 ticker 的速度；冻结时会停止 tick，其他动画字段需要渲染器自行使用时钟
- 方块模型、粒子和声音不会全局变速
- 不读取 `EntityRenderState.ageInTicks` 的自定义实体渲染器需要显式接入时钟
