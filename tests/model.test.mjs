import test from 'node:test'
import assert from 'node:assert/strict'
import { addDays, buildPlan, derive, emptyPlan, mergePlan, schedule, studyDay } from '../src/model.ts'

const today = '2026-11-28'
const next = addDays(today, 1)
const at = today + 'T10:00:00.000Z'
const review = (id, card, day = today, grade = 'yes', extra = {}) => ({
  id, at: day + 'T10:00:00.000Z', type: 'review', card, grade, day, mode: 'test', ...extra,
})
const word = (id, tier = 'exam_priority', frequency = 1) => ({ kind: 'word', id, en: id, zh: id, tier, frequency })
const blank = emptyPlan()
const initial = { id: 'plan:' + today, day: today, type: 'plan', initial: true, at, plan: { ...blank, fresh: ['a','b'] } }

test('Beijing date boundary and timezone option', () => {
  const date = new Date('2026-11-27T16:05:00Z')
  assert.equal(studyDay('Asia/Shanghai', date), today)
  assert.equal(studyDay('UTC', date), '2026-11-27')
})
test('standard plan cap, separate due quota and source preference', () => {
  const old = Array.from({ length: 110 }, (_, i) => word('old-' + i))
  const fresh = Array.from({ length: 90 }, (_, i) => word('new-' + i, i > 85 ? 'supplemental' : 'exam_priority', i))
  const cards = [...old, ...fresh]
  const state = derive(old.map((item, i) => review('event-' + i, item.id)))
  const plan = buildPlan(cards, state, next)
  assert.equal(plan.due.length, 100)
  assert.equal(plan.fresh.length, 80)
  assert.equal(plan.fresh[0], 'new-85')
  assert.ok(plan.fresh.every(id => !id.startsWith('old')))
})
test('separate device reviews survive and late offline reviews merge deterministically', () => {
  const data = [review('one','a', next), review('two','b'), review('offline','a', today,'maybe')]
  const state = derive(data)
  assert.equal(state.reviews.length, 3)
  assert.equal(state.progress.get('a').grade, 'yes')
  assert.equal(state.progress.get('b').stage, 1)
  assert.deepEqual(derive(data.slice().reverse()).progress, state.progress)
})
test('repeat grading advances once per study day, plan progress counts once', () => {
  const state = derive([review('a','word',today,'yes',{planDay: today}), review('b','word',today,'yes',{planDay: today}), review('c','word',next,'yes')])
  assert.equal(state.progress.get('word').stage, 2)
  assert.equal(state.progress.get('word').due, addDays(next, 3))
  assert.equal(state.done.get(today).size, 1)
})
test('first attempt survives duplicate ratings and later attempts remain distinct', () => {
  const state = derive([review('a','word',today,'no',{attempt:'x'}), review('b','word',today,'yes',{attempt:'x'}), review('c','word',next,'yes',{attempt:'y'})])
  assert.deepEqual(state.reviews.map(e => e.id), ['a','c'])
})
test('persisted daily plan is stable, offline extras deduplicate and later replan wins', () => {
  const extra = { id: 'extra', at, type: 'extra', day: today, base: initial.id, plan: {...blank, due:['b','c']} }
  assert.deepEqual(derive([initial, extra]).plans.get(today), mergePlan(initial.plan, extra.plan))
  assert.deepEqual(derive([initial, extra]).plans.get(today).due, ['c'])
  const revision = {...initial, id: 'replan', at: next + 'T00:00:00Z', initial:false, plan:{...blank,fresh:['a','d']}}
  assert.deepEqual(derive([extra, revision, initial]).plans.get(today), revision.plan)
})
test('schedule follows the four-day essay cycle and private task order', () => {
  const writing = {
    plan:{ start:today, end:addDays(today,13),essay_order:[1,2,3],review_essays:[4,5] },
    contexts:Array.from({length:5}, (_,i)=>({id:'c'+i,points:[{id:i,priority:true}]})),
    essays:Array.from({length:5}, (_,i)=>({id:'essay-'+(i+1)})),
    translation_phrases:Array.from({length:119}, (_,i)=>i),
    translation_tasks:Array.from({length:14}, (_,i)=>i),
  }
  const days = Array.from({length:14}, (_,i)=>schedule(writing,addDays(today,i)))
  assert.deepEqual(days.slice(0,5).map(d=>d.stage), [1,2,3,4,1])
  assert.deepEqual(days.slice(12).map(d=>d.essay.id), ['essay-4','essay-5'])
  assert.deepEqual(days.slice(0,10).flatMap(d=>d.expressions), writing.translation_phrases)
  assert.equal(new Set(days.map(d=>d.translation)).size, 14)
})