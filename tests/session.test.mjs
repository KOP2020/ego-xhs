import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  statSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { home } from '../ego-xhs/scripts/shared.mjs'
import { execute } from '../ego-xhs/scripts/runner.mjs'
import { remember, addSources, preview } from '../ego-xhs/scripts/catalog.mjs'
import { corpus, recordRun, sessionStats } from '../ego-xhs/scripts/records.mjs'
import { cacheEntry } from '../ego-xhs/scripts/read.mjs'
import { metadata, pictures } from '../ego-xhs/scripts/extract.mjs'
import { resolveSearchFilters } from '../ego-xhs/scripts/filters.mjs'
import { download } from '../ego-xhs/scripts/downloads.mjs'
import { visual } from '../ego-xhs/scripts/visual.mjs'

const id = 'a'.repeat(24),
  other = 'b'.repeat(24)
const url = home + '/explore/' + id
const citation =
  home +
  '/discovery/item/' +
  id +
  '?source=webshare&xhsshare=pc_web&xsec_token=sample=&xsec_source=pc_share'
const signed = url + '?xsec_token=sample%3D&private=secret#hidden'
const image = 'https://fixture.xhscdn.com/image?sign=secret'
const author = 'c'.repeat(24)
const cli = fileURLToPath(new URL('../ego-xhs/scripts/xhs.mjs', import.meta.url))
const session = randomUUID()
const time = 1700000000000
function setup() {
  const s = {
    cache: {},
    tabs: {},
    aliases: {},
    links: {},
    sent: { notes: {}, comments: {}, cards: {} },
  }
  remember(
    s,
    {
      id,
      title: 'A',
      url: signed,
      cover: image,
      author_url: home + '/user/profile/' + author + '?token=secret',
    },
    'q',
  )
  remember(s, { id: other, title: 'B', url: home + '/explore/' + other }, 'q')
  return s
}
function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ego-xhs-fixture-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function fixtureNote() {
  const note = {
    noteId: id,
    time,
    lastUpdateTime: time + 1000,
    desc: 'abcdefghijklmn',
    user: { userId: author },
    imageList: [
      { width: 640, height: 800, urlDefault: image },
      { urlDefault: 'https://invalid.test' },
      { urlDefault: image },
    ],
  }
  return { id, desc: note.desc, ...metadata(note), pictures: pictures(note) }
}
function discussion() {
  return {
    results: [{ id: 'p', text: 'Root', is_reply: false, images: [] }],
    visible: [
      {
        id: 'r',
        is_reply: true,
        parent_id: 'p',
        text: 'reply',
        images: [image],
        author_id: author,
        commented_at: new Date(time).toISOString(),
      },
    ],
    retrieved_at: new Date(time + 3000).toISOString(),
  }
}
test('Note metadata and ordered images are available without a download', async () => {
  const s = setup(),
    note = fixtureNote()
  assert.equal(note.published_at, new Date(time).toISOString())
  assert.equal(note.updated_at, new Date(time + 1000).toISOString())
  remember(s, { ...note, url }, '原帖')
  cacheEntry(s, id, { note, threads: {} })
  const r = await execute(
    null,
    s,
    { mode: 'skim', inputs: ['1'], opts: { chars: 3 } },
    { cache_hits: 0 },
  )
  assert.equal(r.results[0].text, 'abc')
  assert.equal(r.results[0].truncated, true)
  assert.equal(r.results[0].pageUrl, citation)
  const { records } = corpus(s, [])
  assert.equal(records[0].text, note.desc)
  assert.equal(records[0].author_id, author)
  assert.equal(records[0].image_count, 3)
  assert.ok(records.slice(0, 4).every((r) => r.source_url === citation))
  assert.deepEqual(
    records.slice(1, 4).map((r) => [r.image_index, r.available]),
    [
      [1, true],
      [2, false],
      [3, true],
    ],
  )
  assert.equal(records[4].body_status, 'unread')
  assert.equal(s.downloads, undefined)
  assert.doesNotMatch(JSON.stringify(records), /secret|hidden|xhscdn/)
})
test('JSONL is read-only, excludes private fields and keeps distinct source excerpts', (t) => {
  const dir = tmp(t),
    s = setup()
  cacheEntry(s, id, {
    note: { id, desc: 'text ' + signed, files: [{ path: '/private/secret' }] },
    threads: { a: discussion() },
  })
  addSources(s, {
    query: 'q',
    sources: [
      { type: 'comment', id, url: signed, quote: 'a', key: 'secret' },
      { type: 'note', id, url: signed, quote: 'b', key: 'secret' },
      { type: 'web', url: 'https://example.com/a?key=secret#ref', quote: 'c' },
    ],
  })
  const base = join(dir, '.cache', 'ego-xhs', session)
  mkdirSync(base, { recursive: true })
  const file = join(base, 'state.json'),
    before = JSON.stringify(s)
  writeFileSync(file, before)
  const run = (...args) =>
    spawnSync(process.execPath, [cli, ...args, '--session', session], {
      env: { HOME: dir, PATH: '' },
      encoding: 'utf8',
    })
  const result = run('corpus', '--format', 'jsonl')
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout, /secret|hidden|xhscdn|private|session/i)
  const lines = result.stdout.trim().split('\n').map(JSON.parse)
  for (const { source_url, ...fields } of lines) {
    assert.doesNotMatch(JSON.stringify(fields), /xsec|sample=/)
    if (fields.note_id === id) assert.equal(source_url, citation)
  }
  assert.deepEqual(
    lines.map((x) => x.source_type),
    ['note', 'comment', 'comment', 'note', 'diandian', 'diandian', 'diandian'],
  )
  assert.equal(lines.at(-1).source_url, 'https://example.com/a')
  assert.equal(lines[2].parent_id, lines[1].comment_id)
  assert.equal(lines[2].image_count, 1)
  assert.equal(lines[2].commented_at, new Date(time).toISOString())
  const scoped = JSON.parse(run('corpus', '1', id).stdout)
  assert.equal(scoped.records.length, 5)
  assert.ok(scoped.records.every((r) => r.ref === 1 && r.source_url === citation))
  assert.equal(JSON.parse(run('stats').stdout).available.comments, 2)
  assert.equal(JSON.parse(run('comments', '--match', 'reply').stdout).results[0].results.length, 2)
  const error = run('corpus', '999', '--format=jsonl')
  assert.notEqual(error.status, 0)
  assert.equal(error.stdout, '')
  assert.deepEqual(readdirSync(base), ['state.json'])
  assert.equal(readFileSync(file, 'utf8'), before)
})
test('archive keeps full text and observed discussion after refresh and detail eviction', async () => {
  const s = setup()
  cacheEntry(s, id, { note: { id, desc: 'old' }, threads: { overview: discussion() } })
  cacheEntry(s, id, { note: { id, desc: 'fresh' }, threads: {} })
  for (let i = 0; i < 60; i++) cacheEntry(s, 'other' + i, { threads: {} })
  assert.equal(Object.keys(s.cache).length, 60)
  assert.equal(s.cache[id], undefined)
  assert.equal(preview(s, ['1'], { chars: 20 }).results[0].text, 'fresh')
  const res = await execute(
    null,
    s,
    { mode: 'skim', inputs: ['1'], opts: { chars: 10 } },
    { cache_hits: 0 },
  )
  assert.equal(res.results[0].via, 'cache')
  const { records } = corpus(s, ['1'])
  assert.equal(records[0].text, 'fresh')
  assert.equal(records.filter((x) => x.source_type === 'comment').length, 2)
  assert.equal(
    (await execute(null, s, { mode: 'comments', inputs: ['1', '2'], opts: { match: 'reply' } }, {}))
      .results.length,
    1,
  )
})
test('overview does not mark cached replies delivered, and matches retain context per note', async () => {
  const state = setup()
  for (const key of [id, other]) {
    const overview = discussion()
    state.cache[key] = {
      note: { id: key },
      threads: {
        '[5,false,true,""]': overview,
        '[5,false,false,"p"]': { results: [...overview.results, ...overview.visible] },
      },
    }
  }
  const run = (inputs, opts) =>
    execute(
      null,
      state,
      { mode: 'comments', inputs, opts: { limit: 5, ...opts } },
      { cache_hits: 0 },
    )
  const roots = await run(['1', '2'], { threads: true })
  assert.deepEqual(
    roots.results.map((r) => [r.ref, r.results.length, r.cachedReplies]),
    [
      [1, 1, 1],
      [2, 1, 1],
    ],
  )
  assert.equal(roots.results[0].visible, undefined)
  assert.equal(roots.results[0].pageUrl, citation)
  const matches = await run([], { match: 'RePly' })
  assert.equal(matches.searched, 2)
  assert.deepEqual(
    matches.results.map((r) => r.results.map((x) => x.id)),
    [
      ['p', 'r'],
      ['p', 'r'],
    ],
  )
  assert.deepEqual(
    (await run(['1'], { 'expand-thread': 'p', new: true })).results.map((x) => x.id),
    ['r'],
  )
  assert.equal(sessionStats(state).returned.comments, 3)
  assert.equal(sessionStats(state).available.comments, 4)
})
test('prior search pagination uses its own cursor without switching the live tab', async () => {
  const s = setup()
  const key = (q) => JSON.stringify([false, q, resolveSearchFilters({})])
  s.search = { key: key('b'), sent: 7 }
  s.searches = {
    [key('a')]: {
      key: key('a'),
      rows: [
        { id, url },
        { id: other, url: s.links[other] },
      ],
      sent: 1,
    },
  }
  const run = (opts) =>
    execute(
      null,
      s,
      { mode: 'search', inputs: ['a'], opts: { more: true, limit: 1, ...opts } },
      { cache_hits: 0 },
    )
  const next = await run()
  assert.equal(next.results[0].ref, 2)
  assert.equal(next.results[0].url, home + '/discovery/item/' + other)
  assert.equal(next.results[0].ranks[0].rank, 2)
  assert.equal(s.search.sent, 7)
  assert.equal(s.searches[key('a')].sent, 2)
  await assert.rejects(run({ sort: 'latest' }), /筛选条件/)
})
test('cumulative command costs are distinct from per-session unique coverage', () => {
  const s = setup()
  recordRun(s, 'skim', { navigations: 1, card_clicks: 3, card_restores: 1, elapsed_ms: 30 }, {})
  recordRun(s, 'gallery', { image_bytes: 24, image_downloads: 1, elapsed_ms: 4 }, {})
  recordRun(s, 'gallery', { image_cache_hits: 1, elapsed_ms: 5 }, { error: 'error' })
  const { totals, available } = sessionStats(s)
  assert.equal(totals.elapsed_ms, 39)
  assert.equal(totals.errors, 1)
  assert.equal(totals.card_clicks, 3)
  assert.equal(totals.card_restores, 1)
  assert.equal(totals.commands.gallery, 2)
  assert.equal(totals.image_cache_hits, 1)
  assert.equal(totals.image_downloads, 1)
  assert.equal(available.notes, 2)
  assert.equal(available.details, 0)
})
test('invalid image selection and ambiguous thread expansion fail before opening a browser', () => {
  for (const args of [
    ['crop', '1.2', '--region', '0,0,1,0'],
    ['images', '2'],
    ['images', '1.2', '--size', '4097'],
    ['covers', '1', '--offset', '-1'],
    ['gallery', '2', '--limit', '13'],
    ['comments', '1', '2', '--expand-thread', 'r'],
  ]) {
    const result = spawnSync(process.execPath, [cli, '--session', session, ...args], {
      encoding: 'utf8',
    })
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.stdout, /任务不存在/)
  }
})
test('disk cache reuses a file ID across signed variants but never trusts a redirected or foreign host', async (t) => {
  const dir = tmp(t),
    ctx = { stats: {}, state: {} }
  const fileId = 'fixture-stable-file'
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (u, options) => {
    assert.equal(options.redirect, 'error')
    assert.equal(u.protocol, 'https:')
    calls++
    return new Response('data', { headers: { 'content-type': 'image/webp' } })
  })
  const path = await download(ctx, dir, { url: image, fileId })
  assert.equal(path, await download(ctx, dir, { url: image + '2', fileId }))
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.equal(ctx.stats.image_cache_hits, 1)
  assert.equal(ctx.stats.image_bytes, 4)
  await assert.rejects(download(ctx, dir, { url: 'https://xhscdn.com.example.com/', fileId }))
  await assert.rejects(download(ctx, dir, { url: signed }), /图片地址/)
  assert.equal(calls, 1)
})
test('image access restriction aborts a sheet immediately', async (t) => {
  const dir = tmp(t),
    state = setup()
  state.assets[other].cover = image + '2'
  state.tabs.detail = 'p1'
  const task = {
    tabs: () => [{ label: 'p1', openedBy: 'agent' }],
    page: () => ({
      evaluate: () => [home + '/explore', '', false],
      cdp: async (method) =>
        method === 'Page.getFrameTree'
          ? { frameTree: { frame: { id: 'root' } } }
          : { executionContextId: 1 },
    }),
  }
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return new Response(null, { status: 429 })
  })
  await assert.rejects(
    visual({ task, dir, opts: { session, limit: 2 }, state, stats: {} }, ['1', '2'], 'covers'),
    (e) => e.blocked,
  )
  assert.equal(calls, 1)
})

test('sheet reuses a loaded cover, skips missing media, and never navigates', async (t) => {
  const state = setup(),
    dir = tmp(t)
  state.tabs.search = 'p1'
  const rendered = []
  const p = {
    evaluate: () => [home + '/explore', '', false],
    async cdp(method, opts) {
      if (method === 'Page.getResourceTree')
        return {
          frameTree: {
            frame: { id: 'root' },
            resources: [{ url: image, mimeType: 'image/webp', contentSize: 4 }],
          },
        }
      if (method === 'Page.getResourceContent') {
        assert.equal(opts.url, image)
        return { base64Encoded: true, content: 'ZGF0YQ==' }
      }
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'root' } } }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 22 }
      assert.equal(method, 'Runtime.evaluate')
      assert.equal(opts.contextId, 22)
      assert.doesNotMatch(opts.expression, /secret|xhscdn/)
      rendered.push(opts.expression)
      return {
        result: {
          value: {
            jpeg: 'ZGF0YQ==',
            width: 344,
            height: 410,
            source_width: 150,
            source_height: 400,
          },
        },
      }
    },
  }
  const ctx = {
    task: { tabs: () => [{ label: 'p1', openedBy: 'agent' }], page: () => p },
    opts: { session, limit: 2 },
    state,
    dir,
    stats: {},
  }
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected download'))
  const sheet = await visual(ctx, ['1', '2'], 'covers')
  assert.equal(sheet.partial, true)
  assert.equal(sheet.errors[0].label, '2')
  assert.equal(sheet.items[0].label, '1')
  assert.equal(ctx.stats.browser_image_hits, 1)
  assert.equal(rendered.length, 1)
  assert.equal(statSync(sheet.path).mode & 0o777, 0o600)
  const repeat = await visual(ctx, ['1'], 'covers')
  assert.equal(repeat.path, sheet.path)
  assert.equal(ctx.stats.image_cache_hits, 1)
  state.assets[id].pictures = [{ url: image }, { url: image }]
  const gallery = await visual(
    { ...ctx, opts: { session, offset: 1, limit: 1 } },
    ['1', '2'],
    'gallery',
  )
  assert.equal(gallery.items[0].label, '1.2')
  assert.equal(gallery.next_offset, 2)
  assert.equal(gallery.total, null)
})

test('crop uses source pixels, enforces bounds and scales the long side', async () => {
  const { runInNewContext } = await import('node:vm')
  const { paint } = await import('../ego-xhs/scripts/visual.mjs')
  const draws = []
  let closed = 0
  const draw = (region) =>
    runInNewContext('(' + paint + ')(arg)', {
      Blob,
      atob,
      arg: { bytes: 'ZGF0YQ==', region, size: 512, last: true, slot: 0, count: 0 },
      createImageBitmap: async () => ({ width: 800, height: 600, close: () => closed++ }),
      document: {
        createElement: () => ({
          toDataURL: () => 'data:image/jpeg;base64,ZGF0YQ==',
          getContext: () => ({ fillRect() {}, drawImage: (img, ...args) => draws.push(args) }),
        }),
      },
    })
  const result = await draw([40, 20, 400, 200])
  assert.deepEqual([result.width, result.height], [512, 256])
  assert.deepEqual(draws, [[40, 20, 400, 200, 0, 0, 512, 256]])
  assert.match((await draw([700, 200, 150, 100])).error, /超出/)
  assert.equal(draws.length, 1)
  assert.equal(closed, 2)
})

test('body-only sessions keep text and ordered images offline without claiming full details', async () => {
  const s = setup()
  s.cache[id] = { skim: { id, desc: 'original', pictures: [{ url: image }] }, threads: {} }
  const summary = await execute(null, s, { mode: 'corpus', inputs: ['1'], opts: {} }, {})
  assert.equal(summary.records[0].text, 'original')
  assert.equal(summary.records[1].available, true)
  assert.equal(s.cache[id].note, undefined)
  assert.equal(s.cache[id].skim, undefined)
  const d = await execute(
    null,
    s,
    { mode: 'skim', inputs: ['1'], opts: { chars: 20 } },
    { cache_hits: 0 },
  )
  assert.equal(d.results[0].text, 'original')
  assert.equal(d.results[0].via, 'cache')
})
