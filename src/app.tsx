import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session as AuthSession } from '@supabase/supabase-js'
import type { Card, Event, EventInput, Materials, Module, Settings, Shortcut, State, Targets } from './model.ts'
import { buckets, buildPlan, derive, emptyPlan, essaySteps, grades, moduleKey, planIds, presetLabels, schedule, studyDay, targets } from './model.ts'
import { append, cacheMaterials, cloud, getMaterials, importMaterials, localEvents, mergeLocalWorkspace, pullMaterials, sync, uploadMaterials } from './storage.ts'
import { download, Library, ReviewSession, shortcutLabels, showKey } from './vocab.tsx'
import type { Session } from './vocab.tsx'
import { moduleTitles, WritingPanel } from './writing.tsx'
import { PrintCenter } from './printing.tsx'
import type { PrintStart } from './printing.tsx'

const pages = {
  today: '今日学习', vocab: '词汇复习', context: '写作核心语境', essay: '范文背诵', translation: '翻译专项',
  history: '错题与复习记录', print: '打印中心', settings: '设置',
}
type Page = keyof typeof pages
const route = (): Page => Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) as Page : 'today'
const modules = ['context', 'essay', 'translation'] as const
const bucketLabels = { fresh: '新词', due: '到期旧词', phrase: '短语', sentence: '句子' }
const errorText = (error: unknown) => error instanceof Error ? error.message : '请检查网络或项目权限。'

export function App() {
  const [auth, setAuth] = useState<AuthSession | null>()
  useEffect(() => {
    if (!cloud) { setAuth(null); return }
    const { data } = cloud.auth.onAuthStateChange((_event, session) => setAuth(session))
    return () => data.subscription.unsubscribe()
  }, [])
  if (auth === undefined) return <main className="startup">正在恢复登录状态…</main>
  return <Tracker key={auth?.user.id ?? 'local'} auth={auth} />
}

function Tracker({ auth }: { auth: AuthSession | null }) {
  const scope = auth?.user.id ?? 'local'
  const [page, setPage] = useState<Page>(route)
  const [events, setEvents] = useState<Event[]>([])
  const [materials, setMaterials] = useState<Materials>()
  const [ready, setReady] = useState(false)
  const [hasCache, setHasCache] = useState(false)
  const [syncStatus, setSyncStatus] = useState(auth ? '正在同步' : '本地模式')
  const [lastSync, setLastSync] = useState('')
  const [error, setError] = useState('')
  const [materialStatus, setMaterialStatus] = useState('')
  const [selectedDay, setSelectedDay] = useState('')
  const [todayClock, setTodayClock] = useState(() => new Date())
  const [printStart, setPrintStart] = useState<PrintStart>({})
  const [printVersion, setPrintVersion] = useState(0)
  const [session, setSession] = useState<Session>()
  const [skipKnown, setSkipKnown] = useState(false)
  const [mwKey, setMwKey] = useState('')
  const [busy, setBusy] = useState(false)
  const syncRunning = useRef(false)
  const syncAgain = useRef(false)
  const autoPlanned = useRef(new Set<string>())
  const alive = useRef(true)
  const state = useMemo(() => derive(events), [events])
  const today = studyDay(state.settings.timezone, todayClock)
  const day = selectedDay || today
  const cards = useMemo(() => materials ? [
    ...materials.vocab.words, ...materials.vocab.phrases, ...materials.vocab.sentences, ...state.custom.values(),
  ] : [], [materials, state.custom])
  const cardById = useMemo(() => new Map(cards.map(c => [c.id, c])), [cards])
  const plan = state.plans.get(day)
  const writingDay = materials ? schedule(materials.writing, day) : undefined

  async function refresh() {
    const rows = await localEvents(scope)
    if (alive.current) setEvents(rows.map(row => row.event))
    return rows
  }

  async function synchronize() {
    if (!auth) { await refresh(); return }
    if (syncRunning.current) { syncAgain.current = true; return }
    syncRunning.current = true
    do {
      syncAgain.current = false
      if (!alive.current) break
      setSyncStatus('正在同步')
      try {
        await sync(scope)
        await refresh()
        if (alive.current) {
          setSyncStatus('已同步')
          setLastSync(new Date().toISOString())
          setReady(true)
        }
      } catch {
        if (alive.current) {
          const rows = await refresh().catch(() => [])
          setSyncStatus((navigator.onLine ? '同步失败' : '离线') + ' · 待同步 ' + rows.filter(r => r.pending).length)
          setReady(true)
        }
      }
    } while (syncAgain.current && alive.current)
    syncRunning.current = false
  }

  async function loadPrivate() {
    if (!auth) return
    setMaterialStatus('正在读取私有题库…')
    try {
      const data = await pullMaterials(scope)
      await cacheMaterials(scope, data)
      if (alive.current) { setMaterials(data); setMaterialStatus('私有题库已下载') }
    } catch (e) {
      if (alive.current) setMaterialStatus(errorText(e))
    }
  }

  useEffect(() => {
    alive.current = true
    const onHash = () => { setPage(route()); setSession(undefined); window.scrollTo(0, 0) }
    const interval = window.setInterval(() => setTodayClock(new Date()), 20000)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && auth && navigator.onLine) void synchronize()
    }, 30000)
    const onFocus = () => {
      setTodayClock(new Date())
      if (auth && document.visibilityState === 'visible') void synchronize()
      else if (!auth) void refresh().catch(() => {})
    }
    const onOffline = () => {
      if (auth) void refresh().then(rows => setSyncStatus('离线 · 待同步 ' + rows.filter(r => r.pending).length)).catch(() => {})
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('online', onFocus)
    window.addEventListener('offline', onOffline)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    void (async () => {
      try {
        await refresh()
        const data = await getMaterials(scope)
        if (!alive.current) return
        if (data) { setMaterials(data); setHasCache(true) }
        if (auth) {
          if (!navigator.onLine && data) setReady(true)
          if (!data) void loadPrivate()
          await synchronize()
        } else setReady(true)
      } catch { if (alive.current) setError('此浏览器无法打开 IndexedDB。请允许本地存储后刷新。') }
    })()
    return () => {
      alive.current = false
      clearInterval(interval)
      clearInterval(timer)
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('online', onFocus)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [scope])

  async function save(event: EventInput) {
    try {
      await append(scope, event)
      await refresh()
      if (auth) {
        if (navigator.onLine) void synchronize()
        else setSyncStatus('离线 · 有记录待同步')
      }
    } catch (e) {
      setError('记录未能保存。' + errorText(e))
      throw e
    }
  }

  async function install(files: FileList) {
    setBusy(true)
    setMaterialStatus('正在导入题库…')
    try {
      const data = await importMaterials(files)
      await cacheMaterials(scope, data)
      setMaterials(data)
      setHasCache(true)
      if (auth) await uploadMaterials(scope, files)
      setMaterialStatus(auth ? '题库已上传到个人存储。' : '题库已保存到此浏览器。')
    } catch (e) { setMaterialStatus(errorText(e)) }
    finally { setBusy(false) }
  }

  function go(next: Page) {
    if (page !== next) {
      setPage(next)
      history.pushState(null, '', '#' + next)
      window.scrollTo(0, 0)
    }
    if (next !== 'vocab') setSession(undefined)
  }
  function start(ids: string[], mode: string, belongsTo?: string) {
    if (!ids.length) return
    go('vocab')
    setSession({ ids, mode, planDay: belongsTo, token: crypto.randomUUID() })
  }
  function print(start: PrintStart = {}) {
    setPrintStart(start)
    setPrintVersion(n => n + 1)
    go('print')
  }

  async function makePlan(initial: boolean) {
    if (!ready || busy) return
    setBusy(true)
    try {
      const kept = emptyPlan()
      const done = state.done.get(day) ?? new Set()
      if (plan) for (const key of buckets) kept[key] = plan[key].filter(id => done.has(id))
      await save({ type: 'plan', day, initial, plan: buildPlan(cards, state, day, kept) })
    } catch { /* save reports the error */ }
    finally { setBusy(false) }
  }

  useEffect(() => {
    if (ready && materials && page === 'today' && day === today && !plan && !busy && !autoPlanned.current.has(day)) {
      autoPlanned.current.add(day)
      void makePlan(true)
    }
  }, [ready, materials, page, day, today, plan, busy])

  const done = state.done.get(day) ?? new Set<string>()
  const wrong = cards.filter(c => ['no', 'maybe'].includes(state.progress.get(c.id)?.grade ?? ''))
  const currentIds = plan ? planIds(plan).filter(id => cardById.has(id)) : []
  const incomplete = currentIds.filter(id => !done.has(id))
  const learnedToday = new Set(state.reviews.filter(e => e.day === today).map(e => e.card))
  const readyToUse = ready && !!materials

  return <>
    <aside className="sidebar">
      <a className="brand" href="#today" onClick={e => { e.preventDefault(); go('today') }}>
        <span className="brand-mark">6</span><span><strong>CET-6 Tracker</strong><small>六级复习</small></span>
      </a>
      <nav aria-label="主导航">{Object.entries(pages).map(([key, title]) => <a key={key} href={'#' + key}
        aria-current={page === key ? 'page' : undefined} onClick={e => { e.preventDefault(); if (key === 'vocab') setSession(undefined); go(key as Page) }}>{title}</a>)}</nav>
      <button className="sync-pill" title={lastSync ? '最后同步 ' + new Date(lastSync).toLocaleString('zh-CN', { timeZone: state.settings.timezone }) : ''} onClick={() => go('settings')}>{syncStatus}</button>
    </aside>
    <main className="workspace">
      <header className="page-header">
        <div><h1>{pages[page]}</h1>{page === 'today' && <p>{new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full', timeZone: state.settings.timezone }).format(todayClock)}</p>}</div>
        {['today', 'context', 'essay', 'translation', 'print'].includes(page) && <div className="date-tools">
          <label>学习日期 <input aria-label="学习日期" type="date" min="2000-01-01" max="2099-12-31" value={day} onChange={e => {
            const date = e.target.value
            if (/^20\d\d-\d\d-\d\d$/.test(date)) setSelectedDay(date)
          }} /></label>
          {day !== today && <button onClick={() => setSelectedDay('')}>回到今天</button>}
        </div>}
      </header>
      {error && <div role="alert" className="error row spread">{error}<button onClick={() => setError('')}>关闭</button></div>}
      {!readyToUse && page !== 'settings' && <section className="panel empty">
        <h2>{materials ? '正在同步学习记录' : '导入你的六级资料'}</h2>
        {!materials && <>
          <p>同时选择压缩包中的 cet6.json 和 writing_additions.json。两份原始资料将保存在此浏览器{auth ? '和个人云端存储' : ''}。</p>
          <label>选择两份 JSON<input disabled={busy} type="file" accept=".json" multiple onChange={e => { if (e.currentTarget.files?.length) void install(e.currentTarget.files) }} /></label>
          <div className="actions"><button onClick={() => go('settings')}>打开账户设置</button>{auth && <button onClick={() => void loadPrivate()}>下载私有题库</button>}</div>
          <p role="status">{materialStatus}</p>
        </>}
      </section>}
      {page === 'today' && readyToUse && writingDay && <>
        <section className="overview">
          <div className="row spread"><div><p className="eyebrow">{day < today ? '补学' : day > today ? '提前学习' : '当日计划'} · {presetLabels[state.settings.preset]}</p>
            <h2>{currentIds.length ? '继续所选日期的复习' : '安排本日学习'}</h2></div><button onClick={() => print({ kind: 'cards' })}>打印当日词汇表</button></div>
          <div className="stats">{(['fresh','due','phrase','sentence'] as const).map(key => <div key={key}><span>{bucketLabels[key]}</span><strong>{plan ? plan[key].filter(id => done.has(id)).length + ' / ' + plan[key].length : '—'}</strong></div>)}</div>
          <div className="actions">
            {plan ? <><button className="primary" disabled={!incomplete.length} onClick={() => start(incomplete, '按日复习', day)}>开始词汇复习</button>
              <button disabled={busy} onClick={() => void makePlan(false)}>调整剩余任务</button>
              <label className="inline"><input type="checkbox" checked={skipKnown} onChange={e => setSkipKnown(e.target.checked)} />跳过已掌握</label></> :
              <button className="primary" disabled={busy} onClick={() => void makePlan(true)}>生成此日计划</button>}
          </div>
        </section>
        <div className="day-stat row"><span>今日已复习 {learnedToday.size} 张</span><span>该日待复习 {incomplete.length} 张</span><span>错题 {wrong.length} 张</span></div>
        <div className="module-grid">
          {modules.map((module, i) => <section key={module} className="panel task">
            <small>{state.modules.get(moduleKey(day, module, 'day')) ? '已完成' : '待学习'}</small>
            <h2>{moduleTitles[module]}</h2>
            <p>{[
              writingDay.contexts.map(x => x.context.title).join('、'),
              writingDay.essay.title + ' · ' + essaySteps[writingDay.stage],
              writingDay.expressions.length + ' 条表达 · ' + writingDay.translation.title,
            ][i]}</p>
            <button onClick={() => go(module)}>查看任务</button>
          </section>)}
        </div>
        <button onClick={() => print({ kind: 'writing' })}>打印当日写作与翻译</button>
      </>}
      {readyToUse && materials && page === 'vocab' && (session ?
        <ReviewSession key={session.token} cards={cards} vocab={materials.vocab} session={session} state={state} today={today} mwKey={mwKey} save={save} skipKnown={!!session.planDay && skipKnown} close={() => setSession(undefined)} /> :
        <Library cards={cards} vocab={materials.vocab} state={state} save={save} start={start} />)}
      {readyToUse && materials && modules.includes(page as Module) &&
        <WritingPanel key={page + day} kind={page as Module} data={materials.writing} day={day} state={state} save={save} print={print} />}
      {readyToUse && materials && page === 'print' &&
        <PrintCenter key={printVersion} materials={materials} state={state} cards={cards} day={day} start={printStart} />}
      {readyToUse && page === 'history' && <History state={state} cards={cardById} wrong={wrong} start={start} />}
      {page === 'settings' && <SettingsPage auth={auth} state={state} events={events} ready={ready} save={save} status={syncStatus}
        lastSync={lastSync} retry={synchronize} mwKey={mwKey} setMwKey={setMwKey} fetchMaterials={loadPrivate}
        importFiles={install} materialStatus={materialStatus} hasCache={hasCache || !!materials} busy={busy}
        mergeLocal={async () => { const count = await mergeLocalWorkspace(scope); await refresh(); void synchronize(); return count }} />}
    </main>
  </>
}

function History({ state, cards, wrong, start }: {
  state: State; cards: Map<string, Card>; wrong: Card[]; start: (ids: string[], mode: string) => void
}) {
  const [limit, setLimit] = useState(50)
  const [day, setDay] = useState('')
  const reviewRows = state.reviews.filter(e => !day || day === e.day).slice().reverse()
  const totals = [...state.progress.values()]
  return <>
    <section className="panel">
      <div className="row spread"><h2>错题 · {wrong.length}</h2><button className="primary" disabled={!wrong.length} onClick={() => start(wrong.map(c => c.id), '错题复习')}>开始复习错题</button></div>
      <div className="row"><span>已评估 {totals.length} 张</span><span>当前认识 {totals.filter(p => p.grade === 'yes').length} 张</span><span>已掌握 {totals.filter(p => p.grade === 'master').length} 张</span></div>
      {!wrong.length && <p className="muted">评为不会或模糊的卡片会显示在这里。</p>}
      {!!wrong.length && <ul className="library-list">{wrong.map(c => <li key={c.id}><strong>{c.en}</strong><span>{c.zh}</span><small>{grades[state.progress.get(c.id)!.grade]} · 下次 {state.progress.get(c.id)!.due}</small></li>)}</ul>}
    </section>
    <section className="panel"><h2>复习记录 · {reviewRows.length}</h2>
      <div className="actions"><label>筛选复习日期<input type="date" value={day} onChange={e => { setDay(e.target.value); setLimit(50) }} /></label>{day && <button onClick={() => setDay('')}>查看全部</button>}</div>
      <ul className="library-list">{reviewRows.slice(0, limit).map(e => <li key={e.id}>
        <strong>{cards.get(e.card)?.en ?? e.card}</strong><span>{grades[e.grade]} · {e.mode}</span><small>{e.day}{e.planDay && e.planDay !== e.day ? ' · 计划 ' + e.planDay : ''}</small>
      </li>)}</ul>
      {reviewRows.length > limit && <button onClick={() => setLimit(n => n + 50)}>显示更多</button>}
    </section>
  </>
}

function SettingsPage({ auth, state, events, ready, save, status, lastSync, retry, mwKey, setMwKey, fetchMaterials, importFiles, materialStatus, hasCache, busy, mergeLocal }: {
  auth: AuthSession | null; state: State; events: Event[]; ready: boolean; save: (event: EventInput) => Promise<void>
  status: string; lastSync: string; retry: () => Promise<void>; mwKey: string; setMwKey: (key: string) => void
  fetchMaterials: () => Promise<void>; importFiles: (files: FileList) => Promise<void>; materialStatus: string; hasCache: boolean; busy: boolean
  mergeLocal: () => Promise<number>
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [accountBusy, setAccountBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [binding, setBinding] = useState<Shortcut>()
  const [keyboardNotice, setKeyboardNotice] = useState('')
  const [zone, setZone] = useState(state.settings.timezone)
  useEffect(() => { setZone(state.settings.timezone) }, [state.settings.timezone])
  function change(patch: Partial<Settings>) { void save({ type: 'settings', patch }).catch(() => {}) }

  useEffect(() => {
    if (!binding) return
    function capture(e: KeyboardEvent) {
      if (e.key === 'Escape') { setBinding(undefined); return }
      if (!e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.repeat) return
      if (!/^(Key[A-Z]|Digit[0-9]|Enter|Space|ArrowRight|ArrowLeft|ArrowUp|ArrowDown)$/.test(e.code)) return
      e.preventDefault()
      if (Object.entries(state.settings.keys).some(([action, code]) => binding !== action && code === e.code)) {
        setKeyboardNotice('该组合已用于其他操作。')
        return
      }
      if (binding) change({ keys: { ...state.settings.keys, [binding]: e.code } })
      setKeyboardNotice('')
      setBinding(undefined)
    }
    window.addEventListener('keydown', capture)
    return () => window.removeEventListener('keydown', capture)
  }, [binding, state.settings.keys])

  async function login() {
    if (!cloud) return
    setAccountBusy(true)
    setMessage('')
    try {
      const result = await cloud.auth.signInWithPassword({ email: email.trim(), password })
      if (result.error) setMessage('登录失败。请核对邮箱、密码和账户配置。')
    } catch { setMessage('无法连接 Supabase，请检查网络。') }
    finally { setAccountBusy(false) }
  }

  return <>
    <section className="panel"><h2>账户与同步</h2>
      {auth ? <>
        <p>{auth.user.email} · {status}</p>
        {lastSync && <p>最后同步 {new Date(lastSync).toLocaleString('zh-CN', { timeZone: state.settings.timezone })}</p>}
        <div className="actions"><button onClick={() => void retry()}>立即同步</button><button onClick={async () => { const result = await cloud!.auth.signOut({ scope: 'local' }); if (result.error) setMessage('退出登录失败，请重试。') }}>退出登录</button></div>
        <details><summary>合并此浏览器的本地记录</summary>
          <p>将未登录时的学习记录合并到当前账号，重复合并会跳过已有记录。</p>
          <button disabled={!ready || accountBusy} onClick={async () => {
            setAccountBusy(true)
            try { setMessage('已合并 ' + await mergeLocal() + ' 条本地记录。') }
            catch { setMessage('本地合并失败，请重试。') }
            finally { setAccountBusy(false) }
          }}>合并到当前账号</button>
        </details>
      </> : cloud ? <form onSubmit={e => { e.preventDefault(); void login() }}>
        <p>使用管理员预先创建的个人账号登录。登录前的记录保存在此浏览器的本地工作区。</p>
        <div className="fields"><label>邮箱<input required type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>密码<input required type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label></div>
        <button className="primary" disabled={accountBusy}>{accountBusy ? '正在登录' : '登录'}</button>
      </form> : <p>本地模式 · 配置 Supabase 后可登录并启用跨设备同步。</p>}
      {message && <p role="status">{message}</p>}
      <button onClick={() => download('cet6-learning-backup.json', JSON.stringify({ version: 1, events }, null, 2))}>导出学习记录备份</button>
    </section>
    <section className="panel"><h2>资料库与发音</h2>
      <p>{hasCache ? '此浏览器已存有题库。' : '此浏览器尚未导入题库。'}</p>
      <label>同时选取两份原始 JSON<input type="file" disabled={busy} accept=".json" multiple onChange={e => { if (e.currentTarget.files?.length) void importFiles(e.currentTarget.files) }} /></label>
      {auth && <button onClick={() => void fetchMaterials()}>从个人云端读取题库</button>}
      <p role="status">{materialStatus}</p>
      <label>个人 Merriam-Webster Collegiate API Key<input type="password" autoComplete="off" value={mwKey} onChange={e => setMwKey(e.target.value)} placeholder="仅本次页面会话使用" /></label>
      <p className="muted">首次点按朗读会查找录音，第二次点按播放。Key 只保留在本次页面内存中。</p>
    </section>
    <section className="panel"><h2>每日任务</h2>
      <fieldset disabled={!ready}>
        <div className="fields">
          <label>任务档位<select value={state.settings.preset} onChange={e => change({ preset: e.target.value as Settings['preset'] })}>{Object.entries(presetLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label>默认学习方向<select value={state.settings.direction} onChange={e => change({ direction: e.target.value as Settings['direction'] })}><option value="en">英 → 中</option><option value="zh">中 → 英</option></select></label>
        </div>
        {state.settings.preset === 'custom' ? <form key={JSON.stringify(state.settings.custom)} onSubmit={e => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          change({ custom: Object.fromEntries(buckets.map(key => [key, Number(form.get(key))])) as Targets })
        }}><div className="fields">{buckets.map(key => <label key={key}>{bucketLabels[key]}<input type="number" min="0" max="1000" required name={key} defaultValue={state.settings.custom[key]} /></label>)}</div>
          <button>保存自定义任务量</button></form> :
          <p className="muted">{buckets.map(key => bucketLabels[key] + ' ' + targets[state.settings.preset as keyof typeof targets][key]).join(' · ')}</p>}
        <form onSubmit={e => {
          e.preventDefault()
          try { studyDay(zone.trim()); change({ timezone: zone.trim() }); setKeyboardNotice('') }
          catch { setKeyboardNotice('请输入有效的 IANA 时区，如 Asia/Shanghai。') }
        }}><label>学习时区<input value={zone} onChange={e => setZone(e.target.value)} required /></label><button>保存时区</button></form>
      </fieldset>
      <p className="muted">档位变更用于新计划。已生成的计划可在今日学习手动调整。</p>
    </section>
    <section className="panel"><h2>妙控键盘</h2>
      <label className="inline"><input type="checkbox" checked={state.settings.keyboard} disabled={!ready} onChange={e => change({ keyboard: e.target.checked })} />启用词汇卡快捷键</label>
      <div className="fields keys">{(Object.keys(shortcutLabels) as Shortcut[]).map(action => <button key={action} disabled={!ready} onClick={() => { setBinding(action); setKeyboardNotice('') }}>{shortcutLabels[action]} · <kbd>{binding === action ? '请按新组合' : '⇧ ' + showKey(state.settings.keys[action])}</kbd></button>)}</div>
      <p role="status">{keyboardNotice || (binding ? '按 Shift 加字母、数字、空格、Enter 或方向键。Esc 取消。' : '')}</p>
    </section>
  </>
}
