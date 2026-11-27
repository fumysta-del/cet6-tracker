import { createClient } from '@supabase/supabase-js'
import type { Event, EventInput, Materials, Vocabulary, Writing } from './model.ts'
import { buckets, emptyPlan, planIds, planKey } from './model.ts'

const endpoint = import.meta.env.VITE_SUPABASE_URL
const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const cloud = endpoint && publicKey ? createClient(endpoint, publicKey) : null
type Stored = { event: Event; pending: boolean }

let db: Promise<IDBDatabase> | undefined
function database() {
  if (!db) db = new Promise((resolve, reject) => {
    const req = indexedDB.open('cet6-tracker-v1', 1)
    req.onupgradeneeded = () => {
      const events = req.result.createObjectStore('events', { keyPath: ['scope', 'event.id'] })
      events.createIndex('scope', 'scope')
      req.result.createObjectStore('materials')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return db
}

async function request<T>(store: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const connection = await database()
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction(store, mode)
    const result = operation(transaction.objectStore(store))
    transaction.oncomplete = () => resolve(result.result)
    transaction.onabort = () => reject(transaction.error)
    transaction.onerror = () => reject(transaction.error)
  })
}

export const localEvents = (scope: string): Promise<Stored[]> =>
  request('events', 'readonly', store => store.index('scope').getAll(scope))

async function saveRows(scope: string, rows: Stored[]) {
  if (!rows.length) return
  const connection = await database()
  return new Promise<void>((resolve, reject) => {
    const tx = connection.transaction('events', 'readwrite')
    const store = tx.objectStore('events')
    for (const row of rows) store.put({ scope, ...row })
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    tx.onerror = () => reject(tx.error)
  })
}

export async function append(scope: string, input: EventInput) {
  const fixed = input.type === 'plan' && input.initial
  const event = { ...input, id: fixed ? planKey(input.day) : crypto.randomUUID(), at: new Date().toISOString() } as Event
  const row = { scope, event, pending: scope !== 'local' }
  if (fixed) {
    try {
      await request('events', 'readwrite', store => store.add(row))
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'ConstraintError') throw error
    }
  } else await saveRows(scope, [row])
}

export async function mergeLocalWorkspace(scope: string) {
  const local = await localEvents('local')
  const connection = await database()
  let added = 0
  await new Promise<void>((resolve, reject) => {
    const transaction = connection.transaction('events', 'readwrite')
    const store = transaction.objectStore('events')
    for (const { event } of local) {
      const check = store.getKey([scope, event.id])
      check.onsuccess = () => {
        if (check.result !== undefined) return
        store.add({ scope, event, pending: true })
        added++
      }
    }
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    transaction.onerror = () => reject(transaction.error)
  })
  return added
}

let syncTail = Promise.resolve()
export function sync(scope: string) {
  const work = syncTail.then(() => syncAccount(scope))
  syncTail = work.catch(() => {})
  return work
}

async function syncAccount(scope: string) {
  if (!cloud) return
  const { data } = await cloud.auth.getSession()
  if (data.session?.user.id !== scope) throw Error('账号已切换，请重新登录。')
  const local = await localEvents(scope)
  const remote = new Map<string, Event>()
  let cursor = ''
  for (;;) {
    const response = await cloud.from('cet6_events').select('event_id,payload')
      .eq('user_id', scope).gt('event_id', cursor).order('event_id').limit(500)
    if (response.error) throw response.error
    for (const row of response.data) remote.set(row.event_id, row.payload as Event)
    if (response.data.length < 500) break
    cursor = response.data.at(-1)!.event_id
  }
  const pending = local.filter(row => row.pending)
  async function upload(events: Event[]) {
    for (let start = 0; start < events.length; start += 100) {
      const body = events.slice(start, start + 100).map(event => ({ user_id: scope, event_id: event.id, payload: event }))
      const result = await cloud!.from('cet6_events').upsert(body, { onConflict: 'user_id,event_id', ignoreDuplicates: true })
      if (result.error) throw result.error
    }
  }
  await upload(pending.filter(row => !remote.has(row.event.id)).map(row => row.event))
  const supplements: Event[] = []
  for (const { event } of pending) {
    if (event.type !== 'plan' || !event.initial) continue
    if (!remote.has(event.id)) {
      const result = await cloud.from('cet6_events').select('payload').eq('user_id', scope).eq('event_id', event.id).single()
      if (result.error) throw result.error
      remote.set(event.id, result.data.payload as Event)
    }
    const canonical = remote.get(event.id)
    if (canonical?.type !== 'plan') continue
    const known = new Set(planIds(canonical.plan))
    const missing = emptyPlan()
    for (const key of buckets) missing[key] = event.plan[key].filter(id => !known.has(id))
    if (planIds(missing).length) {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(missing)))
      const suffix = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
      supplements.push({ type: 'extra', id: 'merge:' + event.day + ':' + suffix, at: canonical.at, day: event.day, base: canonical.id, plan: missing })
    }
  }
  await upload(supplements)
  const confirmed = new Map(pending.map(({ event }) => [event.id, event]))
  for (const [id, event] of remote) confirmed.set(id, event)
  for (const event of supplements) confirmed.set(event.id, event)
  await saveRows(scope, [...confirmed.values()].map(event => ({ event, pending: false })))
}

export const materialNames = ['cet6.json', 'writing_additions.json'] as const

export function readMaterials(vocab: unknown, writing: unknown): Materials {
  const v = vocab as Vocabulary | null
  const w = writing as Writing | null
  if (!v || !w || v.words?.length !== 978 || v.phrases?.length !== 202 || v.sentences?.length !== 100
      || v.themes?.length !== 15 || v.banks?.length !== 30 || v.option_frequency?.length !== 359
      || w.contexts?.length !== 5 || w.essays?.length !== 5 || w.translation_phrases?.length !== 119
      || w.translation_tasks?.length !== 14 || w.plan?.essay_order?.length !== 3
      || w.plan?.review_essays?.length !== 2 || !w.plan?.start || !w.plan?.end) {
    throw Error('请选择原始 cet6.json 与 writing_additions.json。')
  }
  return { vocab: v, writing: w }
}

export async function importMaterials(files: FileList) {
  const byName = new Map(Array.from(files).map(file => [file.name, file]))
  const data = await Promise.all(materialNames.map(async name => {
    const file = byName.get(name)
    if (!file) throw Error('缺少 ' + name)
    return JSON.parse(await file.text())
  }))
  return readMaterials(...data as [unknown, unknown])
}

export const getMaterials = (scope: string): Promise<Materials | undefined> =>
  request('materials', 'readonly', store => store.get(scope))
export const cacheMaterials = (scope: string, materials: Materials) =>
  request('materials', 'readwrite', store => store.put(materials, scope))

export async function pullMaterials(scope: string) {
  const data = await Promise.all(materialNames.map(async name => {
    const { data, error } = await cloud!.storage.from('cet6-materials').download(scope + '/' + name)
    if (error) throw Error('私有题库尚未配置或当前账号无权读取。')
    return JSON.parse(await data.text())
  }))
  return readMaterials(...data as [unknown, unknown])
}

export async function uploadMaterials(scope: string, files: FileList) {
  for (const file of Array.from(files)) {
    if (!materialNames.some(name => name === file.name)) continue
    const { error } = await cloud!.storage.from('cet6-materials').upload(scope + '/' + file.name, file, {
      contentType: 'application/json', upsert: true, cacheControl: '0',
    })
    if (error) throw Error('题库上传失败。请检查存储桶和账号权限后重试。')
  }
}
