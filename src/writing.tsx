import { useState } from 'react'
import type { EventInput, Module, State, Writing } from './model.ts'
import { essayIndices, essaySteps, moduleKey, schedule } from './model.ts'
import type { PrintStart } from './printing.tsx'

export const moduleTitles: Record<Module, string> = { context: '写作核心语境', essay: '范文背诵', translation: '翻译专项' }

export function WritingPanel({ kind, data, day, state, save, print }: {
  kind: Module; data: Writing; day: string; state: State
  save: (event: EventInput) => Promise<void>; print: (start: PrintStart) => void
}) {
  const [choice, setChoice] = useState('day')
  const [stage, setStage] = useState(0)
  const [task, setTask] = useState('day')
  const [hide, setHide] = useState(false)
  const [priority, setPriority] = useState(false)
  const [busy, setBusy] = useState(false)
  const daily = schedule(data, day)
  const essay = data.essays.find(e => e.id === choice) ?? daily.essay
  const step = stage || (choice === 'day' ? daily.stage : 5)
  const exercise = data.translation_tasks.find(x => x.id === task) ?? daily.translation
  const expressions = choice === 'day' ? daily.expressions : data.translation_phrases.filter(x => choice === 'all' || x.group === choice)
  const contexts = choice === 'day' ? daily.contexts : data.contexts.filter(c => c.id === choice).map(context => ({context, points: context.points}))
  const groups = [...new Set(data.translation_phrases.map(x => x.group))]
  let selection = 'day'
  if (kind === 'context' && choice !== 'day') selection = choice + (priority ? ':priority' : '')
  if (kind === 'essay' && (choice !== 'day' || stage)) selection = essay.id + ':' + step
  if (kind === 'translation' && (choice !== 'day' || task !== 'day')) selection = choice + ':' + exercise.id
  const done = state.modules.get(moduleKey(day, kind, selection)) ?? false
  async function toggleDone() {
    setBusy(true)
    try { await save({ type: 'module', day, module: kind, selection, done: !done }) }
    catch { /* save reports the error */ }
    finally { setBusy(false) }
  }

  return <>
    <section className="panel module-controls">
      <div className="fields">
        <label>{kind === 'translation' ? '表达范围' : '学习内容'}<select value={choice} onChange={e => { setChoice(e.target.value); setHide(false) }}>
          <option value="day">当日安排</option>
          {kind === 'context' && data.contexts.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
          {kind === 'essay' && data.essays.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
          {kind === 'translation' && <><option value="all">全部 119 条表达</option>{groups.map(g => <option key={g}>{g}</option>)}</>}
        </select></label>
        {kind === 'essay' && <label>背诵阶段<select value={stage} onChange={e => { setStage(Number(e.target.value)); setHide(false) }}><option value="0">随所选范文</option>{essaySteps.slice(1).map((label, i) => <option value={i + 1} key={label}>{label}</option>)}</select></label>}
        {kind === 'translation' && <label>纸质翻译题<select value={task} onChange={e => setTask(e.target.value)}><option value="day">当日原题</option>{data.translation_tasks.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>}
      </div>
      <div className="actions">
        <button className="primary" aria-pressed={done} disabled={busy} onClick={() => void toggleDone()}>{done ? '已完成 · 取消标记' : selection === 'day' ? '标记当日任务完成' : '标记所选资料完成'}</button>
        <button onClick={() => print({ kind, selection: choice, stage, task })}>打印背诵资料</button>
        <button onClick={() => print({ kind, selection: choice, stage, task, quiz: true })}>打印默写练习</button>
        {kind === 'context' && <label className="inline"><input type="checkbox" checked={priority} onChange={e => setPriority(e.target.checked)} />只看优先论点</label>}
        {kind === 'essay' && step !== 6 && <button aria-pressed={hide} onClick={() => setHide(!hide)}>{hide ? '显示英文' : '隐藏英文'}</button>}
      </div>
    </section>
    {kind === 'context' && contexts.map(({ context, points }) => <section key={context.id} className="panel">
      <h2>{context.title}</h2><p>{context.summary}</p>
      {points.filter(p => !priority || p.priority).map(p => <article key={p.id} className="reading-card">
        <h3>{p.title}{p.priority && <span className="badge">优先</span>}</h3><p>{p.en}</p><p>{p.zh}</p>
        <p className="muted">{p.logic}<br />{p.example}</p>
      </article>)}
      <details><summary>原资料与出处</summary><p>{context.source}</p><p className="preserve">{context.reference}</p></details>
    </section>)}
    {kind === 'essay' && <section className="panel">
      <h2>{essay.title}</h2><p>{essay.type} · {essaySteps[step]}</p>
      <details><summary>查看课件原题</summary><p>{essay.task}</p><p className="muted">课件采用 250 词、40 分钟训练规格，六级考场以实际要求为准。</p></details>
      {essayIndices(step).map(i => <article key={i} className="reading-card">
        <h3>第 {i + 1} 段</h3><p>{essay.cues[i]}</p>
        {step !== 6 && !hide && <p>{essay.paragraphs[i]}</p>}
      </article>)}
      <h3>可迁移表达</h3><ul>{essay.phrases.map((phrase, i) => <li key={i}>{phrase} · {essay.phrase_zh[i]}</li>)}</ul>
      <p className="muted">{essay.source} · 中文提纲与表达释义为整理补充。{essay.note}</p>
    </section>}
    {kind === 'translation' && <>
      <section className="panel"><h2>{exercise.title}</h2><p>{exercise.text}</p><p className="muted">{exercise.source} · 原资料未附参考译文。</p><button onClick={() => print({ kind, selection: 'task', task: exercise.id, quiz: true })}>打印这道原题</button></section>
      <section className="panel"><h2>翻译表达 · {expressions.length} 条</h2>
        <ul className="library-list">{expressions.map(x => <li key={x.id}><strong>{x.en}</strong><span>{x.zh}</span><small>{x.group} · {x.source}</small></li>)}</ul>
      </section>
    </>}
  </>
}