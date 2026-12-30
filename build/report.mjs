// Writes the PR's final description.
// Usage: RUN_URL=... PREVIEW_URL=... node report.mjs <kit dir> <result.json of each round, in order>
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { previousNote } from './links.mjs'

const cell = (s) => String(s).replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ')
const RESULTS = { pass: 'Passed on the preview', tested: 'Passed by test', fail: '**Failed**', manual: 'Check by hand', unchecked: 'Not checked' }
const list = (title, items) => (items.length ? ['', `## ${title}`, '', ...items.map((i) => `- ${i}`)] : [])

/** The result that describes what's on the PR. A round that stopped published nothing, so the one before it does. */
export function latest(results) {
  const last = results.at(-1)
  return last.next === 'stop' && results.length > 1 ? { ...results.at(-2), next: 'stop', reason: last.reason } : last
}

export function report(issue, r, { runUrl, previewUrl, rounds, previous }) {
  const touches = issue.body?.match(/^\*\*Touches\*\*:\s*(.+)$/im)?.[1].trim()
  const blocking = r.findings.filter((f) => f.severity === 'blocking')
  const count = (result) => r.criteria.filter((c) => c.result === result).length
  const warnings = [
    ...(r.next === 'stop' ? [`The factory stopped before it finished: ${cell(r.reason)}`] : []),
    ...(r.checksPassed ? [] : ['Lint, typecheck or tests fail.']),
    ...(count('fail') ? [`${count('fail')} of ${r.criteria.length} acceptance criteria fail.`] : []),
    ...(count('unchecked') ? [`${count('unchecked')} of ${r.criteria.length} acceptance criteria weren't checked.`] : []),
    ...(blocking.length ? [`The review has ${blocking.length} open blocking finding(s).`] : []),
    ...(r.preview === 'failed' ? ["The preview didn't deploy, so nothing was checked in a browser."] : []),
  ]
  const finding = (f) => `\`${f.file}\`: ${cell(f.issue)} Suggested fix: ${cell(f.fix)}`
  return previousNote(previous) + [
    ...(warnings.length ? ['> [!WARNING]', `> **Not ready to merge** after ${rounds} round(s).`, ...warnings.map((w) => `> - ${w}`), ''] : []),
    ...(touches ? ['> [!IMPORTANT]', `> This touches **${touches}**.`, ''] : []),
    `Closes #${issue.number}`,
    '',
    '## Summary',
    '',
    r.summary,
    '',
    '## Validation',
    '',
    '| # | Criterion | Result | Evidence |',
    '| --- | --- | --- | --- |',
    ...r.criteria.map((c) => `| ${c.number} | ${cell(c.text)} | ${RESULTS[c.result]} | ${cell(c.evidence)} |`),
    '',
    `Lint, typecheck and tests, run again on a clean machine: ${r.checksPassed ? 'passed' : '**failed**'}.`,
    ...list('Check by hand before merging', r.criteria.filter((c) => c.result === 'manual').map((c) => `[ ] ${c.number}. ${cell(c.text)}: ${cell(c.evidence)}`)),
    ...list('Blocking review findings', blocking.map(finding)),
    ...list('Smaller review findings', r.findings.filter((f) => f.severity !== 'blocking').map(finding)),
    ...list('Differences from the spec', r.deviations.map(cell)),
    '',
    `[Factory run, with logs and screenshots](${runUrl})${previewUrl ? ` · [Preview](${previewUrl})` : ''}`,
    '',
  ].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [kit, ...files] = process.argv.slice(2)
  const json = (f) => JSON.parse(readFileSync(f, 'utf8'))
  const previousFile = join(kit, 'previous/pr.json')
  const previous = existsSync(previousFile) ? json(previousFile) : null
  const results = files.map(json)
  const { RUN_URL, PREVIEW_URL } = process.env
  process.stdout.write(report(json(join(kit, 'issue.json')), latest(results), { runUrl: RUN_URL, previewUrl: PREVIEW_URL, rounds: results.length, previous }))
}
