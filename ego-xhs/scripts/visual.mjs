import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveInput } from './catalog.mjs'
import { download, imageDir, digest } from './downloads.mjs'
import { imagesFor } from './records.mjs'
import { skim, fetchPage } from './skim.mjs'
import { check } from './shared.mjs'

// Run in a private JS world on an existing task tab. Never put pixels in the page DOM.
// Draw one source at a time, so memory is bounded by one decoded image and the output.
export async function paint({ bytes, label, slot, count, region, size, last }) {
  const sheet = !!count
  const columns = Math.ceil(Math.sqrt(count || 1))
  const data = Uint8Array.fromBase64
    ? Uint8Array.fromBase64(bytes)
    : Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))
  const img = await createImageBitmap(new Blob([data]))
  try {
    const [x, y, w, h] = region || [0, 0, img.width, img.height]
    if (x + w > img.width || y + h > img.height)
      return { error: '裁剪区域超出原图 ' + img.width + '×' + img.height }
    const scale = sheet ? Math.min(320 / w, 360 / h) : size ? size / Math.max(w, h) : 1
    const width = Math.max(1, Math.round(w * scale)),
      height = Math.max(1, Math.round(h * scale))
    if (!sheet && width * height > 18000000) return { error: '输出过大，请指定 --size' }
    if (!slot) {
      const canvas = document.createElement('canvas')
      canvas.width = sheet ? columns * 344 : width
      canvas.height = sheet ? Math.ceil(count / columns) * 410 : height
      globalThis.xhsSheet = canvas
      const g = canvas.getContext('2d')
      g.fillStyle = '#fff'
      g.fillRect(0, 0, canvas.width, canvas.height)
      g.imageSmoothingQuality = 'high'
    }
    const canvas = globalThis.xhsSheet,
      g = canvas.getContext('2d')
    const left = (slot % columns) * 344,
      top = Math.floor(slot / columns) * 410
    if (sheet) {
      g.fillStyle = '#f1f3f6'
      g.fillRect(left + 5, top + 4, 334, 402)
      g.fillStyle = '#122235'
      g.font = 'bold 21px sans-serif'
      g.fillText(label, left + 14, top + 28)
      g.fillStyle = '#526276'
      g.font = '16px sans-serif'
      g.textAlign = 'right'
      g.fillText(img.width + ' × ' + img.height, left + 328, top + 27)
      g.textAlign = 'left'
    }
    g.drawImage(
      img,
      x,
      y,
      w,
      h,
      sheet ? left + (344 - width) / 2 : 0,
      sheet ? top + 37 + (360 - height) / 2 : 0,
      width,
      height,
    )
    const out = { source_width: img.width, source_height: img.height }
    if (last) {
      out.width = canvas.width
      out.height = canvas.height
      out.jpeg = canvas.toDataURL('image/jpeg', 0.93).split(',')[1]
      delete globalThis.xhsSheet
    }
    return out
  } finally {
    img.close()
  }
}

// page.evaluate shares a JS environment with site code. Isolate both the decoder
// and the in-progress canvas, including when a sheet spans several different posts.
async function imagePage(ctx) {
  const tabs = await ctx.task.tabs()
  const tab = tabs.find(
    (t) => t.openedBy !== 'unknown' && Object.values(ctx.state.tabs).includes(t.label),
  )
  if (!tab) throw Error('没有可用的任务标签页')
  const p = ctx.task.page(tab.label)
  await check(p)
  return p
}

async function renderer(ctx, p) {
  const { frameTree } = await p.cdp('Page.getFrameTree')
  const { executionContextId: contextId } = await p.cdp('Page.createIsolatedWorld', {
    frameId: frameTree.frame.id,
    worldName: 'ego-xhs-images',
  })
  return async (path, options) => {
    const bytes = await readFile(path, 'base64')
    const { result, exceptionDetails } = await p.cdp('Runtime.evaluate', {
      contextId,
      expression: '(' + paint + ')(' + JSON.stringify({ ...options, bytes }) + ')',
      awaitPromise: true,
      returnByValue: true,
    })
    if (exceptionDetails || !result?.value) throw Error('浏览器无法处理这张图片')
    if (result.value.error) throw Error(result.value.error)
    ctx.stats.images_rendered = (ctx.stats.images_rendered || 0) + 1
    return result.value
  }
}

async function writeOutput(dir, out) {
  const { jpeg, width, height } = out
  if (!jpeg) throw Error('没有生成图片')
  const path = join(dir, digest(jpeg) + '.jpg')
  await writeFile(path, Buffer.from(jpeg, 'base64'), { mode: 0o600 })
  return { path, width, height }
}

export async function visual(ctx, inputs, mode) {
  const { state, opts } = ctx
  const covers = mode === 'covers',
    sheet = covers || mode === 'gallery'
  const requests = inputs.map((input) => {
    const [ref, index] = input.split('.')
    return { ref: Number(ref), index: Number(index), id: resolveInput(state, ref) }
  })
  const items = [],
    errors = []
  let fetchTab,
    remaining = false
  for (const { ref, index, id } of requests) {
    if (covers) {
      items.push({ label: String(ref), image: { url: state.assets?.[id]?.cover } })
      continue
    }
    if (!imagesFor(state, id).length && !state.cache[id]?.note) {
      // Don't open subsequent notes just to compute the length of the next sheet.
      if (sheet && items.length >= (opts.offset ?? 0) + opts.limit) {
        remaining = true
        break
      }
      if (fetchTab === undefined) fetchTab = await fetchPage(ctx.task, state)
      try {
        await skim({ ...ctx, fetchPage: fetchTab, opts: { ...opts, chars: 1 } }, id)
        if (!imagesFor(state, id).length && !state.cache[id]?.note) {
          await skim({ ...ctx, opts: { ...opts, chars: 1, refresh: true, transport: 'page' } }, id)
        }
      } catch (e) {
        if (e.blocked || !/^(落地页|正文未|页面等待超时)/.test(e.message)) throw e
        errors.push({ ref, error: e.message })
        continue
      }
    }
    const images = imagesFor(state, id)
    if (sheet) {
      if (!images.length) errors.push({ ref, error: '没有配图' })
      images.forEach((img, i) => items.push({ label: ref + '.' + (i + 1), image: img }))
    } else items.push({ label: ref + '.' + index, image: images[index - 1] })
  }
  const offset = opts.offset ?? 0
  const selected = sheet ? items.slice(offset, offset + opts.limit) : items
  if (!selected.length) throw Error(errors[0]?.error || 'offset 超出图片数量')
  const p = await imagePage(ctx)
  const render = sheet || opts.size || opts.region ? await renderer(ctx, p) : null
  const dir = await imageDir(ctx),
    files = []
  for (const { label, image } of selected) {
    try {
      files.push({ label, path: await download(ctx, dir, image, covers) })
    } catch (e) {
      if (e.blocked || !/^(缺少可用|图片请求|配图|单张配图)/.test(e.message)) throw e
      errors.push({ label, error: e.message })
    }
  }
  if (!files.length) throw Error(errors[0].error)
  const partial = errors.length ? { partial: true, errors } : {}
  if (!render) return { files, ...partial }
  const results = []
  for (const [i, file] of files.entries()) {
    const { label, path } = file
    const last = !sheet || i === files.length - 1
    const out = await render(path, {
      label,
      slot: sheet ? i : 0,
      count: sheet ? files.length : 0,
      region: opts.region,
      size: opts.size,
      last,
    })
    const { source_width, source_height } = out
    const info = { label, source_width, source_height }
    if (!sheet) results.push({ ...info, ...(await writeOutput(dir, out)) })
    else {
      results.push(info)
      if (last)
        return {
          ...(await writeOutput(dir, out)),
          items: results,
          total: remaining ? null : items.length,
          ...(remaining || offset + selected.length < items.length
            ? { next_offset: offset + selected.length }
            : {}),
          ...partial,
        }
    }
  }
  return { files: results, ...partial }
}
