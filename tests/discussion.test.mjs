import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { parseHTML } from 'linkedom'
import { execute, remember } from '../ego-xhs/scripts/runner.mjs'
import { corpus, sessionStats } from '../ego-xhs/scripts/records.mjs'
import { home } from '../ego-xhs/scripts/shared.mjs'
import { cacheEntry } from '../ego-xhs/scripts/read.mjs'

const id = 'a'.repeat(24),
  second = 'b'.repeat(24)
const url = (key) => home + '/explore/' + key
const sub = (key, text = key) =>
  '<div class="comment-item-sub" id="comment-' +
  key +
  '"><span class="name">B</span><span class="content">' +
  text +
  '</span></div>'
const block = (key, children = '', text = key) =>
  '<div class="parent-comment"><div class="comment-item" id="comment-' +
  key +
  '"><span class="name">A</span><span class="content">' +
  text +
  '</span></div>' +
  children +
  '</div>'
const end = '<div class="end-container"></div>'
const button = '<button class="show-more">展开 1 条回复</button>'
const many = (n, start = 1) => Array.from({ length: n }, (_, i) => block('p' + (i + start))).join('')

function fixture() {
  const state = { links: {}, cache: {}, aliases: {}, tabs: { detail: 'p1' } }
  for (const key of [id, second]) {
    remember(state, { id: key, url: url(key) }, 'q')
    state.cache[key] = { note: { id: key, title: 'T', pageUrl: url(key) }, threads: {} }
  }
  const { document } = parseHTML(
    '<html><body><div id="noteContainer"><div class="interact-container"><span class="count">0</span></div><div class="comments-container"></div></div></body></html>',
  )
  const root = document.querySelector('.comments-container')
  let current = url(id),
    navigations = 0
  const metrics = { cache_hits: 0, tab_hits: 0, navigations: 0, navigation_ms: 0 }
  function evaluate(fn, arg) {
    if (typeof fn === 'string') return { title: 'T', desc: 'D', media: [], pageUrl: current }
    return structuredClone(
      vm.runInNewContext('(' + fn + ')(arg)', { document, location: new URL(current), arg }),
    )
  }
  const page = {
    label: 'p1',
    url: () => current,
    goto: (u) => {
      navigations++
      current = u
    },
    evaluate,
    waitForFunction: (fn, arg) => {
      if (!evaluate(fn, arg)) throw Error('timeout')
    },
  }
  const task = { tabs: () => [{ label: 'p1', openedBy: 'agent' }], page: () => page }
  return {
    state,
    root,
    metrics,
    navigations: () => navigations,
    set(markup, total = 100) {
      root.innerHTML = '<span class="total">共 ' + total + ' 条评论</span>' + markup
      for (const node of root.querySelectorAll('*')) {
        node.getBoundingClientRect = () => ({ width: 30, height: 10 })
        node.scrollIntoView = () => {}
      }
    },
    run(opts = {}, inputs = ['1'], browser = task) {
      return execute(
        browser,
        state,
        { mode: 'comments', inputs, opts: { limit: 2, session: 'test', ...opts } },
        metrics,
      )
    },
  }
}

test('page by root ID despite reordering, duplicate DOM rows and changing page size', async () => {
  const f = fixture()
  f.set(many(5) + end, 5)
  const first = await f.run({ brief: true })
  assert.equal(first.hasMore, true)
  assert.deepEqual(
    first.results.map((c) => c.thread),
    ['t1.1', 't1.2'],
  )
  f.set(block('p2') + block('p2') + block('added') + block('p3') + block('p1') + block('p4') + end, 5)
  const next = await f.run({ more: true, limit: 1 })
  assert.equal(next.pageUrl, home + '/discovery/item/' + id)
  assert.deepEqual(
    next.results.map((c) => c.id),
    ['added'],
  )
  const last = await f.run({ more: true, limit: 3, brief: true })
  assert.deepEqual(
    last.results.map((c) => [c.thread, c.text]),
    [
      ['t1.4', 'p3'],
      ['t1.5', 'p4'],
    ],
  )
  assert.equal(last.hasMore, false)
  assert.equal(last.partial, true)
  assert.equal(last.missing, 3)
  const done = await f.run({ more: true }, ['1'], null)
  assert.equal(done.stopReason, 'end')
  assert.equal(done.pageUrl, next.pageUrl)
  assert.equal(f.navigations(), 0)
  const rows = corpus(f.state, []).records.filter((x) => x.source_type === 'comment')
  assert.equal(rows.length, 5)
  assert.equal(rows.find((r) => r.text === 'added').thread, 't1.3')
  assert.equal(sessionStats(f.state).returned.comments, 5)
})

test('return only roots on request, then deliver rendered replies with parent context from the same snapshot', async () => {
  const f = fixture()
  const message = 'Z'.repeat(170) + '😀'
  f.set(block('p1', sub('r1', message) + button) + block('p2') + end, 4)
  let clicks = 0
  const b = f.root.querySelector('button')
  b.onclick = () => {
    clicks++
    b.insertAdjacentHTML('beforebegin', sub('r2', 'new'))
    b.remove()
  }
  const first = await f.run({ threads: true, brief: true })
  assert.equal(first.results[0].visibleReplies, 1)
  assert.equal(first.results[0].replies, undefined)
  assert.equal(first.results[0].canExpand, true)
  const paired = await f.run({ brief: true, new: true }, ['1'], null)
  assert.equal(paired.returned, 1)
  assert.equal(paired.results[0].context, true)
  assert.equal(paired.results[0].thread, 't1.1')
  assert.equal(paired.results[0].text, 'p1')
  assert.equal(paired.results[0].replies[0].text, message)
  assert.equal(clicks, 0)
  assert.equal((await f.run({ brief: true, new: true }, ['1'], null)).returned, 0)
  const focused = await f.run({ 'expand-thread': 't1.1', new: true, brief: true })
  assert.equal(clicks, 1)
  assert.equal(focused.returned, 1)
  assert.equal(focused.results[0].text, 'p1')
  assert.deepEqual(focused.results[0].replies, [{ text: 'new' }])
  assert.equal(sessionStats(f.state).available.comments, 4)
  const ordinary = await f.run({}, ['1'], null)
  assert.equal(ordinary.results[0].id, 'p1')
  assert.equal(ordinary.results[0].visibleReplies, undefined)
})

test('a selected thread beyond the first 30 can be relocated after loading another note', async () => {
  const f = fixture()
  f.set(many(30) + block('p31', button) + end, 32)
  await f.run({ threads: true, limit: 30 })
  const later = await f.run({ more: true, brief: true })
  assert.equal(later.results[0].thread, 't1.31')
  await f.run({ limit: 1 }, ['2'])
  await assert.rejects(f.run({ 'expand-thread': 't1.31' }, ['2']), /楼层编号/)
  f.set(many(10), 32)
  let clicked = 0,
    scrolls = 0
  f.root.querySelectorAll('.parent-comment')[9].scrollIntoView = () => {
    scrolls++
    f.set(many(30) + block('p31', button) + end, 32)
    const b = f.root.querySelector('button')
    b.onclick = () => {
      clicked++
      b.insertAdjacentHTML('beforebegin', sub('r31'))
      b.remove()
    }
  }
  const r = await f.run({ 'expand-thread': 't1.31', new: true, limit: 2 })
  assert.equal(r.threadFound, true)
  assert.equal(scrolls, 1)
  assert.equal(clicked, 1)
  assert.equal(r.results[0].parent_id, 'p31')
  assert.equal(r.returned, 1)
})

test('an exhausted note does not block a second note or force it to reopen', async () => {
  const f = fixture()
  f.set(block('p1') + end, 1)
  await f.run()
  f.set(many(4) + end, 4)
  await f.run({}, ['2'])
  const before = f.navigations()
  const results = (await f.run({ more: true, brief: true }, ['1', '2'])).results
  assert.equal(results[0].stopReason, 'end')
  assert.equal(results[1].results[0].thread, 't2.3')
  assert.equal(results[1].topLevel, 2)
  assert.equal(f.navigations(), before)
  const unchanged = JSON.stringify(f.state)
  const hits = await f.run({ match: 'p3', brief: true }, [], null)
  assert.equal(hits.results.length, 1)
  assert.equal(hits.results[0].results[0].thread, 't2.3')
  assert.equal(JSON.stringify(f.state), unchanged)
})

test('refresh reopens an exhausted cursor while old references and incremental state remain valid', async () => {
  const f = fixture()
  f.set(many(2) + end, 2)
  await f.run()
  f.set(block('new') + many(3) + end, 4)
  const after = await f.run({ refresh: true, brief: true, new: true })
  assert.deepEqual(
    after.results.map((x) => x.thread),
    ['t1.3'],
  )
  const next = await f.run({ more: true, brief: true })
  assert.deepEqual(
    next.results.map((x) => x.thread),
    ['t1.4'],
  )
  const all = corpus(f.state, ['1']).records.filter((x) => x.source_type === 'comment')
  assert.equal(all.length, 4)
  assert.equal(all.find((x) => x.text === 'p2').thread, 't1.2')
})

test('a stalled scroll remains partial, can be resumed, and skips unidentified roots', async () => {
  const f = fixture()
  await assert.rejects(f.run({ more: true }), /第一批/)
  f.set(many(2))
  await f.run()
  const stall = await f.run({ more: true })
  assert.equal(stall.stopReason, 'scroll_stalled')
  assert.equal(stall.partial, true)
  assert.notEqual(stall.hasMore, false)
  f.set(many(2) + block('') + block('p3') + end)
  const next = await f.run({ more: true })
  assert.equal(next.unidentified, 1)
  assert.equal(next.results.length, 1)
  assert.equal(next.results[0].id, 'p3')
  assert.equal(next.partial, true)
})

test('reply links survive grouping without a semantic filter or an author-name dependency', async () => {
  const f = fixture()
  f.set(block('p1', sub('r1') + sub('r2')) + end, 3)
  f.root
    .querySelector('.comment-item-sub')
    .insertAdjacentHTML('beforeend', '<span class="author-tag">作者</span>')
  const d = await f.run({ threads: true })
  assert.equal(d.cachedReplies, 2)
  const discussion = Object.values(f.state.cache[id].threads)[0]
  discussion.visible[1].reply_to_id = 'r1'
  const result = await f.run({ brief: true }, ['1'], null)
  assert.equal(result.partial, false)
  const replies = result.results[0].replies
  assert.equal(replies[0].is_author, true)
  assert.equal(replies[1].to, 1)
  assert.equal(result.loaded, 3)
  assert.equal(d.results[0].author, 'A')
  assert.equal(d.results[0].id, 'p1')
})

test('a restriction while fetching another page prevents further work', async () => {
  const f = fixture()
  f.set(many(2))
  await f.run()
  f.root.lastElementChild.scrollIntoView = () =>
    f.root.insertAdjacentHTML('afterend', '<div role="alert">访问频次异常</div>')
  await assert.rejects(f.run({ more: true }), (e) => e.blocked)
  assert.equal(f.state.commentPages[id].ids.length, 2)
})

test('page state and original text survive eviction without giving the next note the same thread', async () => {
  const f = fixture()
  f.set(many(4) + end, 4)
  await f.run({ brief: true })
  for (let i = 0; i < 61; i++) cacheEntry(f.state, 'extra' + i, { threads: {} })
  const next = await f.run({ more: true, brief: true })
  assert.equal(next.results[0].thread, 't1.3')
  assert.equal(sessionStats(f.state).available.comments, 4)
  const r = await f.run({ match: 'p1', brief: true }, ['1'], null)
  assert.equal(r.results[0].thread, 't1.1')
})

test('invalid combinations are rejected before a browser session is entered', () => {
  const cli = fileURLToPath(new URL('../ego-xhs/scripts/xhs.mjs', import.meta.url))
  for (const args of [
    ['comments', '1', '--more'],
    ['comments', '1', '--brief'],
    ['comments', '1', '--more', '--refresh', '--session', randomUUID()],
    ['comments', '1', '--more', '--match', 'x', '--session', randomUUID()],
    ['comments', '1', '--more', '--expand-thread', 't1.2', '--session', randomUUID()],
  ]) {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' })
    assert.notEqual(r.status, 0)
    assert.doesNotMatch(r.stdout, /任务不存在/)
  }
})

test('a moving DOM window preserves early text and replies without spending the page twice', async () => {
  const f = fixture()
  f.set(block('p1', sub('child')) + block('p2'), 6)
  f.root.lastElementChild.scrollIntoView = () => f.set(block('p3') + block('p4') + end, 6)
  const page = await f.run({ brief: true, limit: 3 })
  assert.deepEqual(
    page.results.map((t) => t.text),
    ['p1', 'p2', 'p3'],
  )
  assert.equal(page.results[0].replies[0].text, 'child')
  assert.equal(page.hasMore, true)
  const next = await f.run({ more: true, brief: true })
  assert.deepEqual(
    next.results.map((t) => t.text),
    ['p4'],
  )
  assert.equal(next.hasMore, false)
})

test('a root overview that reaches the end does not claim hidden replies are complete', async () => {
  const f = fixture()
  f.set(block('p1', sub('child') + button) + end, 2)
  const page = await f.run({ brief: true })
  assert.equal(page.results[0].canExpand, true)
  assert.equal(page.hasMore, false)
  assert.equal(page.partial, true)
  assert.equal(page.expansions, 0)
})

test('an unconfirmed zero placeholder does not close the cursor', async () => {
  const f = fixture()
  f.root.innerHTML = ''
  const page = await f.run({ brief: true })
  assert.equal(page.partial, true)
  assert.equal(page.stopReason, 'unconfirmed')
  assert.equal(page.hasMore, undefined)
  f.set(block('p1') + end, 1)
  assert.equal((await f.run({ more: true })).topLevel, 1)
})
