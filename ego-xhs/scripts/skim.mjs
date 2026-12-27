import { noteId, noteUrl } from './shared.mjs'
import { read } from './read.mjs'
import { searchCardId } from './click.mjs'
import { passage } from './catalog.mjs'

export async function skim(ctx, input) {
  const { opts, state, stats } = ctx
  const id = noteId(state.links[input] || state.aliases[input] || input)
  let note = !opts.refresh && (state.cache[id]?.note || state.archive?.[id])
  let via = 'cache'
  if (note) stats.cache_hits++
  else {
    via = searchCardId(state, input) ? 'click' : 'page'
    note = await read(ctx, input, 'note')
  }
  const { ref, date } = state.collection[note.id]
  return {
    ref,
    via,
    title: note.title,
    date: note.date || date,
    published_at: note.published_at,
    updated_at: note.updated_at,
    ...(!opts.session
      ? { pageUrl: noteUrl(note.id, state.links[note.id], note.pageUrl, input) }
      : {}),
    ...passage(note.desc || '', opts),
    mediaCount: note.mediaCount ?? note.media?.length,
    ...(note.hasVideo ? { hasVideo: true } : {}),
    ...(!note.desc ? { noText: true } : {}),
  }
}
