import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { check, access, enforceAccess, notePath } from './shared.mjs'
import { mediaUrl } from './extract.mjs'

export const digest = (value) => createHash('sha256').update(value).digest('hex')
export async function imageDir(ctx) {
  if (!ctx.opts.session) return mkdtemp(join(tmpdir(), 'ego-xhs-images-'))
  const dir = join(ctx.dir, 'images')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  return dir
}

// Read only a resource already loaded by this task's page. DOM canvas access
// can't copy a cross-origin cover. Otherwise use the normal bounded download.
async function loadedCover(ctx, url) {
  if (!ctx.state.tabs.search) return
  if (!ctx.coverResources) {
    const tab = (await ctx.task.tabs()).find(
      (t) => t.label === ctx.state.tabs.search && t.openedBy !== 'unknown',
    )
    if (!tab) return
    const p = ctx.task.page(tab.label)
    await check(p)
    const { frameTree } = await p.cdp('Page.getResourceTree')
    ctx.coverResources = {
      p,
      frameId: frameTree.frame.id,
      resources: new Map(frameTree.resources.map((r) => [r.url, r])),
    }
  }
  const { p, frameId, resources } = ctx.coverResources
  const resource = resources.get(url)
  const ext = resource?.mimeType?.match(/^image\/(jpeg|png|webp|avif|gif)$/)?.[1]
  if (!ext || !(resource.contentSize > 0 && resource.contentSize <= 24000000)) return
  const { content, base64Encoded } = await p
    .cdp('Page.getResourceContent', { frameId, url })
    .catch((e) => {
      if (
        /No resource with given URL|No data found for resource|Resource content is not available/i.test(
          e.message,
        )
      )
        return {}
      throw e
    })
  if (base64Encoded && content && content.length <= 32000000)
    return { data: Buffer.from(content, 'base64'), ext }
}

function imageSource(image, cover) {
  const trusted = mediaUrl(image?.url)
  if (!trusted) return
  const url = new URL(trusted)
  if (notePath.test(url.pathname)) return
  url.protocol = 'https:'
  // A single image can have multiple signed URLs and renderings.
  // Search covers have their own (usually smaller) rendition.
  const key = digest(
    image.fileId && !cover ? JSON.stringify([image.fileId, image.width, image.height]) : url.href,
  )
  return { key, url }
}

async function lookup(state, dir, key) {
  const ext = state.downloads?.[key]
  if (!/^(jpeg|png|webp|avif|gif)$/.test(ext)) return
  const path = join(dir, key + '.' + ext)
  const info = await lstat(path).catch(() => null)
  if (info?.isFile() && info.size) return path
}

export function cachedImage(state, dir, image) {
  const source = imageSource(image, false)
  if (source) return lookup(state, dir, source.key)
}

export async function download(ctx, dir, image, cover = false) {
  const source = imageSource(image, cover)
  if (!source) throw Error('缺少可用图片地址')
  const { key, url } = source
  const cached = await lookup(ctx.state, dir, key)
  if (cached) {
    ctx.stats.image_cache_hits = (ctx.stats.image_cache_hits || 0) + 1
    return cached
  }
  const loaded = cover ? await loadedCover(ctx, url.href) : null
  const { data, ext } = loaded || (await fetchImage(url))
  const path = join(dir, key + '.' + ext)
  await writeFile(path, data, { mode: 0o600 })
  ;(ctx.state.downloads ??= {})[key] = ext
  if (loaded) ctx.stats.browser_image_hits = (ctx.stats.browser_image_hits || 0) + 1
  else {
    ctx.stats.image_downloads = (ctx.stats.image_downloads || 0) + 1
    ctx.stats.image_bytes = (ctx.stats.image_bytes || 0) + data.length
  }
  return path
}

async function fetchImage(url) {
  const res = await fetch(url, {
    redirect: 'error',
    headers: { Referer: 'https://www.xiaohongshu.com/' },
    signal: AbortSignal.timeout(15000),
  }).catch(() => {
    throw Error('图片请求失败')
  })
  enforceAccess(access(null, '', false, res.status), 'image')
  const ext = res.headers
    .get('content-type')
    ?.match(/^image\/(jpeg|png|webp|avif|gif)\b/i)?.[1]
    .toLowerCase()
  if (!res.ok || !ext || !res.body) throw Error('配图不可用 ' + res.status)
  const chunks = []
  let bytes = 0
  for await (const chunk of res.body) {
    bytes += chunk.length
    if (bytes > 24000000) throw Error('单张配图超过 24 MB')
    chunks.push(chunk)
  }
  if (!bytes) throw Error('配图为空')
  return { data: Buffer.concat(chunks), ext }
}

export async function images(ctx, note, selected) {
  const pictures = ctx.state.assets?.[note.id]?.pictures
  const slots = pictures?.length ? pictures : note.media.filter((m) => m.type === 'image')
  if (!slots.length && note.cover) slots.push({ url: note.cover })
  const indices =
    selected === 'all' ? slots.map((_, i) => i + 1) : [...new Set(selected.split(',').map(Number))]
  if (!indices.length || indices.some((i) => !slots[i - 1]?.url)) throw Error('所选配图不存在')
  const dir = await imageDir(ctx)
  const files = []
  for (const index of indices) files.push({ index, path: await download(ctx, dir, slots[index - 1]) })
  return files
}
