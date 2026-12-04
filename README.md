# Crythst 文档

在线文档：<https://crythst.github.io/Crythst-docs/>

本仓库使用 [VitePress](https://vitepress.dev/) 构建，版式对齐 Fabric Docs：左侧分栏导航、右侧本页目录、顶部指南下拉、搜索、深色模式、上一页/下一页和语言切换。

- 英文：站点根目录 `/`
- 简体中文：`/zh_cn/`

两种语言使用同一套目录结构；代码、类名、API、路径和命令在所有语言中保持英文。文档源在 `docs/`，按“从导入到进阶”的顺序组织：

1. 导入与运行
2. 基础
3. 结构
4. 物理
5. 世界逻辑
6. 交互
7. 多人同步与数据
8. 渲染与纹理
9. 传送门
10. 进阶与参考
11. 许可证与审计

## 本地预览

```bash
npm install
npm run docs:dev
```

构建：

```bash
npm run docs:build
npm run docs:preview
```

代码和构建在 [Crythst-lib](https://github.com/Crythst/Crythst-lib)。
