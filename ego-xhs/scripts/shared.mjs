export const host = 'www.xiaohongshu.com'
export const home = 'https://' + host
export const notePath =
  /^\/(?:explore|note|search_result|discovery\/item|user\/profile\/[a-f\d]{24})\/([a-f\d]{24})\/?$/i
export function noteId(value) {
  try {
    const u = new URL(value)
    if (u.origin === home && !u.username && !u.password)
      return u.pathname.match(notePath)?.[1]?.toLowerCase()
  } catch {}
}
export function target(raw, user = false) {
  const text = raw.trim()
  const value = text
    .match(/https?:\/\/[^\s\u3000-\u9fff，。？！；【】“”]+/i)?.[0]
    ?.replace(/[.,;)\]>]+$/, '')
  if (!value) throw Error('需要小红书笔记链接、分享文本或当前任务里的笔记 ID')
  const u = new URL(value)
  if (u.port || u.username || u.password) throw Error('链接包含非标准端口或身份信息')
  if (u.hostname === 'xhslink.com' && /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\/?$/.test(u.pathname)) {
    u.protocol = 'https:'
    return u.href
  }
  if (u.hostname === 'xiaohongshu.com') u.hostname = host
  if (u.origin !== home || !(user ? /^\/user\/profile\/[a-f\d]{24}\/?$/i : notePath).test(u.pathname))
    throw Error('不支持这个小红书网址')
  return u.href
}
export function access(url, text, dialog) {
  const u = new URL(url)
  if (u.origin !== home) return '离开了小红书网页'
  if (
    /website-login\/error|error_code=3000/i.test(url) ||
    /访问频次异常|请求太频繁|访问链接异常|访问过于频繁|安全限制/.test(text)
  )
    return '访问受限，请停止操作'
  if (
    dialog ||
    /captcha|\/login\b/i.test(u.pathname) ||
    /请完成验证|安全验证|登录后查看搜索结果|扫码登录|登录后查看|人机验证/.test(text)
  )
    return '需要登录或验证'
}
export async function check(p) {
  const state = await p.evaluate(() => {
    const wall = [
      ...document.querySelectorAll(
        '.login-modal,.login-container,[class*="captcha"],iframe[src*="captcha"],[role="dialog"]',
      ),
    ].some(
      (e) =>
        e.getBoundingClientRect().width > 0 &&
        (/登录|请完成验证|安全验证|扫码/.test(e.innerText) ||
          e.matches('iframe[src*="captcha"],[class*="captcha"]')),
    )
    const text = document.querySelector('#noteContainer,.round-item,section.note-item')
      ? [...document.querySelectorAll('[role="alert"],.error-page,.toast,.verify-container')]
          .map((e) => e.innerText)
          .join(' ')
      : document.body.innerText
    return [location.href, text.slice(0, 800) + ' ' + text.slice(-1600), wall]
  })
  const reason = access(...state)
  if (reason) throw Object.assign(Error(reason), { blocked: true })
}
export async function wait(p, fn, arg, ms = 10000, optional = false) {
  try {
    await p.waitForFunction(fn, arg, { timeout: ms })
    return true
  } catch (e) {
    if (!/timeout|timed out|超时/i.test(e.message)) throw e
    await check(p)
    if (!optional) throw Error('页面等待超时，请检查当前页面或调整查询')
    return false
  }
}
export async function navigate(ctx, p, url) {
  const t = Date.now()
  await p.goto(url)
  ctx.stats.navigations++
  ctx.stats.navigation_ms += Date.now() - t
  await check(p)
}
export function mergeRanks(a = [], b = []) {
  const ranks = new Map()
  for (const r of [...a, ...b]) ranks.set(JSON.stringify([r.query, r.filters]), r)
  return [...ranks.values()]
}

export function mergeRows(rows) {
  const seen = new Map()
  for (const row of rows) {
    const id = noteId(row.url)
    if (!id) continue
    const prev = seen.get(id)
    const best =
      !prev || (!prev.url.includes('xsec_token=') && row.url.includes('xsec_token=')) ? row : prev
    seen.set(id, {
      ...best,
      ...(row.ranks || prev?.ranks ? { ranks: mergeRanks(prev?.ranks, row.ranks) } : {}),
      id,
      queries: [...new Set([...(prev?.queries || []), ...(row.queries || [])])],
    })
  }
  return [...seen.values()]
}
