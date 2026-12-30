// Commits the patch through GitHub's API and opens a draft PR in the first round.
// Usage: GH_TOKEN=... node publish.mjs <repo dir> <patch file>
//   env: REPO, BRANCH, BASE_BRANCH, HEAD (the commit the patch was made from), KIT, ROUND
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { api, commit } from './github.mjs'
import { conventional } from './issue.mjs'
import { previousNote } from './links.mjs'
import { applyPatch, problems } from './patch.mjs'

const { REPO, BRANCH, BASE_BRANCH, HEAD, KIT, ROUND, GITHUB_OUTPUT } = process.env
const [dir, patch] = process.argv.slice(2)
const read = (f) => (existsSync(join(KIT, f)) ? JSON.parse(readFileSync(join(KIT, f), 'utf8')) : null)

const files = applyPatch(dir, patch)
const broken = problems(files)
if (broken.length) throw new Error(broken.join('\n'))

const issue = read('issue.json')
const title = conventional(issue.title, issue.labels.map((l) => l.name))
const message = `${title} (#${issue.number})${ROUND === '1' ? '' : `, round ${ROUND}`}`
const sha = commit({ repo: REPO, dir, files, message, parents: [HEAD] })

// Not forced: if someone pushed to the branch meanwhile, this fails instead of losing their work.
if (ROUND === '1') api('POST', `repos/${REPO}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha })
else api('PATCH', `repos/${REPO}/git/refs/heads/${BRANCH}`, { sha, force: false })
appendFileSync(GITHUB_OUTPUT, `head=${sha}\n`)

if (ROUND === '1') {
  // The PR this one builds on may have merged during the build, and its branch been deleted.
  const branches = api('GET', `repos/${REPO}/git/matching-refs/heads/${BASE_BRANCH}`)
  const base = branches.some((b) => b.ref === `refs/heads/${BASE_BRANCH}`) ? BASE_BRANCH : api('GET', `repos/${REPO}`).default_branch
  const pr = api('POST', `repos/${REPO}/pulls`, {
    title,
    head: BRANCH,
    base,
    body: `${previousNote(read('previous/pr.json'))}Closes #${issue.number}\n\nThe factory is still checking this. It leaves draft when it's ready for review.`,
    draft: true,
  })
  appendFileSync(GITHUB_OUTPUT, `pr=${pr.number}\n`)
}
