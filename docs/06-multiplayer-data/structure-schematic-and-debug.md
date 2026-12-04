# Schematic 上下文与强制调试渲染

本文档涵盖两个附加 API：

- `io.mikaple.crythst.api.schematic` —— 将原版结构 NBT 或 Crythst 体积解码为
  `StructureDef`/`PhysicsStructure`，而无需接触宿主世界。
- `crythst:physics_forces` —— 一个受限制的 F3 + F6 调试层，用于显示每个结构的
  力总计和力组。

## Schematic API

### 加载

```java
CompoundTag tag = NbtIo.readCompressed(path, NbtAccounter.unlimitedHeap());
Schematic schematic = Schematic.load(tag, level);          // Level is a HolderLookup.Provider
// or: Schematic.loadCompressed(path, level);
// or: Schematic.load(tag, registries.lookupOrThrow(Registries.BLOCK));

StructureDef definition = schematic.toStructureDef(
        SchematicOptions.defaults()
                .withPose(pose)
                .withBlockScale(0.5));

PhysicsStructure structure = schematic.instantiate(physics, options);
```

`Schematic.instantiate` 会调用 `LevelPhysics.createStructure`，因此方块只存在于
物理体积和辅助 tick 世界中。宿主世界绝不会被修改成地块/区域。这与
`StructureAssembly` 不同，后者会捕获并移除真实世界方块。

`SchematicOptions` 控制：

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `pose` | 单位 | 结构局部米 → 世界空间 |
| `blockScale` | `1.0` | 每体素米数 |
| `type` | `DYNAMIC` | 刚体类型 |
| `material` | 默认材质 | 回退表面材质 |
| `massScale` | `1.0` | 碰撞体质量乘数 |
| `linearDamping` / `angularDamping` | `0` | 物理体阻尼 |
| `ccd` | `false` | 连续碰撞检测 |
| `attachBlockEntities` | `true` | 重新附加解码的方块实体 NBT |

对于单位姿态、仅姿态以及姿态加方块缩放，存在便捷重载。

### 暴露的数据

`Schematic` 暴露：

- `format()` —— `VANILLA_STRUCTURE` 或 `CRYTHST_VOLUME`。
- `bounds()`、`sizeX()`、`sizeY()`、`sizeZ()`。
- `volume()` —— 一个实现 `StatefulVoxelVolume` 的 `SchematicVolume`。
- `palette()` —— 按首次出现顺序排列的不同方块状态。
- `nonAirBlockCount()` 和 `solidBlockCount()`。
- `blockStateAt(x, y, z)`。
- `blockEntities()` —— 以相对于体积最小值的结构局部体素为键的防御性副本。
- `dataVersion()`。

`SchematicVolume` 分别保存实心性、每单元质量、材质和方块状态。红石线、火把、
按钮和流体等非实心有状态方块会保留在体积中并被复制到辅助 tick 世界，但不参与
碰撞体。实心检测使用与装配相同的规则：完整碰撞形状或非空的部分形状（楼梯、
台阶、栅栏等）。

方块实体 NBT 存储在 `StructureBlockEntityData` 中，并在实例化期间传递给
`LevelPhysics.applyBlockEntities`。因此，当辅助世界启用时，箱子、熔炉、漏斗、
告示牌或模组方块实体会保留其内容和状态。

### 支持的格式

#### 原版结构 NBT

读取的字段：

```text
DataVersion      optional int
size             int[3]                 required
palette          list of block states   required unless palettes is present
palettes         list of palettes       first palette is used
blocks           list:
  pos            int[3]
  state          int palette index
  nbt            optional compound     preserved
entities         ignored
```

这是由原版结构方块和大多数模板数据集生成的格式。`Schematic.toTag()` 会在将体积
规范化到基于零的包围盒之后写出相同结构，因此加载的 schematic 可以保存并再次
读取。

#### Crythst 体积 NBT

同时包含 `Bounds` 和 `Solid` 的标签会通过 `SavedStructureVolume.fromTag` 解码。
复用了现有的 Crythst 布局：

```text
Bounds            int[6]
Solid             byte[]
MassPalette       list<double>        optional
MassIndex         int[]               optional
MaterialPalette   list<compound>      optional
MaterialIndex     int[]               optional
StatePalette      list<compound>      optional
StateIndex        int[]               optional
```

这是由 `SavedStructureVolume.toTag()` 写出的格式。它适用于小型手写/测试体积以及
已经由 Crythst 导出的 schematic。它没有方块实体表；当方块实体很重要时，请使用
原版结构 NBT。

### 限制

`SchematicLimits.DEFAULT` 为：

| 限制 | 值 |
| --- | --- |
| 每个轴 | 1024 |
| 密集单元 | 4,000,000 |
| 非空气方块 | 1,000,000 |
| 压缩 NBT 堆 | 64 MiB |

`SchematicLimits.validateBounds` 会在分配密集数组之前运行，因此恶意的 `size[3]`
无法强制进行巨大分配。NBT 配额也会限制压缩读取器。向 `load` 或
`loadCompressed` 传入自定义 `SchematicLimits` 可以收紧或放宽限制。

### 不支持 / 忽略的输入

- **Sponge schematic v2/v3**（`BlockData`、`Palette`、`Width`/`Height`/`Length`）
  会被显式拒绝并抛出 `SchematicException`；它不会被静默误读为原版结构 NBT。
- 原版 `entities` 标签中的**实体**会被忽略。Crythst 结构没有实体容器；实体投影
  是辅助世界的玩法功能，而不是 schematic 导入功能。
- 原版 `palettes` 中的**多个调色板**会被接受，但只使用第一个调色板。
- **不应用 DataFixerUpper 迁移。** 来自非常旧 Minecraft 版本、带有重命名方块/
  状态的 schematic 可能无法解析其调色板；请先用原版工具转换。
- **不运行结构处理器、拼图元数据和战利品表。** 原始调色板状态和原始方块实体
  NBT 会被保留。
- 加载器需要方块注册表查找（`HolderGetter<Block>`）；没有硬编码的方块表。

## 力调试层

### 启用

新条目为：

```text
F3 + F6 → Debug Renderers → crythst:physics_forces
```

它是一个未分配配置文件的 `RENDERER` 条目，因此默认为 `NEVER`。
`crythst:physics` 主条目也会启用它。各个 Crythst 层现在会添加共享调试渲染器，
而无需主条目。

与其他 `crythst:physics*` 层一样，仅限单人：数据通过 `ClientPhysicsView` 来自
集成服务器。

### 绘制内容

对于每个结构，从其世界空间质心开始：

- **总力箭头**，暖黄色。长度是 `ForceTotals.forceMagnitude()` 的有界单调函数；
  20 kN 映射到 3 m 最大值的一半，长度永远不会达到最大值。
- **力组箭头**，使用每个 `ForceGroup` 的颜色。各力组在垂直方向上略微偏移，使
  重合的贡献仍然可见。每个结构最多绘制八个力组。
- **公告牌标签**：

  ```text
  crythst #<body id>  F <force>  |T| <torque>  m <mass>
  <group label>: F <force>  |T| <torque>
  ```

  力使用 `N`、`kN`、`MN`；力矩使用 `N·m`、`kN·m`、`MN·m`；质量使用 `kg`、`t`、
  `kt`。

这些值是世界空间中的牛顿和牛顿米，记录于子步累加器转换为冲量之前。力矩仅以
文本显示。结构自身的质量在快照发布时由服务端线程上的 `StructureMassTracker`
获取；渲染器本身从不调用 `StructureMassTracker`。

### 范围与数据流

`LevelPhysics` 每个 tick 最多发布 64 个 `ForceDebugSnapshot`。一个快照包含物理体
id、碰撞体质量、结构原点、世界质心以及最新的不可变 `ForceTotals`。渲染器进一步
将一帧限制为 64 个结构、256 个箭头以及每个结构 3 个力组标签。渲染路径上没有
日志记录，也没有接触捕获更改。

该层是只读的：它从不修改物理体、姿态、碰撞体或力组。

## 测试

- `src/test/java/io/mikaple/crythst/api/schematic/SchematicTest.java` 覆盖原版
  结构解码、有状态非实心方块、方块实体保留/防御性副本、原版 NBT 往返、姿态/
  缩放选项、尺寸/方块限制、Crythst 体积解码以及 Sponge 拒绝。
- `src/test/java/io/mikaple/crythst/client/render/debug/ForceDebugOverlayTest.java`
  覆盖有界/单调箭头缩放、保持方向的向量缩放、力/力矩/质量标签、力组标签以及不可
  变快照副本。

使用以下命令运行它们：

```text
./gradlew test --tests 'io.mikaple.crythst.api.schematic.*' \
    --tests 'io.mikaple.crythst.client.render.debug.*'
```

## 剩余限制

- 不支持 Sponge schematic 导入（v2/v3），也不支持 world-edit `.schem`。
- 不对旧 `DataVersion` 进行 DataFixerUpper 迁移。
- 只使用第一个原版调色板；不应用结构处理器和来自 `entities` 的实体投影。
- 仅当辅助 tick 世界可用时才重新附加方块实体。当 `subLevelEnabled = false` 时，
  NBT 会保留在 `StructureBlockEntityData` 中供以后保存，但实时方块实体不会 tick。
- 力层仅限单人，因为在专用服务器上客户端没有本地物理世界。要在多人中显示它，
  需要网络同步的力通道。
- 接触仍需要显式调用 `PhysicsWorld#setDebugContactCapture(true)`；此更改不会自动
  启用接触捕获。
