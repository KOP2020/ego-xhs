import { ask } from './ask.mjs'
import { search } from './search.mjs'
import { read } from './read.mjs'
import { target, mergeRows } from './shared.mjs'

export function remember(state, row, from) {
  const { id, url, title, author, type } = row
  if (!id || !url) return
  const old = state.collection[id]
  if (!state.links[id] || !state.links[id].includes('xsec_token=') || url.includes('xsec_token='))
    state.links[id] = url
  state.collection[id] = {
    id,
    title: old?.title || title,
    author: old?.author || (type === 'comment' ? '' : author),
    via: [...new Set([...(old?.via || []), from])],
  }
}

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
  state.collection ??= {}
  if (mode === 'list')
    return { results: Object.values(state.collection).map((r) => ({ ...r, url: state.links[r.id] })) }
  const ctx = {
    state,
    opts,
    stats,
    remember(row, from) {
      remember(state, row, from)
    },
    async page(role) {
      const tabs = await task.tabs()
      const old = tabs.find((x) => x.label === state.tabs[role])
      if (old && old.openedBy !== 'unknown') return instrument(task.page(old.label), stats)
      const first = tabs.find(
        (x) =>
          x.label === 'p1' && x.openedBy !== 'unknown' && !Object.values(state.tabs).includes(x.label),
      )
      const p = first ? task.page(first.label) : await task.newPage()
      state.tabs[role] = p.label
      return instrument(p, stats)
    },
  }
  if (mode === 'start' || mode === 'status' || mode === 'resume') {
    return { space: task.name, tabs: state.tabs, notes: Object.keys(state.cache).length }
  }
  if (mode === 'ask') {
    const key = JSON.stringify([inputs[0], !!opts.sources, opts.limit])
    if (!opts.refresh && state.ask?.key === key) {
      stats.cache_hits++
      return state.ask.result
    }
    const result = await ask(ctx, inputs[0])
    state.ask = { key, result }
    return result
  }
  if (mode === 'user') return search(ctx, target(inputs[0], true), mode)
  if (mode === 'search' || mode === 'suggest') {
    const rows = []
    for (const q of inputs) rows.push(...(await search(ctx, q, mode)).results)
    return {
      input: inputs.length === 1 ? inputs[0] : inputs,
      results: mode === 'search' ? mergeRows(rows) : rows,
    }
  }
  const results = []
  const seen = new Set()
  for (const input of inputs) {
    let result
    try {
      result = await read(ctx, input, mode)
    } catch (e) {
      if (e.blocked || inputs.length === 1 || !/^(落地页|正文未|所选配图)/.test(e.message)) throw e
      results.push({ error: e.message, inputIndex: inputs.indexOf(input) })
      continue
    }
    if (!seen.has(result.id)) results.push(result)
    seen.add(result.id)
  }
  return inputs.length === 1 ? results[0] : { results }
}
