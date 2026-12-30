// Turns one round's results into the next step, and writes what the next round must fix.
// Usage: node settle.mjs <round dir>
//   reads  issue.json, code.json, and when they exist guard.txt, check.json, check.log, review.json, accept.json
//   writes result.json and feedback.md
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { criteria } from './issue.mjs'

/** `next` is `done`, `fix` (another round could help) or `stop` (a person has to decide). */
export function settle({ issue, code, guard = '', check, review, accept }) {
  const answers = new Map((accept?.criteria ?? []).map((c) => [c.number, c]))
  const base = {
    summary: code.summary,
    deviations: code.deviations,
    checksPassed: check?.passed ?? false,
    preview: accept?.preview ?? 'none',
    findings: review?.findings ?? [],
    // Every criterion in the issue gets a row, whatever the agent left out.
    criteria: criteria(issue.body).map((text, i) => {
      const { result = 'unchecked', evidence = '' } = answers.get(i + 1) ?? {}
      return { number: i + 1, text, result, evidence }
    }),
  }
  if (code.outcome === 'blocked') return { ...base, next: 'stop', reason: code.question }
  if (guard.trim()) return { ...base, next: 'stop', reason: guard.trim() }
  const failed =
    !base.checksPassed ||
    base.findings.some((f) => f.severity === 'blocking') ||
    base.criteria.some((c) => c.result === 'fail')
  return { ...base, next: failed ? 'fix' : 'done', reason: '' }
}

export function feedback(r, log = '') {
  const blocking = r.findings.filter((f) => f.severity === 'blocking')
  const failed = r.criteria.filter((c) => c.result === 'fail')
  return [
    '# What the last round got wrong',
    ...(r.checksPassed ? [] : ['', '## The checks failed', '', 'The end of the log:', '', '``````', log.split('\n').slice(-200).join('\n'), '``````']),
    ...(blocking.length ? ['', '## The review found problems', '', ...blocking.map((f) => `- \`${f.file}\`: ${f.issue} Suggested fix: ${f.fix}`)] : []),
    ...(failed.length ? ['', '## Criteria that failed', '', ...failed.map((c) => `- ${c.number}. ${c.text}\n  What happened: ${c.evidence}`)] : []),
    '',
  ].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2]
  const text = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '')
  const json = (f) => (text(f) ? JSON.parse(text(f)) : undefined)
  const result = settle({
    issue: json('issue.json'),
    code: json('code.json'),
    guard: text('guard.txt'),
    check: json('check.json'),
    review: json('review.json'),
    accept: json('accept.json'),
  })
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2))
  writeFileSync(join(dir, 'feedback.md'), feedback(result, text('check.log')))
  console.log(result.next)
}
