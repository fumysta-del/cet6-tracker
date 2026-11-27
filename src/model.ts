export interface Card {
  id: string
  kind: 'word' | 'phrase' | 'sentence'
  en: string
  zh: string
  pos?: string
  collocation?: string
  frequency?: number | null
  exam_forms?: string[]
  sources?: string[]
  origin?: string
  tier?: string
  theme?: string
  section?: string
}

export interface Vocabulary {
  words: Card[]
  phrases: Card[]
  sentences: Card[]
  themes: { id: string; zh: string }[]
  banks: { id: string; source: string; duplicate_of: string | null; options: string[] }[]
  option_frequency: { en: string; frequency: number; sources: string[]; exam_forms: string[] }[]
  metadata: { source_quality: string; frequency_definition: string; expansion_note: string }
}

export interface Point { id: string; title: string; en: string; zh: string; logic: string; example: string; priority: boolean }
export interface Context { id: string; title: string; source: string; summary: string; reference: string; points: Point[] }
export interface Essay {
  id: string; title: string; source: string; task: string; type: string
  paragraphs: string[]; cues: string[]; phrases: string[]; phrase_zh: string[]; note: string
}
export interface Expression { id: string; group: string; en: string; zh: string; source: string }
export interface Translation { id: string; title: string; group: string; text: string; source: string }
export interface Writing {
  contexts: Context[]
  essays: Essay[]
  translation_phrases: Expression[]
  translation_tasks: Translation[]
  plan: { start: string; end: string; essay_order: number[]; review_essays: number[] }
}
export interface Materials { vocab: Vocabulary; writing: Writing }
export type Grade = 'no' | 'maybe' | 'yes' | 'master'
export type Direction = 'en' | 'zh'
export type Module = 'context' | 'essay' | 'translation'
export type Shortcut = 'next' | 'reveal' | 'speak' | 'no' | 'maybe' | 'yes'
export const grades: Record<Grade, string> = { no: '不会', maybe: '模糊', yes: '认识', master: '已掌握' }
export const targets = {
  basic: { fresh: 30, due: 40, phrase: 10, sentence: 3 },
  standard: { fresh: 80, due: 100, phrase: 20, sentence: 10 },
  intense: { fresh: 120, due: 150, phrase: 25, sentence: 15 },
}
export const presetLabels = { basic: '保底', standard: '标准', intense: '强化', custom: '自定义' }
export type Targets = typeof targets.standard
export interface Settings {
  timezone: string
  preset: keyof typeof presetLabels
  custom: Targets
  direction: Direction
  keyboard: boolean
  keys: Record<Shortcut, string>
}
export const defaults: Settings = {
  timezone: 'Asia/Shanghai', preset: 'standard', custom: targets.standard, direction: 'en',
  keyboard: true,
  keys: { next: 'Enter', reveal: 'Space', speak: 'KeyP', no: 'Digit1', maybe: 'Digit2', yes: 'Digit3' },
}

export interface DailyPlan { fresh: string[]; due: string[]; phrase: string[]; sentence: string[] }

interface BaseEvent { id: string; at: string }
export type Event = BaseEvent & (
  | { type: 'review'; card: string; day: string; planDay?: string; grade: Grade; mode: string; attempt?: string }
  | { type: 'plan'; day: string; plan: DailyPlan; initial: boolean }
  | { type: 'extra'; day: string; plan: DailyPlan; base: string }
  | { type: 'module'; day: string; module: Module; selection: string; done: boolean }
  | { type: 'settings'; patch: Partial<Settings> }
  | { type: 'custom'; card: Card; deleted?: boolean }
)
type WithoutBase<T> = T extends BaseEvent ? Omit<T, 'id' | 'at'> : never
export type EventInput = WithoutBase<Event>

export interface Progress { grade: Grade; stage: number; due: string; advancedDay?: string }
export const buckets = ['due', 'fresh', 'phrase', 'sentence'] as const
export const planIds = (plan: DailyPlan) => buckets.flatMap(key => plan[key])
export const emptyPlan = (): DailyPlan => ({ fresh: [], due: [], phrase: [], sentence: [] })
export const planKey = (day: string) => 'plan:' + day

export function addDays(day: string, days: number) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function studyDay(timezone = 'Asia/Shanghai', date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  return ['year', 'month', 'day'].map(type => parts.find(x => x.type === type)?.value).join('-')
}

export function mergePlan(left: DailyPlan, right: DailyPlan): DailyPlan {
  const seen = new Set(planIds(left))
  const result = emptyPlan()
  for (const key of buckets) {
    result[key] = left[key].slice()
    for (const id of right[key]) {
      if (!seen.has(id)) result[key].push(id)
      seen.add(id)
    }
  }
  return result
}

export function derive(events: Event[]) {
  const ordered = events.slice().sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
  const progress = new Map<string, Progress>()
  const plans = new Map<string, DailyPlan>()
  const revisions = new Map<string, string>()
  const done = new Map<string, Set<string>>()
  const modules = new Map<string, boolean>()
  const custom = new Map<string, Card>()
  const settings = { ...defaults }
  const reviews: Extract<Event, {type:'review'}>[] = []
  const attempts = new Set<string>()
  for (const event of ordered) {
    if (event.type === 'review') {
      const attempt = event.attempt && event.attempt + ':' + event.card
      if (attempt && attempts.has(attempt)) continue
      if (attempt) attempts.add(attempt)
      reviews.push(event)
      if (event.planDay) {
        const ids = done.get(event.planDay) ?? new Set<string>()
        ids.add(event.card)
        done.set(event.planDay, ids)
      }
      const old = progress.get(event.card)
      const advanced = old?.advancedDay === event.day
      const stage = event.grade === 'yes' ? (advanced ? Math.max(1, old.stage) : Math.min(4, (old?.stage ?? 0) + 1)) : event.grade === 'master' ? 4 : 0
      progress.set(event.card, {
        grade: event.grade, stage, advancedDay: advanced || event.grade === 'yes' ? event.day : old?.advancedDay,
        due: addDays(event.day, event.grade === 'yes' ? [1, 3, 7, 14][stage - 1] : 1),
      })
    }
    if (event.type === 'settings') Object.assign(settings, event.patch)
    if (event.type === 'custom') {
      if (event.deleted) custom.delete(event.card.id)
      else custom.set(event.card.id, event.card)
    }
    if (event.type === 'module') modules.set(moduleKey(event.day, event.module, event.selection), event.done)
  }
  for (const event of ordered) {
    if (event.type !== 'plan') continue
    if (event.initial && plans.has(event.day)) continue
    plans.set(event.day, event.plan)
    revisions.set(event.day, event.id)
  }
  for (const event of ordered) {
    if (event.type !== 'extra' || revisions.get(event.day) !== event.base) continue
    plans.set(event.day, mergePlan(plans.get(event.day)!, event.plan))
  }
  return { progress, plans, revisions, done, modules, custom, settings, reviews }
}
export type State = ReturnType<typeof derive>
export const moduleKey = (day: string, module: Module, selection: string) => [day, module, selection].join('/')

const tierRank: Record<string, number> = { exam_priority: 0, exam_supplement: 1, supplemental: 2 }
export function buildPlan(cards: Card[], state: State, day: string, kept = emptyPlan()): DailyPlan {
  const limits = state.settings.preset === 'custom' ? state.settings.custom : targets[state.settings.preset]
  const retained = new Set(planIds(kept))
  const available = cards.filter(c => !retained.has(c.id) && !state.done.get(day)?.has(c.id))
  const due = (c: Card) => {
    const p = state.progress.get(c.id)
    return p && p.grade !== 'master' && p.due <= day
  }
  const fresh = (c: Card) => !state.progress.has(c.id)
  // Protect unfinished words and expressions already reserved on earlier study days.
  const reserved = new Set([...state.plans].filter(([d]) => d < day).flatMap(([d, plan]) =>
    planIds(plan).filter(id => !state.done.get(d)?.has(id))))
  const words = available.filter(c => c.kind === 'word')
  const sortDue = (a: Card, b: Card) => state.progress.get(a.id)!.due.localeCompare(state.progress.get(b.id)!.due)
  const rotate = (kind: 'phrase' | 'sentence') => {
    const pool = available.filter(c => c.kind === kind)
    const themes = [...new Set(pool.map(c => c.theme))]
    if (!themes.length) return []
    const offset = Math.floor(Date.parse(day) / 86400000) % themes.length
    const orderedThemes = themes.slice(offset).concat(themes.slice(0, offset))
    const queues = orderedThemes.map(theme => pool.filter(c => c.theme === theme && fresh(c) && !reserved.has(c.id)))
    const result = pool.filter(due).sort(sortDue)
    for (let row = 0; row < Math.max(...queues.map(queue => queue.length)); row++) {
      for (const queue of queues) if (queue[row]) result.push(queue[row])
    }
    return result.slice(0, Math.max(0, limits[kind] - kept[kind].length)).map(c => c.id)
  }
  return mergePlan(kept, {
    due: words.filter(due).sort(sortDue).slice(0, Math.max(0, limits.due - kept.due.length)).map(c => c.id),
    fresh: words.filter(c => fresh(c) && !reserved.has(c.id)).sort((a, b) =>
      (tierRank[a.tier ?? ''] ?? 3) - (tierRank[b.tier ?? ''] ?? 3) || (b.frequency ?? 0) - (a.frequency ?? 0))
      .slice(0, Math.max(0, limits.fresh - kept.fresh.length)).map(c => c.id),
    phrase: rotate('phrase'),
    sentence: rotate('sentence'),
  })
}

export const essaySteps = ['', '理解结构，背第 1 段', '复背第 1 段，背第 2 段', '复背前两段，背第 3、4 段', '按中文提纲完整默写', '全文背诵', '结构与重点表达']
export const essayIndices = (stage: number) => stage === 1 ? [0] : stage === 2 ? [0, 1] : [0, 1, 2, 3]

export function schedule(writing: Writing, day: string) {
  const plan = writing.plan
  const last = Math.round((Date.parse(plan.end) - Date.parse(plan.start)) / 86400000)
  const index = Math.min(last, Math.max(0, Math.round((Date.parse(day) - Date.parse(plan.start)) / 86400000)))
  const contexts = index < 10
    ? [{ context: writing.contexts[Math.floor(index / 2)], points: writing.contexts[Math.floor(index / 2)].points.filter(p => p.priority === (index % 2 === 0)) }]
    : [[0, 1], [2, 3], [4], [0, 1, 2, 3, 4]][index - 10].map(j => ({
      context: writing.contexts[j], points: writing.contexts[j].points.filter(p => p.priority).slice(0, index === 13 ? 1 : 4),
    }))
  const essayNumber = index < 12 ? plan.essay_order[Math.floor(index / 4)] : plan.review_essays[index - 12]
  const essay = writing.essays.find(e => e.id === 'essay-' + essayNumber)!
  const expressions = index < 10
    ? writing.translation_phrases.slice(index * 12, (index + 1) * 12)
    : writing.translation_phrases.filter((_, j) => j % 4 === index - 10).slice(0, index === 13 ? 8 : 15)
  const translation = writing.translation_tasks[[6, 7, 0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13][index]]
  return { index, contexts, essay, stage: index < 12 ? index % 4 + 1 : 6, expressions, translation }
}

export function shuffled<T>(list: T[]) {
  const result = list.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}