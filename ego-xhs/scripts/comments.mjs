import { parseXhsCommentTotal, parseXhsLikeCountText } from './extract.mjs'
import { wait, check } from './shared.mjs'

// Read a single DOM snapshot. Reply controls are scoped to one thread.
export function commentSnapshot({ limit, replies, overview, threadId }) {
  const root = document.querySelector('#noteContainer') || document
  const threads = [...root.querySelectorAll('.parent-comment')]
  const text = (e) => e?.textContent?.trim() || ''
  const results = [],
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
    const uid = userId(el.querySelector('a[href*="/user/profile/"]'))
    const badge = [...el.querySelectorAll('.author-tag,.author-label,.tag')].some(
      (x) => text(x) === '作者',
    )
    const value = {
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
    results.push(value)
    return value
  }
  for (const [index, thread] of threads.slice(0, limit).entries()) {
    const main = thread.querySelector('.comment-item')
    if (threadId && main?.id !== 'comment-' + threadId) continue
    const parent = row(main)
    if (!replies && !overview) continue
    const subs = thread.querySelectorAll('.comment-item-sub,.sub-comment-list .comment-item')
    if (replies) for (const el of subs) row(el, parent || { author: '', id: '' })
    const button = [...thread.querySelectorAll('.show-more,.more-replies,.expand-replies')].find(
      (e) =>
        e.getBoundingClientRect().width &&
        /^(展开|更多回复|全部回复|查看.*回复|共\d+条回复|view.*repl)/i.test(text(e)),
    )
    if (overview && parent) {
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
    controls,
    skippedEmpty,
    parents: threads.length,
    header: text(root.querySelector('.comments-container .total,.no-comments')),
    bar: text(root.querySelector('.interact-container .chat-wrapper .count')),
    end: !!root.querySelector('.comments-container .end-container'),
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
    s.skippedEmpty > 0 ||
    top < s.parents
  return {
    commentTotal: total,
    loaded,
    topLevel: top,
    replies: loaded - top,
    missing: total == null || !exact ? null : Math.max(0, total - loaded),
    partial,
    stopReason: partial ? reason : 'complete',
    expansions: clicks,
    skippedEmpty: s.skippedEmpty,
    results: s.results.map((x) => ({ ...x, likes: parseXhsLikeCountText(x.likes) })),
  }
}
export async function comments(p, opts) {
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
  const snapshot = () => p.evaluate(commentSnapshot, { limit, replies, overview, threadId })
  let s = await snapshot(),
    clicks = 0,
    scrolls = 0
  const failed = new Set(),
    deadline = Date.now() + 25000
  for (;;) {
    await check(p)
    const summary = summarize(s, 'unknown', clicks)
    if (overview) summary.scope = 'threads'
    if (threadId) {
      summary.scope = 'thread'
      summary.threadId = threadId
      summary.threadFound = summary.results.some((x) => x.id === threadId)
      if (summary.threadFound && !s.controls.length)
        return { ...summary, stopReason: summary.partial ? 'thread_loaded' : 'complete' }
      if (!summary.threadFound && (s.end || s.parents >= limit || scrolls >= 5))
        return { ...summary, partial: true, stopReason: 'thread_not_found' }
    }
    if (s.parents === 0 && !s.header && !s.end)
      return { ...summary, partial: true, missing: null, stopReason: 'unconfirmed' }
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
    if (s.end || s.parents >= limit || scrolls >= 5) {
      const reason = s.controls.length
        ? 'replies_stalled'
        : s.parents > limit || (!s.end && s.parents === limit)
          ? 'limit'
          : !replies
            ? 'top_level_only'
            : s.end
              ? 'end_with_gap'
              : 'scroll_limit'
      return { ...summary, stopReason: reason }
    }
    await p.evaluate(() => {
      const last = [...document.querySelectorAll('.parent-comment')].at(-1)
      last?.scrollIntoView({ block: 'end' })
    })
    scrolls++
    const changed = await wait(
      p,
      (n) =>
        document.querySelectorAll('.parent-comment').length > n ||
        !!document.querySelector('.comments-container .end-container'),
      s.parents,
      2000,
      true,
    )
    s = await snapshot()
    if (!changed) return { ...summary, stopReason: 'scroll_stalled', partial: true }
  }
}

// Search only previously collected comments. Keep each matched reply with its root.
export function findComments(entry, match) {
  const rows = new Map()
  for (const discussion of Object.values(entry?.threads || {}))
    for (const row of discussion.results) if (row.id) rows.set(row.id, row)
  const matches = [...rows.values()].filter((row) =>
    row.text.toLowerCase().includes(match.toLowerCase()),
  )
  const ids = new Set(matches.flatMap((r) => [r.id, r.parent_id]))
  return {
    scope: 'cache',
    cached: rows.size,
    matched: matches.length,
    results: [...rows.values()].filter((r) => ids.has(r.id)),
  }
}
