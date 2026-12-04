# 方块质量与物理配置

本文档描述数据驱动的方块质量系统：

- `io.mikaple.crythst.integration.minecraft.mass.BlockPhysicsProfile`
- `io.mikaple.crythst.integration.minecraft.mass.BlockPhysicsRegistry`
- `io.mikaple.crythst.integration.minecraft.mass.BlockMassReload`
- `io.mikaple.crythst.integration.minecraft.BlockPhysicsMapper`
- `src/main/resources/data/crythst/block_physics.json`

## 单位

| 字段 | 单位 | 含义 |
| --- | --- | --- |
| `mass` | 千克/方块 | 一立方米的质量。一个 Minecraft 方块的边长为 1 米。 |
| `friction` | 系数 | 库仑摩擦；`0` 为无摩擦，`1` 为高摩擦。解析器接受大于 `1` 的值，但这类值并不常见。 |
| `restitution` | 系数，`0..1` | 弹性。`0` 为完全非弹性，`1` 为完全弹性。 |
| `rollingFriction` | 系数 | 可选的滚动阻力，`0` 表示禁用。 |
| `spinningFriction` | 系数 | 可选的自旋阻力，`0` 表示禁用。 |
| `buoyancyScale` | 倍率 | 浮力计算中排开体积的可选倍率。`1.0` 为正常值。 |

`BlockPhysicsProfile#toMaterial()` 会构建一个 `PhysicsMaterial`，其 `density`
等于 `mass`（`kg/m³`）。体素结构会向 Bullet 传入每个方块的显式质量，因此该密度主要影响那些根据形状体积推导质量的松散物理体。

## 数据包文件

路径：

```
data/crythst/block_physics.json
```

示例：

```json
{
  "defaults": { "mass": 1000, "friction": 0.7, "restitution": 0.0 },
  "blocks": {
    "minecraft:stone": { "mass": 2400, "friction": 0.7 },
    "minecraft:end_stone": { "mass": 500, "buoyancyScale": 1.0 },
    "#minecraft:planks": { "mass": 700, "friction": 0.6 }
  },
  "tags": {
    "minecraft:logs": { "mass": 800, "friction": 0.6 }
  }
}
```

- `defaults` 是可选的。每个字段都是可选的，并继承自 `CrythstConfig`
  的回退值。当存在 `defaults` 时，它会为整个数据包替换配置回退值。
- `blocks` 包含精确的方块 id。任何键以 `#` 开头的条目都是标签条目，行为与 `tags` 中的条目完全一致。
- `tags` 包含方块标签 id。开头的 `#` 是可选的。
- 每个方块/标签条目都是稀疏的：省略的字段会继承有效的默认值。例如，`{"friction": 0.4}` 只修改摩擦。
- 未知字段会被忽略。无效的字段值（负质量、本应为数字却给出字符串、restitution 超出 `0..1`……）会被记录日志并逐个忽略，因此该字段会回退到其默认值。非对象条目会被跳过。
- `{}, [], null` 或文件缺失都表示“使用配置默认值”。
- 结构上无效的文档（`"blocks": []`、格式错误的 JSON……）会被拒绝，并保留先前的注册表快照。

Crythst 内置的文件包含一小组常见方块和原版标签。其他模组和数据包可以覆盖它，或添加自己的方块 id。

## 查找优先级

对于某个方块状态，`BlockPhysicsRegistry` 按以下顺序解析：

1. 精确的方块 id 条目（`minecraft:stone`）。
2. 方块标签条目。如果多个已配置的标签都匹配，则数据文件顺序中的第一个获胜。迭代依据的是注册表配置的顺序，而不是方块的标签集合，因此结果是确定性的。
3. 数据包 `defaults`。
4. 来自 `CrythstConfig` 的配置回退值（`defaultBlockMass`、
   `defaultFriction`、`defaultRestitution`、滚动/自旋为 `0`、
   `buoyancyScale` 为 `1`）。

在这些步骤之后还有一个内置例外：当方块条目和标签条目都不匹配 `minecraft:end_stone` 时，映射器会保留旧的低密度回退值 `CrythstConfig#endStoneBlockMass`（默认 `500 kg`）和 `PhysicsMaterial.STONE`。这样即使服务器没有数据包，末地石也能保持漂浮。显式的方块或标签条目始终优先。

当没有数据包时，映射器还会保留旧的、无数据驱动的表面启发式（冰、木头/木板/原木、金属、泥土/草方块/沙子/砂砾）以及旧的材料密度 `defaultBlockMass / 1000`。

## 结构如何使用这些数据

`BlockVoxelVolume` 实现 `VoxelVolume`，并为每个体素向映射器查询：

- `blockMass(x, y, z)` → 每个方块的质量，单位为 kg。
- `blockMaterial(x, y, z)` → 用于表面和滚动属性的 `PhysicsMaterial`。

`VoxelColliderBuilder` 仅在质量和材料都匹配时贪婪地合并相邻单元格，然后计算：

- 总质量，即合并后各盒体质量之和；
- 按质量加权的精确质心；
- 完整的 3×3 惯性张量，包括平行轴项，因此不对称结构能够正确翻滚。

因此，修改 `mass` 会同时改变总重量和转动惯量。修改 `friction`/`restitution` 会改变接触响应。浮力计算读取相同的碰撞体几何和物理体质量；`BlockPhysicsRegistry#profile` 会暴露 `buoyancyScale`，供希望按方块乘以排开体积的浮力实现使用。

非完整方块（台阶、楼梯、栅栏……）仍然是一个体素单元格，其质量按完整方块计算。碰撞体使用的是碰撞形状的占用情况，而不是视觉形状的小数体积。

## 重新加载行为

在通用初始化器中注册一次服务器数据监听器：

```java
import io.mikaple.crythst.integration.minecraft.mass.BlockMassReload;

BlockMassReload.register();
```

只注册 `PackType.SERVER_DATA`，因此单人客户端不会启动第二次客户端资源重载。每次服务器数据重载（`/reload`、数据包变更、世界加载）时，监听器会：

1. 从服务器资源管理器读取 `data/crythst/block_physics.json`；
2. 将其解析为不可变快照；
3. 通过 volatile 字段原子地发布快照，并清除每个方块的标签缓存。

读取方从不加锁。文件缺失时会调用 `reset()`，丢弃所有数据条目并恢复配置默认值。解析失败会记录一条警告并保留先前的快照。`BlockMassReload.reloadNow(ResourceManager)` 暴露给已经拥有重载生命周期的集成使用。

修改 `CrythstConfig` 的值需要重启或重新加载世界：`BlockPhysicsMapper.defaults(config)` 会发布新的回退值，并重新解析所有已存储的数据条目。

## 测试

纯 JVM 测试位于 `src/test/java/io/mikaple/crythst/integration/minecraft/mass/`。它们解析示例 JSON，检查精确/标签/默认值的优先级、无效值、末地石回退，以及质量→材料密度的转换，而无需启动 Minecraft 服务器。

```
./gradlew test --no-daemon --tests '*BlockMass*'
```
