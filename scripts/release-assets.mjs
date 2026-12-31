import { constants } from 'node:fs'
import { copyFile, lstat, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const manifest = 'asset-history.json'
const maxVersions = 4
const chunk = /^([\w][\w-]*)[.-][\w-]{8}\.(?:js|css|webp|avif|png|jpe?g|gif|svg|woff2?|ttf|wasm)$/
const configuration = /(?:^|[-_])(?:config|env|secrets?|credentials?)(?:$|[-_])/i

async function statIfPresent(path) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function listAssets(root) {
  const dir = join(root, 'assets')
  if (!(await statIfPresent(root))?.isDirectory() || !(await statIfPresent(dir))?.isDirectory()) return
  const files = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const match = chunk.exec(entry.name)
    if (entry.isFile() && match && !configuration.test(match[1])) files.push(entry.name)
  }
  return files.sort()
}

async function previousVersions(root) {
  const files = await listAssets(root)
  if (!files?.length) return []
  const path = join(root, manifest)
  const stat = await statIfPresent(path)
  if (!stat) return [files] // 首次迁移的旧构建没有历史清单。
  if (!stat.isFile()) return []
  const { versions } = JSON.parse(await readFile(path, 'utf8'))
  // 清单只负责分组，路径始终来自 assets 目录中的普通文件。
  return versions.map((names) => {
    const group = new Set(names)
    return files.filter((name) => group.has(name))
  })
}

// Keep the existing header rules first. Workers permits 100 rules in total.
// Match the current Vite manifest against files on disk. A filename alone can
// resemble a hash (runtime-settings.js). A missing chunk must remain retryable.
export async function withChunkCache(root, headers) {
  const remaining = 100 - headers.split('\n').filter((line) => /^\s*(?:\/|https?:\/\/)/i.test(line)).length
  if (remaining < 0) throw Error('静态资源响应头规则超出上限')
  const build = JSON.parse(await readFile(join(root, '.vite', 'manifest.json'), 'utf8'))
  const emitted = new Set(Object.values(build).flatMap(({ file, css }) => [file, ...(css ?? [])]))
  const rules = (await listAssets(root))
    .filter((name) => /\.(js|css)$/.test(name) && emitted.has('assets/' + name))
    .slice(0, remaining)
    .map((name) => `/assets/${name}\n  Cache-Control: public, max-age=86400, immutable\n`)
  return headers.trimEnd() + '\n' + rules.join('')
}

// current 必须是全新构建。按完整文件名集合识别同一构建，跨版本共享的文件只复制一次。
export async function retainAssets({ current, previous, seeds = [] }) {
  const fresh = await listAssets(current)
  if (!fresh) throw Error('新构建缺少有效的 assets 目录')
  const versions = [fresh]
  const seen = new Set([JSON.stringify(fresh)])
  const present = new Set(fresh)
  let copied = 0
  for (const root of [previous, ...seeds]) {
    if (!root) continue
    for (const files of await previousVersions(root)) {
      const id = JSON.stringify(files)
      if (!files.length || seen.has(id)) continue
      seen.add(id)
      versions.push(files)
      for (const name of files) {
        if (present.has(name)) continue
        await copyFile(join(root, 'assets', name), join(current, 'assets', name), constants.COPYFILE_EXCL)
        present.add(name)
        copied++
      }
      if (versions.length === maxVersions) break
    }
    if (versions.length === maxVersions) break
  }
  await writeFile(join(current, manifest), JSON.stringify({ versions }), { flag: 'wx' })
  return { versions: versions.length, copied }
}
