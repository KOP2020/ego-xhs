import { commentOptions, endOfComments, projectDiscussion } from './comment-pages.mjs'
import { NOTE_EXTRACT_JS, mediaUrl } from './extract.mjs'
import { noteId, noteUrl, check, navigate, target, wait } from './shared.mjs'
import { comments, observedComments } from './comments.mjs'
import { searchCardId, withSearchCard } from './click.mjs'
import { images } from './downloads.mjs'

export function cacheEntry(state, id, entry) {
  const old = state.cache[id]
  if (old && old !== entry) keepComments(state, id, old)
  if (state.archive) delete state.archive[id]
  delete state.cache[id]
  state.cache[id] = entry
  const keys = Object.keys(state.cache)
  if (keys.length > 60) {
    const key = keys[0],
      evicted = state.cache[key]
    const note = evicted.note
    if (note) {
      const { media, cover, pictures, ...body } = note
      ;(state.archive ??= {})[key] = { ...body, mediaCount: note.mediaCount ?? media?.length }
    }
    keepComments(state, key, evicted)
    delete state.cache[key]
  }
}

function keepComments(state, id, entry) {
  const results = observedComments({
    threads: { previous: state.discussions?.[id] || { results: [] }, ...entry.threads },
  })
  if (results.length) (state.discussions ??= {})[id] = { results }
}

async function renderedNote(ctx, p, id, landed) {
  // A search card can populate the detail shell before the note body arrives.
  // Image-only notes may never have any text.
  await wait(
    p,
    () =>
      !!document
        .querySelector(
          '#noteContainer #detail-desc, #noteContainer .desc, #noteContainer .note-text',
        )
        ?.textContent.trim(),
    null,
    3000,
    true,
  )
  await check(p)
  const x = await p.evaluate(NOTE_EXTRACT_JS)
  if (noteId(x.pageUrl) !== id) throw Error('读取中页面发生变化')
  if (!x.title && !x.desc && !x.media.length) throw Error('正文未成功加载')
  const { securityBlock, loginWall, notFound, likesPresent, pictures, ...fields } = x
  const note = { id, retrieved_at: new Date().toISOString(), ...fields, cover: mediaUrl(x.cover) }
  ctx.remember({ ...note, pictures, url: landed }, '原帖')
  return note
}

export async function read(ctx, input, mode) {
  const { state } = ctx
  let url = target(state.links[input] || state.aliases[input] || input)
  const card = searchCardId(state, input)
  if (!card && ctx.opts.refresh && state.aliases[input]) url = target(input)
  let id = noteId(url)
  const opts = commentOptions(state, id, ctx.opts)
  const page = state.commentPages?.[id]
  if (opts.more && page.done) {
    ctx.stats.cache_hits++
    return { id, pageUrl: noteUrl(id, state.links[id], url), ...endOfComments(page) }
  }
  const wanted = mode === 'comments' || !!opts.comments || !!opts['with-replies']
  const discussionKey = (overview) =>
    JSON.stringify([
      opts['comment-limit'] ?? opts.limit,
      !!opts['with-replies'],
      overview,
      opts['expand-thread'] || '',
      ...(opts.more ? [page.ids.length] : []),
    ])
  const key = discussionKey(!!opts.threads)
  let cached = state.cache[id]
  let note = cached?.note,
    discussion = opts.more ? undefined : cached?.threads?.[key]
  // A no-click snapshot supports both a roots-only overview and grouped visible replies.
  if (wanted && !opts.more && !opts['with-replies'] && !opts['expand-thread'] && !discussion) {
    const other = cached?.threads?.[discussionKey(!opts.threads)]
    if (other && other.results.every((r) => r.visibleReplies !== undefined))
      discussion = { ...other, scope: opts.threads ? 'threads' : undefined }
  }
  if (opts.refresh || !note || (wanted && !discussion)) {
    const consume = async (p) => {
      await wait(
        p,
        () => !!document.querySelector('#noteContainer .interact-container .count'),
        null,
        12000,
      )
      await check(p)
      const landed = await p.url(),
        actual = noteId(landed)
      if (!actual || (id && actual !== id)) throw Error('落地页与请求笔记不符')
      id = actual

      if (!card && url.startsWith('https://xhslink.com/')) state.aliases[input] = landed
      if (!note || opts.refresh) {
        note = await renderedNote(ctx, p, id, card ? state.links[id] : landed)
      }
      if (!cached || opts.refresh) cached = { threads: {} }
      cached.note = note
      if (wanted) {
        discussion = await comments(p, opts, {
          exclude: opts.more ? page.ids : undefined,
          knownThread: !!opts['expand-thread'] && page?.ids.includes(opts['expand-thread']),
        })
        await check(p)
        if (noteId(await p.url()) !== id) throw Error('评论加载期间笔记已改变')
        cached.threads[key] = discussion
      }
    }
    if (card) await withSearchCard(ctx, card, consume)
    else {
      const p = await ctx.page(ctx.detailRole || 'detail')
      const current = await p.url()
      if (current.startsWith('https:')) await check(p)
      if (!id || opts.refresh || id !== noteId(current)) await navigate(ctx, p, url)
      else {
        ctx.stats.tab_hits++
      }
      await consume(p)
    }
    cacheEntry(state, id, cached)
  } else ctx.stats.cache_hits++
  if (wanted) discussion = projectDiscussion(discussion, opts)
  const pageUrl = noteUrl(id, state.links[id], url)
  if (mode === 'comments') return { id, pageUrl, ...discussion }
  const result = { ...note, pageUrl }
  if (wanted) result.discussion = discussion
  if (opts.images) result.files = await images(ctx, note, opts.images)
  return result
}
