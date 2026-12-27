import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { orderedPool } from '../ego-xhs/scripts/batch.mjs'
import { home, mergeRows, noteUrl, noteId } from '../ego-xhs/scripts/shared.mjs'
import {
  catalog,
  compact,
  remember,
  preview,
  addSources,
  passage,
  inputsFor,
} from '../ego-xhs/scripts/catalog.mjs'
import { execute } from '../ego-xhs/scripts/runner.mjs'
import { cacheEntry } from '../ego-xhs/scripts/read.mjs'
import { cleanSource } from '../ego-xhs/scripts/ask.mjs'
const id = 'a'.repeat(24),
  second = 'b'.repeat(24)
const url = home + '/explore/' + id
const bare = home + '/discovery/item/' + id
const citation =
  bare + '?source=webshare&xhsshare=pc_web&xsec_token=sample_-==&xsec_source=pc_share'
const signed =
  home + '/search_result/' + id + '?xsec_token=sample_-%3D%3D&xsec_source=&extra=private#part'
const input = { id, url, title: '标题' }
function setup() {
  const state = { links: {}, aliases: {}, cache: {}, tabs: {} }
  catalog(state)
  remember(state, input, 'q')
  return state
}
test('share URLs keep only the matching note token, including padding, across compact output', () => {
  assert.equal(noteUrl(id, signed), citation)
  assert.equal(noteUrl(id, citation), citation)
  assert.equal(noteId(citation), id)
  assert.equal(compact({ url: citation }).url, citation)
  assert.equal(compact({ url: signed }).url, citation)
  assert.equal(
    compact({ url: home + '/user/profile/' + id + '?key=secret' }).url,
    home + '/user/profile/' + id,
  )
  const escaped = noteUrl(id, url + '?xsec_token=a%2Bb%2Fc%3D')
  assert.equal(new URL(escaped).searchParams.get('xsec_token'), 'a+b/c=')
})
test('missing, ambiguous, foreign or mismatched parameters fall back to the same note by ID', () => {
  for (const link of [
    undefined,
    url,
    url + '?xsec_token=',
    url + '?xsec_token=%20',
    url + '?xsec_token=abc%26other%3Dprivate',
    url + '?xsec_token=a&xsec_token=b',
    signed.replace(id, second),
    signed.replace('www.', 'other.'),
    signed.replace('www.', 'user@www.'),
    'not a URL',
  ]) {
    assert.equal(noteUrl(id, link), bare)
    assert.equal(noteUrl(id, link, signed), citation)
  }
})
test('search merges prefer usable tokens and retain them for later references', async () => {
  const s = setup()
  const noToken = { ...input, url: url + '?xsec_token=' }
  const [merged] = mergeRows([noToken, { ...input, url: signed }])
  assert.equal(merged.url, signed)
  remember(s, merged, 'q')
  remember(s, noToken, 'q')
  assert.equal(s.links[id], signed)
  const list = (opts) => execute(null, s, { mode: 'list', inputs: ['1'], opts }, {})
  assert.equal((await list({})).results[0].url, citation)
  assert.ok(!('url' in (await list({ brief: true })).results[0]))
  remember(s, { ...input, url: url + '?xsec_token=fresh' }, 'q')
  assert.equal((await list({})).results[0].url, citation.replace('sample_-==', 'fresh'))
})
test('short references never change after cache eviction or merging aliases', () => {
  const s = setup()
  for (let i = 0; i < 65; i++) cacheEntry(s, String(i), { note: { id: String(i) } })
  assert.equal(Object.keys(s.cache).length, 60)
  assert.equal(remember(s, { id: second, url: home + '/explore/' + second }, 'q'), 2)
  remember(s, { id, url: url + '?xsec_token=token' }, 'another')
  assert.deepEqual(inputsFor(s, ['1', id, url, '2']), [id, second])
  assert.throws(() => inputsFor(s, ['3']))
  assert.throws(() => inputsFor(setup(), ['2']))
})
test('preserve each search ranking including filters without losing signed links', () => {
  const r1 = { query: 'a', rank: 2 },
    r2 = { query: 'b', rank: 1 },
    r3 = { query: 'b', rank: 3, filters: { sort: 'latest' } }
  const s = setup()
  const rows = [r1, r2, r3].map((r, i) => ({
    ...input,
    url: i ? url : url + '?xsec_token=x',
    ranks: [r],
    queries: [r.query],
  }))
  for (const row of rows) remember(s, row, row.queries[0])
  const [r] = mergeRows(rows)
  assert.deepEqual(r.ranks, [r1, r2, r3])
  assert.equal(r.url, rows[0].url)
  assert.deepEqual(s.collection[id].ranks, r.ranks)
  assert.deepEqual(s.refs, [id])
})
test('search pagination advances rank without reopening the browser and delta preserves history', async () => {
  const s = setup()
  const { resolveSearchFilters } = await import('../ego-xhs/scripts/filters.mjs')
  s.search = {
    key: JSON.stringify([false, 'a', resolveSearchFilters({})]),
    rows: [input, { id: second, url: home + '/explore/' + second }],
    sent: 0,
  }
  const run = (opts) =>
    execute(
      {},
      s,
      { mode: 'search', inputs: ['a'], opts: { brief: true, ranks: true, limit: 1, ...opts } },
      { cache_hits: 0 },
    )
  assert.equal((await run({})).results[0].ranks[0].rank, 1)
  assert.equal((await run({ more: true })).results[0].ranks[0].rank, 2)
  assert.deepEqual((await run({ new: true })).results, [])
  assert.equal(s.search.sent, 2)
})
test('source fragments survive other questions, remain distinct and label missing content', () => {
  const s = setup()
  assert.equal(preview(s, ['1'], { chars: 30 }).results[0].via, 'title')
  const quote = '甲'.repeat(400) + '乙'
  addSources(s, {
    query: 'q',
    sources: [
      { ...input, quote, type: 'comment' },
      { ...input, quote: '原文', type: 'note' },
    ],
  })
  addSources(s, {
    query: 'b',
    sources: [{ url: 'https://example.org', type: 'web', quote: '网页' }],
  })
  assert.equal(s.refs.length, 1)
  const result = preview(s, ['1', 's1', 's3'], { chars: 500 }).results
  assert.equal(result[1].text, quote)
  assert.equal(result[2].via, 'source')
  assert.equal(result[2].type, 'web')
  assert.deepEqual(result[0].sources, ['s1', 's2'])
  assert.equal(preview(s, ['1'], { focus: '原文', chars: 4 }).results[0].source, 's2')
  s.cache[id] = { note: { desc: '完整正文' } }
  assert.equal(preview(s, ['1'], { chars: 500 }).results[0].via, 'cache')
})
test('cached sources cite notes without changing private links or external websites', async () => {
  const s = setup()
  const web = 'https://example.org/a?query=1#part'
  const result = {
    query: 'q',
    sources: [
      cleanSource({ type: 'comment', link: 'xhsdiscover://item/' + id + '?xsecToken=sample_-==' }),
      cleanSource({ type: 'note', link: bare }),
      cleanSource({ type: 'web', link: signed }),
      cleanSource({ type: 'web', link: web }),
      cleanSource({ type: 'note', link: '' }),
    ],
  }
  addSources(s, result)
  s.asks = { [JSON.stringify(['q', true, 5])]: result }
  const run = (opts) =>
    execute(null, s, { mode: 'ask', inputs: ['q'], opts: { limit: 5, sources: true, ...opts } }, {})
  const full = await run()
  assert.deepEqual(
    full.sources.map((r) => r.url),
    [citation, citation, citation, web, undefined],
  )
  assert.deepEqual(
    preview(s, ['s3', 's4'], { chars: 10 }).results.map((r) => r.url),
    [citation, web],
  )
  assert.ok((await run({ brief: true })).sources.every((r) => !('url' in r)))
  assert.match(result.sources[0].url, /xsec_token=sample_-%3D%3D/)
  assert.equal(s.links[id], result.sources[0].url)
  assert.equal(s.sources[2].url, signed)
})
test('a focused excerpt is contiguous, respects code points and indicates misses', () => {
  const str = '甲😀乙甲😀丙丁'
  const r = passage(str, { chars: 4, focus: '丙' })
  assert.equal(r.text, '甲😀丙丁')
  assert.equal(r.length, 7)
  assert.equal(r.matched, true)
  assert.equal(r.truncated, true)
  assert.equal(passage(str, { chars: 2, focus: '戊' }).matched, false)
})
test('workers are bounded, return in input order and stop on a shared block', async () => {
  let peak = 0,
    running = 0
  const visited = []
  const result = await orderedPool([1, 2, 3, 4], 2, async (x) => {
    peak = Math.max(++running, peak)
    await new Promise((r) => setTimeout(r, x === 1 ? 20 : 1))
    running--
    return x
  })
  assert.equal(peak, 2)
  assert.deepEqual(result, [1, 2, 3, 4])
  await assert.rejects(
    orderedPool(result, 2, async (x, n, i, guard) => {
      visited.push(x)
      if (x === 2) throw Object.assign(Error('stop'), { blocked: true })
      await new Promise((r) => setImmediate(r))
      guard()
      visited.push('advanced')
    }),
    (e) => e.blocked,
  )
  assert.deepEqual(visited, [1, 2])
})
test('skim projects local passages once per ID and preserves the rendered detail', async () => {
  const s = setup()
  s.cache[id] = { note: { id, desc: '甲'.repeat(200) } }
  const req = { mode: 'skim', inputs: ['1', id, url], opts: { jobs: 2, chars: 10 } }
  const stats = { cache_hits: 0 }
  const r = await execute(null, s, req, stats)
  assert.equal(r.results.length, 1)
  assert.equal(r.results[0].via, 'cache')
  assert.equal(r.results[0].text.length, 10)
  assert.equal(stats.cache_hits, 1)
  assert.equal(s.cache[id].note.desc.length, 200)
  req.opts.new = true
  assert.deepEqual((await execute(null, s, req, stats)).results, [])
  req.opts.chars = 400
  assert.equal((await execute(null, s, req, stats)).results[0].text.length, 200)
})
test('preview runs with no browser or account even when command invoked from another directory', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'xhs-offline-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const session = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const base = join(dir, '.cache', 'ego-xhs', session)
  mkdirSync(base, { recursive: true })
  const file = join(base, 'state.json')
  const state = setup()
  state.links[id] = signed
  state.cache[id] = { skim: { desc: '全文' } }
  writeFileSync(file, JSON.stringify(state))
  const cli = fileURLToPath(new URL('../ego-xhs/scripts/xhs.mjs', import.meta.url))
  const run = (...args) =>
    JSON.parse(
      spawnSync(process.execPath, [cli, ...args, '--session', session], {
        cwd: dir,
        env: { HOME: dir, PATH: '' },
        encoding: 'utf8',
      }).stdout,
    )
  const res = run('preview', '1')
  assert.equal(res.stats.local, true)
  assert.equal(res.results[0].text, '全文')
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(state))
  assert.match(run('skim', '1', '--jobs', '4').error, /jobs/)
  assert.match(run('comments', '1', '--threads', '--with-replies').error, /评论/)
  assert.equal(run('list', '--brief').results[0].ref, 1)
  assert.equal(run('list').results[0].url, citation)
  assert.equal(run('list', '1', '--compact').results[0].url, citation)
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(state))
})

test('benchmark compares matching references and distinguishes truncation from missing data', async () => {
  const { compare } = await import('./compare.mjs')
  const session = 'same'
  const base = {
    session,
    results: [
      { ref: 1, desc: 'A B' },
      { ref: 2, desc: 'a' },
      { ref: 3, desc: 'third' },
    ],
  }
  const next = {
    session,
    results: [
      { ref: 2, text: 'a', truncated: true },
      { ref: 1, text: 'A\nB' },
    ],
  }
  const metrics = compare(base, next)
  assert.equal(metrics.truncated, 1)
  assert.equal(metrics.missing, 1)
  assert.equal(metrics.textMatches, 1)
  assert.throws(() => compare(base, { ...next, session: 'different' }))
})

test('a standalone link opens in a browser detail tab even when a search tab exists', async () => {
  const s = setup()
  s.links[id] = signed
  s.tabs.search = 'p1'
  let urlNow = 'about:blank'
  const p = new Proxy(
    {},
    {
      get() {
        assert.fail('unrelated search page touched')
      },
    },
  )
  const detail = {
    label: 'p2',
    goto: async (u) => {
      urlNow = u
    },
    url: () => urlNow,
    waitForFunction: () => true,
    evaluate: (fn) =>
      typeof fn === 'string'
        ? { title: 'title', desc: 'full', media: [], pageUrl: url }
        : [url, '', false],
  }
  const task = {
    tabs: () => [{ label: 'p1', openedBy: 'agent' }],
    page: () => p,
    newPage: () => detail,
  }
  const stats = { navigations: 0, navigation_ms: 0, cache_hits: 0 }
  const req = { mode: 'skim', inputs: ['1'], opts: { jobs: 1, chars: 20 } }
  const result = await execute(task, s, req, stats)
  assert.equal(result.results[0].via, 'page')
  assert.equal(result.results[0].text, 'full')
  assert.equal(urlNow, signed)
  assert.equal(result.results[0].pageUrl, citation)
  assert.equal(stats.navigations, 1)
  const extra = await execute({}, s, { ...req, mode: 'read', opts: { new: true } }, stats)
  assert.equal(extra.bodyOmitted, true)
  assert.equal(extra.pageUrl, citation)
  assert.equal(extra.desc, undefined)
  const repeated = await execute({}, s, { ...req, mode: 'read', opts: { new: true } }, stats)
  assert.deepEqual(repeated.results, [])
  assert.equal(s.cache[id].note.desc, 'full')
})
