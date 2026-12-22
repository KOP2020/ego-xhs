import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { htmlNote } from '../ego-xhs/scripts/skim.mjs'
import { orderedPool } from '../ego-xhs/scripts/batch.mjs'
import { home, mergeRows } from '../ego-xhs/scripts/shared.mjs'
import {
  catalog,
  remember,
  preview,
  addSources,
  passage,
  inputsFor,
} from '../ego-xhs/scripts/catalog.mjs'
import { execute } from '../ego-xhs/scripts/runner.mjs'
import { cacheEntry } from '../ego-xhs/scripts/read.mjs'
const id = 'a'.repeat(24),
  second = 'b'.repeat(24)
const url = home + '/explore/' + id
const input = { id, url, title: '标题' }
function setup() {
  const state = { links: {}, aliases: {}, cache: {}, tabs: {} }
  catalog(state)
  remember(state, input, 'q')
  return state
}
function response(text, overrides = {}) {
  const note = { noteId: id, title: '标题', desc: text, type: 'normal', imageList: [{}] }
  const body =
    '<div id="noteContainer"><div id="detail-desc">文</div></div><script>window.__INITIAL_STATE__={"a":undefined,"b":new Set([]),"c":new Map([]),"note":{"noteDetailMap":{"' +
    id +
    '":{"note":' +
    JSON.stringify(note) +
    '}}}}</script>'
  return { url, status: 200, body, ok: true, ...overrides }
}
test('HTML projection handles framework literals but never evaluates scripts', () => {
  const text = 'undefined "a" new Map([])\\n😀'
  const res = response(text)
  assert.equal(htmlNote(res, id).desc, text)
  assert.equal(htmlNote(res, second), undefined)
  assert.equal(htmlNote({ ...res, url: home + '/explore/' + second }, id), undefined)
  assert.equal(htmlNote(response(''), id), undefined)
  assert.equal(htmlNote({ ...res, body: res.body.replace('detail-desc', 'missing') }, id), undefined)
  assert.equal(
    htmlNote({ ...res, body: res.body.replace('undefined', '(globalThis.evaluated=1)') }, id),
    undefined,
  )
  assert.equal(globalThis.evaluated, undefined)
  assert.ok(!JSON.stringify(htmlNote(res, id)).includes('noteDetailMap'))
})
test('access restrictions take priority over HTML and fallback', () => {
  for (const r of [
    response('a', { status: 429 }),
    response('a', { url: home + '/login' }),
    response('a', { body: '请完成验证' }),
    response('a', { body: '<div class="login-modal"></div>' }),
  ]) {
    assert.throws(
      () => htmlNote(r, id),
      (e) => e.blocked,
    )
  }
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
  addSources(s, { query: 'b', sources: [{ url: 'https://example.org', type: 'web', quote: '网页' }] })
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
test('skim uses a search tab only once and never treats HTML as cached full detail', async () => {
  const s = setup()
  s.tabs.search = 'p1'
  let requests = 0
  const p = {
    url: () => home + '/search_result',
    evaluate: () => [url, '', false],
    fetch: () => {
      requests++
      return response('甲'.repeat(200))
    },
  }
  const task = { tabs: () => [{ label: 'p1', openedBy: 'agent' }], page: () => p }
  const req = { mode: 'skim', inputs: ['1', id, url], opts: { jobs: 2, chars: 10 } }
  const r = await execute(task, s, req, { cache_hits: 0 })
  assert.equal(r.results[0].via, 'html')
  assert.equal(r.results[0].text.length, 10)
  assert.equal(requests, 1)
  assert.equal(s.cache[id].skim.desc.length, 200)
  assert.ok(!s.cache[id].note)
  req.opts.new = true
  assert.deepEqual((await execute({}, s, req, { cache_hits: 0 })).results, [])
  req.opts.chars = 400
  assert.equal((await execute({}, s, req, { cache_hits: 0 })).results[0].text.length, 200)
  assert.equal(requests, 1)
})
test('preview runs with no browser or account even when command invoked from another directory', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'xhs-offline-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const session = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const base = join(dir, '.cache', 'ego-xhs', session)
  mkdirSync(base, { recursive: true })
  const file = join(base, 'state.json')
  const state = setup()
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

test('a blocked response never falls back to a rendered page or dispatches the rest of the queue', async () => {
  const s = setup()
  for (const c of ['b', 'c', 'd']) {
    const id = c.repeat(24)
    remember(s, { id, url: home + '/explore/' + id }, 'query')
  }
  s.tabs.search = 'p1'
  let calls = 0
  const p = {
    url: () => home + '/search_result',
    evaluate: () => [url, '', false],
    fetch: async (url) => {
      calls++
      if (calls === 1) return response('x', { status: 429 })
      await new Promise((r) => setImmediate(r))
      return response('x', { body: '<html></html>', url })
    },
  }
  const task = {
    tabs: () => [{ label: 'p1', openedBy: 'agent' }],
    page: () => p,
    newPage: () => assert.fail('no fallback'),
  }
  const req = { mode: 'skim', inputs: ['1', '2', '3', '4'], opts: { jobs: 2, chars: 20 } }
  await assert.rejects(execute(task, s, req, {}), (e) => e.blocked)
  assert.equal(calls, 2)
})

test('auto mode renders an unverified page and keeps complete metadata separate from delivered body', async () => {
  const s = setup()
  s.tabs.search = 'p1'
  let urlNow = 'about:blank'
  const p = {
    url: () => home + '/search_result',
    evaluate: () => [url, '', false],
    fetch: () => response('x', { body: '<html></html>' }),
  }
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
  const task = { tabs: () => [{ label: 'p1', openedBy: 'agent' }], page: () => p, newPage: () => detail }
  const stats = { navigations: 0, navigation_ms: 0, cache_hits: 0 }
  const req = { mode: 'skim', inputs: ['1'], opts: { jobs: 1, chars: 20 } }
  const result = await execute(task, s, req, stats)
  assert.equal(result.results[0].via, 'page')
  assert.equal(result.results[0].text, 'full')
  assert.equal(stats.html_misses, 1)
  assert.equal(stats.navigations, 1)
  const extra = await execute({}, s, { ...req, mode: 'read', opts: { new: true } }, stats)
  assert.equal(extra.bodyOmitted, true)
  assert.equal(extra.pageUrl, url)
  assert.equal(extra.desc, undefined)
  const repeated = await execute({}, s, { ...req, mode: 'read', opts: { new: true } }, stats)
  assert.deepEqual(repeated.results, [])
  assert.equal(s.cache[id].note.desc, 'full')
})
