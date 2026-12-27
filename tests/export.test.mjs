import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { remember } from '../ego-xhs/scripts/catalog.mjs'
import { home } from '../ego-xhs/scripts/shared.mjs'

const cli = fileURLToPath(new URL('../ego-xhs/scripts/xhs.mjs', import.meta.url))
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const a = 'a'.repeat(24),
  b = 'b'.repeat(24)
const url = 'https://fixture.xhscdn.com/private?sign=secret'
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

// Exercise the installed CLI protocol against an isolated session and a local browser stub.
function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'images-export-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const session = randomUUID(),
    cache = join(dir, '.cache', 'ego-xhs', session)
  mkdirSync(cache, { recursive: true })
  const state = { name: 'test', tabs: { search: 'p1' }, links: {}, aliases: {}, cache: {} }
  remember(
    state,
    {
      id: a,
      url: home + '/explore/' + a + '?xsec_token=sample%3D&other=secret#private',
      title: 'Title A',
      author: 'A',
      pictures: [{}, { url, fileId: 'same-file-key', width: 1, height: 1 }],
    },
    'query',
  )
  remember(
    state,
    {
      id: b,
      url: home + '/explore/' + b,
      title: 'B xsec_token=secret',
      author: 'B',
      pictures: [{ url: url + 'b' }],
    },
    'query',
  )
  state.cache[a] = { note: { id: a, author: 'Author A', title: 'Full title' }, threads: {} }
  writeFileSync(join(cache, 'state.json'), JSON.stringify(state))
  writeFileSync(
    join(dir, 'ego-browser'),
    `#!/usr/bin/env node
const fs=require('node:fs')
const p={
 evaluate:()=>['${home}/search_result','',false],
 cdp:async method=>method==='Page.getFrameTree'?{frameTree:{frame:{id:'1'}}}:
  method==='Page.createIsolatedWorld'?{executionContextId:1}:
  {result:{value:{jpeg:'c21hbGw=',source_width:40,source_height:20,width:20,height:10}}}
}
globalThis.useTaskSpace=async()=>({tabs:()=>[{label:'p1',openedBy:'agent'}],page:()=>p,finish:async()=>{}})
globalThis.fetch=async()=>new Response(Buffer.from('${png}','base64'),{headers:{'content-type':'image/png'}})
import('data:text/javascript,'+encodeURIComponent(fs.readFileSync(0,'utf8')))
`,
    { mode: 0o700 },
  )
  function run(offline, ...args) {
    const r = spawnSync(process.execPath, [cli, ...args, '--session', session], {
      cwd: dir,
      env: { ...process.env, HOME: dir, PATH: offline ? '' : dir + ':' + process.env.PATH },
      encoding: 'utf8',
    })
    assert.equal(r.stderr, '')
    const d = JSON.parse(r.stdout)
    assert.equal(r.status, d.error ? 1 : 0)
    return d
  }
  return { dir, cache, session, run: run.bind(null, false), local: run.bind(null, true) }
}

test('selected bytes and clean cross-note sources survive finish, with or without a warm cache', (t) => {
  const { dir, cache, session, run, local } = fixture(t)
  const cached = run('images', '1.2')
  assert.ok(cached.files[0].path.startsWith(cache))
  assert.equal(cached.manifest, undefined)
  const out = run('images', '2.1', '1.2', '2.1', '--output-dir', './guide/旅行 照片', '--compact')
  assert.equal(out.error, undefined)
  assert.equal(out.stats.image_downloads, 1)
  assert.equal(out.stats.image_cache_hits, 1)
  const target = join(dir, 'guide', '旅行 照片')
  assert.equal(out.manifest, join(target, 'manifest.json'))
  const entries = json(out.manifest).files
  assert.deepEqual(
    entries.map((r) => r.file),
    ['2.1.png', '1.2.png'],
  )
  assert.deepEqual(entries[1], {
    file: '1.2.png',
    ref: 1,
    image_index: 2,
    note_id: a,
    source_url:
      home +
      '/discovery/item/' +
      a +
      '?source=webshare&xhsshare=pc_web&xsec_token=sample=&xsec_source=pc_share',
    title: 'Full title',
    author: 'Author A',
  })
  assert.equal(entries[0].author, 'B')
  assert.equal(entries[0].source_url, home + '/discovery/item/' + b)
  for (const secret of [dir, session, 'secret', 'xhscdn', '?sign', 'fileId', 'query'])
    assert.ok(!JSON.stringify(entries).includes(secret))
  const second = local('images', '1.2', '--output-dir', join(dir, 'offline'))
  assert.equal(second.stats.local, true)
  assert.equal(second.stats.image_cache_hits, 1)
  assert.deepEqual(json(second.manifest).files, [entries[1]])
  assert.equal(run('finish').closed, true)
  assert.ok(!existsSync(cache))
  assert.deepEqual(json(out.manifest).files, entries)
  for (const f of [...out.files, ...second.files]) {
    assert.equal(readFileSync(f.path).toString('base64'), png)
    assert.equal(statSync(f.path).mode & 0o777, 0o600)
  }
})

test('resizing exports the rendered file and lists only successful selections', (t) => {
  const { run } = fixture(t)
  const d = run('images', '1.1', '2.1', '--size', '20', '--output-dir', 'out')
  assert.equal(d.partial, true)
  assert.equal(d.errors[0].label, '1.1')
  assert.equal(d.files[0].width, 20)
  assert.equal(readFileSync(d.files[0].path, 'utf8'), 'small')
  assert.deepEqual(
    json(d.manifest).files.map((f) => f.file),
    ['2.1.jpg'],
  )
})

test('conflicts leave existing files intact and roll back only new copies', (t) => {
  const { run, local, dir, cache } = fixture(t)
  const out = join(dir, 'out')
  mkdirSync(out)
  writeFileSync(join(out, '1.2.png'), 'mine')
  const d = run('images', '2.1', '1.2', '--output-dir', 'out')
  assert.match(d.error, /已存在/)
  assert.deepEqual(readdirSync(out), ['1.2.png'])
  assert.equal(readFileSync(join(out, '1.2.png'), 'utf8'), 'mine')
  const saved = local('images', '1.2', '--output-dir', 'new')
  assert.equal(saved.stats.local, true)
  const manifest = readFileSync(saved.manifest, 'utf8')
  assert.match(local('images', '2.1', '--output-dir', 'new').error, /manifest.json/)
  assert.equal(readFileSync(saved.manifest, 'utf8'), manifest)
  symlinkSync(cache, join(dir, 'alias'))
  assert.match(local('images', '1.2', '--output-dir', 'alias').error, /缓存之外/)
  assert.match(local('images', '1.2', '--output-dir', ' ').error, /空参数/)
  assert.match(local('gallery', '1', '--output-dir', 'out').error, /不支持/)
})

test('handoff permits a local copy but no browser calls or missing downloads', (t) => {
  const { cache, run, local, dir } = fixture(t)
  run('images', '1.2')
  const file = join(cache, 'state.json')
  const state = json(file)
  state.blocked = true
  writeFileSync(file, JSON.stringify(state))
  const d = local('images', '1.2', '--output-dir', 'saved')
  assert.equal(d.handoff, true)
  assert.equal(d.stats.local, true)
  assert.equal(json(d.manifest).files[0].note_id, a)
  assert.match(local('images', '2.1', '--output-dir', 'other').error, /用户确认/)
  assert.equal(existsSync(join(dir, 'other')), false)
  assert.deepEqual(json(file), state)
})
