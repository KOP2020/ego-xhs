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
export async function search(ctx, input, mode) {
  const { opts, state } = ctx
  const user = mode === 'user',
    suggest = mode === 'suggest'
  const filters = resolveSearchFilters(opts)
  const key = JSON.stringify([user, input, filters])
  const previous = state.search
  const same = previous?.key === key && !opts.refresh
  if (opts.more && !same) throw Error('增量加载需要同一会话中最近一次相同的搜索和筛选条件')
  if (same && !opts.more && (suggest || previous.rows.length >= opts.limit)) {
    ctx.stats.cache_hits++
    if (!suggest) {
      previous.sent = Math.max(previous.sent, Math.min(previous.rows.length, opts.limit))
      for (const r of previous.rows.slice(0, opts.limit)) ctx.remember(r, user ? '作者主页' : input)
    }
    return suggest
      ? { input, results: previous.suggestions }
      : { input, profile: previous.profile, results: previous.rows.slice(0, opts.limit) }
  }
  const p = await ctx.page('search')
  await checkExisting(p)
  if (same && user && new URL(await p.url()).pathname !== new URL(input).pathname)
    throw Error('作者主页已改变')
  if (same && !user && !matchesSearch(new URL(await p.url()), host, input))
    throw Error('搜索页已改变，请用 --refresh 重搜')
  if (!same) {
    state.search = null
    if (user) {
      await navigate(ctx, p, input)
      if (!/^\/user\/profile\/[0-9a-f]{24}\/?$/i.test(new URL(await p.url()).pathname))
        throw Error('落地页不是作者主页')
      await wait(p, () => !!document.querySelector('section.note-item a'))
    } else {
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
  }
  const prior = same ? previous.rows : []
  let rows = prior
  const offset = opts.more ? previous.sent : 0
  for (let n = 0; n < 6; n++) {
    await check(p)
    const batch = await p.evaluate(buildSearchExtractJs(host))
    rows = mergeRows([...rows, ...batch.map((r) => ({ ...r, queries: user ? [] : [input] }))])
    if (suggest || rows.length >= offset + opts.limit || n === 5) break
    const before = await p.evaluate(
      () =>
        [...document.querySelectorAll('section a.cover,section a[href*="/search_result/"]')].at(-1)
          ?.pathname,
    )
    if (!before) break
    await p.evaluate(() =>
      [...document.querySelectorAll('section a.cover,section a[href*="/search_result/"]')]
        .at(-1)
        ?.scrollIntoView({ block: 'end' }),
    )
    if (
      !(await wait(
        p,
        (last) =>
          [...document.querySelectorAll('section a.cover,section a[href*="/search_result/"]')].at(-1)
            ?.pathname !== last,
        before,
        2800,
        true,
      ))
    )
      break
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
  const results = rows.slice(offset, offset + opts.limit)
  state.search = {
    key,
    rows,
    suggestions,
    profile,
    sent: Math.max(same ? previous.sent : 0, suggest ? 0 : offset + results.length),
  }
  for (const r of results) ctx.remember(r, user ? '作者主页' : input)
  return suggest ? { input, results: suggestions } : { input, profile, results }
}
async function checkExisting(p) {
  if ((await p.url()).startsWith('https:')) await check(p)
}
