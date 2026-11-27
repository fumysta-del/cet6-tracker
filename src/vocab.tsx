import { useEffect, useMemo, useRef, useState } from 'react'
import type { Card, Direction, EventInput, Grade, Shortcut, State, Vocabulary } from './model.ts'
import { grades, shuffled } from './model.ts'

export interface Session { ids: string[]; mode: string; planDay?: string; token: string }
type Save = (event: EventInput) => Promise<void>
const labels = { next: '下一张', reveal: '显示答案', speak: '朗读', no: '不会', maybe: '模糊', yes: '认识' }
export const shortcutLabels = labels
export const showKey = (key: string) => key.replace(/^(Key|Digit)/, '').replace('ArrowRight', '→')
const originNames: Record<string, string> = {
  reported_exam_option: '真题选项（第三方整理）', original_study_material: '原创学习资料',
  editorial_supplement: '通用补充词', personal: '个人词库',
}

function Sources({ card, vocab }: {card: Card; vocab: Vocabulary}) {
  return <div className="card-meta">
    {card.origin && <span>{originNames[card.origin] ?? (card.tier === 'supplemental' ? '通用补充词' : card.origin)}</span>}
    {card.theme && <span>{vocab.themes.find(t => t.id === card.theme)?.zh}</span>}
    {card.frequency != null && <span>词库样本 {card.frequency} 次</span>}
    {!!card.exam_forms?.length && <span>真题词形 {card.exam_forms.join(' / ')}</span>}
    {card.sources?.map(id => {
      const url = vocab.banks.find(b => b.id === id)?.source
      return url?.startsWith('https://') ? <a key={id} href={url} target="_blank" rel="noreferrer">{id}</a> : <span key={id}>{id}</span>
    })}
  </div>
}

function usePronunciation(card: Card | undefined, key: string) {
  const player = useRef<HTMLAudioElement>(null)
  const request = useRef<AbortController | null>(null)
  const [audio, setAudio] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => {
    setAudio('')
    setStatus('')
    return () => { request.current?.abort(); request.current = null }
  }, [card?.id, key])
  async function speak() {
    if (!card || card.kind === 'sentence') return
    if (audio && player.current) {
      try {
        player.current.currentTime = 0
        await player.current.play()
      } catch { setStatus('请点按原生播放器的播放键。') }
      return
    }
    if (request.current) return
    if (!key.trim()) { setStatus('请在设置填入个人 Collegiate API Key。'); return }
    const lookup = card.en.trim().toLowerCase()
    const control = new AbortController()
    request.current = control
    const timer = window.setTimeout(() => control.abort(), 9000)
    setStatus('正在查找韦氏词典录音…')
    try {
      const response = await fetch('https://www.dictionaryapi.com/api/v3/references/collegiate/json/' + encodeURIComponent(lookup) +
        '?key=' + encodeURIComponent(key.trim()), { signal: control.signal, referrerPolicy: 'no-referrer', cache: 'no-store' })
      if (!response.ok) throw Error('词典接口返回 ' + response.status + '。请检查 API Key。')
      const entries: { hwi?: { hw?: string; prs?: { sound?: { audio?: string } }[] } }[] = await response.json()
      const sound = Array.isArray(entries) ? entries
        .filter(entry => entry?.hwi?.hw?.replace(/\*/g, '').toLowerCase() === lookup)
        .flatMap(entry => entry.hwi?.prs ?? []).find(p => p.sound?.audio)?.sound?.audio : undefined
      if (request.current !== control) return
      if (!sound) { setStatus('没有匹配的韦氏真人录音。'); return }
      const folder = sound.startsWith('bix') ? 'bix' : sound.startsWith('gg') ? 'gg' : /^[a-z]/i.test(sound) ? sound[0].toLowerCase() : 'number'
      setAudio('https://media.merriam-webster.com/audio/prons/en/us/mp3/' + folder + '/' + encodeURIComponent(sound) + '.mp3')
      setStatus('录音已加载。请再次点按朗读，或使用下方播放器。')
    } catch (error) {
      if (request.current === control) setStatus(control.signal.aborted ? '词典请求超时，请重试。' : error instanceof Error ? error.message : '录音加载失败。')
    } finally {
      clearTimeout(timer)
      if (request.current === control) request.current = null
    }
  }
  return { player, audio, status, speak, setStatus }
}

export function ReviewSession({ cards, session, state, vocab, today, mwKey, save, close, skipKnown }: {
  cards: Card[]; session: Session; state: State; vocab: Vocabulary; today: string; mwKey: string; save: Save; close: () => void; skipKnown: boolean
}) {
  const [queue, setQueue] = useState(session.ids)
  const [flipped, setFlipped] = useState(false)
  const [seen, setSeen] = useState(0)
  const [direction, setDirection] = useState<Direction>(state.settings.direction)
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  const cardMap = useMemo(() => new Map(cards.map(card => [card.id, card])), [cards])
  const effective = queue.filter(id => cardMap.has(id) && (!skipKnown || state.progress.get(id)?.grade !== 'master'))
  const card = cardMap.get(effective[0])
  const voice = usePronunciation(card, mwKey)

  function advance(repeat = false) {
    setQueue(repeat ? effective.slice(1).concat(effective[0]) : effective.slice(1))
    setSeen(n => n + 1)
    setFlipped(false)
  }

  async function rate(grade: Grade) {
    if (!card || !flipped || active.current) return
    active.current = true
    setBusy(true)
    try {
      await save({ type: 'review', card: card.id, grade, day: today, planDay: session.planDay, mode: session.mode,
        attempt: session.mode === '随机翻卡' ? session.token : undefined })
      advance(grade === 'no' && effective.length > 1 && session.mode !== '随机翻卡')
    } catch { /* The app reports the durable-write error. */ }
    finally { active.current = false; setBusy(false) }
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!state.settings.keyboard || !card || event.defaultPrevented || !event.shiftKey
          || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || event.keyCode === 229) return
      if ((event.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable],audio,summary,a')) return
      const code = event.code || ({ ' ': 'Space', '!': 'Digit1', '@': 'Digit2', '#': 'Digit3', p: 'KeyP', P: 'KeyP' }[event.key] ?? event.key)
      const action = (Object.keys(state.settings.keys) as Shortcut[]).find(k => state.settings.keys[k] === code)
      if (!action) return
      event.preventDefault()
      if (event.repeat || active.current) return
      if (action === 'next') advance()
      else if (action === 'reveal') setFlipped(value => !value)
      else if (action === 'speak') void voice.speak()
      else void rate(action)
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  })

  if (!card) return <div className="panel empty"><h2>本轮已结束</h2><p>已翻过 {seen} 张。跳过的卡片可重新进入计划复习。</p><button onClick={close}>返回词库</button></div>
  const showAudio = direction === 'en' || flipped
  return <div className="panel review">
    <div className="row spread"><span>{session.mode} · 剩余 {effective.length} 张</span><div className="actions"><label>方向 <select aria-label="卡片方向" value={direction} onChange={e => { setDirection(e.target.value as Direction); setFlipped(false) }}><option value="en">英 → 中</option><option value="zh">中 → 英</option></select></label><button onClick={close}>返回词库</button></div></div>
    <div className="card-head"><h2>{direction === 'en' ? card.en : card.zh}</h2>
      {showAudio && card.kind !== 'sentence' && <button className="speak" onClick={() => void voice.speak()}>{voice.audio ? '播放录音' : '朗读'}</button>}
    </div>
    {card.kind === 'sentence' && <p className="muted">完整句子没有韦氏词典真人录音。</p>}
    {showAudio && voice.status && <p className="muted" aria-live="polite">{voice.status}</p>}
    {showAudio && voice.audio && <div className="audio"><audio ref={voice.player} src={voice.audio} controls preload="none" onError={() => voice.setStatus('MP3 加载失败，请检查网络。')} /><a href={'https://www.merriam-webster.com/dictionary/' + encodeURIComponent(card.en.toLowerCase())} target="_blank" rel="noreferrer">Merriam-Webster’s Collegiate® Dictionary</a></div>}
    <div className="answer" aria-live="polite">{flipped ? <>
      <strong>{direction === 'en' ? card.zh : card.en}</strong>
      {(card.pos || card.collocation) && <p>{[card.pos, card.collocation].filter(Boolean).join(' · ')}</p>}
      <Sources card={card} vocab={vocab} />
    </> : <span className="muted">回想答案后翻卡</span>}</div>
    <div className="review-actions"><button className="primary" onClick={() => setFlipped(!flipped)}>{flipped ? '隐藏答案' : '显示答案'}</button><button disabled={busy} onClick={() => advance()}>下一张</button></div>
    <div className="grade-actions">{(['no', 'maybe', 'yes'] as const).map(grade => <button key={grade} className={'grade-' + grade} disabled={!flipped || busy} onClick={() => void rate(grade)}>{grades[grade]}</button>)}</div>
    {flipped && <button className="text-button" disabled={busy} onClick={() => void rate('master')}>标记已掌握</button>}
    {state.settings.keyboard && <p className="key-hints">{Object.entries(state.settings.keys).map(([action, key]) => <span key={action}><kbd>⇧ {showKey(key)}</kbd> {labels[action as Shortcut]}</span>)}</p>}
  </div>
}

function quoteCsv(value: string) {
  // Prevent formulas when exports open in a spreadsheet.
  return '"' + (/^[=+@\-\t\r]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"'
}

export function download(name: string, data: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function parseCsv(content: string): string[][] {
  const rows: string[][] = []
  let fields: string[] = []
  let field = ''
  let quoted = false
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n') + '\n'
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && (ch === ',' || ch === '\n')) {
      fields.push(field.trim())
      field = ''
      if (ch === '\n') { if (fields.some(Boolean)) rows.push(fields); fields = [] }
    } else field += ch
  }
  if (quoted) throw Error('CSV 引号未闭合。')
  return rows
}

export function Library({ cards, vocab, state, save, start }: {
  cards: Card[]; vocab: Vocabulary; state: State; save: Save; start: (ids: string[], mode: string) => void
}) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [theme, setTheme] = useState('')
  const [bank, setBank] = useState('')
  const [mastery, setMastery] = useState('')
  const [origin, setOrigin] = useState('')
  const [frequency, setFrequency] = useState('')
  const [count, setCount] = useState(20)
  const [wrongFirst, setWrongFirst] = useState(false)
  const [limit, setLimit] = useState(30)
  const [draft, setDraft] = useState<Card>()
  const [pending, setPending] = useState<Card[]>([])
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const wrong = (id: string) => ['no', 'maybe'].includes(state.progress.get(id)?.grade ?? '')
  const selection = cards.filter(card => {
    const status = state.progress.get(card.id)?.grade ?? 'new'
    return (kind === 'all' || card.kind === kind) && (!theme || theme === card.theme)
      && (!bank || card.sources?.includes(bank)) && (!origin || (card.tier === origin || card.origin === origin))
      && (!mastery || status === mastery || (mastery === 'wrong' && wrong(card.id)))
      && (!frequency || (card.frequency != null && card.frequency >= Number(frequency)))
      && [card.en, card.zh, card.collocation].some(x => x?.toLowerCase().includes(query.trim().toLowerCase()))
  })
  function random() {
    const sample = shuffled(selection)
    if (wrongFirst) sample.sort((a, b) => Number(wrong(b.id)) - Number(wrong(a.id)))
    start(sample.slice(0, Math.max(1, Math.min(count, 500))).map(c => c.id), '随机翻卡')
  }
  async function preview(file?: File) {
    if (!file) return
    setPending([])
    try {
      const [header, ...rows] = parseCsv(await file.text())
      if (!header?.includes('en') || !header.includes('zh')) throw Error('CSV 需要 en 和 zh 两列。')
      const seen = new Set(cards.map(c => c.en.trim().toLowerCase() + '\0' + c.zh.trim()))
      const items: Card[] = []
      for (const row of rows) {
        const get = (key: string) => row[header.indexOf(key)] ?? ''
        const en = get('en'), zh = get('zh')
        const fingerprint = en.toLowerCase() + '\0' + zh
        if (!en || !zh || seen.has(fingerprint)) continue
        seen.add(fingerprint)
        items.push({ id: 'custom-' + crypto.randomUUID(), kind: 'word', en, zh, pos: get('pos'), collocation: get('collocation'), origin: 'personal' })
      }
      setPending(items)
      setNotice(items.length ? '请确认下列新词。同词不同释义将单独保留。' : '没有可导入的新词。')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'CSV 读取失败。') }
  }
  return <>
    <section className="panel">
      <h2>检索与随机翻卡</h2>
      <div className="fields">
        <label>检索<input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(30) }} placeholder="英文、中文或搭配" /></label>
        <label>卡片类型<select value={kind} onChange={e => setKind(e.target.value)}><option value="all">全部</option><option value="word">单词</option><option value="phrase">短语</option><option value="sentence">句子</option></select></label>
        <label>主题<select value={theme} onChange={e => setTheme(e.target.value)}><option value="">全部</option>{vocab.themes.map(t => <option key={t.id} value={t.id}>{t.zh}</option>)}</select></label>
        <label>题库<select value={bank} onChange={e => setBank(e.target.value)}><option value="">全部</option>{vocab.banks.map(b => <option key={b.id}>{b.id}</option>)}</select></label>
        <label>资料来源<select value={origin} onChange={e => setOrigin(e.target.value)}><option value="">全部</option><option value="reported_exam_option">真题选项</option><option value="supplemental">通用补充词</option><option value="personal">个人词库</option></select></label>
        <label>最低词库样本频次<input type="number" min="1" placeholder="不限" value={frequency} onChange={e => setFrequency(e.target.value)} /></label>
        <label>掌握程度<select value={mastery} onChange={e => setMastery(e.target.value)}><option value="">全部</option><option value="new">未学</option><option value="wrong">错题</option>{Object.entries(grades).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>每轮题量<input type="number" min="1" max="500" value={count} onChange={e => setCount(Number(e.target.value))} /></label>
      </div>
      <div className="actions"><button className="primary" disabled={!selection.length} onClick={random}>开始随机翻卡</button>
        <label className="inline"><input type="checkbox" checked={wrongFirst} onChange={e => setWrongFirst(e.target.checked)} />错题优先</label>
        <button disabled={!selection.length} onClick={() => download('cet6-selection.csv', '\uFEFFen,zh,pos,collocation\n' + selection.map(x => [x.en,x.zh,x.pos ?? '',x.collocation ?? ''].map(quoteCsv).join(',')).join('\r\n'), 'text/csv;charset=utf-8')}>导出 CSV</button>
        <button disabled={!selection.length} onClick={() => download('cet6-selection.tsv', selection.map(x => [x.en, [x.pos, x.zh].filter(Boolean).join(' ')].map(value => value.replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n'), 'text/tab-separated-values;charset=utf-8')}>导出 TSV</button>
      </div>
    </section>
    <section className="panel">
      <div className="row spread"><h2>个人词库</h2><button onClick={() => setDraft({ id: 'custom-' + crypto.randomUUID(), kind: 'word', en: '', zh: '', origin: 'personal' })}>新增卡片</button></div>
      <label>从 CSV 导入<input type="file" accept=".csv,text/csv" onChange={e => { void preview(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} /></label>
      {notice && <p role="status">{notice}</p>}
      {!!pending.length && <>
        <details open><summary>预览 {pending.length} 条</summary><ul className="compact-scroll">{pending.map(x => <li key={x.id}>{x.en} · {x.zh}</li>)}</ul></details>
        <div className="actions"><button disabled={saving} onClick={async () => {
          setSaving(true)
          let imported = 0
          try {
            for (const card of pending) { await save({ type: 'custom', card }); imported++ }
            setNotice('已导入 ' + imported + ' 条。')
          } catch { setNotice('导入中断，可确认剩余条目后重试。') }
          finally { setPending(pending.slice(imported)); setSaving(false) }
        }}>确认导入</button><button disabled={saving} onClick={() => { setPending([]); setNotice('') }}>取消</button></div>
      </>}
      {draft && <form onSubmit={async e => {
        e.preventDefault()
        if (!draft.en.trim() || !draft.zh.trim()) return
        setSaving(true)
        try { await save({ type: 'custom', card: { ...draft, en: draft.en.trim(), zh: draft.zh.trim() } }); setDraft(undefined) }
        catch { /* save exposes error */ }
        finally { setSaving(false) }
      }}>
        <div className="fields">{(['en','zh','pos','collocation'] as const).map((field, i) => <label key={field}>{['英文','中文','词性','搭配'][i]}<input required={i < 2} maxLength={500} value={draft[field] ?? ''} onChange={e => setDraft({ ...draft, [field]: e.target.value })} /></label>)}</div>
        <div className="actions"><button disabled={saving} className="primary">保存卡片</button><button type="button" onClick={() => setDraft(undefined)}>取消</button>
        {state.custom.has(draft.id) && <button disabled={saving} type="button" onClick={() => { void save({ type: 'custom', card: draft, deleted: true }).then(() => setDraft(undefined)).catch(() => {}) }}>移除个人卡片</button>}</div>
      </form>}
    </section>
    <section className="panel"><h2>符合条件的卡片 · {selection.length}</h2>
      <ul className="library-list">{selection.slice(0, limit).map(card => <li key={card.id}>
        <strong>{card.en}</strong><span>{card.zh}</span><Sources card={card} vocab={vocab} />
        {state.custom.has(card.id) && <button onClick={() => setDraft(card)}>编辑</button>}
      </li>)}</ul>
      {selection.length > limit && <button onClick={() => setLimit(n => n + 30)}>显示更多</button>}
      <details><summary>出处与频次说明</summary><p>{vocab.metadata.source_quality}</p><p>{vocab.metadata.frequency_definition}</p><p>{vocab.metadata.expansion_note}</p></details>
    </section>
  </>
}