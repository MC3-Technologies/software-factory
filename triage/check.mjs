// Decides whether triage's answer may become an issue. The agent proposes, this script enforces.
// Usage: node check.mjs <workspace>
//   reads  <workspace>/ticket.json, config.json, decision.json and the clones in repos/
//   writes <workspace>/out/result.json, summary.md and, only when an issue is allowed, issue.md
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const SECTIONS = ['Background', 'Goals', 'Non-Goals', 'Design Decisions', 'Spec', 'Shipping to main', 'Acceptance Criteria']
const CHECKS = ['clear', 'located', 'small', 'checkable']
const MAX_BODY = 50_000

const section = (body, name) => {
  const lines = body.split('\n')
  const start = lines.findIndex((l) => l.trim() === `## ${name}`)
  if (start < 0) return null
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => /^##? /.test(l))
  return rest.slice(0, end < 0 ? undefined : end).join('\n').trim()
}

/** Every rule the answer breaks. Empty means an issue may be created. */
export function problems(d, { ticket, repos, fileExists }) {
  const out = []
  if (![1, 2].includes(d.level)) out.push(`level ${d.level} is out of scope (only 1 and 2 are taken)`)
  if (!repos.includes(d.repo)) out.push(`"${d.repo}" is not a repo in the config`)
  if (d.repos_touched.length !== 1 || d.repos_touched[0] !== d.repo) {
    out.push(`the change must touch exactly one repo, got: ${d.repos_touched.join(', ') || 'none'}`)
  }
  for (const c of CHECKS) if (d.checks[c]?.pass !== true) out.push(`"${c}" is not a yes: ${d.checks[c]?.why ?? 'missing'}`)

  const existing = d.files.filter((f) => !f.new)
  if (!existing.length) out.push('no existing file to change is named')
  if (repos.includes(d.repo)) {
    for (const f of existing) if (!fileExists(d.repo, f.path)) out.push(`file not found in ${d.repo}: ${f.path}`)
  }

  const { title, body } = d.issue
  if (!title.trim() || title.length > 200 || title.includes('\n')) out.push('the title must be one line of 1 to 200 characters')
  if (body.length > MAX_BODY) out.push(`the spec is longer than ${MAX_BODY} characters`)
  for (const s of SECTIONS) if (!section(body, s)) out.push(`the spec has no "${s}" section, or it is empty`)
  const criteria = (section(body, 'Acceptance Criteria') ?? '').match(/^- \[ \] \S/gm)?.length ?? 0
  if (criteria < 1 || criteria > 7) out.push(`the spec needs 1 to 7 acceptance criteria, got ${criteria}`)
  if (/\b(TBD|TODO)\b/.test(body) || section(body, 'Open Questions')) out.push('the spec leaves something undecided')

  const emails = `${ticket.title}\n${ticket.description}`.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []
  const issueText = `${title}\n${body}`.toLowerCase()
  if (emails.some((e) => issueText.includes(e.toLowerCase()))) out.push('the spec repeats an email address from the ticket')
  return out
}

export function render(d, ticket, date) {
  return `# ${d.issue.title.trim()}

**Status**: ready
**Spec Mode**: implementation-ready
**Date Started**: ${date}
**Source**: Ticket ${ticket.ref}
${d.touches.length ? `**Touches**: ${d.touches.join(', ')}\n` : ''}
---

${d.issue.body.trim()}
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
    `Level ${d.level}, repo: ${d.repos_touched.join(', ') || 'none'}`,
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

  const out = join(dir, 'out')
  mkdirSync(out, { recursive: true })
  const labels = [d.issue.type, `diff. ${d.level}`]
  writeFileSync(join(out, 'result.json'), JSON.stringify({ outcome, repo: d.repo, title: d.issue.title.trim(), labels, broken, decision: d }, null, 2))
  let summary = summarize(d, outcome, broken)
  if (outcome === 'create') {
    const issue = render(d, ticket, new Date().toISOString().slice(0, 10))
    writeFileSync(join(out, 'issue.md'), issue)
    summary += `\n<details><summary>Issue text</summary>\n\n${issue}\n</details>\n`
  }
  writeFileSync(join(out, 'summary.md'), summary)
  console.log(outcome, broken)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2])
