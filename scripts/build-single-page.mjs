import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { categories, docKey } from './docs-manifest.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')
const source = path.join(repo, 'docs', '.source')
const output = path.join(repo, 'docs', 'index.md')

const keyByPath = new Map()
const firstKeyByCategory = new Map()

for (const category of categories) {
  for (const file of category.files) {
    const absolute = path.join(source, category.dir, file.file)
    const key = docKey(category, file)
    keyByPath.set(path.resolve(absolute), key)
    if (!firstKeyByCategory.has(category.dir)) {
      firstKeyByCategory.set(category.dir, key)
    }
  }
}

function stripFrontmatter(text) {
  if (!text.startsWith('---\n')) return text
  const end = text.indexOf('\n---\n', 4)
  return end === -1 ? text : text.slice(end + 5)
}

function resolveDocLink(target, fromFile) {
  if (!target || target.startsWith(('#', 'http://', 'https://', 'mailto:'))) {
    return target
  }
  const [rawPath, anchor = ''] = target.split('#', 2)
  if (!rawPath || rawPath.startsWith('/') || rawPath.startsWith('.')) {
    // Relative links still need resolution; absolute/static links do not.
    if (!rawPath.startsWith('.')) return target
  }
  let resolved = path.resolve(path.dirname(fromFile), rawPath)
  if (rawPath.endsWith('/')) {
    resolved = path.join(resolved, 'index.md')
  } else if (!path.extname(resolved)) {
    resolved = `${resolved}.md`
  }
  let key = keyByPath.get(resolved)
  if (!key && path.basename(resolved) === 'index.md') {
    key = firstKeyByCategory.get(path.basename(path.dirname(resolved)))
  }
  if (!key) return target
  return `#${key}${anchor ? '' : ''}`
}

function rewriteLinks(text, fromFile) {
  return text.replace(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (match, target) => {
    const rewritten = resolveDocLink(target, fromFile)
    return `](${rewritten})`
  })
}

function demoteHeadings(text) {
  let inFence = false
  let fence = ''
  const lines = text.split('\n')
  const result = []
  for (const line of lines) {
    const trimmed = line.trimStart()
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const marker = trimmed.startsWith('```') ? '```' : '~~~'
      if (!inFence) {
        inFence = true
        fence = marker
      } else if (marker === fence) {
        inFence = false
        fence = ''
      }
      result.push(line)
      continue
    }
    if (!inFence && /^#{1,5} /.test(line)) {
      result.push(`#${line}`)
    } else {
      result.push(line)
    }
  }
  return result.join('\n')
}

function docTitle(text, fallback) {
  const match = text.match(/^#\s+(.+)$/m)
  return match ? match[1].trim() : fallback
}

const chunks = [
  '---',
  'layout: doc',
  'aside: false',
  'outline: false',
  'title: Crythst 文档',
  '---',
  '',
  '# Crythst 文档 {#top}',
  '',
  '> 从导入到进阶的全部 Crythst 文档都在这一页。左侧按分类列出所有章节，点击即可跳到对应位置。',
  '',
  '> 在线阅读：<https://crythst.github.io/Crythst-docs/>　|　代码仓库：[Crythst-lib](https://github.com/Crythst/Crythst-lib)',
  '',
]

for (const category of categories) {
  for (const file of category.files) {
    const absolute = path.join(source, category.dir, file.file)
    const key = docKey(category, file)
    let text = stripFrontmatter(fs.readFileSync(absolute, 'utf8'))
    const title = docTitle(text, file.label)
    text = text.replace(/^#\s+.+\n?/, '')
    text = rewriteLinks(text, absolute)
    text = demoteHeadings(text).trim()
    chunks.push(`## ${category.title} · ${title} {#${key}}`)
    chunks.push('')
    if (text) {
      chunks.push(text)
      chunks.push('')
    }
    chunks.push('---')
    chunks.push('')
  }
}

fs.writeFileSync(output, chunks.join('\n'), 'utf8')
console.log(`Generated ${path.relative(repo, output)} (${chunks.length} lines)`)
