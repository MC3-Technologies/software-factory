// Creates the issues of one ticket and links each to the one before it.
// Usage: GH_TOKEN=... node create.mjs <out dir> <owner> <highest level that builds by itself>
//   prints one URL per issue
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, owner, buildLevel] = process.argv.slice(2)
const { issues, level } = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'))
const api = (method, path, body) =>
  JSON.parse(execFileSync('gh', ['api', '-X', method, `repos/${owner}/${path}`, '--input', '-'], { input: JSON.stringify(body), encoding: 'utf8' }))
const withLine = (body, line) => body.replace(/^\*\*Source\*\*: .*$/m, (source) => `${source}\n${line}`)

const made = []
issues.forEach(({ repo, title, labels }, i) => {
  const previous = made.at(-1)
  let body = readFileSync(join(dir, `issue-${i + 1}.md`), 'utf8')
  if (previous) body = withLine(body, `**After**: ${owner}/${previous.repo}#${previous.number}`)
  const { number, html_url } = api('POST', `${repo}/issues`, { title, body, labels })
  console.log(html_url)
  if (previous) api('PATCH', `${previous.repo}/issues/${previous.number}`, { body: withLine(previous.body, `**Next**: ${owner}/${repo}#${number}`) })
  made.push({ repo, number, body })
})

// Last, so no build starts before the whole chain is linked. The rest of the chain starts by itself.
if (level <= Number(buildLevel)) api('POST', `${made[0].repo}/issues/${made[0].number}/labels`, { labels: ['factory'] })
