import { host, home, mergeRows, check, wait, navigate } from './shared.mjs'
import {
  matchesSearch,
  resolveSearchFilters,
  buildApplySearchFiltersJs,
  buildSuggestExtractJs,
} from './filters.mjs'
import { buildSearchExtractJs } from './extract.mjs'

async function submit(p, input) {
  await p.snapshot()
  const selector = await p.evaluate(() => {
    const list = [...document.querySelectorAll('input,textarea')].filter(
      (e) => e.getBoundingClientRect().width && /search/i.test(e.id + ' ' + e.name + ' ' + e.className),
    )
    const e =
      list.find((x) => x.id === 'search-input') ||
      list.find((x) => x.name === 'aiSearchTextarea') ||
      list[0]
    if (!e) return ''
    return e.id
      ? '#' + CSS.escape(e.id)
      : e.name
        ? e.localName + '[name="' + CSS.escape(e.name) + '"]'
        : e.localName + '.' + CSS.escape(e.classList[0])
  })
  if (!selector) throw Error('未找到搜索框')
  await p.click(selector)
  await p.keyboard.press('ControlOrMeta+A')
  await p.keyboard.insertText(input)
  if (!(await p.evaluate((q) => document.activeElement?.value === q, input)))
    throw Error('搜索词输入失败')
  await p.keyboard.press('Enter')
  await wait(
    p,
    (q) =>
      location.pathname.startsWith('/search_result') &&
      (new URLSearchParams(location.search).get('keyword') === q || document.title.includes(q)) &&
      !!document.querySelector('section a[href*="/search_result/"],.search-empty-wrapper'),
    input,
    12000,
  )
  await check(p)
  if (!matchesSearch(new URL(await p.url()), host, input)) throw Error('搜索词与页面不一致')
}
export async function openQuery(ctx, p, input, opts, filters = resolveSearchFilters(opts)) {
  // The AI search layout can append a new query to the previous query's feed.
  // A fresh document is necessary even when the title and keyword already match.
  await navigate(ctx, p, home + '/explore')
  await submit(p, input)
  if (opts.sort || opts['note-type'] || opts['publish-time']) {
    const status = await p.evaluate(buildApplySearchFiltersJs(filters, host, input))
    await check(p)
    if (status.status !== 'ok') throw Error('筛选未通过页面核验 ' + JSON.stringify(status))
  }
}

// Limit a restored query to the part of the result list that contained the card.
export async function advanceCards(p, rank = null) {
  const before = await p.evaluate((rank) => {
    const links = [
      ...document.querySelectorAll('section a.cover,section a[href*="/search_result/"]'),
    ]
    if (rank && new Set(links.map((a) => a.pathname)).size >= rank) return
    const last = links.at(-1)
    if (!last?.pathname) return
    const path = last.pathname
    last.scrollIntoView({ block: 'end' })
    return path
  }, rank)
  if (!before) return false
  return wait(
    p,
    (last) => {
      const links = document.querySelectorAll('section a.cover,section a[href*="/search_result/"]')
      const tail = links[links.length - 1]?.pathname
      return !!tail && tail !== last
    },
    before,
    2800,
    true,
  )
}

export async function search(ctx, input, mode) {
  const { opts, state } = ctx
  const user = mode === 'user',
    suggest = mode === 'suggest'
  const filters = resolveSearchFilters(opts)
  const key = JSON.stringify([user, input, filters])
  // Keep a cursor per query, independently of which results page is open.
  const history = (state.searches ??= {})
  const active = state.search?.key === key
  const previous = active ? state.search : history[key]
  const same = !!previous && !opts.refresh
  if (opts.more && !same) throw Error('增量加载需要同一会话中已执行过相同的搜索和筛选条件')
  const offset = opts.more ? previous.sent : 0
  function deliver(saved) {
    if (suggest) return { input, results: saved.suggestions }
    const active = Object.fromEntries(
      ['sort', 'note-type', 'publish-time'].filter((k) => opts[k]).map((k) => [k, opts[k]]),
    )
    const results = saved.rows.slice(offset, offset + opts.limit).map((row, i) => {
      const rank = {
        query: input,
        rank: offset + i + 1,
        ...(Object.keys(active).length ? { filters: active } : {}),
      }
      const ranked = user ? row : { ...row, ranks: [rank] }
      ctx.remember(ranked, user ? '作者主页' : input)
      const { cover, scrollTop, ...card } = ranked
      return card
    })
    saved.sent = Math.max(saved.sent, offset + results.length)
    return { input, profile: saved.profile, results }
  }
  if (same && (suggest || previous.rows.length >= offset + opts.limit)) {
    ctx.stats.cache_hits++
    return deliver(previous)
  }
  const p = await ctx.page('search')
  await checkExisting(p)
  if (same && active && user && new URL(await p.url()).pathname !== new URL(input).pathname)
    throw Error('作者主页已改变')
  if (same && active && !user && !matchesSearch(new URL(await p.url()), host, input))
    throw Error('搜索页已改变，请用 --refresh 重搜')
  if (!same || !active) {
    if (state.search) history[state.search.key] = state.search
    state.search = null
    if (user) {
      await navigate(ctx, p, input)
      if (!/^\/user\/profile\/[0-9a-f]{24}\/?$/i.test(new URL(await p.url()).pathname))
        throw Error('落地页不是作者主页')
      await wait(p, () => !!document.querySelector('section.note-item a'))
    } else {
      await openQuery(ctx, p, input, opts, filters)
    }
  }
  const prior = same ? previous.rows : []
  let rows = prior
  for (let n = 0; n < 6; n++) {
    await check(p)
    const batch = await p.evaluate(buildSearchExtractJs(host))
    rows = mergeRows([
      ...rows,
      ...batch.map((r) => ({
        ...r,
        retrieved_at: new Date().toISOString(),
        queries: user ? [] : [input],
      })),
    ])
    if (suggest || rows.length >= offset + opts.limit || n === 5) break
    if (!(await advanceCards(p))) break
  }
  const suggestions = user ? [] : await p.evaluate(buildSuggestExtractJs(input))
  if (!Array.isArray(suggestions)) throw Error('搜索结果页已改变')
  if (!user && !matchesSearch(new URL(await p.url()), host, input)) throw Error('页面已改变')
  if (
    !rows.length &&
    !suggest &&
    !(await p.evaluate(() => !!document.querySelector('.search-empty-wrapper')))
  )
    throw Error('未成功提取搜索结果')
  const profile = user
    ? await p.evaluate(() => document.querySelector('.user-info,.user-desc')?.innerText)
    : undefined
  delete history[key]
  state.search = { key, rows, suggestions, profile, sent: same ? previous.sent : 0 }
  return deliver(state.search)
}
async function checkExisting(p) {
  if ((await p.url()).startsWith('https:')) await check(p)
}
