// OpenCLI ask.js @ 03f01ac95bee1a3d444377537507d8b763eb7f64 inspired the
// citation schema and signed note links. Read the visible reply and source drawer.
import { home, wait, navigate, check } from './shared.mjs'

export function cleanSource(source) {
  const { link, type, title, author, quote, key } = source
  const out = { type, title, author, quote, key }
  let u
  try {
    u = new URL(link)
  } catch {
    return out
  }
  if (type === 'web') {
    if (u.protocol === 'xhsdiscover:' && u.hostname === 'extweb') {
      const raw = [...u.searchParams.values()].find((x) => /^https?:\/\//i.test(x))
      if (!raw || !URL.canParse(raw)) return out
      u = new URL(raw)
    }
    if (['https:', 'http:'].includes(u.protocol) && !u.username && !u.password) out.url = u.href
  } else {
    const id =
      u.protocol === 'xhsdiscover:' && u.hostname === 'item'
        ? u.pathname.match(/^\/([a-f0-9]{24})\/?$/i)?.[1]
        : u.origin === home
          ? u.pathname.match(/^\/(?:explore|search_result)\/([a-f0-9]{24})\/?$/i)?.[1]
          : null
    if (!id) return out
    const url = new URL(home + '/explore/' + id)
    const token = u.searchParams.get('xsec_token') || u.searchParams.get('xsecToken')
    if (token) {
      url.searchParams.set('xsec_token', token)
      url.searchParams.set('xsec_source', 'pc_dots')
    }
    out.id = id
    out.url = url.href
  }
  return out
}

// Only project the cards currently rendered in this response's source panel.
export function panelCards() {
  const panel = document.querySelector('.xhs-sq-source-panel')
  if (!panel) return []
  const root = document.querySelector('#app')
  const props = new Map(),
    seen = new Set()
  function walk(node) {
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (
      node.el?.classList?.contains('xhs-sq-source-card') &&
      panel.contains(node.el) &&
      node.component?.props?.source
    )
      props.set(node.el, node.component.props.source)
    if (node.component) walk(node.component.subTree)
    else if (Array.isArray(node.children)) node.children.forEach(walk)
  }
  walk((root?.__vue_app__?._instance || root?._vnode?.component)?.subTree)
  return [...panel.querySelectorAll('.xhs-sq-source-card')].map((el) => {
    const s = props.get(el) || {},
      data = s.noteInfo || s.commentInfo || s.webInfo || {}
    const val = (name) => el.querySelector('.xhs-sq-source-card__' + name)?.innerText?.trim() || ''
    const type =
      s.type ||
      (val('url') ? 'web' : el.classList.contains('xhs-sq-source-card--comment') ? 'comment' : 'note')
    return {
      type,
      key: s.id || '',
      title: val('title') || data.title || '',
      author: val('name') || data.siteName || s.user?.nickName || '',
      link: data.textLink || val('url'),
      quote:
        [val('content'), data.paragraphText]
          .filter((x) => typeof x === 'string')
          .sort((a, b) => b.length - a.length)[0] || '',
    }
  })
}
export async function ask(ctx, query) {
  const p = await ctx.page('ask')
  if ((await p.url()).startsWith('https:')) await check(p)
  await navigate(ctx, p, home + '/ai_chat')
  await wait(p, () => !!document.querySelector('button[aria-label="新对话"]'))
  await p.snapshot()
  await p.click('button[aria-label="新对话"]')
  await wait(
    p,
    () =>
      !document.querySelector('.round-item') &&
      [...document.querySelectorAll('textarea')].some((e) => e.offsetWidth > 0),
  )
  const fields = String(await p.snapshot())
    .split('\n')
    .filter((l) => l.includes('textbox') && l.includes('ref='))
  const ref = fields.at(-1)?.match(/ref=(\d+)/)?.[1]
  if (!ref) throw Error('找不到点点输入框，未发送问题')
  await check(p)
  await p.click('@' + ref)
  await p.keyboard.insertText(query)
  if (
    !(await p.evaluate(
      (q) => document.activeElement?.value === q && !document.querySelector('.round-item'),
      query,
    ))
  )
    throw Error('点点新对话未就绪，未提交问题')
  await p.keyboard.press('Enter')
  ctx.stats.submitted = true
  await wait(
    p,
    (q) => {
      const last = [...document.querySelectorAll('.round-item')].at(-1)
      return (
        last?.querySelector('.user-message')?.innerText?.trim() === q &&
        !!last.querySelector('.ai-message-finished .xhs-ai-md-container')?.innerText
      )
    },
    query,
    90000,
  )
  await check(p)
  const data = await p.evaluate(() => {
    const r = [...document.querySelectorAll('.round-item')].at(-1)
    return {
      answer: r.querySelector('.ai-message .xhs-ai-md-container')?.innerText,
      header: r.querySelector('.xhs-spark-source-header')?.innerText || '',
    }
  })
  const advertised = Number(data.header.match(/(\d+)\s*篇/)?.[1]) || null
  const result = { query, answer: data.answer, source_total_text: data.header, advertised }
  if (!ctx.opts.sources) return result
  const all = new Map()
  if (data.header) {
    await p.snapshot({ scope: 'full_page' })
    await p.click('.round-item .xhs-spark-source-header >> nth=-1')
    await wait(p, () => !!document.querySelector('.xhs-sq-source-card'), null, 6500, true)
    result.panel_total = await p.evaluate(
      () =>
        Number(
          document.querySelector('.xhs-drawer-reference .drawer-title')?.innerText?.match(/\d+/)?.[0],
        ) || null,
    )
    const goal = Math.min(result.panel_total || advertised || 100, ctx.opts.limit)
    for (let i = 0; i < 12; i++) {
      await check(p)
      const cards = await p.evaluate(panelCards)
      for (const card of cards) {
        const x = cleanSource(card)
        const key = JSON.stringify([
          x.type,
          x.key || x.url || x.title,
          ...(x.type === 'comment' ? [x.author, x.quote] : []),
        ])
        const previous = all.get(key)
        if (!previous || x.quote.length > previous.quote.length) all.set(key, x)
      }
      if (all.size >= goal || !cards.length) break
      await p.evaluate(() => {
        const el = document.querySelector('.xhs-sq-source-panel')
        el.scrollTop = el.scrollHeight
      })
      if (
        !(await wait(
          p,
          (n) => document.querySelectorAll('.xhs-sq-source-card').length > n,
          cards.length,
          3500,
          true,
        ))
      )
        break
    }
  }
  const sources = [...all.values()].slice(0, ctx.opts.limit)
  return {
    ...result,
    sources,
    source_count: sources.length,
    linked: sources.filter((s) => s.url).length,
    unique_notes: new Set(sources.map((x) => x.id).filter(Boolean)).size,
    partial: !result.panel_total || result.panel_total !== sources.length,
  }
}
