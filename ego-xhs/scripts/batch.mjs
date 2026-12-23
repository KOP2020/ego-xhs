import { trackPage, briefComments } from './comment-pages.mjs'
import { inputsFor } from './catalog.mjs'
import { read } from './read.mjs'
import { skim } from './skim.mjs'
import { searchCardId } from './click.mjs'

// Each worker owns one detail tab. Stop assigning work on the first fatal error,
// drain in-flight calls before handing off, and keep output in request order.
export async function orderedPool(items, width, operation) {
  const results = []
  let next = 0,
    failure
  const check = () => {
    if (failure) throw failure
  }
  const worker = async (index) => {
    while (!failure && next < items.length) {
      const i = next++
      try {
        results[i] = await operation(items[i], index, i, check)
      } catch (e) {
        if (!failure || (e.blocked && !failure.blocked)) failure = e
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, (_, i) => worker(i)))
  if (failure?.blocked) {
    failure.completed = results.filter(Boolean)
    failure.unstarted = items.length - next
  }
  check()
  return results
}

function deltaComments(state, id, data, opts) {
  trackPage(state, id, data, opts)
  const seen = (state.sent.comments[id] ??= {})
  const results = data.results.filter((c) => {
    if (!c.id) return true
    const sent = Object.hasOwn(seen, c.id)
    if (!sent) Object.defineProperty(seen, c.id, { value: true, enumerable: true })
    return !opts.new || !sent
  })
  return opts.new ? { ...data, results, returned: results.length } : data
}

function project(state, row, mode, opts) {
  if (row.error) return row
  const id = row.id || state.refs[row.ref - 1]
  const ref = state.collection[id]?.ref
  if (mode === 'comments') {
    const data = { ...deltaComments(state, id, row, opts), ref }
    return opts.brief ? briefComments(state, id, data, row.results) : data
  }
  if (row.discussion) row = { ...row, discussion: deltaComments(state, id, row.discussion, opts) }
  const sent = (state.sent.notes[id] ??= {})
  const part = mode === 'skim' && row.truncated ? JSON.stringify([row.start, opts.chars]) : 'full'
  const skip = opts.new && (sent.full || sent[part])
  sent[part] = true
  if (skip) {
    if (mode === 'read' && !sent.detail) {
      sent.detail = true
      const { desc, ...metadata } = row
      return { ...metadata, ref, bodyOmitted: true }
    }
    return row.discussion ? { ref, id, discussion: row.discussion } : null
  }
  if (mode === 'read' || mode === 'note') sent.detail = true
  return ref ? { ...row, ref } : row
}

export async function batch(ctx, inputs, mode) {
  const { state, opts, stats, task } = ctx
  const items = inputsFor(state, inputs)
  // Only one detail panel can be active on the shared search page.
  const cards = items.map((input) => searchCardId(state, input))
  const jobs = cards.some(Boolean) ? 1 : Math.min(items.length, opts.jobs ?? 1)
  stats.jobs = jobs

  const extra = new Map()
  const op = async (input, index, i, guard) => {
    const role = index ? 'detail' + index : 'detail'
    const worker = {
      ...ctx,
      detailRole: role,
      async page(name) {
        guard()
        const p = await ctx.page(name, guard)
        if (index) extra.set(name, p)
        guard()
        return new Proxy(p, {
          get(obj, key) {
            const fn = obj[key]
            if (typeof fn !== 'function') return fn
            return (...args) => {
              guard()
              return fn.apply(obj, args)
            }
          },
        })
      },
    }
    try {
      return mode === 'skim' ? await skim(worker, input) : await read(worker, input, mode)
    } catch (e) {
      if (
        e.blocked ||
        items.length === 1 ||
        (cards[i] && !e.cardMissing) ||
        !/^(搜索卡片|落地页|正文未|所选配图|页面等待超时|请先读取这篇笔记)/.test(e.message)
      )
        throw e
      return { error: e.message, inputIndex: i, ...(e.cardMissing ? { ref: e.ref } : {}) }
    }
  }
  let rows, failure
  try {
    rows = await orderedPool(items, jobs, op)
  } catch (e) {
    if (!e.blocked) {
      if (!/user_control|EGO_TASK/.test(e.message)) await closeExtras()
      throw e
    }
    failure = e
    rows = e.completed
    delete e.completed
  }
  async function closeExtras() {
    for (const [name, p] of extra) {
      await p.close()
      delete state.tabs[name]
    }
  }
  if (!failure) await closeExtras()
  const seen = new Set()
  const results = []
  for (const row of rows) {
    const key = row.id || state.refs[row.ref - 1]
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    const result = project(state, row, mode, opts)
    if (result) results.push(result)
  }
  if (mode === 'skim') {
    stats.texts = rows.filter((r) => r.text).length
    stats.truncated = rows.filter((r) => r.truncated).length
  }
  if (failure) {
    failure.partial = { results, requested: items.length, unstarted: failure.unstarted }
    throw failure
  }
  if (mode !== 'skim' && inputs.length === 1 && results.length === 1) return results[0]
  return { results }
}
