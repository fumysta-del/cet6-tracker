import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
const fileList = readdirSync('dist', { recursive: true }).filter(name => /\.[a-z]+$/i.test(name))
assert.ok(fileList.includes('index.html'))
for (const name of fileList) {
  assert.match(name.replaceAll('\\', '/'), /^(index\.html|assets\/index-[\w-]+\.(css|js))$/)
  const body = readFileSync('dist/' + name, 'utf8')
  assert.doesNotMatch(body, /a controversial topic in the school curriculum|w-cognitive|trans-phrase-1|sb_secret_|service_role|gh[pousr]_[a-z0-9]{30,}/i)
}
console.log('Public bundle contains application assets only.')