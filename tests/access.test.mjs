import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { home, access } from '../ego-xhs/scripts/shared.mjs'
import { remember } from '../ego-xhs/scripts/catalog.mjs'

const script = fileURLToPath(new URL('../ego-xhs/scripts/xhs.mjs', import.meta.url))
const restricted =
  home + '/website-login/error?error_code=300013&error_msg=private&xsec_token=secret'
const first = '1'.padStart(24, '0')
const url = home + '/search_result/' + first

test('access reports sanitized evidence and distinguishes restrictions from verification', () => {
  for (const [status, kind] of [
    [401, 'login_required'],
    [403, 'forbidden'],
    [429, 'rate_limited'],
  ]) {
    assert.equal(access(url, '', false, status).kind, kind)
  }
  assert.equal(access(url, '人机验证').kind, 'verification_required')
  assert.equal(access(url, '扫码登录').kind, 'login_required')
  assert.equal(access(url, '检测到异常访问').kind, 'access_restricted')
  assert.equal(access(home + '/search_result?keyword=error_code=300013'), undefined)
  assert.equal(access(home + '/website-login/error?error_code=secret').code, undefined)
  assert.equal(access(restricted).code, '300013')
  assert.equal(access(restricted).kind, 'access_restricted')
  assert.doesNotMatch(JSON.stringify(access(restricted)), /private|secret|xsec_token/)
})

test('CLI hands off once, returns completed passages in order and allows only local reads', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ego-access-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const session = randomUUID()
  const state = { name: 'test', tabs: { search: 'p1' }, links: {}, aliases: {}, cache: {} }
  const root = join(dir, '.cache', 'ego-xhs', session)
  mkdirSync(root, { recursive: true })
  for (let i = 1; i <= 8; i++) {
    const id = i.toString().padStart(24, '0')
    remember(
      state,
      {
        id,
        url: home + '/search_result/' + id + '?xsec_token=secret',
        ranks: [{ query: 'q', rank: i }],
      },
      'q',
    )
  }
  writeFileSync(join(root, 'state.json'), JSON.stringify(state))
  const marker = join(dir, 'handoff')
  writeFileSync(
    join(dir, 'ego-browser'),
    `#!/usr/bin/env node
const fs=require('node:fs')
if(fs.existsSync(${JSON.stringify(marker)})) throw Error('unexpected browser call')
const search='${home}/search_result?keyword=q'
let current=search, calls=0
const p={
  url:()=>current, snapshot:()=>{}, waitForFunction:()=>true,
  evaluate:(fn,arg)=>{
    if(typeof fn==='string') return {title:'t',desc:'body'+calls,media:[],pageUrl:current}
    if(arg) return arg
    if(fn.toString().includes("document.querySelector('#noteContainer')")) return false
    return [current,'',false]
  },
  click:async id=>{
    current=++calls===3?'${restricted}':'${home}/search_result/'+id
  },
  keyboard:{press(){if(calls>=3) throw Error('closed a restriction');current=search}}
}
globalThis.useTaskSpace=async()=>({
  tabs:()=>[{label:'p1',openedBy:'agent'}],page:()=>p,
  handOff:async()=>fs.writeFileSync(${JSON.stringify(marker)},'',{flag:'wx'})
})
globalThis.fetch=()=>{throw Error('no network')}
import('data:text/javascript,'+encodeURIComponent(fs.readFileSync(0,'utf8')))
`,
    { mode: 0o700 },
  )
  const cli = (...args) => {
    const res = spawnSync(process.execPath, [script, '--session', session, ...args], {
      env: { ...process.env, HOME: dir, PATH: dir + ':' + process.env.PATH },
      encoding: 'utf8',
    })
    assert.equal(res.stderr, '')
    return { status: res.status, ...JSON.parse(res.stdout) }
  }
  const out = cli('skim', '1', '2', '3', '4', '5', '6', '7', '8', '--jobs', '3', '--chars', '4')
  assert.equal(out.status, 1)
  assert.equal(out.handoff, true)
  assert.equal(existsSync(marker), true)
  assert.equal(out.access.code, '300013')
  assert.equal(out.partial, true)
  assert.deepEqual(
    out.results.map((r) => [r.ref, r.text]),
    [
      [1, 'body'],
      [2, 'body'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(out), /private|secret|xsec_token/)
  assert.equal(out.requested, 8)
  assert.equal(out.stats.card_clicks, 3)
  assert.equal(out.stats.jobs, 1)
  assert.equal(out.access.transport, 'click')
  assert.equal(out.unstarted, 5)
  assert.equal(out.stats.texts, 2)
  const stats = cli('stats')
  assert.equal(stats.handoff, true)
  assert.equal(stats.stats.local, true)
  assert.equal(stats.returned.bodies, 2)
  assert.equal(stats.returned.full_bodies, 0)
  assert.equal(cli('corpus', '1').records[0].text, 'body1')
  assert.equal(cli('preview', '2').results[0].text, 'body2')
  assert.equal(cli('list', '--brief').results.length, 8)
  assert.equal(cli('comments', '--match', 'x').searched, 8)
  for (const args of [['finish'], ['search', 'x'], ['skim', '4']])
    assert.match(cli(...args).error, /用户确认/)
  assert.match(cli('skim', '1', '--transport', 'html').error, /Unknown option/)
})
