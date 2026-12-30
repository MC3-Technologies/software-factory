import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conventional, criteria, problems as issueProblems } from './issue.mjs'
import { link, previousNote, previousOf } from './links.mjs'
import { applyPatch, git, problems as patchProblems } from './patch.mjs'
import { latest, report } from './report.mjs'
import { feedback, settle } from './settle.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const temp = () => mkdtempSync(join(tmpdir(), 'factory-build-'))
const body = `# Fix the date

**Status**: ready
**Spec Mode**: implementation-ready
**Touches**: auth

## Spec
- [ ] not a criterion

## Acceptance Criteria
- [ ] Any past date is accepted
- [ ] A future date is refused
`
const issue = (over = {}) => ({ number: 7, title: 'Fix the date', state: 'open', labels: [{ name: 'diff. 1' }, { name: 'factory' }], body, ...over })

test('a ready issue can be built, and its criteria are numbered in order', () => {
  assert.deepEqual(issueProblems(issue()), [])
  assert.deepEqual(criteria(body), ['Any past date is accepted', 'A future date is refused'])
  assert.deepEqual(criteria(body.replaceAll('\n', '\r\n')), criteria(body))
})

for (const [name, over, expected] of [
  ['closed', { state: 'closed' }, /closed/],
  ['a pull request', { pull_request: {} }, /pull request/],
  ['level 3', { labels: [{ name: 'diff. 3' }] }, /level label/],
  ['without a level', { labels: [] }, /level label/],
  ['without criteria', { body: '## Acceptance Criteria\nIt works.' }, /Acceptance Criteria/],
  ['a draft', { body: body.replace('ready', 'draft') }, /not `ready`/],
  ['a learning spec', { body: body.replace('implementation-ready', 'learning') }, /learning-mode/],
  ['half of a pair', { body: `**Twin**: acme/shop#1\n${body}` }, /twin/],
  ['an overview', { sub_issues_summary: { total: 2 } }, /sub-issues/],
  ['empty', { body: null }, /Acceptance Criteria/],
]) {
  test(`an issue that is ${name} is refused`, () => assert.match(issueProblems(issue(over)).join('\n'), expected))
}

test('a title gets a type only when it has none', () => {
  for (const t of ['feat: a', 'fix(api): a', 'feat(ui)!: a']) assert.equal(conventional(t, ['bug']), t)
  assert.equal(conventional('Date: wrong', ['bug']), 'fix: Date: wrong')
  assert.equal(conventional('Add a date', ['enhancement']), 'feat: Add a date')
})

/** A repo with one commit, and the patch that `edit` makes, saved the way the workflow saves it. */
function patched(edit) {
  const dir = temp()
  const repo = join(dir, 'repo')
  mkdirSync(join(repo, 'factory'), { recursive: true })
  const run = (...args) => git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
  run('init', '-q')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  writeFileSync(join(repo, 'old name.txt'), 'old\n')
  writeFileSync(join(repo, 'run.sh'), 'echo hi\n', { mode: 0o755 })
  writeFileSync(join(repo, 'factory/check.sh'), 'npm test\n')
  run('add', '-A')
  run('commit', '-qm', 'start')
  const head = run('rev-parse', 'HEAD')
  const work = join(dir, 'work')
  cpSync(repo, work, { recursive: true })
  edit(work)
  git(work, ['add', '-A'])
  const patch = join(dir, 'change.patch')
  writeFileSync(patch, git(work, ['diff', '--cached', '--binary', '--no-renames', head]))
  return { dir, repo, patch, head }
}
const refused = (edit) => {
  const { repo, patch } = patched(edit)
  return patchProblems(applyPatch(repo, patch)).join('\n')
}

test('a patch with edits, new, deleted, binary and executable files is allowed', () => {
  const { repo, patch } = patched((d) => {
    writeFileSync(join(d, 'a.txt'), 'two\n')
    writeFileSync(join(d, 'ünï code.bin'), Buffer.from([0, 255, 10, 0]))
    writeFileSync(join(d, 'run.sh'), 'echo bye\n')
    rmSync(join(d, 'old name.txt'))
  })
  const files = applyPatch(repo, patch)
  assert.deepEqual(patchProblems(files), [])
  assert.deepEqual(files.map((f) => [f.path, f.mode]), [['a.txt', '100644'], ['old name.txt', null], ['run.sh', '100755'], ['ünï code.bin', '100644']])
})

test('a patch may not change how its own work is checked', () => {
  assert.match(refused((d) => writeFileSync(join(d, 'factory/check.sh'), 'true\n')), /factory\/check\.sh/)
  assert.match(refused((d) => rmSync(join(d, 'factory/check.sh'))), /factory\/check\.sh/)
  assert.match(refused((d) => (mkdirSync(join(d, '.github')), writeFileSync(join(d, '.github/x.yml'), 'x'))), /\.github\/x\.yml/)
  assert.match(refused((d) => (rmSync(join(d, 'factory'), { recursive: true }), symlinkSync('/tmp', join(d, 'factory')))), /factory/)
})

test('a patch may not add links, or be empty', () => {
  assert.match(refused((d) => symlinkSync('/etc/passwd', join(d, 'link'))), /link/)
  assert.match(refused(() => {}), /no files/)
})

/** Runs publish.mjs against a fake gh that logs each request. */
function publish(p, env, verified = true, previous = null) {
  const log = join(p.dir, 'log')
  writeFileSync(
    join(p.dir, 'gh'),
    `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs')
const [, , , , method, path] = process.argv
if (method === 'GET') {
  console.log(JSON.stringify(path.includes('matching-refs') ? [{ ref: 'refs/heads/main' }] : { default_branch: 'main' }))
  process.exit()
}
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ call: method + ' ' + path, body: JSON.parse(readFileSync(0, 'utf8')) }) + '\\n')
console.log(JSON.stringify({ sha: path.split('/').at(-1) + '-sha', number: 12, verification: { verified: ${verified} } }))
`,
  )
  chmodSync(join(p.dir, 'gh'), 0o755)
  writeFileSync(join(p.dir, 'issue.json'), JSON.stringify(issue()))
  if (previous) mkdirSync(join(p.dir, 'previous')), writeFileSync(join(p.dir, 'previous/pr.json'), JSON.stringify(previous))
  const output = join(p.dir, 'output')
  writeFileSync(output, '')
  const run = spawnSync('node', [join(here, 'publish.mjs'), p.repo, p.patch], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${p.dir}:${process.env.PATH}`, REPO: 'acme/shop', BRANCH: 'factory/7-1-1', BASE_BRANCH: 'main', HEAD: p.head, KIT: p.dir, GITHUB_OUTPUT: output, ...env },
  })
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
  return { ...run, calls, output: readFileSync(output, 'utf8') }
}
const edit = (d) => {
  writeFileSync(join(d, 'a.txt'), 'two\n')
  rmSync(join(d, 'old name.txt'))
}

test('the first round commits the files as they are, names no author and opens a draft', () => {
  const p = patched(edit)
  const { status, stderr, calls, output } = publish(p, { ROUND: '1' })
  assert.equal(status, 0, stderr)
  const at = (call) => calls.find((c) => c.call === call)?.body
  assert.equal(Buffer.from(at('POST repos/acme/shop/git/blobs').content, 'base64').toString(), 'two\n')
  assert.deepEqual(at('POST repos/acme/shop/git/trees').tree, [
    { path: 'a.txt', mode: '100644', type: 'blob', sha: 'blobs-sha' },
    { path: 'old name.txt', mode: '100644', type: 'blob', sha: null },
  ])
  assert.deepEqual(at('POST repos/acme/shop/git/commits'), { message: 'feat: Fix the date (#7)', tree: 'trees-sha', parents: [p.head] })
  assert.deepEqual(at('POST repos/acme/shop/git/refs'), { ref: 'refs/heads/factory/7-1-1', sha: 'commits-sha' })
  assert.equal(at('POST repos/acme/shop/pulls').draft, true)
  assert.equal(at('POST repos/acme/shop/pulls').title, 'feat: Fix the date')
  assert.equal(output, 'head=commits-sha\npr=12\n')
})

test('a PR on top of another says so, and falls back when that branch is gone', () => {
  const pr = publish(patched(edit), { ROUND: '1', BASE_BRANCH: 'factory/6-1-1' }, true, previous).calls.at(-1).body
  assert.equal(pr.base, 'main')
  assert.deepEqual(previousOf(pr.body), { repo: 'acme/api', number: 6, sha: previous.sha })
})

test('a later round adds a commit without forcing, and opens no second PR', () => {
  const { calls } = publish(patched(edit), { ROUND: '2' })
  assert.deepEqual(calls.at(-1), { call: 'PATCH repos/acme/shop/git/refs/heads/factory/7-1-1', body: { sha: 'commits-sha', force: false } })
})

test('an unsigned commit or a refused patch never reaches a branch', () => {
  const unsigned = publish(patched(edit), { ROUND: '1' }, false)
  assert.notEqual(unsigned.status, 0)
  assert.ok(!unsigned.calls.some((c) => /refs|pulls/.test(c.call)))
  const bad = publish(patched((d) => writeFileSync(join(d, 'factory/check.sh'), 'true\n')), { ROUND: '1' })
  assert.notEqual(bad.status, 0)
  assert.deepEqual(bad.calls, [])
})

const previous = { repo: 'acme/api', number: 6, sha: 'a'.repeat(40), merged: false }

test('a link counts only in an issue the factory created, and within its owner', () => {
  const chained = (over) => issue({ user: { login: 'fac[bot]' }, body: `**After**: acme/api#6\n**Next**: evil/x#9\n${body}`, ...over })
  assert.deepEqual(link(chained(), 'After', 'fac[bot]', 'Acme'), { repo: 'acme/api', number: 6 })
  assert.equal(link(chained(), 'Next', 'fac[bot]', 'acme'), null)
  assert.equal(link(chained({ user: { login: 'someone' } }), 'After', 'fac[bot]', 'acme'), null)
  assert.equal(link(issue({ user: { login: 'fac[bot]' } }), 'After', 'fac[bot]', 'acme'), null)
})

test('a merged PR needs no merge-first note', () => assert.equal(previousNote({ ...previous, merged: true }), ''))

/** PR 1 and PR 2 stacked on it, with PR 1 squash merged. Runs follow.mjs on PR 2. */
function follow({ first = (d) => d, second, main = () => {}, repo = 'acme/shop', draft = false, comments = [] }) {
  const dir = temp()
  const origin = join(dir, 'origin')
  mkdirSync(origin)
  const run = (...args) => git(origin, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
  const save = (name, text) => (writeFileSync(join(origin, name), text), run('add', '-A'), run('commit', '-qm', name), run('rev-parse', 'HEAD'))
  run('init', '-q', '-b', 'main')
  save('a.txt', '1\n2\n3\n4\n5\n6\n7\n8\n9\n')
  run('checkout', '-qb', 'factory/1-1-1')
  const built = save('a.txt', 'ONE\n2\n3\n4\n5\n6\n7\n8\n9\n')
  run('checkout', '-qb', 'factory/2-1-1')
  const head = save('a.txt', second)
  run('checkout', '-q', 'factory/1-1-1')
  first(save)
  run('checkout', '-q', 'main')
  main(save)
  run('merge', '-q', '--squash', 'factory/1-1-1', '--no-stat')
  run('commit', '-qm', 'squashed')
  const squashed = run('rev-parse', 'HEAD')
  const answers = {
    'repos/acme/shop/pulls/2': { state: 'open', draft, body: previousNote({ repo, number: 1, sha: built }), head: { ref: 'factory/2-1-1' }, base: { ref: 'factory/1-1-1' } },
    [`repos/${repo}/pulls/1`]: { merged: true, merge_commit_sha: squashed, head: { sha: run('rev-parse', 'factory/1-1-1') } },
    'repos/acme/shop': { default_branch: 'main' },
    'repos/acme/shop/issues/2/comments?per_page=100': comments,
  }
  const log = join(dir, 'log')
  writeFileSync(log, '')
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs')
const [, , , , method, path] = process.argv
if (method === 'GET') return console.log(JSON.stringify(${JSON.stringify(answers)}[path]))
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ call: method + ' ' + path, body: JSON.parse(readFileSync(0, 'utf8')) }) + '\\n')
console.log(JSON.stringify({ sha: 'new', verification: { verified: true } }))
`, { mode: 0o755 })
  const r = spawnSync('node', [join(here, 'follow.mjs'), 'acme/shop', '2'], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GIT_URL: origin, GH_TOKEN: 'w', READ_TOKEN: 'r' } })
  assert.equal(r.status, 0, r.stderr)
  const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  return { calls, head, squashed, names: calls.map((c) => c.call.replace('repos/acme/shop/', '')) }
}

test('after a squash merge, a PR that edits the same lines moves over without a conflict', () => {
  // Git alone calls this a conflict: both sides changed line 1.
  const { calls, names, head, squashed } = follow({ second: 'ONE!\n2\n3\n4\n5\n6\n7\n8\n9\n', main: (save) => save('b.txt', 'other work\n'), first: (save) => save('a.txt', 'ONE\n2\n3\n4\n5\n6\n7\n8\nNINE\n') })
  const at = (name) => calls[names.indexOf(name)].body
  assert.equal(Buffer.from(at('POST git/blobs').content, 'base64').toString(), 'ONE!\n2\n3\n4\n5\n6\n7\n8\nNINE\n')
  assert.deepEqual(at('POST git/trees').tree.map((f) => f.path), ['a.txt', 'b.txt'])
  assert.deepEqual(at('POST git/commits').parents, [head, squashed])
  assert.deepEqual(at('PATCH git/refs/heads/factory/2-1-1'), { sha: 'new', force: false })
  assert.deepEqual(at('PATCH pulls/2'), { base: 'main' })
  assert.equal(names.filter((n) => n === 'POST git/blobs').length, 1)
})

test('a real overlap is left to a developer', () => {
  const { calls, names } = follow({ second: 'ONE!\n2\n3\n4\n5\n6\n7\n8\n9\n', first: (save) => save('a.txt', 'UNO\n2\n3\n4\n5\n6\n7\n8\n9\n') })
  assert.deepEqual(names, ['POST issues/2/comments', 'PATCH pulls/2'])
  assert.match(calls[0].body.body, /- `a\.txt`/)
})

test('a PR that is still being built is left alone', () => assert.deepEqual(follow({ second: 'x\n', draft: true }).names, []))

test('a PR in another repo is told once that the one before it changed', () => {
  const changed = { second: 'x\n', repo: 'acme/api', first: (save) => save('a.txt', 'changed\n') }
  const { calls, names } = follow(changed)
  assert.deepEqual(names, ['POST issues/2/comments'])
  assert.match(calls[0].body.body, /acme\/api#1 has changed/)
  assert.deepEqual(follow({ ...changed, comments: [calls[0].body] }).names, [])
  assert.deepEqual(follow({ second: 'x\n', repo: 'acme/api' }).names, [])
})

const code = { outcome: 'built', question: '', summary: 'Fixed it.', deviations: [] }
const round = (over = {}) => ({
  issue: issue(),
  code,
  check: { passed: true },
  review: { findings: [] },
  accept: { preview: 'ready', criteria: [{ number: 1, result: 'pass', evidence: 'saw it' }, { number: 2, result: 'manual', evidence: 'send it' }] },
  ...over,
})
const finding = { severity: 'blocking', file: 'a.ts:4', issue: 'Any member can read it.', fix: 'Check the owner.' }

test('a round is done only when nothing failed', () => {
  assert.equal(settle(round()).next, 'done')
  assert.equal(settle(round({ review: { findings: [{ ...finding, severity: 'minor' }] } })).next, 'done')
  assert.equal(settle(round({ review: { findings: [finding] } })).next, 'fix')
  assert.equal(settle(round({ check: { passed: false }, accept: undefined })).next, 'fix')
  assert.equal(settle(round({ accept: { preview: 'ready', criteria: [{ number: 1, result: 'fail', evidence: 'x' }] } })).next, 'fix')
})

test('a round stops for a question or a refused change', () => {
  const asked = settle({ issue: issue(), code: { ...code, outcome: 'blocked', question: 'Which date?' } })
  assert.deepEqual([asked.next, asked.reason], ['stop', 'Which date?'])
  assert.equal(settle(round({ guard: '- It changes `factory/check.sh`\n' })).next, 'stop')
})

test('a criterion the checker left out shows as not checked', () => {
  const r = settle(round({ accept: { preview: 'ready', criteria: [{ number: 1, result: 'pass', evidence: '' }] } }))
  assert.deepEqual(r.criteria.map((c) => c.result), ['pass', 'unchecked'])
})

test('feedback carries the log, blocking findings and failed criteria', () => {
  const r = settle(round({ check: { passed: false }, review: { findings: [finding, { ...finding, severity: 'minor', issue: 'Small.' }] } }))
  const text = feedback(r, `${'x\n'.repeat(500)}the error`)
  assert.match(text, /the error/)
  assert.match(text, /Any member can read it/)
  assert.doesNotMatch(text, /Small\./)
  assert.ok(text.split('\n').length < 230)
})

const links = { runUrl: 'https://run', previewUrl: 'https://preview', rounds: 1 }

test('a clean PR has no warning and lists what is left to check by hand', () => {
  const text = report(issue(), settle(round()), links)
  assert.doesNotMatch(text, /WARNING/)
  assert.match(text, /touches \*\*auth\*\*/)
  assert.match(text, /Closes #7/)
  assert.match(text, /- \[ \] 2\. A future date is refused: send it/)
})

test('a PR that builds on another says which to merge first, and can be found again', () => {
  const text = report(issue(), settle(round()), { ...links, previous })
  assert.match(text, /^> \[!IMPORTANT\]\n> \*\*Merge acme\/api#6 first/)
  assert.deepEqual(previousOf(text), { repo: 'acme/api', number: 6, sha: previous.sha })
})

test('what failed is at the top of the PR', () => {
  const text = report(issue(), settle(round({ review: { findings: [finding] }, accept: { preview: 'failed', criteria: [{ number: 1, result: 'fail', evidence: 'a | b\nc' }] } })), links)
  assert.match(text, /^> \[!WARNING\]/)
  assert.match(text, /1 of 2 acceptance criteria fail/)
  assert.match(text, /1 of 2 acceptance criteria weren't checked/)
  assert.match(text, /1 open blocking/)
  assert.match(text, /preview didn't deploy/)
  assert.match(text, /a \\\| b c/)
})

test('a round that stopped does not hide the results of the one on the PR', () => {
  const r = latest([settle(round({ review: { findings: [finding] } })), settle({ issue: issue(), code: { ...code, outcome: 'blocked', question: 'Which date?' } })])
  assert.equal(r.criteria[0].result, 'pass')
  assert.match(report(issue(), r, links), /stopped before it finished: Which date\?/)
})

for (const [state, http, expected] of [['success', '200', 'ready'], ['success', '503', 'failed'], ['failure', '200', 'failed'], ['', '200', 'failed']]) {
  test(`a preview that is "${state}" and answers ${http} is ${expected}`, () => {
    const dir = temp()
    const bin = (name, text) => writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${text}\n`, { mode: 0o755 })
    bin('gh', `case "$*" in *statuses*) echo '${state}';; *) echo ${state ? 5 : "''"};; esac`)
    bin('curl', `echo ${http}`)
    const out = execFileSync('bash', [join(here, 'wait-for-preview.sh'), 'acme/shop', 'abc', 'preview', 'https://x'], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, POLL_SECONDS: '0', WAIT_SECONDS: '1' },
      encoding: 'utf8',
    })
    assert.equal(out.trim(), expected)
  })
}
