import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const read = name => readFileSync(new URL('../private-materials/' + name, import.meta.url), 'utf8')
const v = JSON.parse(read('cet6.json'))
const w = JSON.parse(read('writing_additions.json'))
const html = read('study.html')
const inline = name => JSON.parse(html.match(new RegExp('^const ' + name + '=(.*);$', 'm'))[1])
assert.deepEqual(inline('DATA'), v)
assert.deepEqual(inline('WRITING'), w)
const points = w.contexts.flatMap(c => c.points)
const sets = [[v.words, 978], [v.phrases, 202], [v.sentences, 100], [w.contexts, 5], [points, 61], [w.essays, 5], [w.translation_phrases, 119], [w.translation_tasks, 14]]
const ids = new Set()
for (const [list, length] of sets) {
  assert.equal(list.length, length)
  for (const item of list) {
    assert.ok(item.id && !ids.has(item.id), item.id)
    ids.add(item.id)
    if ('en' in item) assert.ok(item.en.trim() && item.zh.trim(), item.id)
    if ('source' in item) assert.ok(item.source.trim(), item.id)
  }
}
const options = new Map(v.option_frequency.map(row => [row.en, row]))
const bankIds = new Set(v.banks.map(bank => bank.id))
const themeIds = new Set(v.themes.map(theme => theme.id))
assert.equal(options.size, 359)
assert.equal(bankIds.size, 30)
for (const card of v.words) {
  if (card.tier === 'supplemental') assert.equal(card.frequency, null)
  else {
    const row = options.get(card.en)
    assert.equal(card.frequency, row.frequency)
    assert.deepEqual(card.sources, row.sources)
    assert.deepEqual(card.exam_forms, row.exam_forms)
    assert.ok(card.sources.every(id => bankIds.has(id)))
  }
}
for (const card of [...v.phrases, ...v.sentences]) assert.ok(themeIds.has(card.theme))
for (const essay of w.essays) {
  assert.equal(essay.paragraphs.length, 4)
  assert.equal(essay.cues.length, 4)
  assert.ok(essay.paragraphs.every(p => p.trim()) && essay.cues.every(p => p.trim()))
  assert.equal(essay.phrases.length, essay.phrase_zh.length)
}
assert.ok(w.translation_tasks.every(task => task.text.trim()))
for (const [name, lines] of Object.entries({ 'words.csv': 979, 'phrases.csv': 203, 'sentences.csv': 101, 'option_frequency.csv': 360, 'words_import.tsv': 978, 'phrases_import.tsv': 202, 'sentences_import.tsv': 100 })) {
  assert.equal(read(name).trimEnd().split(/\r?\n/).length, lines)
}
for (const name of ['cet6.json', 'writing_additions.json']) console.log(name, createHash('sha256').update(read(name)).digest('hex'))
console.log('All source counts, stable IDs, references, bilingual text and inline JSON match.')