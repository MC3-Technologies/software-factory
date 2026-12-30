// The files init copies into other repos must match the workflows they call.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)
const read = (p) => readFileSync(new URL(p, root), 'utf8')
/** Names and bodies of the keys under `key:`, for the plain two-space YAML used here. */
const children = (yaml, key) => {
  const block = yaml.match(new RegExp(`^( *)${key}:\\n((?:\\1  .*\\n|\\n)+)`, 'm'))
  if (!block) return {}
  const indent = `${block[1]}  `
  return Object.fromEntries([...`\n${block[2]}`.matchAll(new RegExp(`\\n${indent}(\\w+):(.*(?:\\n${indent} .*)*)`, 'g'))].map((m) => [m[1], m[2]]))
}

for (const type of ['automation', 'product']) {
  for (const file of readdirSync(new URL(`skills/init/${type}/`, root)).filter((f) => f.endsWith('.yml'))) {
    const caller = read(`skills/init/${type}/${file}`)
    const called = caller.match(/uses: MC3-Technologies\/software-factory\/(\S+)@__SOFTWARE_FACTORY_SHA__/)?.[1]
    test(`${type}/${file} calls a pinned software-factory workflow`, () => assert.ok(called))
    // build.yml is not written yet, and init doesn't install its caller until it is.
    test(`${type}/${file} matches ${called}`, { skip: !existsSync(new URL(called, root)) && 'not built yet' }, () => {
      const callee = read(called)
      for (const [passed, accepted] of [['with', 'inputs'], ['secrets', 'secrets']]) {
        const given = Object.keys(children(caller.slice(caller.indexOf('uses:')), passed))
        const known = children(callee, accepted)
        const required = Object.keys(known).filter((k) => known[k].includes('required: true'))
        assert.ok(given.length && required.length)
        assert.deepEqual(given.filter((k) => !(k in known)), [], `unknown ${passed}`)
        assert.deepEqual(required.filter((k) => !given.includes(k)), [], `missing ${passed}`)
      }
    })
  }
}
