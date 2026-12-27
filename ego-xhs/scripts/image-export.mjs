import {
  constants,
  closeSync,
  openSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { resolveInput } from './catalog.mjs'
import { cachedImage } from './downloads.mjs'
import { imagesFor, safeText } from './records.mjs'
import { noteUrl } from './shared.mjs'

// Resolve relative paths in the CLI's working directory, outside the browser process.
export function exportDirectory(value, cacheRoot) {
  const path = resolve(value)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const dir = realpathSync(path)
  const cache = realpathSync(cacheRoot)
  if (dir === cache || dir.startsWith(cache + sep)) throw Error('请在会话缓存之外保存图片')
  if (existsSync(join(dir, 'manifest.json'))) throw Error('目标目录已有 manifest.json，请另选目录')
  return dir
}

// A gallery may already have downloaded every requested file. Avoid a browser
// round in that case, including during handoff. Never initiate downloads here.
export async function cachedSelection(state, sessionDir, inputs) {
  const files = []
  for (const label of inputs) {
    const [ref, index] = label.split('.')
    const id = resolveInput(state, ref)
    const image = imagesFor(state, id)[Number(index) - 1]
    if (!image?.url) return
    const path = await cachedImage(state, join(sessionDir, 'images'), image)
    if (!path) return
    files.push({ label, path })
  }
  return { files }
}

export function exportImages(dir, state, result) {
  const manifest = join(dir, 'manifest.json')
  const written = []
  const records = []
  const files = []
  try {
    for (const item of result.files) {
      const [ref, index] = item.label.split('.').map(Number)
      const id = state.refs[ref - 1]
      const row = state.collection[id]
      const note = state.cache[id]?.note || state.archive?.[id]
      const file = item.label + extname(item.path)
      const path = join(dir, file)
      copyFileSync(item.path, path, constants.COPYFILE_EXCL)
      written.push(path)
      files.push({ ...item, path })
      records.push({
        file,
        ref,
        image_index: index,
        note_id: id,
        source_url: noteUrl(id, state.links[id]),
        title: safeText(note?.title || row.title) || null,
        author: safeText(note?.author || row.author) || null,
      })
    }
    const data = { schema: 1, files: records }
    const fd = openSync(manifest, 'wx', 0o600)
    written.push(manifest)
    try {
      writeFileSync(fd, JSON.stringify(data, null, 2) + '\n')
    } finally {
      closeSync(fd)
    }
    return { ...result, files, manifest }
  } catch (e) {
    for (const path of written) unlinkSync(path)
    if (e.code === 'EEXIST') throw Error('导出文件已存在，请另选目录')
    throw e
  }
}
