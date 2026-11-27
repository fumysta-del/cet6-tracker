import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.CET6_PLAYWRIGHT_PACKAGE || 'playwright')
const output = resolve('test-results')
mkdirSync(output, { recursive: true })
const headers = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  if (path !== '/cet6-tracker/' && !/^\/cet6-tracker\/assets\/index-[\w-]+\.(js|css)$/.test(path)) {
    res.writeHead(404).end()
    return
  }
  const file = path === '/cet6-tracker/' ? 'index.html' : path.slice('/cet6-tracker/'.length)
  res.writeHead(200, { 'Content-Type': headers[file.slice(file.lastIndexOf('.'))] })
  res.end(readFileSync(resolve('dist', file)))
})
await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done) })
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CET6_CHROMIUM, args: ['--disable-crash-reporter'] })
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, timezoneId: 'Asia/Shanghai' })
  const page = await context.newPage()
  const problems = []
  page.on('pageerror', error => problems.push(error.message))
  const url = 'http://127.0.0.1:' + server.address().port + '/cet6-tracker/'
  await page.goto(url)
  await page.locator('input[type=file]').setInputFiles(['private-materials/cet6.json', 'private-materials/writing_additions.json'])
  const start = () => page.getByRole('button', { name: '开始词汇复习' }).click()
  const firstCard = () => page.locator('.card-head h2').textContent()
  await start()
  const first = await firstCard()
  await page.reload()
  // Hash route refresh lands on the library, with the same plan available from Today.
  await page.getByRole('link', { name: '今日学习' }).click()
  await start()
  assert.equal(await firstCard(), first)
  await page.keyboard.press('Shift+Space')
  await page.getByRole('button', { name: '隐藏答案' }).waitFor()
  await page.keyboard.down('Shift')
  await page.keyboard.down('Space')
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  await page.keyboard.up('Shift')
  await page.getByRole('button', { name: '显示答案' }).waitFor()
  await page.keyboard.press('Shift+Space')
  await page.keyboard.press('Shift+1')
  await page.getByRole('button', { name: '显示答案' }).waitFor()
  assert.notEqual(await firstCard(), first)
  await page.getByRole('link', { name: '错题与复习记录' }).click()
  await page.getByRole('heading', { name: '错题 · 1' }).waitFor()
  await page.getByRole('link', { name: '今日学习' }).click()
  assert.match(await page.locator('.stats').innerText(), /1 \/ 80/)
  for (const module of ['写作核心语境', '范文背诵', '翻译专项']) {
    await page.getByRole('link', { name: module }).click()
    await page.getByRole('button', { name: '标记当日任务完成' }).click()
    await page.getByRole('button', { name: '已完成 · 取消标记' }).waitFor()
  }
  await page.goto(url + '#today')
  assert.equal(await page.locator('.task small').filter({ hasText: '已完成' }).count(), 3)
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: /下一张/ }).click()
  await page.keyboard.press('Shift+ArrowRight')
  await page.getByRole('button', { name: /下一张.*→/ }).waitFor()
  await page.getByRole('textbox', { name: /Collegiate API Key/ }).fill('TEST-KEY-ONLY')
  await page.route('https://www.dictionaryapi.com/**', async route => {
    const term = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1))
    await route.fulfill({ json: [{ hwi: { hw: term, prs: [{ sound: { audio: 'bix_demo' } }] } }] })
  })
  await page.getByRole('link', { name: '今日学习' }).click()
  await start()
  await page.keyboard.press('Shift+P')
  await page.getByRole('button', { name: '播放录音' }).waitFor()
  assert.match(await page.locator('audio').getAttribute('src'), /merriam-webster\.com\/audio\/prons\/en\/us\/mp3\/bix\/bix_demo\.mp3$/)
  await page.keyboard.press('Shift+ArrowRight')
  await page.getByRole('button', { name: '朗读', exact: true }).waitFor()
  assert.equal(await page.locator('audio').count(), 0)
  await page.getByRole('link', { name: '打印中心' }).click()
  await page.getByLabel('版式').selectOption('quiz')
  await page.getByRole('button', { name: '生成打印预览' }).click()
  const original = await page.locator('.print-sheet tbody .preserve').allTextContents()
  assert.equal(original.length, 110)
  await page.pdf({ path: resolve(output, 'vocab-questions.pdf'), preferCSSPageSize: true })
  await page.getByRole('button', { name: '独立参考答案' }).click()
  assert.deepEqual(await page.locator('.print-sheet tbody .preserve').allTextContents(), original)
  assert.equal(await page.locator('.print-sheet .writing-line').count(), 0)
  await page.pdf({ path: resolve(output, 'vocab-answers.pdf'), preferCSSPageSize: true })
  await page.locator('.print-controls select').first().selectOption('translation')
  await page.getByLabel('翻译表达').selectOption('task')
  await page.getByRole('button', { name: '生成打印预览' }).click()
  assert.equal(await page.locator('.writing-line').count(), 14)
  await page.pdf({ path: resolve(output, 'translation.pdf'), preferCSSPageSize: true })
  await page.locator('.print-controls select').first().selectOption('essay')
  await page.getByLabel('背诵阶段').selectOption('4')
  await page.getByRole('button', { name: '生成打印预览' }).click()
  assert.equal(await page.locator('.print-sheet tbody tr').count(), 4)
  await page.pdf({ path: resolve(output, 'essay-outline.pdf'), preferCSSPageSize: true })
  await page.getByRole('button', { name: '独立参考答案' }).click()
  assert.equal(await page.locator('.print-answer').count(), 4)
  await page.pdf({ path: resolve(output, 'essay-answers.pdf'), preferCSSPageSize: true })
  await page.locator('.print-controls select').first().selectOption('context')
  await page.getByLabel('版式').selectOption('study')
  await page.getByRole('button', { name: '生成打印预览' }).click()
  assert.ok(await page.locator('.print-answer').count() > 0)
  await page.pdf({ path: resolve(output, 'writing-context.pdf'), preferCSSPageSize: true })
  for (const width of [1366, 1024, 370]) {
    await page.setViewportSize({ width, height: 768 })
    await page.goto(url + '#today')
    await page.locator('.stats').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at width ' + width)
  }
  assert.deepEqual(problems, [])
  assert.equal((await page.request.get(url + 'private-materials/cet6.json')).status(), 404)
  console.log('Browser smoke passed: import, refresh, review, shortcuts, 3 writing modules, mocked audio lookup, print and viewport widths 1366/1024/370.')
} finally {
  await browser?.close()
  await new Promise(done => server.close(done))
}
