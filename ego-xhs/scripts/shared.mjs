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

// Only use the note's own parameter. Never forward other query fields or fragments.
export function noteToken(id, link) {
  if (!link || !id || noteId(link) !== id.toLowerCase()) return
  const values = new URL(link).searchParams.getAll('xsec_token')
  if (values.length === 1 && /^[A-Za-z0-9_+/-]+={0,2}$/.test(values[0])) return values[0]
}

// Match the web share menu, including literal base64 padding. Navigation still uses the card URL.
export function noteUrl(id, ...links) {
  const base = home + '/discovery/item/' + id
  for (const link of links) {
    const token = noteToken(id, link)
    if (!token) continue
    const value = encodeURIComponent(token).replaceAll('%3D', '=')
    return base + '?source=webshare&xhsshare=pc_web&xsec_token=' + value + '&xsec_source=pc_share'
  }
  return base
}

// A 点点 web source may itself point to a note.
export function sourceLink({ id, url }, links) {
  const key = id || (url && noteId(url))
  return key ? noteUrl(key, links?.[key], url) : url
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
const messages = {
  access_restricted: '访问受限，请停止操作',
  rate_limited: '请求频率受限，请停止操作',
  login_required: '需要登录',
  verification_required: '需要安全验证',
  forbidden: '请求被拒绝，请停止操作',
  unexpected_origin: '离开了小红书网页',
}

export function access(url, text = '', dialog = false, status) {
  const u = url && new URL(url)
  // Never return the original URL, free-form error message or page text.
  const raw = u?.searchParams.get('error_code')
  const code = /^\d{1,9}$/.test(raw) ? raw : undefined
  const result = (kind, source) => ({ kind, source, code, http_status: status })
  if (u && u.origin !== home) return result('unexpected_origin', 'url')
  if (code?.startsWith('3000') || /\/website-login\/error\b/i.test(u?.pathname))
    return result('access_restricted', 'url')
  if (status === 429) return result('rate_limited', 'http')
  if (status === 403) return result('forbidden', 'http')
  if (status === 401) return result('login_required', 'http')
  if (/captcha/i.test(u?.pathname)) return result('verification_required', 'url')
  if (/\/login\b/i.test(u?.pathname)) return result('login_required', 'url')
  if (/访问频次异常|请求太频繁|访问过于频繁/.test(text)) return result('rate_limited', 'prompt')
  if (/访问链接异常|安全限制|检测到异常访问|本次访问已被限制/.test(text))
    return result('access_restricted', 'prompt')
  if (dialog === 'captcha' || /请完成验证|安全验证|人机验证/.test(text))
    return result('verification_required', 'prompt')
  if (dialog || /登录后查看|扫码登录|请先登录/.test(text)) return result('login_required', 'prompt')
}

export function enforceAccess(reason, transport) {
  if (reason)
    throw Object.assign(Error(messages[reason.kind]), {
      blocked: true,
      access: { ...reason, transport },
    })
}

export async function check(p) {
  const state = await p.evaluate(() => {
    const dialogs = [
      ...document.querySelectorAll(
        '.login-modal,.login-container,[class*="captcha"],iframe[src*="captcha"],[role="dialog"]',
      ),
    ].filter(
      (e) =>
        e.getBoundingClientRect().width > 0 &&
        (/登录|请完成验证|安全验证|人机验证|扫码/.test(e.innerText) ||
          e.matches('iframe[src*="captcha"],[class*="captcha"]')),
    )
    const wall = dialogs.some(
      (e) =>
        e.matches('iframe[src*="captcha"],[class*="captcha"]') ||
        /请完成验证|安全验证|人机验证/.test(e.innerText),
    )
      ? 'captcha'
      : dialogs.length > 0
    const text = document.querySelector('#noteContainer,.round-item,section.note-item')
      ? [
          ...document.querySelectorAll(
            '[role="alert"],[role="dialog"],.error-page,.toast,.verify-container',
          ),
        ]
          .filter(
            (e) =>
              !e.matches('[role="dialog"]') ||
              (e.getBoundingClientRect().width > 0 &&
                !e.querySelector('#noteContainer,section.note-item')),
          )
          .map((e) => e.innerText)
          .join(' ')
      : document.body.innerText
    return [location.href, text.slice(0, 800) + ' ' + text.slice(-1600), wall]
  })
  enforceAccess(access(...state), 'page')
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
    const best = !prev || (!noteToken(id, prev.url) && noteToken(id, row.url)) ? row : prev
    seen.set(id, {
      ...best,
      ...(row.ranks || prev?.ranks ? { ranks: mergeRanks(prev?.ranks, row.ranks) } : {}),
      id,
      queries: [...new Set([...(prev?.queries || []), ...(row.queries || [])])],
    })
  }
  return [...seen.values()]
}
