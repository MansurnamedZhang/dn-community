import { readFile, readdir, realpath, unlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// uni-app copies all of src/static to the output, even for H5-only views.
// Keep the brand, admission artwork and the glyphs used by identity screens.
export const identityAssets = [
  'art/mark.png',
  'art/lake.png',
  'posters/tea.jpg',
  ...[32, 35, 38, 39].map((id) => 'art/avatar-' + id + '.png'),
  ...[
    'arrow-right-green',
    'arrow-right-white',
    'check-white',
    'chevron-right-green',
    'chevron-right-muted',
    'circle-check-green',
    'clock-3-green',
    'copy-green',
    'log-out-muted',
    'map-pin-white',
    'shield-check-green',
    'user-round-muted',
  ].map((name) => 'icons/' + name + '.png'),
]

export const identityPages = ['pages/index', 'pages/access', 'pages/legal']

export async function packIdentityAssets(output) {
  const app = JSON.parse(await readFile(join(output, 'app.json'), 'utf8'))
  if (
    JSON.stringify(app.pages) !== JSON.stringify(identityPages) ||
    (app.subPackages ?? app.subpackages)?.length
  )
    throw new Error('微信身份服务页面清单异常')
  const folder = join(await realpath(output), 'static')
  const source = await realpath(fileURLToPath(new URL('../src/static', import.meta.url)))
  if (folder === source || (await realpath(folder)) !== folder) throw new Error('不能修改源素材或链接目录')

  const remaining = new Set(identityAssets)
  async function walk(prefix) {
    for (const item of await readdir(join(folder, prefix), { withFileTypes: true })) {
      const file = prefix + item.name
      if (item.isSymbolicLink()) throw new Error('微信构建目录包含链接 ' + file)
      if (item.isDirectory()) await walk(file + '/')
      else if (item.isFile() && !remaining.delete(file)) await unlink(resolve(folder, file))
    }
  }
  await walk('')
  if (remaining.size) throw new Error('缺少微信身份配图 ' + [...remaining].join(', '))
}
