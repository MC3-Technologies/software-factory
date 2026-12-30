import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
  repo: 'shop',
  repos_touched: ['shop'],
  checks: { clear: { ...yes }, located: { ...yes }, small: { ...yes }, checkable: { ...yes } },
  touches: [],
  files: [{ path: 'src/a.ts', new: false }, { path: 'src/b.ts', new: true }],
  issue: { title: 'Emails name the project', type: 'enhancement', body },
})
const ticket = { ref: 'T-1', title: 'Emails', description: 'Ask pat@client.example about it' }
const ctx = { ticket, repos: ['shop', 'admin'], fileExists: (_, p) => p === 'src/a.ts' }

test('a complete answer passes', () => assert.deepEqual(problems(good(), ctx), []))

const breaks = {
  'level 3': [(d) => (d.level = 3), /level 3/],
  'unknown repo': [(d) => { d.repo = 'evil'; d.repos_touched = ['evil'] }, /not a repo/],
  'two repos': [(d) => d.repos_touched.push('admin'), /exactly one repo/],
  'a failed check': [(d) => (d.checks.clear.pass = false), /"clear"/],
  'a file that does not exist': [(d) => (d.files[0].path = 'src/nope.ts'), /file not found/],
  'only new files': [(d) => d.files.shift(), /no existing file/],
  'a missing section': [(d) => (d.issue.body = body.replace('## Shipping to main', '## Other')), /Shipping to main/],
  'an empty section': [(d) => (d.issue.body = body.replace('## Goals\n\nText.', '## Goals\n')), /"Goals"/],
  'no criteria': [(d) => (d.issue.body = body.replace('- [ ]', '-')), /acceptance criteria/],
  'something undecided': [(d) => (d.issue.body += '\nColour: TBD'), /undecided/],
  'an email from the ticket': [(d) => (d.issue.body += '\nReported by Pat@client.example'), /email address/],
}
for (const [name, [change, expected]] of Object.entries(breaks)) {
  test(`rejects ${name}`, () => {
    const d = good()
    change(d)
    assert.match(problems(d, ctx).join('\n'), expected)
  })
}

test('the issue is marked ready and carries the ticket and what it touches', () => {
  const text = render({ ...good(), touches: ['migration'] }, ticket, '2026-01-02')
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
  return { result: JSON.parse(readFileSync(join(dir, 'out/result.json'), 'utf8')), issue: existsSync(join(dir, 'out/issue.md')) }
}

test('writes an issue only when every rule passes', () => {
  const ok = run(good())
  assert.equal(ok.result.outcome, 'create')
  assert.deepEqual(ok.result.labels, ['enhancement', 'diff. 1'])
  assert.ok(ok.issue)

  const skipped = run({ ...good(), decision: 'skip' })
  assert.deepEqual([skipped.result.outcome, skipped.issue], ['skip', false])

  const escaped = run({ ...good(), files: [{ path: '../../outside.ts', new: false }] })
  assert.deepEqual([escaped.result.outcome, escaped.issue], ['rejected', false])
})
