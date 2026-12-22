import { pictures, metadata } from './extract.mjs'
import { access, noteId, check, home, target } from './shared.mjs'
import { read, cacheEntry } from './read.mjs'
import { passage } from './catalog.mjs'

function blocked(message) {
  throw Object.assign(Error(message), { blocked: true })
}

// Parse only data in an ordinary, readable note page. Never execute the returned scripts.
export function htmlNote(response, id) {
  const { status, url, body } = response
  if ([401, 403, 429].includes(status)) blocked('详情访问受限，请停止操作')
  const reason = access(url, '', false)
  if (reason) blocked(reason)
  if (typeof body !== 'string' || body.length > 4_000_000) return
  const markup = body.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
  const wall =
    /<(?:iframe|div)\b[^>]*(?:class=["'][^"']*(?:login-modal|login-container|captcha)|src=["'][^"']*captcha)/i.test(
      markup,
    )
  const visible = markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const gate = access(url, visible, wall)
  if (gate) blocked(gate)
  if (
    !response.ok ||
    noteId(url) !== id ||
    !/\bid=["']noteContainer["']/.test(markup) ||
    !/\bid=["']detail-desc["']/.test(markup)
  )
    return
  const payload = body.match(
    /<script\b[^>]*>\s*window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/,
  )?.[1]
  if (!payload) return
  let state
  try {
    // The serializer uses a few non-JSON literals. Leave all quoted content intact.
    state = JSON.parse(
      payload.replace(/"(?:[^"\\]|\\.)*"|\bundefined\b|new (?:Map|Set)\(\[\]\)/g, (x) =>
        x.startsWith('"') ? x : 'null',
      ),
    )
  } catch {
    return
  }
  if (state.user?.loggedIn === false) blocked('需要登录或验证')
  const item = state.note?.noteDetailMap?.[id]?.note
  if (item?.noteId !== id || typeof item.desc !== 'string' || !item.desc.trim()) return
  return {
    id,
    ...metadata(item),
    retrieved_at: new Date().toISOString(),
    pictures: pictures(item),
    title: typeof item.title === 'string' ? item.title : '',
    desc: item.desc.replace(/\[话题\]#/g, '').trim(),
    author: item.user?.nickname,
    hasVideo: item.type === 'video',
    mediaCount: item.imageList?.length,
    pageUrl: home + '/explore/' + id,
  }
}

export async function fetchPage(task, state) {
  if (!state.tabs.search) return null
  const tab = (await task.tabs()).find((t) => t.label === state.tabs.search && t.openedBy !== 'unknown')
  if (!tab) return null
  const p = task.page(tab.label)
  if (!(await p.url()).startsWith(home + '/')) return null
  await check(p)
  return p
}

export async function skim(ctx, input) {
  const { opts, state, stats } = ctx
  const url = target(state.links[input] || state.aliases[input] || input)
  const id = noteId(url)
  let note, via
  if (!opts.refresh) note = state.cache[id]?.note || state.cache[id]?.skim || state.archive?.[id]
  if (note) {
    stats.cache_hits++
    via = 'cache'
  } else if (id && opts.transport !== 'page' && ctx.fetchPage) {
    const started = Date.now()
    stats.fetches = (stats.fetches || 0) + 1
    let response
    try {
      response = await ctx.fetchPage.fetch(url, { timeout: 10000 })
    } catch (e) {
      if (!/timeout|timed out|超时/i.test(e.message)) throw e
      await check(ctx.fetchPage)
      throw Error('页面等待超时，未取得 HTML')
    }
    stats.fetch_ms = (stats.fetch_ms || 0) + Date.now() - started
    note = htmlNote(response, id)
    if (note) {
      ctx.remember({ ...note, url }, '原帖')
      const { pictures, ...body } = note
      cacheEntry(state, id, { skim: body, threads: {} })
      via = 'html'
    } else {
      stats.html_misses = (stats.html_misses || 0) + 1
    }
  }
  if (!note) {
    if (opts.transport === 'html') throw Error('正文未能从 HTML 核实')
    note = await read(ctx, input, 'note')
    via = 'page'
  }
  const { ref, date } = state.collection[note.id]
  return {
    ref,
    via,
    title: note.title,
    date: note.date || date,
    published_at: note.published_at,
    updated_at: note.updated_at,
    ...(!opts.session ? { pageUrl: note.pageUrl } : {}),
    ...passage(note.desc || '', opts),
    mediaCount: note.mediaCount ?? note.media?.length,
    ...(note.hasVideo ? { hasVideo: true } : {}),
    ...(!note.desc ? { noText: true } : {}),
  }
}
