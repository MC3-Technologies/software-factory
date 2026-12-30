// Decides whether triage's answer may become issues. The agent proposes, this script enforces.
// Usage: node check.mjs <workspace>
//   reads  <workspace>/ticket.json, config.json, decision.json and the clones in repos/
//   writes <workspace>/out/result.json, summary.md and, only when they are allowed, issue-1.md and so on
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { conventional } from '../build/issue.mjs'

const SECTIONS = ['Background', 'Goals', 'Non-Goals', 'Design Decisions', 'Spec', 'Shipping to main', 'Acceptance Criteria']
const CHECKS = ['clear', 'located', 'small', 'checkable']
const MAX_BODY = 50_000
const MAX_ISSUES = 3

const section = (body, name) => {
  const lines = body.split('\n')
  const start = lines.findIndex((l) => l.trim() === `## ${name}`)
  if (start < 0) return null
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => /^##? /.test(l))
  return rest.slice(0, end < 0 ? undefined : end).join('\n').trim()
}

/** Every rule the answer breaks. Empty means its issues may be created. */
export function problems(d, { ticket, repos, fileExists }) {
  const out = []
  for (const c of CHECKS) if (d.checks[c]?.pass !== true) out.push(`"${c}" is not a yes: ${d.checks[c]?.why ?? 'missing'}`)
  if (d.issues.length < 1 || d.issues.length > MAX_ISSUES) out.push(`a ticket becomes 1 to ${MAX_ISSUES} issues, got ${d.issues.length}`)
  const targets = new Set(d.issues.map((i) => i.repo))
  if (d.repos_touched.some((r) => !targets.has(r))) out.push(`every repo that changes needs its own issue, but the change touches: ${d.repos_touched.join(', ')}`)

  const added = new Set()
  d.issues.forEach((issue, i) => {
    const found = issueProblems(issue, { ticket, repos, fileExists: (repo, path) => added.has(`${repo}/${path}`) || fileExists(repo, path) })
    out.push(...(d.issues.length > 1 ? found.map((p) => `issue ${i + 1}: ${p}`) : found))
    // A later issue may change a file that an earlier one adds.
    for (const f of issue.files) if (f.new) added.add(`${issue.repo}/${f.path}`)
  })
  return out
}

function issueProblems({ repo, level, title, body, files }, { ticket, repos, fileExists }) {
  const out = []
  if (![1, 2].includes(level)) out.push(`level ${level} is out of scope (only 1 and 2 are taken)`)
  if (!repos.includes(repo)) out.push(`"${repo}" is not a repo in the config`)

  const existing = files.filter((f) => !f.new)
  if (!existing.length) out.push('no existing file to change is named')
  if (repos.includes(repo)) {
    for (const f of existing) if (!fileExists(repo, f.path)) out.push(`file not found in ${repo}: ${f.path}`)
  }

  if (!title.trim() || title.length > 200 || title.includes('\n')) out.push('the title must be one line of 1 to 200 characters')
  if (body.length > MAX_BODY) out.push(`the spec is longer than ${MAX_BODY} characters`)
  for (const s of SECTIONS) if (!section(body, s)) out.push(`the spec has no "${s}" section, or it is empty`)
  const criteria = (section(body, 'Acceptance Criteria') ?? '').match(/^- \[ \] \S/gm)?.length ?? 0
  if (criteria < 1 || criteria > 7) out.push(`the spec needs 1 to 7 acceptance criteria, got ${criteria}`)
  if (/\b(TBD|TODO)\b/.test(body) || section(body, 'Open Questions')) out.push('the spec leaves something undecided')
  // The factory adds these lines itself, and they can start builds.
  if (/^\*\*(After|Next)\*\*:/m.test(body)) out.push('the spec names the next or previous issue itself')

  const emails = `${ticket.title}\n${ticket.description}`.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []
  const issueText = `${title}\n${body}`.toLowerCase()
  if (emails.some((e) => issueText.includes(e.toLowerCase()))) out.push('the spec repeats an email address from the ticket')
  return out
}

export function render(issue, ticket, date) {
  return `# ${issue.title.trim()}

**Status**: ready
**Spec Mode**: implementation-ready
**Date Started**: ${date}
**Source**: Ticket ${ticket.ref}
${issue.touches.length ? `**Touches**: ${issue.touches.join(', ')}\n` : ''}
---

${issue.body.trim()}
`
}

export function summarize(d, outcome, broken) {
  const cell = (s) => String(s).replaceAll('|', '\\|').replaceAll('\n', ' ')
  const heading = { create: 'In scope', skip: 'Out of scope', rejected: 'Not created: triage said yes, but the rules did not pass' }
  return [
    `### ${heading[outcome]}`,
    '',
    d.reason,
    '',
    `Level ${d.level}, repos: ${d.repos_touched.join(', ') || 'none'}`,
    ...(d.issues.length > 1 ? ['', 'Built in this order:', '', ...d.issues.map((i) => `1. ${i.repo}, level ${i.level}: ${i.title}`)] : []),
    '',
    '| Check | Pass | Why |',
    '| --- | --- | --- |',
    ...CHECKS.map((c) => `| ${c} | ${d.checks[c]?.pass ? 'yes' : 'no'} | ${cell(d.checks[c]?.why ?? '')} |`),
    '',
    ...(broken.length ? ['**Rules not met**', '', ...broken.map((b) => `- ${b}`), ''] : []),
  ].join('\n')
}

function main(dir) {
  const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))
  const [ticket, config, d] = [read('ticket.json'), read('config.json'), read('decision.json')]
  const broken =
    d.decision === 'create'
      ? problems(d, {
          ticket,
          repos: Object.values(config.platforms),
          fileExists: (repo, path) => !normalize(path).startsWith('..') && existsSync(join(dir, 'repos', repo, path)),
        })
      : []
  const outcome = d.decision !== 'create' ? 'skip' : broken.length ? 'rejected' : 'create'

  for (const i of d.issues) i.title = conventional(i.title.trim(), [i.type])
  const out = join(dir, 'out')
  mkdirSync(out, { recursive: true })
  const issues = d.issues.map((i) => ({ repo: i.repo, title: i.title, labels: [i.type, `diff. ${i.level}`] }))
  const level = Math.max(d.level, ...d.issues.map((i) => i.level))
  const repos = [...new Set(issues.map((i) => i.repo))].join(',')
  writeFileSync(join(out, 'result.json'), JSON.stringify({ outcome, repos, level, issues, broken, decision: d }, null, 2))
  let summary = summarize(d, outcome, broken)
  if (outcome === 'create') {
    d.issues.forEach((issue, i) => {
      const text = render(issue, ticket, new Date().toISOString().slice(0, 10))
      writeFileSync(join(out, `issue-${i + 1}.md`), text)
      summary += `\n<details><summary>Issue ${i + 1}, in ${issue.repo}</summary>\n\n${text}\n</details>\n`
    })
  }
  writeFileSync(join(out, 'summary.md'), summary)
  console.log(outcome, broken)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2])
