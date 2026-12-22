// Stable short references follow first delivery, independent of current DOM rank.
// Only the active session stores the mapping. Each note has its own root cursor.
export function threadRef(state, id, rootId) {
  const index = state.commentPages?.[id]?.ids.indexOf(rootId) ?? -1
  if (index >= 0) return 't' + state.collection[id].ref + '.' + (index + 1)
}

export function commentOptions(state, id, opts) {
  const page = state.commentPages?.[id]
  const thread = opts['expand-thread']
  const label = thread?.match(/^t([1-9]\d*)\.([1-9]\d*)$/)
  if (label) {
    const root = page?.ids[Number(label[2]) - 1]
    if (!root || state.collection[id]?.ref !== Number(label[1])) throw Error('当前笔记没有这个楼层编号')
    return { ...opts, 'expand-thread': root }
  }
  if (opts.more && !page) throw Error('请先读取这篇笔记的第一批评论')
  return opts
}

export function trackPage(state, id, discussion, opts) {
  if (opts['expand-thread']) return
  const pages = (state.commentPages ??= {})
  const page = (pages[id] ??= { ids: [] })
  const ids = new Set(page.ids)
  for (const r of discussion.results) if (!r.is_reply && r.id) ids.add(r.id)
  page.ids = [...ids]
  // Do not treat a stalled page, a loading placeholder or a missing ID as proof of exhaustion.
  if (opts.refresh) page.done = false
  if (discussion.hasMore === false && !discussion.skippedEmpty && !discussion.unidentified) {
    page.done = true
    page.total = discussion.commentTotal
  }
}

export function endOfComments(page) {
  return {
    commentTotal: page.total,
    loaded: 0,
    topLevel: 0,
    replies: 0,
    missing: null,
    partial: page.total !== 0,
    hasMore: false,
    stopReason: 'end',
    expansions: 0,
    skippedEmpty: 0,
    results: [],
  }
}

// Views never mutate the original snapshot. Hidden replies remain eligible for --new.
export function projectDiscussion(discussion, opts) {
  const { visible, ...result } = discussion
  if (!opts.brief && !opts.threads && !opts['with-replies'] && !opts['expand-thread']) {
    result.results = result.results.map(
      ({ visibleReplies, canExpand, replyLabel, replyCount, remainingReplies, ...row }) => row,
    )
  }
  if (!visible?.length) return result
  if (!opts.brief || opts.threads) return { ...result, cachedReplies: visible.length }
  result.results = [...result.results, ...visible]
  result.loaded += visible.length
  result.replies += visible.length
  if (result.missing != null) result.missing = Math.max(0, result.missing - visible.length)
  if (
    !opts.more &&
    result.hasMore === false &&
    result.missing === 0 &&
    result.loaded === result.commentTotal &&
    !result.skippedEmpty &&
    !result.unidentified &&
    !result.results.some((r) => r.canExpand)
  ) {
    result.partial = false
    result.stopReason = 'complete'
  }
  return result
}

function message(c) {
  return {
    text: c.text,
    ...(c.is_author ? { is_author: true } : {}),
    ...(c.images?.length ? { images: c.images.length } : {}),
  }
}

// Keep replies next to the root, even for a delta that contains only new replies.
export function briefComments(state, id, data, full = data.results) {
  const groups = new Map(),
    roots = new Map(full.filter((c) => !c.is_reply && c.id).map((c) => [c.id, c]))
  const selected = new Set(data.results)
  const replyNumbers = new Map()
  for (const c of data.results) {
    const root = c.is_reply ? roots.get(c.parent_id) : c
    const key = root?.id || c.parent_id || c
    let group = groups.get(key)
    if (!group) {
      const rootId = root?.id || c.parent_id
      group = {
        thread: threadRef(state, id, rootId) || rootId,
        ...(root ? message(root) : {}),
        ...(!root || !selected.has(root) ? { context: true } : {}),
        ...(root?.canExpand ? { canExpand: true } : {}),
        ...(root?.visibleReplies && data.scope === 'threads'
          ? { visibleReplies: root.visibleReplies }
          : {}),
      }
      groups.set(key, group)
    }
    if (c.is_reply) {
      const reply = message(c)
      const replies = (group.replies ??= [])
      const target = replyNumbers.get(c.reply_to_id)
      if (target && target.group === group) reply.to = target.number
      else if (c.reply_to && c.reply_to !== root?.author) reply.reply_to = c.reply_to
      replies.push(reply)
      if (c.id) replyNumbers.set(c.id, { group, number: replies.length })
    }
  }
  const { id: noteId, pageUrl, retrieved_at, threadId, ...summary } = data
  return { ...summary, results: [...groups.values()] }
}
