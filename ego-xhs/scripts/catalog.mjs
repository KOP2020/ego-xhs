import { home, noteId, noteToken, noteUrl, sourceLink, target, mergeRanks } from './shared.mjs'

// Short references are append-only within a session. Cache eviction never renumbers them.
export function catalog(state) {
  state.collection ??= {}
  state.refs ??= Object.keys(state.collection)
  state.sources ??= []
  // Keep body-only entries from existing sessions available for offline reading.
  for (const [id, entry] of Object.entries(state.cache || {})) {
    if (!entry.skim) continue
    if (!entry.note) {
      const { pictures, ...body } = entry.skim
      ;(state.archive ??= {})[id] = { ...body, id }
      if (pictures) {
        const assets = ((state.assets ??= {})[id] ??= {})
        assets.pictures ??= pictures
      }
    }
    delete entry.skim
  }
  state.refs.forEach((id, i) => {
    state.collection[id].ref = i + 1
  })
}

export function remember(state, row, from) {
  const { id, url, title, author, type } = row
  if (!id || !url) return
  if (!state.refs) catalog(state)
  const old = state.collection[id]
  const assets = ((state.assets ??= {})[id] ??= {})
  if (row.cover && !row.pageUrl) assets.cover = row.cover
  if (row.pictures) assets.pictures = row.pictures
  const authorId = row.author_id || row.author_url?.match(/\/user\/profile\/([a-f0-9]{24})/i)?.[1]
  if (!noteToken(id, state.links[id]) || noteToken(id, url)) state.links[id] = url
  const entry = (state.collection[id] = {
    ...old,
    retrieved_at: old?.retrieved_at || row.retrieved_at || new Date().toISOString(),
    author_id: authorId || old?.author_id,
    id,
    ref: old?.ref ?? state.refs.push(id),
    title: old?.title || (type === 'comment' ? '' : title),
    author: old?.author || (type === 'comment' ? '' : author),
    via: [...new Set([...(old?.via || []), from])],
  })
  for (const field of ['date', 'likes', 'snippet']) if (row[field]) entry[field] = row[field]
  if (row.ranks) entry.ranks = mergeRanks(old?.ranks, row.ranks)
  return entry.ref
}

export function addSources(state, result) {
  for (const s of result.sources || []) {
    if (s.id) s.ref = remember(state, s, '点点/' + s.type)
    const match = state.sources.find(
      (x) =>
        x.query === result.query &&
        x.type === s.type &&
        x.key === s.key &&
        x.id === s.id &&
        x.author === s.author &&
        x.title === s.title &&
        x.quote === s.quote &&
        x.url === s.url,
    )
    if (match) s.source = match.source
    else {
      s.source = 's' + (state.sources.length + 1)
      state.sources.push({ ...s, query: result.query, retrieved_at: new Date().toISOString() })
    }
  }
}

export function resolveInput(state, input) {
  if (/^[1-9]\d{0,8}$/.test(input)) {
    const id = state.refs[Number(input) - 1]
    if (!id) throw Error('当前会话没有这个编号 ' + input)
    return id
  }
  if (/^[a-f0-9]{24}$/i.test(input)) {
    const id = input.toLowerCase()
    if (!state.links[id]) throw Error('当前会话没有这个笔记 ID')
    return id
  }
  return target(input)
}

export function inputsFor(state, inputs) {
  const seen = new Set()
  const resolved = []
  for (const input of inputs) {
    const value = resolveInput(state, input)
    const id = noteId(state.links[value] || state.aliases[value] || value) || value
    if (!seen.has(id)) resolved.push(value)
    seen.add(id)
  }
  return resolved
}

// Extract a contiguous passage, never a model-written summary. Count Unicode code points.
export function passage(value, opts) {
  const chars = [...(value || '')]
  const n = opts.chars
  const hit = opts.focus ? value.toLowerCase().indexOf(opts.focus.toLowerCase()) : -1
  const anchor = hit < 0 ? 0 : [...value.slice(0, hit)].length
  const start = Math.max(
    0,
    Math.min(chars.length - n, anchor - Math.floor((n - [...(opts.focus || '')].length) / 2)),
  )
  return {
    text: chars.slice(start, start + n).join(''),
    ...(opts.focus ? { matched: hit !== -1 } : {}),
    ...(chars.length > n ? { truncated: true, start, length: chars.length } : {}),
  }
}

export function preview(state, inputs, opts) {
  const results = inputs.map((input) => {
    if (/^s[1-9]\d*$/.test(input)) {
      const source = state.sources[Number(input.slice(1)) - 1]
      if (!source) throw Error('当前会话没有这个来源编号')
      const { quote, url, key, ...rest } = source
      return {
        ...rest,
        ...(source.type === 'web' ? { url: sourceLink(source, state.links) } : {}),
        via: quote ? 'source' : 'title',
        ...passage(quote || '', opts),
      }
    }
    const id = resolveInput(state, input)
    const row = state.collection[id]
    if (!row) throw Error('当前会话没有这个笔记')
    const cached = state.cache[id]
    const body = cached?.note?.desc || state.archive?.[id]?.desc
    const sources = state.sources.filter((s) => s.id === id && s.quote)
    const candidates = [
      { via: 'cache', text: body },
      ...sources.map((s) => ({ via: 'source', source: s.source, type: s.type, text: s.quote })),
      { via: 'card', text: row.snippet },
    ].filter((s) => s.text)
    const match =
      opts.focus && candidates.find((s) => s.text.toLowerCase().includes(opts.focus.toLowerCase()))
    const { text, ...fields } = match || candidates[0] || { via: 'title', text: '' }
    return {
      ref: row.ref,
      title: row.title,
      ...fields,
      ...passage(text, opts),
      ...(sources.length ? { sources: sources.map((s) => s.source) } : {}),
    }
  })
  return { results }
}

export function cards(state, rows, opts) {
  return rows.map((row) => {
    const { ref, ranks } = state.collection[row.id]
    if (!opts.brief) return { ...row, ref, url: noteUrl(row.id, state.links[row.id], row.url) }
    const { title, author, date, likes } = row
    return { ref, title, author, date, likes, ...(opts.ranks ? { ranks: row.ranks || ranks } : {}) }
  })
}

export function compact(data) {
  return JSON.parse(
    JSON.stringify(data, (key, value) => {
      if (
        value === '' ||
        value === null ||
        (Array.isArray(value) && !value.length && !['results', 'sources'].includes(key))
      )
        return undefined
      if (['author_url', 'authorHrefRaw', 'cover', 'tags', 'location'].includes(key))
        return undefined
      if (key === 'media') return value.length
      if (key === 'url' && value.startsWith(home + '/')) {
        const id = noteId(value)
        return id ? noteUrl(id, value) : value.split('?')[0]
      }
      return value
    }),
  )
}
