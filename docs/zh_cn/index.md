---
layout: home

hero:
  name: Crythst
  text: 物理结构库文档
  tagline: 从导入 jar 到物理结构、世界逻辑、多人同步和沉浸式传送门。
  actions:
    - theme: brand
      text: 从导入开始
      link: /zh_cn/00-import/01-importing-the-library
    - theme: alt
      text: 架构说明
      link: /zh_cn/09-advanced/architecture

features:
  - icon: 📦
    title: 导入与运行
    details: 依赖、第一个刚体和体素结构、平台与原生库。
    link: /zh_cn/00-import/
  - icon: 🧱
    title: 结构与渲染
    details: 真实方块模型、section 批量渲染、方块实体与特殊物品模型。
    link: /zh_cn/02-structures/
  - icon: 🧪
    title: 物理与世界逻辑
    details: 地形碰撞、玩家 OBB、实体碰撞、void level、红石与寻路。
    link: /zh_cn/03-physics/
  - icon: 🌐
    title: 多人同步与传送门
    details: 结构/方块实体同步协议，以及同 FBO 的沉浸式传送门。
    link: /zh_cn/06-multiplayer-data/
---

## 推荐阅读顺序

| 顺序 | 章节 | 内容 |
| --- | --- | --- |
| 1 | [导入与运行](/zh_cn/00-import/) | 从依赖导入、第一个刚体/结构，到平台与原生库。 |
| 2 | [基础](/zh_cn/01-basics/) | 方块质量、结构持久化和物理计时。 |
| 3 | [结构](/zh_cn/02-structures/) | 真实方块渲染、批量渲染、结构方块实体。 |
| 4 | [物理](/zh_cn/03-physics/) | 地形碰撞、浮力、玩家 OBB/重力、实体碰撞。 |
| 5 | [世界逻辑](/zh_cn/04-world-logic/) | void level、边界桥、分裂、实体投影、寻路、爆炸。 |
| 6 | [交互](/zh_cn/05-interaction/) | 瞄准、选择轮廓、玩家挖掘/放置/使用。 |
| 7 | [多人同步与数据](/zh_cn/06-multiplayer-data/) | 结构同步、方块实体同步、schematic。 |
| 8 | [渲染与纹理](/zh_cn/07-rendering-textures/) | 特殊方块/物品渲染、灰度图、运行时纹理。 |
| 9 | [传送门](/zh_cn/08-portals/) | 沉浸式传送门与同 FBO 渲染路径。 |
| 10 | [进阶与参考](/zh_cn/09-advanced/) | 架构、公开 API、API 配方、Create 兼容。 |
| 11 | [模块与运行时](/zh_cn/11-modules/) | 可选模块、世界运行时、蓝图、权限、玩家事件。 |
| 12 | [许可证与审计](/zh_cn/10-license/) | Crythst 与 Sable / sable-port 的来源边界。 |

## 这套文档怎么读

- 第一次接触 Crythst：从 [从导入 Crythst 开始](/zh_cn/00-import/01-importing-the-library) 开始。
- 想先看整体设计：读 [架构说明](/zh_cn/09-advanced/architecture)。
- 需要完整签名和线程约束：查 [公开 API](/zh_cn/09-advanced/api)。
- 想直接抄配方：看 [API 配方](/zh_cn/09-advanced/api-cookbook)。

> 代码和构建在 [Crythst-lib](https://github.com/Crythst/Crythst-lib)；本仓库只放文档和文档图片。
