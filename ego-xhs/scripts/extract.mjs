// Adapted from jackwener/OpenCLI clis/xiaohongshu @ 03f01ac95bee1a3d444377537507d8b763eb7f64 (Apache-2.0, see ../LICENSE).
// Extracted page scripts only. Bounded scrolling, explicit reply controls, no OpenCLI runtime.
export function parseNoteId(input) {
  const trimmed = input.trim()
  const path = URL.canParse(trimmed) ? new URL(trimmed).pathname : trimmed
  const match = path.match(
    /^\/(?:explore|note|search_result|discovery\/item|user\/profile\/[^/?#]+)\/([a-f0-9]+)\/?$/i,
  )
  return match ? match[1] : trimmed
}

export function metricCount(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? String(value) : ''
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:(?:\.\d+)?[万亿kKmMwW])?\+?$/.test(text) ? text : ''
}
export function mediaUrl(raw) {
  if (typeof raw !== 'string' || !URL.canParse(raw)) return ''
  const url = new URL(raw)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return ''
  return /(^|\.)(xhscdn|xiaohongshu|rednote)\.com$/i.test(url.hostname) ? url.href : ''
}
// Preserve source indices, including repeated images and unavailable slots.
export function pictures(note, trusted = mediaUrl) {
  if (!Array.isArray(note?.imageList)) return []
  const dimension = (value) => (Number.isSafeInteger(+value) && +value > 0 ? +value : undefined)
  return note.imageList.map((image) => {
    const info = Array.isArray(image?.infoList) ? image.infoList : []
    const url = [
      image?.urlDefault,
      image?.urlPre,
      image?.url,
      info.find((item) => item?.imageScene === 'WB_DFT')?.url,
      info[0]?.url,
    ]
      .map(trusted)
      .find(Boolean)
    const fileId =
      typeof image?.fileId === 'string' && image.fileId.length >= 12 ? image.fileId : undefined
    return { url, fileId, width: dimension(image?.width), height: dimension(image?.height) }
  })
}

export function timestamp(ms) {
  return Number.isSafeInteger(ms) && ms >= 1e12 && ms < 1e13 ? new Date(ms).toISOString() : undefined
}

export function metadata(item, iso = timestamp) {
  return {
    published_at: iso(item?.time),
    updated_at: iso(item?.lastUpdateTime),
    author_id: /^[a-f0-9]{24}$/i.test(item?.user?.userId) ? item.user.userId : undefined,
  }
}

// Self-contained page function. The note and download commands use the same
// active note, carousel order and single video rendition in one evaluation.
function extractNoteMedia(noteId, root, trusted, pictures, meta) {
  const live = document
    .querySelector('#app')
    ?.__vue_app__?.config?.globalProperties?.$pinia?._s?.get('note')
  const state = live?.noteDetailMap?.[noteId] ? live : window.__INITIAL_STATE__?.note
  const detail = state?.noteDetailMap?.[noteId] || state?.note?.[noteId]
  const note = detail?.note || detail || (state?.note?.noteId === noteId ? state.note : null)
  const slots = pictures(note, trusted)
  const images = new Set(slots.map((x) => x.url).filter(Boolean))
  if (!images.size && root) {
    const slides = root.querySelectorAll(
      '.swiper-slide img, .carousel-image img, .note-slider img, .note-image img, .image-wrapper img, .media-container img',
    )
    for (const img of slides) {
      const url = trusted(img.currentSrc) || trusted(img.src) || trusted(img.dataset.src)
      if (url) images.add(url)
    }
  }

  const video = note?.video
  const streams = video?.media?.stream
  const candidates = []
  for (const [rank, codec] of [
    ...new Set(['h264', 'h265', 'h266', 'av1', ...Object.keys(streams || {})]),
  ].entries()) {
    const variants = streams?.[codec]
    if (!Array.isArray(variants)) continue
    for (const item of variants) {
      const url = trusted(item?.masterUrl)
      if (!url) continue
      const [w, h, bitrate] = [item.width, item.height, item.videoBitrate].map((value) =>
        Number.isFinite(+value) && +value > 0 ? +value : 0,
      )
      candidates.push({ url, rank, pixels: w * h, singleEdge: w && h ? 0 : w || h, bitrate })
    }
  }
  candidates.sort(
    (a, b) =>
      b.pixels - a.pixels || b.singleEdge - a.singleEdge || a.rank - b.rank || b.bitrate - a.bitrate,
  )
  let url = candidates[0]?.url || trusted(video?.url)
  if (!url) {
    const key = video?.originVideoKey || video?.consumer?.originVideoKey
    if (typeof key === 'string') {
      url =
        trusted(key) || (/^[\w./-]+$/.test(key) ? trusted('https://sns-video-bd.xhscdn.com/' + key) : '')
    }
  }
  if (!url && root) {
    const player = root.querySelector('video')
    url =
      trusted(player?.currentSrc) ||
      trusted(player?.src) ||
      trusted(player?.querySelector('source')?.src)
  }
  const media = url ? [{ type: 'video', url }] : []
  for (const url of images) media.push({ type: 'image', url })
  if (meta) {
    meta.item = note?.noteId === noteId ? note : null
    meta.pictures = slots
    if (!meta.pictures.length) meta.pictures = [...images].map((url) => ({ url }))
  }
  return media
}

export const NOTE_MEDIA_JS = `((id, root, meta) => (${extractNoteMedia})(id, root, ${mediaUrl}, ${pictures}, meta))`
export const NOTE_EXTRACT_JS = `
      (() => {
        const bodyText = document.body?.innerText || ''
        const loginWall = /登录后查看|请登录/.test(bodyText)
        const notFound = /页面不见了|笔记不存在|无法浏览/.test(bodyText)
        const securityBlock = /安全限制|访问链接异常/.test(bodyText)
          || /website-login\\/error|error_code=300017|error_code=300031/.test(location.href)

        const clean = (el) => (el?.textContent || '').replace(/\\s+/g, ' ').trim()

        // Scope the note's own fields to #noteContainer — the detail panel.
        // The page also renders a recommendation feed next to the note, and
        // every card in that feed carries a .title. querySelector returns the
        // FIRST match in document order, so for a note that has no title of
        // its own (#detail-title absent) the unscoped selector fell through to
        // .title and reported an unrelated recommendation card's title as this
        // note's title. Same class of bug as the .interact-container scoping
        // below.
        const scope = document.querySelector('#noteContainer')
        const title = scope
          ? clean(scope.querySelector('#detail-title, .title'))
          : clean(document.querySelector('#detail-title'))
        const desc = scope
          ? clean(scope.querySelector('#detail-desc, .desc, .note-text'))
          : clean(document.querySelector('#detail-desc, .note-text'))
        const author = scope
          ? clean(scope.querySelector('.username, .author-wrapper .name'))
          : clean(document.querySelector('.username, .author-wrapper .name'))
        // Scope to .interact-container — the post's main interaction bar.
        // Without scoping, .like-wrapper / .chat-wrapper also match each
        // comment's like/reply buttons in the comment section, and
        // querySelector returns the FIRST match (a comment's count, not the
        // post's). The post's true counts live inside .interact-container.
        const panel = scope || document
        const likeNode = panel.querySelector('.interact-container .like-wrapper .count')
        const likes = clean(likeNode)
        const likesPresent = Boolean(likeNode)
        const collects = clean(panel.querySelector('.interact-container .collect-wrapper .count'))
        const comments = clean(panel.querySelector('.interact-container .chat-wrapper .count'))

        // Try to extract tags/topics
        const tags = []
        panel.querySelectorAll('#detail-desc a.tag, #detail-desc a[href*="search_result"]').forEach(el => {
          const t = (el.textContent || '').trim()
          if (t) tags.push(t)
        })

        const meta = {}
        const media = !scope ? []
          : ${NOTE_MEDIA_JS}((${parseNoteId})(location.pathname), scope, meta)
        const hasVideo = !!scope?.querySelector('video') || media.some(item => item.type === 'video')
        const video = scope?.querySelector('video')
        const timeText=scope?.querySelector('.xgplayer-time span:last-child')?.textContent?.trim()
        const seconds = timeText?.split(':').reduce((n,x)=>n*60+Number(x),0)
        const duration = Number.isFinite(video?.duration) ? video.duration : seconds>0 ? seconds : null
        const cover = video?.poster || media.find(item=>item.type==='image')?.url || ''
        const dateEl = scope?.querySelector(':scope > .date, :scope > time[datetime], .bottom-container .date, .note-content time[datetime]')
        const date = dateEl?.getAttribute('datetime') || clean(dateEl)
        const ip = scope?.querySelector('.ip-container, .ip-detail, .bottom-container .location')
        const label = clean(ip) || [...(scope?.children || [])]
          .filter(el => el.matches('span, p')).map(clean).find(text => /^IP属地[:：]/.test(text))
        const locationText = label?.replace(/^IP属地[:：]\\s*/, '')
        return { ...(${metadata})(meta.item, ${timestamp}), pictures: meta.pictures, pageUrl: location.origin + location.pathname, securityBlock, loginWall, notFound, title, desc, author, likes, likesPresent,
          collects, comments, tags, media, hasVideo, duration, cover, date, location: locationText }
      })()
    `
export function stripXhsAuthorDateSuffix(value) {
  const text = (value || '').replace(/\s+/g, ' ').trim()
  const stripped = text
    .replace(
      /\s*(?:\d{1,2}天前|\d+小时前|\d+分钟前|\d+秒前|刚刚|昨天|前天|\d+周前|\d+个月前|\d{1,2}-\d{1,2}|\d{4}-\d{1,2}-\d{1,2})$/u,
      '',
    )
    .trim()
  return stripped || text
}

// Numeric zero is evidence. A generic .count may instead be the selected
// sort metric and can never establish which field it belongs to.
function searchCounts(info, metricCount) {
  return {
    likes: metricCount(info?.likedCount ?? info?.liked_count),
    collects: metricCount(info?.collectedCount ?? info?.collected_count),
    comments: metricCount(info?.commentCount ?? info?.comment_count),
  }
}

// The results can scroll inside a panel or in the document itself.
export function searchScroll(top = null) {
  const card = document.querySelector('section a.cover,section a[href*="/search_result/"]')
  let area = card?.parentElement
  while (area) {
    if (
      area.scrollHeight > area.clientHeight &&
      /^(auto|scroll|overlay)$/.test(getComputedStyle(area).overflowY)
    )
      break
    area = area.parentElement
  }
  area ??= document.scrollingElement
  if (top === null) return area?.scrollTop || 0
  if (!area || area.scrollTop === top) return false
  const before = area.scrollTop
  area.scrollTo({ top, behavior: 'instant' })
  return before !== area.scrollTop
}

function extractSearchRows(webHost) {
  const normalizeUrl = (href) => {
    if (!href) return ''
    try {
      const parsed = new URL(href, `https://${webHost}/`)
      if (
        parsed.protocol !== 'https:' ||
        parsed.username ||
        parsed.password ||
        parsed.port ||
        parsed.hostname.toLowerCase() !== webHost.toLowerCase()
      )
        return ''
      return parsed.href
    } catch {
      return ''
    }
  }
  const cleanText = (value) => (value || '').replace(/\s+/g, ' ').trim()
  const isVisibleNote = (el) => {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const style = getComputedStyle(el)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  const results = []
  const seen = new Set()
  const scrollTop = searchScroll()
  // Note containers: legacy `section.note-item` first, fallback to any
  // `<section>` wrapping a search-result/explore link (#1506 reports the
  // class being dropped on some xhs renders).
  const collectNoteCards = () => {
    const classMatches = document.querySelectorAll('section.note-item')
    if (classMatches.length > 0) return classMatches
    const sections = new Set()
    for (const a of document.querySelectorAll('a[href*="/search_result/"], a[href*="/explore/"]')) {
      const section = a.closest('section')
      if (section) sections.add(section)
    }
    return sections
  }
  for (const el of collectNoteCards()) {
    // Skip "related searches" sections
    if (el.classList?.contains('query-note-item')) continue
    if (!isVisibleNote(el)) continue
    const titleEl = el.querySelector('.title, .note-title, a.title, .footer .title span')
    const nameEl = el.querySelector('a.author .name, .author-name, .nick-name, .name')
    const authorWrapEl = el.querySelector('a.author')
    let author = cleanText(nameEl?.textContent || '')
    if (!author && authorWrapEl) {
      const nameChild = authorWrapEl.querySelector('.name')
      author = nameChild
        ? cleanText(nameChild.textContent || '')
        : stripXhsAuthorDateSuffix(authorWrapEl.textContent || '')
    }
    // Prefer search_result link (preserves xsec_token) over generic /explore/ link
    const detailLinkEl =
      el.querySelector('a.cover.mask') ||
      el.querySelector('a[href*="/search_result/"]') ||
      el.querySelector('a[href*="/explore/"]') ||
      el.querySelector('a[href*="/note/"]')
    const authorLinkEl = el.querySelector('a.author, a[href*="/user/profile/"]')
    const url = normalizeUrl(detailLinkEl?.getAttribute('href') || '')
    if (!url) continue
    const key = url
    if (seen.has(key)) continue
    seen.add(key)
    // Fallback title: the new bare-section render keeps the note caption
    // inside the search_result anchor's first span, not in a class-named
    // .title element. Pull from there when the class-based pick is empty.
    let title = cleanText(titleEl?.textContent || '')
    if (!title) {
      const captionSpan = detailLinkEl?.querySelector('span')
      title = cleanText(captionSpan?.textContent || '')
    }
    const named = webHost === 'www.xiaohongshu.com'
    const rawLikes = cleanText(
      el.querySelector(
        named
          ? '.like-count, .like-wrapper .count, .like-lottie .count, .like .count'
          : '.count, .like-count',
      )?.textContent,
    )
    const likes = /^(?:赞|like|likes)$/i.test(rawLikes) ? '0' : rawLikes
    const snippet = cleanText(el.querySelector('.note-desc, .description, .footer .desc')?.textContent)
    const collects = cleanText(
      el.querySelector('[id="note-page-collect-board-guide"] .count, .collect-count')?.textContent,
    )
    const image = detailLinkEl?.querySelector('img')
    const cover = mediaUrl(image?.currentSrc) || mediaUrl(image?.src) || mediaUrl(image?.dataset?.src)
    results.push({
      ...(scrollTop > 0 ? { scrollTop } : {}),
      ...(cover ? { cover } : {}),
      title,
      ...(snippet && snippet !== title ? { snippet } : {}),
      date: cleanText(el.querySelector('.name-time-wrapper .time, .footer .date')?.textContent),
      author,
      ...(named
        ? searchCounts({
            likedCount: likes,
            collectedCount: collects === '收藏' ? '0' : collects,
            commentCount: el.querySelector('.comment-count, .comment-wrapper .count')?.textContent,
          })
        : { likes: likes || '0' }),
      url,
      author_url: normalizeUrl(authorLinkEl?.getAttribute('href') || ''),
    })
  }
  return results
}
const SEARCH_CARD_HELPERS_JS = `
    const searchScroll = ${searchScroll};
    const mediaUrl = ${mediaUrl};
    const searchCounts = info => (${searchCounts})(info, ${metricCount});
    const stripXhsAuthorDateSuffix = ${stripXhsAuthorDateSuffix};
    const extractSearchRows = ${extractSearchRows};
`
export function buildSearchExtractJs(webHost) {
  return `
      (() => {
        ${SEARCH_CARD_HELPERS_JS}
        return extractSearchRows(${JSON.stringify(webHost)});
      })()
    `
}
export const XHS_PROFILE_HREF_SELECTOR =
  '.author-wrapper a[href*="/user/profile/"], a.name[href*="/user/profile/"], a.user-name[href*="/user/profile/"], a[href*="/user/profile/"]'
export function parseXhsLikeCountText(value) {
  const integerRe = /^(?:\d+|\d{1,3}(?:[,，]\d{3})+)\+?$/u
  const shortformRe = /^((?:\d+|\d{1,3}(?:[,，]\d{3})+)(?:\.\d+)?)([wWkK万千])\+?$/u
  const raw = String(value ?? '').replace(/\s+/g, '')
  if (!raw) return 0
  if (integerRe.test(raw)) return Number(raw.replace(/[,+，]/g, ''))
  const short = raw.match(shortformRe)
  if (!short) return 0
  const numeric = Number(short[1].replace(/[,，]/g, ''))
  if (!Number.isFinite(numeric)) return 0
  const unit = short[2].toLowerCase()
  const multiplier = unit === 'w' || unit === '万' ? 10000 : 1000
  return Math.round(numeric * multiplier)
}

/**
 * The note's total comment count as the page states it: the comments header
 * ("共 3528 条评论") when rendered, else the interaction-bar count ("1.2万").
 * The bar's zero-count placeholder ("评论") and "暂无评论" are 0. Anything
 * unrecognised is null (unknown), never 0 — a misread 0 would skip the
 * comment scroll and pass an empty load off as "no comments". Self-contained
 * apart from parseXhsLikeCountText, since both are injected into the
 * page-side extractor.
 */
export function parseXhsCommentTotal(headerText, barText) {
  // parseXhsLikeCountText reads any shape it does not know as 0; only a
  // literal zero may become 0 here.
  const count = (raw) => {
    const n = parseXhsLikeCountText(raw)
    return n === 0 && !/^0+$/.test(raw) ? null : n
  }
  const header = String(headerText ?? '').replace(/\s+/g, '')
  const fromHeader = header.match(/共([\d,，.]+[wWkK万千]?)条评论/u)
  if (fromHeader) return count(fromHeader[1])
  const fromEnglishHeader = header.match(/^(?:total)?~?([\d,，.]+[wWkK万千]?)comments?$/iu)
  if (fromEnglishHeader) return count(fromEnglishHeader[1])
  if (/暂无评论/u.test(header) || /^nocomments?$/i.test(header)) return 0
  const bar = String(barText ?? '').replace(/\s+/g, '')
  if (bar === '评论') return 0
  if (!/^[\d,，.]+[wWkK万千]?\+?$/u.test(bar)) return null
  return count(bar)
}
