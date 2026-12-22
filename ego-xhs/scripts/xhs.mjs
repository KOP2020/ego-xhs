#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, readFileSync, renameSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { resolveSearchFilters } from './filters.mjs'
import { target } from './shared.mjs'

const usage = `ego-xhs start [NAME] | list | status | resume | finish
ego-xhs search TERM [TERM...] [--sort comprehensive|latest|most-liked|most-commented|most-collected]
    [--note-type all|image|video] [--publish-time anytime|day|week|half-year] [--more]
ego-xhs suggest TERM | user PROFILE_URL | ask QUESTION [--sources]
ego-xhs read URL_OR_ID [...] [--comments] [--with-replies] [--images 1,2|all]
ego-xhs note URL_OR_ID | comments URL_OR_ID [--with-replies]
Options: --session UUID  --refresh  --compact  --limit N (1..30; ask 1..100)
One-shot commands close their space. For reusable spaces pass start's UUID explicitly.
ask sends the question to 点点 and may save it in your account.`
const bool = ['sources', 'more', 'refresh', 'comments', 'with-replies', 'compact', 'help']
const strings = ['sort', 'note-type', 'publish-time', 'images', 'session', 'limit']
const root = join(homedir(), '.cache', 'ego-xhs')
const stamp = Date.now()
const json = JSON.stringify
const runner = new URL('./runner.mjs', import.meta.url).href

function parse() {
  const {
    positionals: [mode, ...args],
    values: opts,
  } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(
      [...bool, ...strings].map((k) => [k, { type: bool.includes(k) ? 'boolean' : 'string' }]),
    ),
  })
  if (!mode || opts.help) {
    console.log(usage)
    return
  }
  const allowed = {
    start: [],
    list: [],
    status: [],
    resume: [],
    finish: [],
    ask: ['sources', 'limit', 'refresh'],
    suggest: ['refresh'],
    search: ['sort', 'note-type', 'publish-time', 'limit', 'more', 'refresh'],
    user: ['limit', 'refresh', 'more'],
    read: ['comments', 'with-replies', 'limit', 'images', 'refresh'],
    note: ['images', 'refresh'],
    comments: ['limit', 'with-replies', 'refresh'],
  }
  if (!Object.hasOwn(allowed, mode)) throw Error(usage)
  for (const k of Object.keys(opts))
    if (![...allowed[mode], 'session', 'compact'].includes(k)) throw Error('不支持此参数 --' + k)
  const inputs = [...new Set(args.map((x) => x.trim()))]
  const lifecycle = ['list', 'status', 'finish', 'resume'].includes(mode)
  if (
    (lifecycle && (!opts.session || inputs.length)) ||
    (mode === 'start' && (opts.session || inputs.length > 1)) ||
    (!lifecycle &&
      mode !== 'start' &&
      (!inputs.length || inputs.length > (['search', 'read'].includes(mode) ? 10 : 1))) ||
    inputs.some((s) => !s)
  )
    throw Error(usage)
  if (mode === 'ask' && /[\r\n]/.test(inputs[0])) throw Error('点点问题请用单行文本')
  if (opts.more && (!opts.session || opts.refresh || inputs.length !== 1))
    throw Error('--more 需要单个查询和 --session，不能和 --refresh 合用')
  opts.limit = Number(opts.limit ?? (mode === 'ask' ? 100 : 10))
  if (!Number.isInteger(opts.limit) || opts.limit < 1 || opts.limit > (mode === 'ask' ? 100 : 30))
    throw Error('limit 超出范围')
  if (opts.images !== undefined && !/^(all|[1-9][0-9]?(,[1-9][0-9]?)*)$/.test(opts.images))
    throw Error('图片序号格式错误')
  if (opts.session !== undefined && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(opts.session))
    throw Error('无效的 session ID')
  if (mode === 'search') resolveSearchFilters(opts)
  if (['note', 'read', 'comments', 'user'].includes(mode))
    for (const x of inputs) {
      if (mode !== 'user' && opts.session && /^[a-f0-9]{24}$/i.test(x)) continue
      target(x, mode === 'user')
    }
  return { mode, inputs, opts }
}
function run(script) {
  const r = spawnSync('ego-browser', ['nodejs'], { input: script, encoding: 'utf8', maxBuffer: 16e6 })
  if (r.error) throw r.error
  if (r.status !== 0)
    throw Error(
      (r.stderr + r.stdout)
        .split('\n')
        .filter((x) => /Error|EGO_TASK|user_control/.test(x))
        .join(' ')
        .slice(0, 400) || 'ego-browser 未完成',
    )
}
function save(path, data) {
  writeFileSync(path + '.new', json(data), { mode: 0o600 })
  renameSync(path + '.new', path)
}
function compact(data) {
  return JSON.parse(
    json(data, (key, value) => {
      if (
        value === '' ||
        value === null ||
        (Array.isArray(value) && !value.length && !['results', 'sources'].includes(key))
      )
        return undefined
      if (['author_url', 'authorHrefRaw', 'quote', 'cover', 'tags', 'location'].includes(key))
        return undefined
      if (key === 'media') return value.length
      if (key === 'url' && value.startsWith('https://www.xiaohongshu.com/')) return value.split('?')[0]
      return value
    }),
  )
}
function main(request) {
  const { mode, opts, inputs } = request
  const session = opts.session || randomUUID()
  const dir = join(root, session)
  const file = join(dir, 'state.json'),
    reply = join(dir, 'response.json'),
    lock = join(dir, 'busy')
  if (!opts.session) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    mkdirSync(dir, { mode: 0o700 })
    const label =
      mode === 'start' && inputs.length ? inputs[0].replace(/[\r\n]/g, ' ').slice(0, 32) : '小红书检索'
    save(file, { name: label + '-' + session.slice(0, 10), tabs: {}, links: {}, aliases: {}, cache: {} })
  } else if (!existsSync(file)) throw Error('任务不存在或已经结束')
  try {
    mkdirSync(lock)
  } catch {
    throw Error('该任务正在执行其他命令')
  }
  let closed = false
  try {
    const state = JSON.parse(readFileSync(file, 'utf8'))
    const name = json(state.name)
    const close = () => {
      run(`const t=await useTaskSpace(${name});await t.finish({keep:[]})`)
      closed = true
    }
    if (mode === 'finish') {
      if (state.blocked) throw Error('任务已交给用户，用户确认后才能 resume')
      close()
      return { closed, session }
    }
    if (!!state.blocked !== (mode === 'resume'))
      throw Error(state.blocked ? '等待人工处理，确认完成后用 resume 接回' : '该任务无需接回')
    rmSync(reply, { force: true })
    const method =
      mode === 'resume' ? 'takeOverTaskSpace' : opts.session ? 'useTaskSpace' : 'createTaskSpace'
    run(`const fs=await import('node:fs')
   const {execute}=await import(${json(runner)})
   const state=JSON.parse(fs.readFileSync(${json(file)},'utf8'))
   const request=${json(request)}
   const task=await ${method}(state.name)
   const stats={startup_ms:Date.now()-${stamp},navigations:0,navigation_ms:0,cache_hits:0,tab_hits:0}
   let result
   state.blocked=false
   try{result=await execute(task,state,request,stats)}
   catch(e){
      result={error:e.message}
      if(e.blocked){state.blocked=true;result.handoff=true;result.space=state.name;await task.handOff()}
   }
   fs.writeFileSync(${json(reply)},JSON.stringify({state,result,stats}),{mode:0o600})`)
    const { state: next, result, stats } = JSON.parse(readFileSync(reply, 'utf8'))
    save(file, next)
    if (!opts.session && mode !== 'start' && !next.blocked) close()
    if (result.error) process.exitCode = 1
    return {
      mode,
      ...(closed ? {} : { session }),
      ...(opts.compact ? compact(result) : result),
      stats: { ...stats, elapsed_ms: Date.now() - stamp },
    }
  } catch (e) {
    throw Error(e.message + ' [session ' + session + ']')
  } finally {
    rmSync(reply, { force: true })
    rmSync(lock, { recursive: true, force: true })
    if (closed) rmSync(dir, { recursive: true, force: true })
  }
}
try {
  const req = parse()
  if (req) console.log(json(main(req)))
} catch (e) {
  console.log(json({ error: e.message }))
  process.exitCode = 1
}
