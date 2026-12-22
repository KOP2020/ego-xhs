// Compare two local CLI results. Output counts only, never note text, names or URLs.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const clean = (text) => (text || '').trim().replace(/\s+/gu, ' ')
const rows = (data) => data.results ?? [data]
export function compare(reference, candidate) {
  if (
    !reference.session ||
    candidate.session !== reference.session ||
    reference.error ||
    candidate.error
  )
    throw Error('需要同一会话中成功读取的两份结果')
  const originals = rows(reference)
  if (!originals.length || originals.some((r) => r.error || !r.ref || typeof r.desc !== 'string'))
    throw Error('基准需要带 ref 和 desc 的 read 完整输出')
  const byRef = new Map(originals.map((r) => [r.ref, r]))
  if (byRef.size !== originals.length) throw Error('基准中存在重复编号')
  const totals = {
    expected: byRef.size,
    returned: rows(candidate).length,
    errors: 0,
    missing: 0,
    unexpected: 0,
    truncated: 0,
    empty: 0,
    titleMatches: 0,
    textMatches: 0,
    elapsed_ms: candidate.stats?.elapsed_ms,
    cache_hits: candidate.stats?.cache_hits,
  }
  for (const row of rows(candidate)) {
    if (row.error) {
      totals.errors++
      continue
    }
    const ref = byRef.get(row.ref)
    if (!ref) {
      totals.unexpected++
      continue
    }
    byRef.delete(row.ref)
    if (clean(row.title) === clean(ref.title)) totals.titleMatches++
    const text = clean(row.text ?? row.desc)
    if (row.truncated) totals.truncated++
    if (!text) totals.empty++
    else if (!row.truncated && text === clean(ref.desc)) totals.textMatches++
  }
  totals.missing = byRef.size
  return totals
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  if (args.length < 2) throw Error('node compare.mjs REFERENCE CANDIDATE [...]')
  const [base, ...others] = args.map((p) => JSON.parse(readFileSync(p, 'utf8')))
  for (const data of others) console.log(JSON.stringify(compare(base, data)))
}
