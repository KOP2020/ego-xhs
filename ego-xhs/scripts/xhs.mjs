#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, readFileSync, renameSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { resolveSearchFilters } from './filters.mjs'
import { target } from './shared.mjs'
import { cachedSelection, exportDirectory, exportImages } from './image-export.mjs'
import { catalog, compact } from './catalog.mjs'
import { recordRun } from './records.mjs'
import { execute } from './runner.mjs'

const usage = `ego-xhs start [NAME] | list [REF...] | stats | status | resume | finish
ego-xhs search TERM [TERM...] [--sort comprehensive|latest|most-liked|most-commented|most-collected]
    [--note-type all|image|video] [--publish-time anytime|day|week|half-year] [--more]
ego-xhs suggest TERM | user PROFILE_URL | ask QUESTION [--sources]
ego-xhs corpus [REF...] [--format json|jsonl]
ego-xhs covers REF [...] | gallery REF [...] [--offset N] [--limit N]
ego-xhs images REF.INDEX [...] [--size N] [--output-dir DIR] | crop REF.INDEX --region x,y,w,h [--size N]
ego-xhs preview REF [...] [--focus TEXT] [--chars N]
ego-xhs skim INPUT [...] [--focus TEXT] [--chars N] [--jobs 1..3]
ego-xhs read INPUT [...] [--jobs 1..3] [--comments|--with-replies] [--comment-limit N] [--images 1,2|all]
ego-xhs note INPUT | comments INPUT [...] [--brief] [--more] [--threads|--expand-thread ID_OR_THREAD|--with-replies] [--jobs 1..3]
ego-xhs comments [REF...] --match TEXT [--brief]
Options: --session UUID  --refresh  --compact  --limit N (1..30; ask 1..100; covers/gallery 1..12)
Use --session for corpus, stats, covers, gallery, images, crop and local comments --match.
Search results open one at a time on the results page. Standalone links open in detail tabs.
On handoff stop browsing. Local list, stats, corpus, preview and comments --match remain available.
Comments: --brief groups visible replies with each root. --threads restricts output to roots.
--more skips previously browsed roots per note. --expand-thread accepts a tREF.N label or root ID.
Use images --output-dir DIR to keep selected files and manifest.json after finish.
Image numbers start at 1. --size N sets the long side in pixels (1..4096).
Session: --brief [--ranks] for short references, --new for incremental results.
INPUT is a URL or, in a session, a note ID or short reference. Preview accepts source refs too.
One-shot commands close their space. For reusable spaces pass start's UUID explicitly.
ask sends the question to 点点 and may save it in your account.`
const bool = [
  'version',
  'sources',
  'more',
  'refresh',
  'comments',
  'with-replies',
  'compact',
  'help',
  'brief',
  'ranks',
  'new',
  'threads',
]
const strings = [
  'format',
  'offset',
  'size',
  'output-dir',
  'region',
  'sort',
  'note-type',
  'publish-time',
  'images',
  'session',
  'limit',
  'jobs',
  'chars',
  'focus',
  'expand-thread',
  'match',
  'comment-limit',
]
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
  if (opts.version) {
    console.log('0.7.1')
    return
  }
  if (!mode || opts.help) {
    console.log(usage)
    return
  }
  const allowed = {
    start: [],
    stats: [],
    corpus: ['format'],
    covers: ['offset', 'limit'],
    gallery: ['offset', 'limit'],
    images: ['size', 'output-dir'],
    crop: ['region', 'size'],
    list: ['brief', 'ranks'],
    status: [],
    resume: [],
    finish: [],
    ask: ['brief', 'sources', 'limit', 'refresh'],
    suggest: ['refresh'],
    search: ['new', 'brief', 'ranks', 'sort', 'note-type', 'publish-time', 'limit', 'more', 'refresh'],
    user: ['brief', 'new', 'limit', 'refresh', 'more'],
    preview: ['focus', 'chars'],
    skim: ['focus', 'chars', 'jobs', 'refresh', 'new'],
    read: ['jobs', 'new', 'comment-limit', 'comments', 'with-replies', 'limit', 'images', 'refresh'],
    note: ['images', 'refresh'],
    comments: [
      'brief',
      'more',
      'jobs',
      'new',
      'match',
      'threads',
      'expand-thread',
      'comment-limit',
      'limit',
      'with-replies',
      'refresh',
    ],
  }
  if (!Object.hasOwn(allowed, mode)) throw Error(usage)
  for (const k of Object.keys(opts))
    if (![...allowed[mode], 'session', 'compact'].includes(k)) throw Error('不支持此参数 --' + k)
  const visual = ['covers', 'gallery', 'images', 'crop'].includes(mode)
  if (opts.format !== undefined && !['json', 'jsonl'].includes(opts.format))
    throw Error('format 须为 json 或 jsonl')
  if (mode === 'corpus' && opts.compact) throw Error('corpus 的字段固定，请移除 --compact')
  if (mode === 'crop') {
    if (!/^\d+,\d+,[1-9]\d*,[1-9]\d*$/.test(opts.region || ''))
      throw Error('region 须为 x,y,w,h 像素坐标')
    opts.region = opts.region.split(',').map(Number)
    if (!opts.region.every(Number.isSafeInteger)) throw Error('region 超出范围')
  }
  if (opts.offset !== undefined) {
    if (!/^\d+$/.test(opts.offset) || !Number.isSafeInteger(Number(opts.offset)))
      throw Error('offset 应为非负整数')
    opts.offset = Number(opts.offset)
  }
  if ((opts.new || opts.brief || opts.match || mode === 'preview' || visual) && !opts.session)
    throw Error('这个操作需要 --session')
  if (opts.ranks && !opts.brief) throw Error('完整结果已带排名，--ranks 用于 --brief')
  if (opts.new && opts.refresh && mode !== 'comments')
    throw Error('--refresh 和 --new 仅可在评论查询中同时使用')
  for (const name of ['focus', 'match', 'expand-thread', 'output-dir'])
    if (opts[name] !== undefined && !opts[name].trim()) throw Error('空参数 --' + name)
  if (['threads', 'with-replies', 'expand-thread', 'match'].filter((k) => opts[k]).length > 1)
    throw Error('请选择一种评论读取方式')
  if (opts.match && (opts.jobs || opts.refresh || opts.new || opts.limit || opts['comment-limit']))
    throw Error('--match 仅读本地缓存')
  if (opts['comment-limit'] && opts.limit) throw Error('请选择一个评论数量参数')
  if (opts.images && opts.new) throw Error('不能在增量输出中下载图片')
  if (opts.images && Number(opts.jobs) > 1) throw Error('下载配图请用单路读取')
  for (const [name, max] of [
    ['size', 4096],
    ['jobs', 3],
    ['chars', 20000],
    ['comment-limit', 30],
  ]) {
    if (opts[name] === undefined) continue
    opts[name] = Number(opts[name])
    if (!Number.isInteger(opts[name]) || opts[name] < 1 || opts[name] > max)
      throw Error(name + ' 超出范围')
  }
  opts.jobs ??= 1
  opts.chars ??= mode === 'preview' ? 180 : 450
  if (opts.focus && [...opts.focus].length > opts.chars) throw Error('focus 超过片段长度')
  const inputs = [...new Set(args.map((x) => x.trim()))]
  if (opts['expand-thread'] && inputs.length !== 1) throw Error('请选择单篇笔记展开')
  if (
    visual &&
    !inputs.every((x) =>
      ['covers', 'gallery'].includes(mode)
        ? /^[1-9]\d{0,8}$/.test(x)
        : /^[1-9]\d{0,8}\.[1-9]\d{0,3}$/.test(x),
    )
  )
    throw Error('请检查笔记或配图编号')
  const lifecycle = ['list', 'corpus', 'stats', 'status', 'finish', 'resume'].includes(mode)
  if (
    (lifecycle && (!opts.session || (!['list', 'corpus'].includes(mode) && inputs.length))) ||
    (mode === 'start' && (opts.session || inputs.length > 1)) ||
    (!lifecycle &&
      mode !== 'start' &&
      ((!inputs.length && !opts.match) ||
        inputs.length >
          (['skim', 'read', 'preview', 'comments', 'images', 'covers', 'gallery'].includes(mode)
            ? 30
            : mode === 'search'
              ? 10
              : 1))) ||
    inputs.some((s) => !s)
  )
    throw Error(usage)
  if (mode === 'ask' && /[\r\n]/.test(inputs[0])) throw Error('点点问题请用单行文本')
  if (opts.more && (!opts.session || opts.refresh || opts.match || opts['expand-thread']))
    throw Error('--more 需要 --session，不能和 --refresh、--match 或 --expand-thread 合用')
  if (opts.more && mode !== 'comments' && inputs.length !== 1) throw Error('搜索续页需要单个查询')
  if (!opts.session && /^t\d+\.\d+$/.test(opts['expand-thread'])) throw Error('楼层编号需要 --session')
  if (visual) {
    opts.limit ??= 12
    if (Number(opts.limit) > 12) throw Error('总览每页最多 12 张')
  }
  opts.limit = Number(
    opts.limit ?? (mode === 'ask' ? 100 : mode === 'search' ? 20 : opts['expand-thread'] ? 30 : 10),
  )
  if (!Number.isInteger(opts.limit) || opts.limit < 1 || opts.limit > (mode === 'ask' ? 100 : 30))
    throw Error('limit 超出范围')
  if (opts.images !== undefined && !/^(all|[1-9][0-9]?(,[1-9][0-9]?)*)$/.test(opts.images))
    throw Error('图片序号格式错误')
  if (opts.session !== undefined && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(opts.session))
    throw Error('无效的 session ID')
  if (mode === 'search') resolveSearchFilters(opts)
  if (['list', 'corpus', 'note', 'read', 'skim', 'preview', 'comments', 'user'].includes(mode))
    for (const x of inputs) {
      if (mode === 'preview' && /^s[1-9]\d*$/.test(x)) continue
      if (mode !== 'user' && opts.session && /^(?:[a-f0-9]{24}|[1-9]\d{0,8})$/i.test(x)) continue
      if (mode === 'list' || mode === 'corpus' || mode === 'preview' || opts.match)
        throw Error('请提供本会话中的编号或 ID')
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
async function main(request) {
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
    let outputDir, cached
    if (opts['output-dir']) {
      catalog(state)
      if (!opts.size) cached = await cachedSelection(state, dir, inputs)
      if (cached || !state.blocked) outputDir = exportDirectory(opts['output-dir'], root)
      delete opts['output-dir']
    }
    if (cached || ['list', 'preview', 'stats', 'corpus'].includes(mode) || opts.match) {
      const result = cached
        ? exportImages(outputDir, state, cached)
        : await execute(null, state, request, {})
      return {
        mode,
        session,
        ...(state.blocked ? { handoff: true, space: state.name, access: state.access } : {}),
        ...(opts.compact || opts.brief ? compact(result) : result),
        stats: {
          elapsed_ms: Date.now() - stamp,
          navigations: 0,
          local: true,
          ...(cached ? { image_cache_hits: cached.files.length } : {}),
        },
      }
    }
    if (!!state.blocked !== (mode === 'resume'))
      throw Error(state.blocked ? '任务已交还，用户确认后用 resume 接回' : '该任务无需接回')
    request.dir = dir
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
   delete state.access
   try{result=await execute(task,state,request,stats)}
   catch(e){
      result={error:e.message}
      if(e.blocked){
        state.blocked=true
        state.access=e.access
        result={...result,handoff:true,space:state.name,access:e.access}
        if(e.partial) Object.assign(result,{partial:true,...e.partial})
        await task.handOff()
      }
   }
   fs.writeFileSync(${json(reply)},JSON.stringify({state,result,stats}),{mode:0o600})`)
    const { state: next, result: response, stats } = JSON.parse(readFileSync(reply, 'utf8'))
    let result = response
    if (outputDir && !result.error) {
      try {
        result = exportImages(outputDir, next, response)
      } catch (e) {
        // Persist any successful downloads so an export can be retried locally.
        result = { error: e.message }
      }
    }
    const output = opts.compact || opts.brief ? compact(result) : result
    const elapsed_ms = Date.now() - stamp
    recordRun(
      next,
      mode,
      { ...stats, elapsed_ms, result_bytes: Buffer.byteLength(json(output)) },
      result,
    )
    save(file, next)
    if (!opts.session && mode !== 'start' && !next.blocked) close()
    if (result.error) process.exitCode = 1
    return {
      mode,
      ...(closed ? {} : { session }),
      ...output,
      stats: { ...stats, elapsed_ms: closed ? Date.now() - stamp : elapsed_ms },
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
  if (req) {
    const result = await main(req)
    if (req.opts.format === 'jsonl') {
      process.stdout.on('error', (e) => {
        if (e.code !== 'EPIPE') throw e
      })
      for (const record of result.records) console.log(json(record))
    } else console.log(json(result))
  }
} catch (e) {
  const jsonl = process.argv.some(
    (x, i) => x === '--format=jsonl' || (x === '--format' && process.argv[i + 1] === 'jsonl'),
  )
  ;(jsonl ? console.error : console.log)(json({ error: e.message }))
  process.exitCode = 1
}
