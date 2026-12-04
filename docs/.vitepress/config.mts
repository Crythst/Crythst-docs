import { defineConfig } from 'vitepress'
import { categories, docKey } from '../../scripts/docs-manifest.mjs'

const sidebar = categories.map((category) => ({
  text: category.title,
  collapsed: false,
  items: category.files.map((file) => ({
    text: file.label,
    link: `/#${docKey(category, file)}`
  }))
}))

export default defineConfig({
  lang: 'zh-CN',
  title: 'Crythst 文档',
  description: 'Crythst 物理结构库：导入、结构、物理、世界逻辑、多人同步、渲染与传送门。',
  base: '/Crythst-docs/',
  cleanUrls: true,
  lastUpdated: true,
  srcExclude: ['.source/**'],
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
      { text: 'API', link: '/#09-advanced-api' },
      { text: 'GitHub', link: 'https://github.com/Crythst/Crythst-docs' }
    ],
    sidebar,
    outline: false,
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
          modal: { noResultsText: '没有找到结果', resetButtonTitle: '清除搜索' }
        }
      }
    },
    docFooter: { prev: false, next: false },
    lastUpdated: { text: '最后更新' },
    editLink: {
      pattern: 'https://github.com/Crythst/Crythst-docs/edit/main/docs/:path',
      text: '在 GitHub 编辑此页'
    },
    socialLinks: [{ icon: 'github', link: 'https://github.com/Crythst/Crythst-docs' }],
    footer: {
      message: 'Crythst 是独立 MIT 许可的 Fabric 库；不是 Mojang 或 Microsoft 的官方项目。',
      copyright: '© 2026 Crythst'
    }
  }
})
