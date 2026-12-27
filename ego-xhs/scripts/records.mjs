import { threadRef } from './comment-pages.mjs'
import { noteId, noteUrl, sourceLink } from './shared.mjs'
import { inputsFor } from './catalog.mjs'
import { observedComments } from './comments.mjs'

export function discussionFor(state, id) {
  const saved = state.discussions?.[id]
  return { threads: { ...(saved ? { saved } : {}), ...state.cache[id]?.threads } }
}

export function imagesFor(state, id) {
  const entry = state.cache[id]
  const images = state.assets?.[id]?.pictures
  if (images?.length) return images
  const media = entry?.note?.media?.filter((x) => x.type === 'image')
  if (media?.length) return media
  return entry?.note?.cover ? [{ url: entry.note.cover }] : []
}

function stripUrlParams(raw) {
  if (!raw || !URL.canParse(raw)) return
  const u = new URL(raw)
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return
  return u.origin + u.pathname
}
export function safeText(value) {
  if (typeof value !== 'string') return
  return value
    .replace(/https?:\/\/[^\s<>"'，。！？【】\u3000-\u9fff]+/gi, (raw) => stripUrlParams(raw) || '')
    .replace(/xsec_?(token|source)(?:=|%3d)[^\s&#，。\u3000-\u9fff]+/gi, '[redacted]')
}

// Only the source_url field can include note share parameters.
export function corpus(state, inputs) {
  const ids = new Set(inputs.length ? inputsFor(state, inputs) : state.refs)
  const records = []
  for (const id of ids) {
    const row = state.collection[id]
    const entry = state.cache[id]
    const note = entry?.note || state.archive?.[id]
    const common = { ref: row.ref, note_id: id, source_url: noteUrl(id, state.links[id]) }
    const images = imagesFor(state, id)
    const comments = observedComments(discussionFor(state, id))
    const body_status = note
      ? note.desc
        ? 'available'
        : 'empty'
      : state.sent?.notes?.[id]
        ? 'unavailable'
        : 'unread'
    const sent = state.sent?.notes?.[id]
    records.push({
      source_type: 'note',
      body_returned: !sent ? 'none' : sent.full ? 'full' : 'excerpt',
      ...common,
      title: safeText(note?.title || row.title),
      author: safeText(note?.author || row.author),
      author_id: note?.author_id || row.author_id,
      body_status,
      text: note ? safeText(note.desc || '') : null,
      snippet: safeText(row.snippet),
      date: safeText(note?.date || row.date),
      published_at: note?.published_at,
      updated_at: note?.updated_at,
      retrieved_at: note?.retrieved_at || (!note ? row.retrieved_at : undefined),
      via: row.via?.map(safeText),
      ranks: row.ranks?.map(({ query, rank, filters }) => ({
        query: safeText(query),
        rank,
        filters,
      })),
      has_video: note?.hasVideo,
      cover_available: !!state.assets?.[id]?.cover,
      image_count: note || images.length ? images.length || note?.mediaCount || 0 : null,
      cached_comments: comments.length,
    })
    for (const c of comments) {
      records.push({
        source_type: 'comment',
        ...common,
        comment_id: c.id || null,
        thread: threadRef(state, id, c.parent_id || c.id),
        parent_id: c.parent_id || null,
        reply_to_id: c.reply_to_id,
        reply_to: safeText(c.reply_to),
        is_reply: c.is_reply,
        author: safeText(c.author),
        author_id: c.author_id,
        is_author: c.is_author,
        text: safeText(c.text),
        date: safeText(c.time),
        commented_at: c.commented_at,
        retrieved_at: c.retrieved_at,
        image_count: c.images?.length ?? 0,
      })
    }
    images.forEach(({ url, width, height }, i) =>
      records.push({
        source_type: 'image',
        ...common,
        image_index: i + 1,
        width,
        height,
        available: !!url,
        retrieved_at: note?.retrieved_at,
      }),
    )
  }
  for (const s of state.sources) {
    if (inputs.length && !ids.has(s.id)) continue
    const link = sourceLink(s, state.links)
    records.push({
      source_type: 'diandian',
      source: s.source,
      kind: s.type,
      ref: s.ref,
      note_id: s.id,
      source_url: noteId(link) ? link : stripUrlParams(link),
      query: safeText(s.query),
      title: safeText(s.title),
      author: safeText(s.author),
      text: safeText(s.quote),
      retrieved_at: s.retrieved_at,
    })
  }
  return { schema: 1, records }
}

const counters = [
  'elapsed_ms',
  'result_bytes',
  'navigations',
  'navigation_ms',
  'cache_hits',
  'tab_hits',
  'card_clicks',
  'card_restores',
  'card_misses',
  'search_reopens',
  'truncated',
  'image_downloads',
  'image_bytes',
  'browser_image_hits',
  'image_cache_hits',
  'images_rendered',
]

export function recordRun(state, mode, stats, result) {
  const totals = (state.totals ??= { commands: {}, errors: 0 })
  totals.commands[mode] = (totals.commands[mode] || 0) + 1
  if (result.error) totals.errors++
  for (const key of counters) {
    totals[key] = (totals[key] || 0) + (stats[key] || 0)
  }
}

export function sessionStats(state) {
  const sent = state.sent
  const count = (obj) => Object.keys(obj || {}).length
  let loaded = 0,
    comments = 0,
    images = 0
  for (const id of state.refs) {
    if (state.cache[id]?.note || state.archive?.[id]) loaded++
    comments += observedComments(discussionFor(state, id)).length
    images += imagesFor(state, id).length
  }
  return {
    totals: Object.fromEntries(
      Object.entries(state.totals || {}).filter(
        ([key]) => key === 'commands' || key === 'errors' || counters.includes(key),
      ),
    ),
    available: {
      notes: state.refs.length,
      details: loaded,
      comments,
      images,
      sources: state.sources.length,
    },
    returned: {
      cards: count(sent.cards),
      bodies: count(sent.notes),
      full_bodies: Object.values(sent.notes).filter((x) => x.full).length,
      comments: Object.values(sent.comments).reduce((n, set) => n + count(set), 0),
    },
  }
}
