import { defineConfig } from 'vitepress'
import { categories } from '../../scripts/docs-manifest.mjs'

function sidebar(localePrefix) {
  return categories.map((category) => ({
    text: localePrefix ? category.zh : category.en,
    collapsed: false,
    items: category.files.map((file) => ({
      text: localePrefix ? file.zh : file.en,
      link: `${localePrefix}/${category.dir}/${file.file.replace(/\.md$/, '')}`
    }))
  }))
}

const enNav = [
  { text: 'Home', link: '/' },
  {
    text: 'Guides',
    items: categories.map((category) => ({
      text: category.en,
      link: `/${category.dir}/`
    }))
  },
  { text: 'API', link: '/09-advanced/api' },
  { text: 'Contribute', link: 'https://github.com/Crythst/Crythst-docs' },
  { text: '26.4.1', items: [{ text: 'Fabric 26.4.1', link: '/' }] },
  { text: 'GitHub', link: 'https://github.com/Crythst/Crythst-docs' }
]

const zhNav = [
  { text: '首页', link: '/zh_cn/' },
  {
    text: '指南',
    items: categories.map((category) => ({
      text: category.zh,
      link: `/zh_cn/${category.dir}/`
    }))
  },
  { text: 'API', link: '/zh_cn/09-advanced/api' },
  { text: '参与贡献', link: 'https://github.com/Crythst/Crythst-docs' },
  { text: '26.4.1', items: [{ text: 'Fabric 26.4.1', link: '/zh_cn/' }] },
  { text: 'GitHub', link: 'https://github.com/Crythst/Crythst-docs' }
]

const zhThemeConfig = {
  siteTitle: 'Crythst 文档',
  nav: zhNav,
  sidebar: sidebar('/zh_cn'),
  outline: false,
  docFooter: { prev: '上一页', next: '下一页' },
  lastUpdated: { text: '最后更新' },
  editLink: {
    pattern: 'https://github.com/Crythst/Crythst-docs/edit/main/docs/zh_cn/:path',
    text: '在 GitHub 编辑此页'
  },
  footer: {
    message: 'Crythst 是独立 MIT 许可的 Fabric 库；不是 Mojang 或 Microsoft 的官方项目。',
    copyright: '© 2026 Crythst'
  },
  search: {
    provider: 'local',
    options: {
      translations: {
        button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
        modal: { noResultsText: '没有找到结果', resetButtonTitle: '清除搜索' }
      }
    }
  }
}

export default defineConfig({
  title: 'Crythst Docs',
  description: 'Crythst physics structure library: import, structures, physics, world runtime, blueprints, permissions, events, multiplayer, rendering and portals.',
  base: '/Crythst-docs/',
  cleanUrls: true,
  lastUpdated: true,
  head: [
    ['link', { rel: 'icon', href: '/logo.svg' }],
    ['meta', { name: 'theme-color', content: '#2275da' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'Crythst Docs' }]
  ],
  markdown: { lineNumbers: true },
  transformPageData(pageData) {
    pageData.frontmatter.aside = false
    pageData.frontmatter.outline = false
  },
  locales: {
    root: {
      label: 'English',
      lang: 'en-US',
      title: 'Crythst Docs',
      description: 'Crythst physics structure library documentation.'
    },
    zh_cn: {
      label: '简体中文',
      lang: 'zh-CN',
      title: 'Crythst 文档',
      description: 'Crythst 物理结构库：导入、结构、物理、世界运行时、蓝图、权限、事件、多人同步、渲染与传送门。',
      themeConfig: zhThemeConfig
    }
  },
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'Crythst Docs',
    nav: enNav,
    sidebar: sidebar(''),
    outline: false,
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: 'Search docs', buttonAriaLabel: 'Search docs' },
          modal: { noResultsText: 'No results found', resetButtonTitle: 'Clear search' }
        }
      }
    },
    docFooter: { prev: 'Previous', next: 'Next' },
    lastUpdated: { text: 'Last updated' },
    editLink: {
      pattern: 'https://github.com/Crythst/Crythst-docs/edit/main/docs/:path',
      text: 'Edit this page on GitHub'
    },
    socialLinks: [{ icon: 'github', link: 'https://github.com/Crythst/Crythst-docs' }],
    footer: {
      message: 'Crythst is an independent MIT-licensed Fabric library; not an official Minecraft website.',
      copyright: '© 2026 Crythst'
    }
  }
})
