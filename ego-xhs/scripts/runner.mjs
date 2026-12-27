import { briefComments } from './comment-pages.mjs'
import { visual } from './visual.mjs'
import { ask } from './ask.mjs'
import { search } from './search.mjs'
import { target, mergeRows, sourceLink } from './shared.mjs'
import { catalog, remember, addSources, preview, cards, resolveInput } from './catalog.mjs'
import { batch } from './batch.mjs'
import { findComments } from './comments.mjs'
import { corpus, sessionStats, discussionFor } from './records.mjs'
export { remember }

// Timings cover the browser calls only. The host measures total process time.
function instrument(p, stats) {
  const timed = { evaluate: 'evaluation_ms', waitForFunction: 'wait_ms', snapshot: 'snapshot_ms' }
  return new Proxy(p, {
    get(obj, prop) {
      const fn = obj[prop]
      if (typeof fn !== 'function') return fn
      if (!Object.hasOwn(timed, prop)) return fn.bind(obj)
      return async (...args) => {
        const begin = Date.now()
        try {
          return await fn.apply(obj, args)
        } finally {
          stats[timed[prop]] = (stats[timed[prop]] || 0) + Date.now() - begin
        }
      }
    },
  })
}
export async function execute(task, state, request, stats) {
  const { mode, inputs, opts } = request
  catalog(state)
  state.sent ??= { cards: {}, notes: {}, comments: {} }
  if (mode === 'corpus') return corpus(state, inputs)
  if (mode === 'stats') return sessionStats(state)
  if (mode === 'list') {
    const ids = inputs.length ? inputs.map((x) => resolveInput(state, x)) : state.refs
    return {
      results: cards(
        state,
        ids.map((id) => state.collection[id]),
        opts,
      ),
    }
  }
  if (mode === 'preview') return preview(state, inputs, opts)
  if (mode === 'comments' && opts.match) {
    const ids = inputs.length ? [...new Set(inputs.map((x) => resolveInput(state, x)))] : state.refs
    const results = ids.map((id) => {
      const data = {
        ref: state.collection[id].ref,
        ...findComments(discussionFor(state, id), opts.match),
      }
      return opts.brief ? briefComments(state, id, data) : data
    })
    return inputs.length === 1
      ? results[0]
      : { results: results.filter((r) => r.matched), searched: ids.length }
  }
  // Allocate tabs serially even when navigation is parallel.
  let allocation = Promise.resolve()
  const ctx = {
    task,
    dir: request.dir,
    state,
    opts,
    stats,
    remember(row, from) {
      remember(state, row, from)
    },
    page(role, guard) {
      allocation = allocation.then(() => ctx.allocate(role, guard))
      return allocation
    },
    async allocate(role, guard) {
      guard?.()
      const tabs = await task.tabs()
      guard?.()
      const old = tabs.find((x) => x.label === state.tabs[role])
      if (old && old.openedBy !== 'unknown') return instrument(task.page(old.label), stats)
      const first = tabs.find(
        (x) =>
          x.label === 'p1' && x.openedBy !== 'unknown' && !Object.values(state.tabs).includes(x.label),
      )
      if (!first && tabs.length >= 5) throw Error('当前任务空间已达到标签页上限')
      const p = first ? task.page(first.label) : await task.newPage()
      state.tabs[role] = p.label
      return instrument(p, stats)
    },
  }
  if (mode === 'start' || mode === 'status' || mode === 'resume') {
    return { space: task.name, tabs: state.tabs, notes: Object.keys(state.cache).length }
  }
  if (['gallery', 'covers', 'images', 'crop'].includes(mode)) return visual(ctx, inputs, mode)
  if (mode === 'ask') {
    const key = JSON.stringify([inputs[0], !!opts.sources, opts.limit])
    state.asks ??= {}
    let result = state.asks[key]
    if (!opts.refresh && result) stats.cache_hits++
    else {
      result = await ask(ctx, inputs[0])
      addSources(state, result)
      state.asks[key] = result
    }
    if (!result.sources) return result
    return {
      ...result,
      sources: result.sources.map((item) => {
        if (!opts.brief) return { ...item, url: sourceLink(item, state.links) }
        const { source, ref, type, title } = item
        return { source, ref, type, title }
      }),
    }
  }
  if (mode === 'suggest') return search(ctx, inputs[0], mode)
  if (mode === 'search' || mode === 'user') {
    const rows = []
    let profile
    for (const q of inputs) {
      const found = await search(ctx, mode === 'user' ? target(q, true) : q, mode)
      rows.push(...found.results)
      profile = found.profile
    }
    const merged = mergeRows(rows)
    const fresh = merged.filter((row) => !state.sent.cards[row.id])
    for (const row of merged) state.sent.cards[row.id] = true
    stats.unique = merged.length
    stats.new = fresh.length
    const results = cards(state, opts.new ? fresh : merged, opts)
    return { input: inputs.length === 1 ? inputs[0] : inputs, profile, results }
  }
  return batch(ctx, inputs, mode)
}
