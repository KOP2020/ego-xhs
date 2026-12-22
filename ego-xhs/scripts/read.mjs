import { NOTE_EXTRACT_JS, mediaUrl } from './extract.mjs'
import { noteId, check, navigate, target, wait } from './shared.mjs'
import { comments } from './comments.mjs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function images(note, selected) {
  const urls = note.media.filter((m) => m.type === 'image').map((m) => m.url)
  if (!urls.length && note.cover) urls.push(note.cover)
  const indices =
    selected === 'all' ? urls.map((_, i) => i + 1) : [...new Set(selected.split(',').map(Number))]
  if (!indices.length || indices.some((i) => !urls[i - 1])) throw Error('所选配图不存在')
  const dir = await mkdtemp(join(tmpdir(), 'ego-xhs-images-'))
  const files = []
  for (const i of indices) {
    const url = new URL(mediaUrl(urls[i - 1]))
    url.protocol = 'https:'
    const res = await fetch(url, {
      redirect: 'error',
      headers: { Referer: 'https://www.xiaohongshu.com/' },
      signal: AbortSignal.timeout(15000),
    })
    const ext = res.headers.get('content-type')?.match(/^image\/(jpeg|png|webp|avif|gif)\b/)?.[1]
    if (!res.ok || !ext) throw Error('配图不可用 ' + res.status)
    const chunks = []
    let bytes = 0
    for await (const chunk of res.body) {
      bytes += chunk.length
      if (bytes > 24000000) throw Error('单张配图超过 24 MB')
      chunks.push(chunk)
    }
    const path = join(dir, i + '.' + ext)
    await writeFile(path, Buffer.concat(chunks), { mode: 0o600 })
    files.push({ index: i, path })
  }
  return files
}
export function cacheEntry(state, id, entry) {
  delete state.cache[id]
  state.cache[id] = entry
  const keys = Object.keys(state.cache)
  if (keys.length > 60) delete state.cache[keys[0]]
}

export async function read(ctx, input, mode) {
  const { state, opts } = ctx
  const wanted = mode === 'comments' || !!opts.comments || !!opts['with-replies']
  const key = JSON.stringify([
    opts['comment-limit'] ?? opts.limit,
    !!opts['with-replies'],
    !!opts.threads,
    opts['expand-thread'] || '',
  ])
  let url = target(state.links[input] || state.aliases[input] || input)
  if (opts.refresh && state.aliases[input]) url = target(input)
  let id = noteId(url)
  let cached = state.cache[id]
  let note = cached?.note,
    discussion = cached?.threads[key]
  if (opts.refresh || !note || (wanted && !discussion)) {
    const p = await ctx.page(ctx.detailRole || 'detail')
    const current = await p.url()
    if (current.startsWith('https:')) await check(p)
    if (!id || opts.refresh || id !== noteId(current)) await navigate(ctx, p, url)
    else {
      ctx.stats.tab_hits++
    }
    await wait(
      p,
      () => !!document.querySelector('#noteContainer .interact-container .count'),
      null,
      12000,
    )
    await check(p)
    const landed = await p.url(),
      actual = noteId(landed)
    if (!actual || (id && actual !== id)) throw Error('落地页与请求笔记不符')
    id = actual

    if (url.startsWith('https://xhslink.com/')) state.aliases[input] = landed
    const x = await p.evaluate(NOTE_EXTRACT_JS)
    if (noteId(x.pageUrl) !== id) throw Error('读取中页面发生变化')
    if (!x.title && !x.desc && !x.media.length) throw Error('正文未成功加载')
    const { securityBlock, loginWall, notFound, likesPresent, ...fields } = x
    note = { id, ...fields, cover: mediaUrl(x.cover) }
    ctx.remember({ ...note, url: landed }, '原帖')
    if (!cached || opts.refresh) cached = { threads: {} }
    cached.note = note
    if (wanted) {
      discussion = await comments(p, opts)
      await check(p)
      if (noteId(await p.url()) !== id) throw Error('评论加载期间笔记已改变')
      cached.threads[key] = discussion
    }
    cacheEntry(state, id, cached)
  } else ctx.stats.cache_hits++
  if (mode === 'comments') return { id, pageUrl: note.pageUrl, ...discussion }
  const result = { ...note }
  if (wanted) result.discussion = discussion
  if (opts.images) result.files = await images(note, opts.images)
  return result
}
