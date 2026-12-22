import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHTML } from 'linkedom'
import vm from 'node:vm'
import { access, check, mergeRows, noteId, target, home } from '../ego-xhs/scripts/shared.mjs'
import { comments, commentSnapshot, summarize } from '../ego-xhs/scripts/comments.mjs'
import { panelCards, cleanSource } from '../ego-xhs/scripts/ask.mjs'
import {
  resolveSearchFilters,
  buildSuggestExtractJs,
  buildApplySearchFiltersJs,
} from '../ego-xhs/scripts/filters.mjs'
import { NOTE_EXTRACT_JS, buildSearchExtractJs } from '../ego-xhs/scripts/extract.mjs'
import { execute, remember } from '../ego-xhs/scripts/runner.mjs'
const id = 'a'.repeat(24),
  url = home + '/explore/' + id
function fixture(html, path = url) {
  const { document } = parseHTML('<html><body>' + html + '</body></html>')
  const location = new URL(path)
  for (const node of document.querySelectorAll('*'))
    node.getBoundingClientRect = () => ({ width: 40, height: 20 })
  const getComputedStyle = () => ({ opacity: '1', visibility: 'visible', display: 'block' })
  document.defaultView.getComputedStyle = getComputedStyle
  const globals = {
    URL,
    URLSearchParams,
    document,
    location,
    getComputedStyle,
    window: { location, getComputedStyle },
  }
  const evaluate = (fn, arg) =>
    vm.runInNewContext(typeof fn === 'string' ? fn : '(' + fn.toString() + ')(arg)', { ...globals, arg })
  return {
    document,
    evaluate,
    waitForFunction(fn, arg) {
      if (!evaluate(fn, arg)) throw Error('timeout')
    },
  }
}
test('share text, short URLs and domain restrictions', () => {
  assert.equal(target('分享 ' + url + '?xsec_token=a== 复制'), url + '?xsec_token=a==')
  assert.equal(target('分享 http://xhslink.com/o/AbC。'), 'https://xhslink.com/o/AbC')
  for (const invalid of [
    url.replace('www.', 'evil.'),
    url.replace('www.', 'user@www.'),
    'https://xhslink.com.example/foo',
    home + '/publish',
  ])
    assert.throws(() => target(invalid))
  assert.equal(noteId(home + '/search_result/' + id), id)
})
test('search results preserve signed URL and merge related queries', () => {
  const f = fixture(
    '<section class="note-item"><a class="cover mask" href="/search_result/' +
      id +
      '?xsec_token=abc"></a><div class="title">sample</div><span class="like-wrapper"><span class="count">9</span></span></section>',
  )
  const [r] = f.evaluate(buildSearchExtractJs('www.xiaohongshu.com'))
  assert.equal(r.likes, '9')
  const rows = mergeRows([
    { ...r, queries: ['q'] },
    { url, queries: ['q2'] },
    { url: 'https://example.com/explore/' + id },
  ])
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].queries, ['q', 'q2'])
  assert.equal(rows[0].url, r.url)
})
test('related words and filters remain bound to the keyword', () => {
  const f = fixture(
    '<div class="tab-scroll-container"><div class="content-container"><div class="tab active">综合</div><div class="tab">安装</div></div></div>',
    home + '/search_result_ai?keyword=sample',
  )
  assert.equal(f.evaluate(buildSuggestExtractJs('sample'))[0].suggestion, '安装')
  assert.throws(() => resolveSearchFilters({ sort: 'not-real' }))
  const filters = resolveSearchFilters({ sort: 'latest', 'note-type': 'image', 'publish-time': 'week' })
  assert.equal(filters[2].option[0], '一周内')
  new vm.Script(buildApplySearchFiltersJs(filters, 'www.xiaohongshu.com', 'sample'))
})
test('detail ignores recommended cards and reads video duration', () => {
  const f = fixture(
    '<div class="title">other</div><div id="noteContainer"><div id="detail-desc">content</div><video></video><div class="xgplayer-time"><span>02:05</span></div></div>',
  )
  const d = f.evaluate(NOTE_EXTRACT_JS)
  assert.equal(d.desc, 'content')
  assert.equal(d.title, '')
  assert.equal(d.duration, 125)
})
const thread =
  '<div id="noteContainer"><div class="comments-container"><div class="total">共 3 条评论</div><div class="parent-comment"><div class="comment-item" id="comment-parent"><span class="name">Alice</span><span class="content">Q</span></div><button class="show-more">展开 1 条回复</button></div><div class="end-container">- THE END -</div></div></div>'
test('re-expand the same control, preserve image-only and emoji-only replies and parents', async () => {
  const f = fixture(thread)
  const button = f.document.querySelector('button')
  let n = 0
  button.onclick = () => {
    n++
    button.insertAdjacentHTML(
      'beforebegin',
      '<div class="comment-item-sub" id="comment-' +
        n +
        '">' +
        (n === 1
          ? '<span class="content"><img alt="笑"></span>'
          : '<div class="comment-pic"><img src="test.jpg"></div>') +
        '</div>',
    )
    if (n === 2) button.remove()
  }
  const d = await comments(f, { limit: 2, 'with-replies': true })
  assert.equal(d.loaded, 3)
  assert.equal(d.expansions, 2)
  assert.equal(d.partial, false)
  assert.equal(d.results[1].reply_to, 'Alice')
  assert.equal(d.results[2].parent_id, 'parent')
  assert.equal(d.results[2].text, '[图片]')
})
test('stalled threads report the gap without repeat clicking', async () => {
  const d = await comments(fixture(thread), { limit: 2, 'with-replies': true })
  assert.equal(d.expansions, 1)
  assert.equal(d.stopReason, 'replies_stalled')
  assert.equal(d.missing, 2)
})
test('unknown total and empty skeletons cannot be reported as complete', () => {
  const s = fixture(thread).evaluate(commentSnapshot, { limit: 5, replies: false })
  assert.equal(summarize({ ...s, header: '' }, 'unknown', 0).partial, true)
  assert.equal(summarize({ ...s, header: '共 1 条评论', skippedEmpty: 1 }, 'gap', 0).partial, true)
})
test('login, verification and rate limits stop browsing', async () => {
  for (const phrase of ['请求太频繁', '安全验证', '扫码登录'])
    await assert.rejects(check(fixture('<div>' + phrase + '</div>')), (e) => e.blocked)
  assert.ok(access(home + '/captcha', '', false))
  await check(fixture('<div id="noteContainer">有人说请求太频繁</div>'))
})
test('citation types and deduplicated note catalog', () => {
  const f = fixture(
    '<div class="xhs-sq-source-panel"><div class="xhs-sq-source-card"><div class="xhs-sq-source-card__title">A</div></div></div>',
  )
  assert.equal(f.evaluate(panelCards)[0].title, 'A')
  const comment = cleanSource({
    type: 'comment',
    link: 'xhsdiscover://item/' + id + '?xsec_token=123',
    author: 'reply',
  })
  const state = { collection: {}, links: {} }
  remember(state, comment, '点点/comment')
  remember(state, { id, url, author: 'author' }, '搜索')
  assert.equal(state.collection[id].author, 'author')
  assert.equal(Object.keys(state.collection).length, 1)
  assert.match(state.links[id], /xsec_token=123/)
  assert.equal(
    cleanSource({ type: 'web', link: 'xhsdiscover://extweb?url=https%3A%2F%2Fexample.com' }).url,
    'https://example.com/',
  )
  assert.ok(!cleanSource({ type: 'web', link: 'javascript:alert(1)' }).url)
})
test('cached notes do not access another session or navigate', async () => {
  const state = {
    links: { [id]: url },
    aliases: {},
    cache: { [id]: { note: { id, title: 'sample' }, threads: {} } },
  }
  const req = { mode: 'read', opts: { limit: 5 }, inputs: [id] }
  const stats = { cache_hits: 0 }
  assert.equal((await execute({}, state, req, stats)).title, 'sample')
  assert.equal(stats.cache_hits, 1)
  await assert.rejects(execute({}, { links: {}, aliases: {}, cache: {} }, req, stats))
})
test('zero placeholder without loaded comments is unconfirmed', async () => {
  const p = fixture(
    '<div id="noteContainer"><div class="interact-container"><div class="chat-wrapper"><span class="count">评论</span></div></div></div>',
  )
  const result = await comments(p, { limit: 10 })
  assert.equal(result.partial, true)
  assert.equal(result.stopReason, 'unconfirmed')
})

test('thread overview never clicks, then only the requested root can expand', async () => {
  const f = fixture(thread)
  const block = f.document.querySelector('.parent-comment')
  const clone = block.cloneNode(true)
  clone.querySelector('.comment-item').id = 'comment-other'
  block.parentNode.appendChild(clone)
  clone.querySelector('button').getBoundingClientRect = () => ({ width: 30 })
  let wrong = 0
  block.querySelector('button').onclick = () => wrong++
  const more = clone.querySelector('button')
  more.onclick = () => {
    more.insertAdjacentHTML(
      'beforebegin',
      '<div class="comment-item-sub" id="comment-child"><span class="author-tag">作者</span><span class="content">reply text</span></div>',
    )
    more.remove()
  }
  const overview = await comments(f, { threads: true, limit: 10 })
  assert.equal(overview.results[1].remainingReplies, 1)
  assert.equal(overview.results[1].canExpand, true)
  assert.equal(overview.expansions, 0)
  const picked = await comments(f, { 'expand-thread': 'other', limit: 10 })
  assert.equal(picked.expansions, 1)
  assert.equal(picked.results[1].parent_id, 'other')
  assert.equal(picked.results[1].is_author, true)
  assert.equal(picked.partial, true)
  assert.equal(wrong, 0)
  const missing = await comments(f, { 'expand-thread': 'gone', limit: 10 })
  assert.equal(missing.stopReason, 'thread_not_found')
  assert.equal(missing.results.length, 0)
  assert.equal(wrong, 0)
  const s = {
    collection: {},
    links: {},
    aliases: {},
    cache: {
      [id]: {
        note: { id },
        threads: {
          '[10,false,true,""]': overview,
          '[10,false,false,"other"]': picked,
        },
      },
    },
  }
  remember(s, { id, url }, 'q')
  const run = (opts) =>
    execute({}, s, { mode: 'comments', inputs: ['1'], opts: { limit: 10, ...opts } }, { cache_hits: 0 })
  await run({ threads: true })
  const incremental = await run({ 'expand-thread': 'other', new: true })
  assert.deepEqual(
    Array.from(incremental.results, (x) => x.id),
    ['child'],
  )
  assert.equal(incremental.loaded, 2)
  assert.equal(incremental.returned, 1)
  assert.equal((await run({ 'expand-thread': 'other', new: true })).returned, 0)
  assert.deepEqual(
    (await run({ match: 'reply' })).results.map((x) => x.id),
    ['other', 'child'],
  )
})

test('source panel preserves available text beyond presentation length', () => {
  const text = '文'.repeat(730)
  const f = fixture(
    '<div class="xhs-sq-source-panel"><div class="xhs-sq-source-card"><div class="xhs-sq-source-card__content">' +
      text +
      '</div></div></div>',
  )
  assert.equal(f.evaluate(panelCards)[0].quote, text)
})

test('filter can open with only an SVG trigger and verifies the selected option', async () => {
  const f = fixture(
    '<div class="filter ai-chat-filter"><svg class="filter-icon"></svg><div class="filter-panel" hidden><div class="filters"><span>排序依据</span><div class="tag-container"><div class="tags active">最新</div></div></div></div></div>',
  )
  const svg = f.document.querySelector('svg')
  svg.click = undefined
  let clicks = 0
  svg.parentNode.addEventListener('click', () => {
    f.document.querySelector('.filter-panel').removeAttribute('hidden')
    clicks++
  })
  const location = new URL(home + '/search_result?keyword=test')
  const js = buildApplySearchFiltersJs(
    resolveSearchFilters({ sort: 'latest' }).slice(0, 1),
    location.host,
    'test',
  )
  const result = await vm.runInNewContext(js, {
    document: f.document,
    window: { location },
    URL,
    URLSearchParams,
    getComputedStyle: () => ({ opacity: '1', visibility: 'visible', display: 'block' }),
    MouseEvent: f.document.defaultView.Event,
    setTimeout: (fn) => fn(),
  })
  assert.equal(result.status, 'ok')
  assert.equal(clicks, 1)
})

test('overview collects only rendered replies and joins exact timestamps by ID', async () => {
  const f = fixture('<div id="app"></div>' + thread)
  f.document
    .querySelector('.show-more')
    .insertAdjacentHTML(
      'beforebegin',
      '<div class="comment-item-sub" id="comment-child"><span class="content">body</span></div>',
    )
  const time = 1700000000000
  const list = [
    {
      id: 'parent',
      createTime: time,
      subComments: [
        { id: 'unrendered', createTime: time },
        {
          id: 'child',
          createTime: time + 2000,
          targetComment: { id: 'parent' },
          userInfo: { userId: id },
        },
      ],
    },
  ]
  const live = { noteDetailMap: { [id]: { note: { noteId: id }, comments: { list } } } }
  f.document.querySelector('#app').__vue_app__ = {
    config: { globalProperties: { $pinia: { _s: new Map([['note', live]]) } } },
  }
  const result = await comments(f, { threads: true, limit: 10 })
  assert.equal(result.results.length, 1)
  assert.equal(result.expansions, 0)
  assert.equal(result.visible.length, 1)
  assert.equal(result.visible[0].commented_at, new Date(time + 2000).toISOString())
  assert.equal(result.visible[0].reply_to_id, 'parent')
  assert.equal(result.visible[0].author_id, id)
})
