import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.CET6_PLAYWRIGHT_PACKAGE || 'playwright')
const fixture = '12345678-0000-0000-0000-000000000001'
const user = { id: fixture, email: 'test@example.test', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }
const base64 = object => Buffer.from(JSON.stringify(object)).toString('base64url')
const token = base64({ alg: 'HS256', typ: 'JWT' }) + '.' + base64({ sub: fixture, role: 'authenticated', exp: 2000000000 }) + '.test'
const store = new Map()
let writes = 0
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname
  const file = path === '/' ? 'index.html' : path.slice(1)
  const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript'
  if (!/^(index\.html|assets\/index-[\w-]+\.(css|js))$/.test(file)) return response.writeHead(404).end()
  response.writeHead(200, { 'content-type': type })
  response.end(readFileSync(resolve('test-results/cloud-dist', file)))
})
await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done) })
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CET6_CHROMIUM, args: ['--disable-crash-reporter'] })
  const base = 'http://127.0.0.1:' + server.address().port
  const mock = async route => {
    const request = route.request()
    const endpoint = new URL(request.url())
    if (endpoint.pathname === '/auth/v1/token') {
      return route.fulfill({ json: { access_token: token, refresh_token: 'fixture', expires_in: 3600, token_type: 'bearer', user } })
    }
    if (request.headers().authorization !== 'Bearer ' + token) return route.fulfill({ status: 401, json: {} })
    if (endpoint.pathname === '/auth/v1/logout') return route.fulfill({ status: 204 })
    if (endpoint.pathname.startsWith('/storage/v1/object/')) {
      const file = endpoint.pathname.split('/').at(-1)
      if (['cet6.json', 'writing_additions.json'].includes(file)) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: readFileSync('private-materials/' + file, 'utf8') })
      }
    }
    if (endpoint.pathname === '/rest/v1/cet6_events') {
      if (request.method() === 'POST') {
        for (const row of request.postDataJSON()) { writes++; if (!store.has(row.event_id)) store.set(row.event_id, row) }
        return route.fulfill({ status: 201 })
      }
      const id = endpoint.searchParams.get('event_id') ?? ''
      if (id.startsWith('eq.')) return route.fulfill({ json: store.get(id.slice(3)) })
      return route.fulfill({ json: [...store.values()].sort((a,b) => a.event_id.localeCompare(b.event_id)) })
    }
    return route.fulfill({ status: 404, json: {} })
  }

  async function device() {
    const context = await browser.newContext()
    await context.route('https://cet6-test.invalid/**', mock)
    const page = await context.newPage()
    await page.goto(base + '/#settings')
    await page.getByLabel('邮箱').fill('test@example.test')
    await page.getByLabel('密码').fill('fixture-only')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await page.getByRole('button', { name: '立即同步' }).waitFor()
    await page.getByRole('link', { name: '今日学习' }).click()
    await page.getByRole('button', { name: '开始词汇复习' }).waitFor()
    await page.locator('.sync-pill').filter({ hasText: '已同步' }).waitFor()
    return { context, page }
  }

  const a = await device()
  const b = await device()
  assert.equal([...store.values()].filter(row => row.payload.type === 'plan').length, 1)
  for (const { page } of [a,b]) await page.getByRole('button', { name: '开始词汇复习' }).click()
  assert.equal(await a.page.locator('.card-head h2').textContent(), await b.page.locator('.card-head h2').textContent())
  await a.context.setOffline(true)
  await a.page.keyboard.press('Shift+Space')
  await a.page.keyboard.press('Shift+1')
  await a.page.locator('.sync-pill').filter({ hasText: '离线' }).waitFor()
  await b.page.keyboard.press('Shift+Enter')
  await b.page.keyboard.press('Shift+Space')
  await b.page.keyboard.press('Shift+2')
  await b.page.getByRole('button', { name: '显示答案' }).waitFor()
  await b.page.locator('.sync-pill').filter({ hasText: '已同步' }).waitFor()
  await a.context.setOffline(false)
  await a.page.locator('.sync-pill').filter({ hasText: '已同步' }).waitFor()
  const reviewCount = () => [...store.values()].filter(row => row.payload.type === 'review').length
  assert.equal(reviewCount(), 2)
  const before = writes
  await b.page.getByRole('link', { name: '设置', exact: true }).click()
  await b.page.getByRole('button', { name: '立即同步' }).click()
  await b.page.locator('.sync-pill').filter({ hasText: '已同步' }).waitFor()
  assert.equal(writes, before)
  await b.page.getByRole('link', { name: '错题与复习记录' }).click()
  await b.page.getByRole('heading', { name: '错题 · 2' }).waitFor()
  await b.page.reload()
  await b.page.getByRole('heading', { name: '复习记录 · 2' }).waitFor()
  await b.page.getByRole('link', { name: '设置', exact: true }).click()
  await b.page.getByRole('button', { name: '退出登录' }).click()
  await b.page.getByRole('link', { name: '今日学习' }).click()
  await b.page.locator('input[type=file]').setInputFiles(['private-materials/cet6.json', 'private-materials/writing_additions.json'])
  await b.page.getByRole('button', { name: '开始词汇复习' }).click()
  await b.page.keyboard.press('Shift+Space')
  await b.page.keyboard.press('Shift+3')
  await b.page.getByRole('button', { name: '显示答案' }).waitFor()
  await b.page.getByRole('link', { name: '设置', exact: true }).click()
  await b.page.getByLabel('邮箱').fill('test@example.test')
  await b.page.getByLabel('密码').fill('fixture-only')
  await b.page.getByRole('button', { name: '登录', exact: true }).click()
  await b.page.locator('.sync-pill').filter({ hasText: '已同步' }).waitFor()
  await b.page.getByText('合并此浏览器的本地记录', { exact: true }).click()
  await b.page.getByRole('button', { name: '合并到当前账号' }).click()
  await b.page.getByText(/已合并 1 条本地记录/).waitFor()
  await b.page.locator('.sync-pill').filter({ hasText: '已同步' }).waitFor()
  assert.equal(reviewCount(), 3)
  await b.page.getByRole('button', { name: '合并到当前账号' }).click()
  await b.page.getByText(/已合并 0 条本地记录/).waitFor()
  assert.equal(reviewCount(), 3)
  console.log('Mock Supabase browser test passed: same plan, offline queue, two-device merge, local account migration, retry without duplicates and session restoration.')
} finally {
  await browser?.close()
  await new Promise(done => server.close(done))
}
