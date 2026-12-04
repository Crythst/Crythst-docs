# Crythst 文档

> 在线阅读：<https://crythst.github.io/Crythst-docs/>
>
> 对应 Crythst `0.1.0` / Fabric `26.3`。文档按“从导入到复杂系统”的顺序组织。

本仓库只放文档和文档图片；代码、构建和测试在 [Crythst-lib](https://github.com/Crythst/Crythst-lib)。

## 推荐阅读顺序

| 顺序 | 章节 | 内容 |
| --- | --- | --- |
| 1 | [导入与运行](00-import/README.md) | 从依赖导入、第一个刚体/结构，到平台与原生库。 |
| 2 | [基础](01-basics/README.md) | 方块质量、结构持久化和物理计时：写第一个可运行结构前需要知道的约束。 |
| 3 | [结构](02-structures/README.md) | 真实方块渲染、批量渲染、结构方块实体。 |
| 4 | [物理](03-physics/README.md) | 地形碰撞、浮力、玩家 OBB/重力，以及实体与结构碰撞。 |
| 5 | [世界逻辑](04-world-logic/README.md) | 辅助 void level、边界桥、分裂、实体投影、寻路、爆炸与事件。 |
| 6 | [交互](05-interaction/README.md) | 瞄准、选择轮廓、玩家对结构的挖掘/放置/使用。 |
| 7 | [多人同步与数据](06-multiplayer-data/README.md) | 结构同步协议、方块实体同步、schematic 与 force 调试。 |
| 8 | [渲染与纹理](07-rendering-textures/README.md) | 特殊方块/物品渲染、灰度图、运行时实体纹理、调试渲染。 |
| 9 | [传送门](08-portals/README.md) | 沉浸式传送门、同 FBO 渲染路径和无缝复刻路线。 |
| 10 | [进阶与参考](09-advanced/README.md) | 架构、公开 API、API 配方、StructureLevelView、Create 兼容。 |
| 11 | [许可证与审计](10-license/README.md) | Crythst 与 Sable / sable-port 的来源边界和逐项审计。 |

## 第一次使用

1. 从 [从导入 Crythst 开始](00-import/01-importing-the-library.md) 把 jar 加进工程；
2. 用最小刚体/体素结构跑通第一个世界；
3. 接入 `MinecraftPhysics`，再按需要阅读结构、物理、交互、同步和渲染章节。

## 文档约定

- 代码路径以 `io.mikaple.crythst.*` 为准；
- 物理单位：米、千克、秒；
- 所有 `PhysicsWorld` / `BodyHandle` 调用默认要求在服务端线程；
- 标注“当前实现”的内容以仓库 `main` 分支为准，历史审计文档保留原始日期。

## 快速链接

- [完整 API](09-advanced/api.md)
- [API 配方](09-advanced/api-cookbook.md)
- [架构说明](09-advanced/architecture.md)
- [平台与原生库](00-import/platforms.md)
- [许可证审计](10-license/license-audit-2026-11-22.md)
