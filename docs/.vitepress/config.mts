import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'zh-CN',
  title: 'Crythst 文档',
  description: 'Crythst 物理结构库：导入、结构、物理、世界逻辑、多人同步、渲染与传送门。',
  base: '/Crythst-docs/',
  cleanUrls: true,
  lastUpdated: true,
  head: [
    ['link', { rel: 'icon', href: '/logo.svg' }],
    ['meta', { name: 'theme-color', content: '#2275da' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'Crythst 文档' }]
  ],
  markdown: { lineNumbers: true },
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'Crythst 文档',
    nav: [
      { text: '首页', link: '/' },
      { text: '指南', items: [
        { text: '导入与运行', link: '/00-import/' },
        { text: '基础', link: '/01-basics/' },
        { text: '结构', link: '/02-structures/' },
        { text: '物理', link: '/03-physics/' },
        { text: '世界逻辑', link: '/04-world-logic/' },
        { text: '交互', link: '/05-interaction/' },
        { text: '多人同步与数据', link: '/06-multiplayer-data/' },
        { text: '渲染与纹理', link: '/07-rendering-textures/' },
        { text: '传送门', link: '/08-portals/' },
        { text: '进阶与参考', link: '/09-advanced/' },
        { text: '许可证与审计', link: '/10-license/' },
      ] },
      { text: 'API', link: '/09-advanced/api' },
      { text: '参与贡献', link: 'https://github.com/Crythst/Crythst-docs' },
      { text: '26.3', items: [
        { text: 'Fabric 26.3', link: '/' }
      ] },
      { text: 'GitHub', link: 'https://github.com/Crythst/Crythst-docs' }
    ],
    sidebar: {
      '/00-import/': [
        { text: '导入与运行', items: [
          { text: '从导入开始', link: '/00-import/01-importing-the-library' },
          { text: '平台与原生库', link: '/00-import/platforms' },
        ] }
      ],
      '/01-basics/': [
        { text: '基础', items: [
          { text: '方块质量与物理属性', link: '/01-basics/block-mass' },
          { text: '物理计时与插值', link: '/01-basics/physics-timing' },
          { text: '结构持久化', link: '/01-basics/structure-persistence' },
        ] }
      ],
      '/02-structures/': [
        { text: '结构', items: [
          { text: '逐方块真实渲染', link: '/02-structures/real-structure-rendering' },
          { text: '批量结构渲染', link: '/02-structures/batched-structure-rendering' },
          { text: '方块实体逻辑', link: '/02-structures/structure-block-entities' },
          { text: '方块实体渲染', link: '/02-structures/structure-block-entity-rendering' },
        ] }
      ],
      '/03-physics/': [
        { text: '物理', items: [
          { text: '地形碰撞', link: '/03-physics/terrain-collision' },
          { text: '浮力', link: '/03-physics/buoyancy' },
          { text: '玩家 OBB 碰撞', link: '/03-physics/player-obb-collision' },
          { text: '玩家重力与相机', link: '/03-physics/player-gravity-camera' },
          { text: '实体碰撞', link: '/03-physics/entity-physics-collision' },
          { text: '实体搭乘', link: '/03-physics/entity-structure-riding' },
        ] }
      ],
      '/04-world-logic/': [
        { text: '世界逻辑', items: [
          { text: '世界逻辑总览', link: '/04-world-logic/structure-world-logic' },
          { text: '辅助 void level tick', link: '/04-world-logic/void-level-ticking' },
          { text: '边界逻辑', link: '/04-world-logic/structure-boundary-logic' },
          { text: '结构分裂', link: '/04-world-logic/structure-splitting' },
          { text: '实体投影', link: '/04-world-logic/structure-entity-projection' },
          { text: '寻路', link: '/04-world-logic/structure-pathfinding' },
          { text: '爆炸与事件', link: '/04-world-logic/structure-explosions-events' },
          { text: '世界逻辑兼容矩阵', link: '/04-world-logic/world-logic-parity' },
        ] }
      ],
      '/05-interaction/': [
        { text: '交互', items: [
          { text: '选择与瞄准', link: '/05-interaction/selection-targeting' },
          { text: '结构轮廓', link: '/05-interaction/structure-outline' },
          { text: '玩家交互', link: '/05-interaction/player-structure-interaction' },
        ] }
      ],
      '/06-multiplayer-data/': [
        { text: '多人同步与数据', items: [
          { text: '结构同步', link: '/06-multiplayer-data/multiplayer-sync' },
          { text: '方块实体同步', link: '/06-multiplayer-data/multiplayer-block-entities' },
          { text: '结构蓝图与调试', link: '/06-multiplayer-data/structure-schematic-and-debug' },
        ] }
      ],
      '/07-rendering-textures/': [
        { text: '渲染与纹理', items: [
          { text: '方块特殊渲染', link: '/07-rendering-textures/block-special-rendering' },
          { text: '物品特殊渲染', link: '/07-rendering-textures/item-special-rendering' },
          { text: '灰度着色', link: '/07-rendering-textures/grayscale-colorization' },
          { text: '灰度公式', link: '/07-rendering-textures/grayscale-formulas' },
          { text: '灰度素材', link: '/07-rendering-textures/grayscale-assets' },
          { text: '运行时实体纹理', link: '/07-rendering-textures/runtime-entity-textures' },
          { text: '调试渲染', link: '/07-rendering-textures/debug-rendering' },
        ] }
      ],
      '/08-portals/': [
        { text: '传送门', items: [
          { text: '沉浸式传送门', link: '/08-portals/immersive-portal' },
          { text: '传送门渲染', link: '/08-portals/portal-rendering' },
          { text: '无缝复刻路线', link: '/08-portals/seamless-portal-replication' },
        ] }
      ],
      '/09-advanced/': [
        { text: '进阶与参考', items: [
          { text: '架构说明', link: '/09-advanced/architecture' },
          { text: '公开 API', link: '/09-advanced/api' },
          { text: 'API 配方', link: '/09-advanced/api-cookbook' },
          { text: 'StructureLevelView 设计', link: '/09-advanced/structure-level-view-design' },
          { text: 'Create 兼容', link: '/09-advanced/create-compatibility' },
        ] }
      ],
      '/10-license/': [
        { text: '许可证与审计', items: [
          { text: '来源审计', link: '/10-license/license-audit-2026-11-22' },
        ] }
      ],
    },
    outline: { level: [2, 3], label: '本页目录' },
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
          modal: { noResultsText: '没有找到结果', resetButtonTitle: '清除搜索' }
        }
      }
    },
    docFooter: { prev: '上一页', next: '下一页' },
    lastUpdated: { text: '最后更新' },
    editLink: { pattern: 'https://github.com/Crythst/Crythst-docs/edit/main/docs/:path', text: '在 GitHub 编辑此页' },
    socialLinks: [ { icon: 'github', link: 'https://github.com/Crythst/Crythst-docs' } ],
    footer: {
      message: 'Crythst 是独立 MIT 许可的 Fabric 库；不是 Mojang 或 Microsoft 的官方项目。',
      copyright: '© 2026 Crythst'
    }
  }
})
