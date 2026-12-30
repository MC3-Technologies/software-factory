// Decides whether a labelled issue is ready to build, before any AI runs.
// Usage: node issue.mjs <issue.json>   the issue as GitHub's REST API returns it
// Prints one line per problem. Nothing printed means it can be built.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const LEVELS = ['diff. 1', 'diff. 2']

/** The acceptance criteria, in order. Their positions are the numbers used everywhere else. */
export function criteria(body) {
  const lines = (body ?? '').split(/\r?\n/)
  const start = lines.findIndex((l) => /^##+ Acceptance Criteria\s*$/i.test(l))
  if (start < 0) return []
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => /^##? /.test(l))
  return rest.slice(0, end < 0 ? undefined : end).flatMap((l) => l.match(/^\s*[-*] \[[ xX]\] (.+)$/)?.[1].trim() ?? [])
}

/** The title as a conventional commit. One a person wrote without a type gets it from the label. */
export const conventional = (title, labels) =>
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^()]+\))?!?: \S/.test(title) ? title : `${labels.includes('bug') ? 'fix' : 'feat'}: ${title}`

export function problems(issue) {
  const out = []
  const body = issue.body ?? ''
  const labels = issue.labels.map((l) => l.name)
  if (issue.pull_request) out.push('This is a pull request, not an issue.')
  if (issue.state !== 'open') out.push('The issue is closed.')
  if (labels.filter((l) => LEVELS.includes(l)).length !== 1 || labels.some((l) => /^diff\. [3-5]$/.test(l))) {
    out.push('It needs exactly one level label, `diff. 1` or `diff. 2`. The factory takes nothing bigger.')
  }
  if (!criteria(body).length) out.push('It has no `## Acceptance Criteria` section with `- [ ]` items, so there is nothing to check the work against.')
  if (/^\*\*Status\*\*:\s*(?!ready\b)\S/im.test(body)) out.push('Its `**Status**` is not `ready`.')
  if (/^\*\*Spec Mode\*\*:\s*learning/im.test(body)) out.push('It is a learning-mode spec, so its design belongs to a developer.')
  if (/^\*\*Twin\*\*:/im.test(body)) out.push('It has a twin in another repo. The factory builds one repo at a time.')
  if (issue.sub_issues_summary?.total) out.push('It has sub-issues. Label the one to build instead.')
  return out
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const p of problems(JSON.parse(readFileSync(process.argv[2], 'utf8')))) console.log(`- ${p}`)
}
