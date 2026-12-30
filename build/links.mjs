// Issues in a chain name each other: `**After**: owner/repo#1` and `**Next**: owner/repo#2`.
// Usage: node links.mjs <issue.json> <After|Next> <bot login> <owner>
//   prints "owner/repo number", or nothing
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * The linked issue. A link can start a build in another repo, so it only counts in an
 * issue the factory itself created, and only within the same owner.
 */
export function link(issue, name, bot, owner) {
  if (issue.user?.login !== bot) return null
  const [, repo, number] = issue.body?.match(new RegExp(`^\\*\\*${name}\\*\\*: ([\\w.-]+/[\\w.-]+)#(\\d+)\\s*$`, 'm')) ?? []
  return repo?.split('/')[0].toLowerCase() === owner.toLowerCase() ? { repo, number: Number(number) } : null
}

/** Goes on a PR that builds on another. The comment is how follow.mjs finds that PR again. */
export const previousNote = (p) =>
  p && !p.merged
    ? `> [!IMPORTANT]\n> **Merge ${p.repo}#${p.number} first.** This was built on its commit ${p.sha}.\n<!-- factory-previous: ${p.repo}#${p.number}@${p.sha} -->\n\n`
    : ''

export function previousOf(prBody) {
  const [, repo, number, sha] = prBody?.match(/<!-- factory-previous: ([\w.-]+\/[\w.-]+)#(\d+)@([0-9a-f]{40}) -->/) ?? []
  return repo ? { repo, number: Number(number), sha } : null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, name, bot, owner] = process.argv.slice(2)
  const found = link(JSON.parse(readFileSync(file, 'utf8')), name, bot, owner)
  if (found) console.log(`${found.repo} ${found.number}`)
}
