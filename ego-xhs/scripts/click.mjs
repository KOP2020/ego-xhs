import { check, wait, host, noteId } from './shared.mjs'
import { matchesSearch } from './filters.mjs'
import { searchScroll } from './extract.mjs'
import { advanceCards, openQuery } from './search.mjs'

// Select only a unique, visible, same-site link. The selector contains no access parameters.
async function cardSelector(p, id) {
  return p.evaluate((id) => {
    for (const link of ['a.cover', 'a']) {
      const selector = 'section ' + link + '[href*="/' + id + '"]'
      const nodes = document.querySelectorAll(selector)
      if (nodes.length !== 1) continue
      const a = nodes[0]
      const u = new URL(a.getAttribute('href'), location.href)
      if (
        u.origin !== location.origin ||
        u.username ||
        u.password ||
        !new RegExp('^/(?:search_result|explore|note)/' + id + '/?$').test(u.pathname)
      )
        continue
      if (a.getBoundingClientRect().width && getComputedStyle(a).visibility !== 'hidden')
        return selector
    }
  }, id)
}

export function searchCardId(state, input) {
  const id = noteId(state.links[input] || state.aliases[input] || input)
  return state.collection[id]?.ranks?.length ? id : undefined
}

export async function withSearchCard(ctx, id, consume) {
  try {
    return await openCard(ctx, id, consume)
  } catch (e) {
    if (e.access?.transport === 'page') e.access.transport = 'click'
    throw e
  }
}

async function openCard(ctx, id, consume) {
  const { state, stats, task } = ctx
  const card = state.collection[id]
  function missing() {
    stats.card_misses = (stats.card_misses || 0) + 1
    throw Object.assign(Error('搜索卡片不可用，未打开笔记'), { cardMissing: true, ref: card?.ref })
  }
  if (!id || !card?.ranks?.length) missing()
  const p = await ctx.page('search')
  const current = new URL(await p.url())
  if (current.href !== 'about:blank') await check(p)
  if (noteId(current.href) || (await p.evaluate(() => !!document.querySelector('#noteContainer'))))
    throw Error('搜索页仍在显示详情，请先检查页面')
  const active = card.ranks.find((r) => matchesSearch(current, host, r.query))
  const rank = active || card.ranks[0]
  let selector = /^\/search_result(?:_ai)?$/.test(current.pathname) && (await cardSelector(p, id))
  if (!selector && active) {
    // Virtualized results drop off-screen cards. Restore the list position where
    // we saw this ID, then verify the link again after the list renders.
    const top = state.search?.rows?.find((row) => row.id === id)?.scrollTop ?? 0
    if (await p.evaluate(searchScroll, top)) {
      await wait(
        p,
        (id) =>
          [...document.querySelectorAll('section a[href*="/' + id + '"]')].some(
            (a) => a.getBoundingClientRect().width && getComputedStyle(a).visibility !== 'hidden',
          ),
        id,
        1500,
        true,
      )
      await check(p)
      selector = await cardSelector(p, id)
      if (selector) stats.card_restores = (stats.card_restores || 0) + 1
    }
  }
  if (!selector && !active) {
    // Preserve each query's --more cursor even if re-running it changes the ranking.
    if (state.search) {
      ;(state.searches ??= {})[state.search.key] = state.search
      state.search = null
    }
    stats.search_reopens = (stats.search_reopens || 0) + 1
    await openQuery(ctx, p, rank.query, rank.filters || {})
    selector = await cardSelector(p, id)
  }
  for (let step = 0; !selector && step < 5 && rank.rank > 1; step++) {
    await check(p)
    if (!(await advanceCards(p, rank.rank))) break
    await check(p)
    selector = await cardSelector(p, id)
  }
  if (!selector) missing()
  const search = new URL(await p.url())
  await p.snapshot({ scope: 'full_page' })
  await check(p)
  const receipt = await p.click(selector)
  stats.card_clicks = (stats.card_clicks || 0) + 1
  if (receipt?.dialog || receipt?.popups?.length > 1)
    throw Error('打开卡片时出现意外窗口，请检查页面')
  const popup = receipt?.popups?.[0]
  const detail = popup ? task.page(popup.label) : p
  await consume(detail)
  await check(detail)
  if (popup) {
    if (detail.openedBy === 'unknown') throw Error('详情在用户标签中打开，请检查页面')
    await detail.close()
  } else {
    await p.keyboard.press('Escape')
    await wait(p, () => !document.querySelector('#noteContainer'), null, 4500)
  }
  await check(p)
  const back = new URL(await p.url())
  if (
    back.origin !== search.origin ||
    back.pathname !== search.pathname ||
    back.searchParams.get('keyword') !== search.searchParams.get('keyword')
  )
    throw Error('未返回原搜索结果，请检查页面')
}
