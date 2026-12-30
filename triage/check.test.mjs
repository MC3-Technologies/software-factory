import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { problems, render } from './check.mjs'

const body = ['Background', 'Goals', 'Non-Goals', 'Design Decisions', 'Spec', 'Shipping to main']
  .map((s) => `## ${s}\n\nText.\n`)
  .concat('## Acceptance Criteria\n\n- [ ] A user sees the project name.\n')
  .join('\n')
const yes = { pass: true, why: 'because' }
const good = () => ({
  decision: 'create',
  reason: 'Small and clear.',
  level: 1,
  repos_touched: ['shop'],
  checks: { clear: { ...yes }, located: { ...yes }, small: { ...yes }, checkable: { ...yes } },
  issues: [
    {
      repo: 'shop',
      level: 1,
      type: 'enhancement',
      title: 'Emails name the project',
      body,
      touches: [],
      files: [{ path: 'src/a.ts', new: false }, { path: 'src/b.ts', new: true }],
    },
  ],
})
const ticket = { ref: 'T-1', title: 'Emails', description: 'Ask pat@client.example about it' }
const ctx = { ticket, repos: ['shop', 'admin'], fileExists: (_, p) => p === 'src/a.ts' }

test('a complete answer passes', () => assert.deepEqual(problems(good(), ctx), []))

const breaks = {
  'level 3': [(d) => (d.issues[0].level = 3), /level 3/],
  'unknown repo': [(d) => { d.issues[0].repo = 'evil'; d.repos_touched = ['evil'] }, /not a repo/],
  'a repo without an issue': [(d) => d.repos_touched.push('admin'), /needs its own issue/],
  'no issues': [(d) => (d.issues = []), /1 to 3 issues/],
  'a chain of four': [(d) => (d.issues = Array(4).fill(d.issues[0])), /1 to 3 issues/],
  'a bad second issue': [(d) => d.issues.push({ ...d.issues[0], level: 3 }), /^issue 2: level 3/],
  'a link in the spec': [(d) => (d.issues[0].body = `**Next**: acme/admin#1\n${body}`), /next or previous/],
  'a failed check': [(d) => (d.checks.clear.pass = false), /"clear"/],
  'a file that does not exist': [(d) => (d.issues[0].files[0].path = 'src/nope.ts'), /file not found/],
  'only new files': [(d) => d.issues[0].files.shift(), /no existing file/],
  'a missing section': [(d) => (d.issues[0].body = body.replace('## Shipping to main', '## Other')), /Shipping to main/],
  'an empty section': [(d) => (d.issues[0].body = body.replace('## Goals\n\nText.', '## Goals\n')), /"Goals"/],
  'no criteria': [(d) => (d.issues[0].body = body.replace('- [ ]', '-')), /acceptance criteria/],
  'something undecided': [(d) => (d.issues[0].body += '\nColour: TBD'), /undecided/],
  'an email from the ticket': [(d) => (d.issues[0].body += '\nReported by Pat@client.example'), /email address/],
}
for (const [name, [change, expected]] of Object.entries(breaks)) {
  test(`rejects ${name}`, () => {
    const d = good()
    change(d)
    assert.match(problems(d, ctx).join('\n'), expected)
  })
}

test('the issue is marked ready and carries the ticket and what it touches', () => {
  const text = render({ ...good().issues[0], touches: ['migration'] }, ticket, '2026-01-02')
  assert.match(text, /^\*\*Status\*\*: ready$/m)
  assert.match(text, /^\*\*Source\*\*: Ticket T-1$/m)
  assert.match(text, /^\*\*Touches\*\*: migration$/m)
})

const run = (decision) => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-'))
  mkdirSync(join(dir, 'repos/shop/src'), { recursive: true })
  writeFileSync(join(dir, 'repos/shop/src/a.ts'), '')
  writeFileSync(join(dir, 'outside.ts'), '')
  for (const [f, v] of Object.entries({ ticket, config: { platforms: { Shop: 'shop' } }, decision })) {
    writeFileSync(join(dir, `${f}.json`), JSON.stringify(v))
  }
  execFileSync('node', [new URL('./check.mjs', import.meta.url).pathname, dir])
  return { result: JSON.parse(readFileSync(join(dir, 'out/result.json'), 'utf8')), issue: existsSync(join(dir, 'out/issue-1.md')) }
}

test('writes an issue only when every rule passes', () => {
  const ok = run(good())
  assert.equal(ok.result.outcome, 'create')
  assert.deepEqual(ok.result.issues[0].labels, ['enhancement', 'diff. 1'])
  assert.equal(ok.result.issues[0].title, 'feat: Emails name the project')
  assert.equal(ok.result.repos, 'shop')
  assert.ok(ok.issue)

  const skipped = run({ ...good(), decision: 'skip' })
  assert.deepEqual([skipped.result.outcome, skipped.issue], ['skip', false])

  const escaped = run({ ...good(), issues: [{ ...good().issues[0], files: [{ path: '../../outside.ts', new: false }] }] })
  assert.deepEqual([escaped.result.outcome, escaped.issue], ['rejected', false])
})

test('a chain may cross repos, and build on files an earlier issue adds', () => {
  const d = good()
  const [first] = d.issues
  d.repos_touched = ['shop', 'admin']
  d.issues = [first, { ...first, files: [{ path: 'src/b.ts', new: false }] }, { ...first, repo: 'admin' }]
  assert.deepEqual(problems(d, ctx), [])
  d.issues[2].files = [{ path: 'src/b.ts', new: false }]
  assert.match(problems(d, ctx).join(), /issue 3: file not found in admin/)
})

/** Runs create.mjs with a fake gh, and returns what it asked GitHub to do. */
function create(issues, buildLevel, level = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'triage-'))
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ issues, level }))
  issues.forEach((_, i) => writeFileSync(join(dir, `issue-${i + 1}.md`), `# T\n\n**Source**: Ticket T-1\n\nCosts $& and $1\n`))
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs')
const [, , , , method, path] = process.argv
const log = ${JSON.stringify(join(dir, 'log'))}
appendFileSync(log, JSON.stringify({ call: method + ' ' + path, body: JSON.parse(readFileSync(0, 'utf8')) }) + '\\n')
const number = readFileSync(log, 'utf8').split('\\n').length
console.log(JSON.stringify({ number, html_url: 'https://x/' + number }))
`, { mode: 0o755 })
  const run = spawnSync('node', [new URL('./create.mjs', import.meta.url).pathname, dir, 'acme', buildLevel], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } })
  assert.equal(run.status, 0, run.stderr)
  return readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
}
const planned = (repo) => ({ repo, title: 'T', labels: ['bug', 'diff. 1'] })

test('a chain is linked both ways, and only its first issue starts a build, last of all', () => {
  const calls = create([planned('shop'), planned('admin')], '1')
  assert.deepEqual(calls.map((c) => c.call), ['POST repos/acme/shop/issues', 'POST repos/acme/admin/issues', 'PATCH repos/acme/shop/issues/2', 'POST repos/acme/shop/issues/2/labels'])
  assert.match(calls[1].body.body, /^\*\*After\*\*: acme\/shop#2$/m)
  assert.match(calls[2].body.body, /^\*\*Next\*\*: acme\/admin#3$/m)
  assert.match(calls[2].body.body, /Costs \$& and \$1/)
  assert.deepEqual(calls[3].body, { labels: ['factory'] })
})

test('the middle of a chain keeps both its links', () => {
  const calls = create([planned('shop'), planned('shop'), planned('admin')], '0')
  assert.match(calls.at(-1).body.body, /After\*\*: acme\/shop#2/)
  assert.match(calls.at(-1).body.body, /Next\*\*: acme\/admin#5/)
})

test('no build starts above the build level', () => {
  assert.equal(create([planned('shop')], '0').length, 1)
  assert.equal(create([planned('shop')], '1', 2).length, 1)
})
