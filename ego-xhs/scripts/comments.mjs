import { parseXhsCommentTotal, parseXhsLikeCountText } from './extract.mjs'
import { wait, check } from './shared.mjs'

// Read a single DOM snapshot. Reply controls are scoped to one thread.
export function commentSnapshot({ limit, replies, overview, threadId, exclude, knownThread }) {
  const root = document.querySelector('#noteContainer') || document
  const threads = [...root.querySelectorAll('.parent-comment')]
  const text = (e) => e?.textContent?.trim() || ''
  const details = new Map()
  const noteId = globalThis.location?.pathname?.split('/').filter(Boolean).at(-1)
  const live = document
    .querySelector('#app')
    ?.__vue_app__?.config?.globalProperties?.$pinia?._s?.get('note')
  const note = live?.noteDetailMap?.[noteId]
  if (noteId && note?.note?.noteId === noteId) {
    for (const c of note.comments?.list || []) {
      details.set(c.id, c)
      for (const sub of c.subComments || []) details.set(sub.id, sub)
    }
  }
  const results = [],
    visible = [],
    controls = [],
    seen = new Set()
  const authorLink = root.querySelector(
    '.author-wrapper a.name, .author-wrapper a[href*="/user/profile/"]',
  )
  const userId = (el) => el?.getAttribute('href')?.match(/\/user\/profile\/([a-f0-9]{24})/i)?.[1]
  const poster = userId(authorLink?.closest('.parent-comment') ? null : authorLink)
  let skippedEmpty = 0
  function row(el, parent) {
    if (!el) return
    const id = el.id?.replace(/^comment-/, '') || ''
    if (id && seen.has(id)) return
    const content = el.querySelector('.content,.note-text')
    const images = [
      ...el.querySelectorAll(
        '.comment-pic img,.reply-pic img,.comment-image img,.reply-image img,[class*="comment-img"] img,[class*="reply-img"] img',
      ),
    ]
      .map((e) => e.currentSrc || e.src)
      .filter(Boolean)
    const emoji = [...el.querySelectorAll('.content img,.note-text img')].map((e) => e.alt || '[表情]')
    const body = text(content)
    if (!body && !images.length && !emoji.length) {
      skippedEmpty++
      return
    }
    if (id) seen.add(id)
    const info = details.get(id)
    const time = info?.createTime
    const uid = userId(el.querySelector('a[href*="/user/profile/"]'))
    const badge = [...el.querySelectorAll('.author-tag,.author-label,.tag')].some(
      (x) => text(x) === '作者',
    )
    const value = {
      author_id: uid || info?.userInfo?.userId,
      commented_at:
        Number.isSafeInteger(time) && time >= 1e12 && time < 1e13
          ? new Date(time).toISOString()
          : undefined,
      reply_to_id: parent ? info?.targetComment?.id : undefined,
      ...(badge || (uid && uid === poster) ? { is_author: true } : {}),
      id,
      author: text(el.querySelector('.author-wrapper .name,.name,.user-name')),
      text: body || emoji.join('') || '[图片]',
      time: text(el.querySelector('.date,.time')),
      likes: text(el.querySelector('.count')),
      is_reply: !!parent,
      reply_to: parent ? text(content?.querySelector('.nickname')) || parent.author : '',
      parent_id: parent?.id || '',
      images,
    }
    if (parent && !replies) visible.push(value)
    else results.push(value)
    return value
  }
  // Filter by stable root IDs before applying the page size. Keep DOM indices
  // for button validation, even after inserts or a change in ordering.
  const omit = new Set(exclude)
  let eligible = 0,
    unidentified = 0
  for (const [index, thread] of threads.entries()) {
    const main = thread.querySelector('.comment-item')
    const id = main?.id?.replace(/^comment-/, '')
    if (threadId) {
      if (!knownThread && index >= limit) break
      if (id !== threadId) continue
    }
    if (exclude && !id) {
      unidentified++
      continue
    }
    if (id && (omit.has(id) || seen.has(id))) continue
    // One extra root is enough to tell a full final page from a page with a successor.
    if (eligible >= limit) {
      eligible++
      break
    }
    const parent = row(main)
    if (!parent) continue
    eligible++
    const subs = thread.querySelectorAll('.comment-item-sub,.sub-comment-list .comment-item')
    for (const el of subs) row(el, parent)
    const button = [...thread.querySelectorAll('.show-more,.more-replies,.expand-replies')].find(
      (e) =>
        e.getBoundingClientRect().width &&
        /^(展开|更多回复|全部回复|查看.*回复|共\d+条回复|view.*repl)/i.test(text(e)),
    )
    if (overview || !replies) {
      parent.visibleReplies = subs.length
      parent.canExpand = !!button
      if (button) {
        const label = text(button)
        parent.replyLabel = label
        const count = label.match(/(\d+)\s*条?回复/)?.[1]
        if (count && /^共/.test(label)) parent.replyCount = Number(count)
        else if (count && /^展开/.test(label)) parent.remainingReplies = Number(count)
      } else parent.replyCount = subs.length
    }
    if (replies && button)
      controls.push({ index, count: subs.length, id: parent?.id, label: text(button) })
  }
  return {
    results,
    visible,
    controls,
    skippedEmpty,
    parents: threads.length,
    last: threads.at(-1)?.querySelector('.comment-item')?.id,
    eligible,
    unidentified,
    header: text(root.querySelector('.comments-container .total,.no-comments')),
    bar: text(root.querySelector('.interact-container .chat-wrapper .count')),
    end: !!root.querySelector('.comments-container .end-container,.no-comments'),
  }
}

export function summarize(s, reason, clicks) {
  const total = parseXhsCommentTotal(s.header, s.bar)
  const loaded = s.results.length,
    top = s.results.filter((x) => !x.is_reply).length
  const exact = !/[万千wk+]/i.test(s.header || s.bar)
  const partial =
    total == null ||
    !exact ||
    loaded !== total ||
    !!s.controls.length ||
    s.results.some((r) => r.canExpand) ||
    !!s.unidentified ||
    s.skippedEmpty > 0 ||
    top < s.parents
  return {
    retrieved_at: new Date().toISOString(),
    ...(s.visible?.length
      ? { visible: s.visible.map((x) => ({ ...x, likes: parseXhsLikeCountText(x.likes) })) }
      : {}),
    commentTotal: total,
    loaded,
    topLevel: top,
    replies: loaded - top,
    missing: total == null || !exact ? null : Math.max(0, total - loaded),
    partial,
    stopReason: partial ? reason : 'complete',
    expansions: clicks,
    skippedEmpty: s.skippedEmpty,
    ...(s.unidentified ? { unidentified: s.unidentified } : {}),
    results: s.results.map((x) => ({ ...x, likes: parseXhsLikeCountText(x.likes) })),
  }
}
export async function comments(p, opts, { exclude, knownThread = false } = {}) {
  const limit = opts['comment-limit'] ?? opts.limit
  const threadId = opts['expand-thread'],
    overview = !!opts.threads
  const replies = !!opts['with-replies'] || !!threadId
  await wait(
    p,
    () => !!document.querySelector('.parent-comment,.no-comments,.comments-container .end-container'),
    null,
    3000,
    true,
  )
  // Some lists replace earlier DOM rows on scroll. Retain the roots already
  // examined in this command and request only the unfilled part of the page.
  let carried
  const snapshot = async () => {
    const ids = carried?.ids || []
    const part = await p.evaluate(commentSnapshot, {
      limit: limit - ids.length,
      replies,
      overview,
      threadId,
      knownThread,
      exclude: carried ? [...(exclude || []), ...ids] : exclude,
    })
    if (!carried) return part
    return {
      ...part,
      results: [...carried.results, ...part.results],
      visible: [...carried.visible, ...part.visible],
      eligible: ids.length + part.eligible,
      skippedEmpty: Math.max(carried.skippedEmpty, part.skippedEmpty),
      unidentified: Math.max(carried.unidentified, part.unidentified),
    }
  }
  let s = await snapshot(),
    clicks = 0,
    scrolls = 0
  const failed = new Set(),
    deadline = Date.now() + 25000
  for (;;) {
    await check(p)
    const summary = summarize(s, 'unknown', clicks)
    if (s.parents === 0 && !s.results.length && !s.header && !s.end)
      return { ...summary, partial: true, missing: null, stopReason: 'unconfirmed' }
    if (!threadId) {
      // End of the root list says nothing about unexpanded replies.
      if (s.eligible > limit) summary.hasMore = true
      else if (s.end || !summary.partial) summary.hasMore = false
      else if (s.eligible >= limit) summary.hasMore = true
    }
    if (overview) summary.scope = 'threads'
    if (threadId) {
      summary.scope = 'thread'
      summary.threadId = threadId
      summary.threadFound = summary.results.some((x) => x.id === threadId)
      if (summary.threadFound && !s.controls.length)
        return { ...summary, stopReason: summary.partial ? 'thread_loaded' : 'complete' }
      if (!summary.threadFound && (s.end || (!knownThread && s.parents >= limit) || scrolls >= 5))
        return { ...summary, partial: true, stopReason: 'thread_not_found' }
    }
    if (!summary.partial && !threadId) return summary
    if (Date.now() > deadline || clicks >= 20) return { ...summary, stopReason: 'budget' }
    const button = s.controls.find((b) => !failed.has(b.id || b.index))
    if (button) {
      const clicked = await p.evaluate(({ index, id, label }) => {
        const root = document.querySelector('#noteContainer') || document
        const thread = root.querySelectorAll('.parent-comment')[index]
        if (!thread || (id && thread.querySelector('.comment-item')?.id !== 'comment-' + id))
          return false
        const b = [...thread.querySelectorAll('.show-more,.more-replies,.expand-replies')].find(
          (e) => e.textContent.trim() === label && e.getBoundingClientRect().width,
        )
        if (!b) return false
        b.click()
        return true
      }, button)
      if (clicked) {
        clicks++
        const changed = await wait(
          p,
          ({ index, count }) =>
            (document.querySelector('#noteContainer') || document)
              .querySelectorAll('.parent-comment')
              [index]?.querySelectorAll('.comment-item-sub,.sub-comment-list .comment-item').length >
            count,
          button,
          2300,
          true,
        )
        if (!changed) failed.add(button.id || button.index)
      } else failed.add(button.id || button.index)
      s = await snapshot()
      continue
    }
    if (summary.threadFound || s.end || s.eligible >= limit || scrolls >= 5) {
      const reason = s.controls.length
        ? 'replies_stalled'
        : summary.hasMore
          ? 'limit'
          : !s.end && scrolls >= 5
            ? 'scroll_limit'
            : !replies
              ? 'top_level_only'
              : 'end_with_gap'
      return { ...summary, stopReason: reason }
    }
    if (!threadId && !s.controls.length && s.results.length) {
      const ids = s.results.filter((row) => !row.is_reply).map((row) => row.id)
      if (ids.every(Boolean)) carried = { ...s, ids }
    }
    await p.evaluate(() => {
      const root = document.querySelector('#noteContainer') || document
      const last = [...root.querySelectorAll('.parent-comment')].at(-1)
      last?.scrollIntoView({ block: 'end' })
    })
    scrolls++
    const changed = await wait(
      p,
      ({ count, last }) => {
        const root = document.querySelector('#noteContainer') || document
        const rows = root.querySelectorAll('.parent-comment')
        return (
          rows.length > count ||
          (last && rows[rows.length - 1]?.querySelector('.comment-item')?.id !== last) ||
          !!root.querySelector('.comments-container .end-container')
        )
      },
      { count: s.parents, last: s.last },
      2000,
      true,
    )
    if (!changed) return { ...summary, stopReason: 'scroll_stalled', partial: true }
    s = await snapshot()
  }
}

// A visible reply is available locally even when the caller only requested roots.
export function observedComments(entry) {
  const rows = new Map()
  for (const discussion of Object.values(entry?.threads || {})) {
    for (const row of [...discussion.results, ...(discussion.visible || [])]) {
      const key = row.id || JSON.stringify([row.parent_id, row.author, row.text, row.time])
      const old = rows.get(key)
      const retrieved_at = row.retrieved_at || discussion.retrieved_at
      if (!old?.retrieved_at || old.retrieved_at <= retrieved_at)
        rows.set(key, { ...old, ...row, retrieved_at })
    }
  }
  return [...rows.values()]
}

export function findComments(entry, match) {
  const rows = observedComments(entry)
  const matches = rows.filter((row) => row.text.toLowerCase().includes(match.toLowerCase()))
  const ids = new Set(matches.flatMap((r) => [r.parent_id, r.reply_to_id]).filter(Boolean))
  return {
    scope: 'cache',
    cached: rows.length,
    matched: matches.length,
    results: rows.filter((r) => matches.includes(r) || ids.has(r.id)),
  }
}
