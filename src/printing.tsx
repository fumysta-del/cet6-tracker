import { useState } from 'react'
import type { Card, Direction, Materials, State } from './model.ts'
import { essayIndices, essaySteps, grades, planIds, schedule, shuffled } from './model.ts'

interface Row { prompt: string; answer?: string; detail?: string; lines?: number }
interface Sheet { title: string; day: string; rows: Row[]; mode: 'study' | 'quiz' | 'answer'; note?: string }
export type PrintKind = 'cards' | 'context' | 'essay' | 'translation' | 'writing'
export interface PrintStart { kind?: PrintKind; selection?: string; stage?: number; task?: string; quiz?: boolean; range?: string }

export function PrintCenter({ materials, state, cards, day, start }: {
  materials: Materials; state: State; cards: Card[]; day: string; start: PrintStart
}) {
  const [kind, setKind] = useState<PrintKind>(start.kind ?? 'cards')
  const [selection, setSelection] = useState(start.selection ?? 'day')
  const [range, setRange] = useState(start.range ?? 'day')
  const [cardType, setCardType] = useState('all')
  const [theme, setTheme] = useState('')
  const [bank, setBank] = useState('')
  const [mastery, setMastery] = useState('')
  const [amount, setAmount] = useState('')
  const [direction, setDirection] = useState<Direction>('zh')
  const [quiz, setQuiz] = useState(start.quiz ?? false)
  const [form, setForm] = useState(false)
  const [stage, setStage] = useState(start.stage ?? 0)
  const [task, setTask] = useState(start.task ?? 'day')
  const [sheet, setSheet] = useState<Sheet>()
  const [mode, setMode] = useState<Sheet['mode']>('study')
  const [message, setMessage] = useState('')
  const { vocab, writing } = materials
  const groups = [...new Set(writing.translation_phrases.map(x => x.group))]
  const daily = schedule(writing, day)

  function generate() {
    let rows: Row[] = []
    let note: string | undefined
    let title = ''
    if (kind === 'cards') {
      title = quiz ? '词汇、短语与句子默写卷' : '词汇、短语与句子双语背诵表'
      const map = new Map(cards.map(card => [card.id, card]))
      const plan = state.plans.get(day)
      let pool = range === 'day' ? (plan ? planIds(plan).flatMap(id => map.get(id) ?? []) : []) : cards
      pool = pool.filter(card =>
        (cardType === 'all' || card.kind === cardType) && (!theme || card.theme === theme)
        && (!bank || card.sources?.includes(bank))
        && (!mastery || (state.progress.get(card.id)?.grade ?? 'new') === mastery
          || (mastery === 'wrong' && ['no', 'maybe'].includes(state.progress.get(card.id)?.grade ?? ''))))
      if (range === 'random') pool = shuffled(pool)
      rows = pool.map(card => {
        const english = form && card.exam_forms?.length ? card.exam_forms.join(' / ') : card.en
        const detail = [card.pos, card.collocation, card.sources?.join('、')].filter(Boolean).join(' · ')
        return { prompt: quiz && direction === 'zh' ? card.zh : english,
          answer: quiz && direction === 'zh' ? english : card.zh, detail,
          lines: card.kind === 'sentence' ? 3 : 1 }
      })
    }
    if (kind === 'context' || kind === 'writing') {
      title = '写作核心语境'
      const entries = selection === 'day' || kind === 'writing' ? daily.contexts : writing.contexts
        .filter(c => selection === 'all' || c.id === selection).map(context => ({ context, points: context.points }))
      rows.push(...entries.flatMap(({ context, points }) => points.map(p => ({
        prompt: p.title + '\n' + p.zh, answer: p.en, lines: 3,
        detail: [context.title, p.priority ? '优先论点' : '', p.logic, p.example, context.source].filter(Boolean).join(' · '),
      }))))
    }
    if (kind === 'essay' || kind === 'writing') {
      const essay = writing.essays.find(e => e.id === selection) ?? daily.essay
      const step = stage || (selection === 'day' ? daily.stage : 5)
      title = kind === 'writing' ? '当日写作与翻译' : '范文 · ' + essay.title + ' · ' + essaySteps[step]
      const essayRows = essayIndices(step).map(i => ({ prompt: essay.title + ' · 第 ' + (i + 1) + ' 段\n' + essay.cues[i],
        answer: essay.paragraphs[i], lines: i === 1 || i === 2 ? 7 : 4, detail: essay.source }))
      rows.push(...essayRows)
      if (!quiz) rows.push(...essay.phrases.map((phrase, i) => ({ prompt: essay.phrase_zh[i], answer: phrase, detail: essay.source })))
      note = '课件原题供结构练习。中文提纲与表达释义为整理补充。' + essay.note
      if (kind === 'essay' && !quiz) rows.unshift({ prompt: '范文原题\n' + essay.task, detail: essay.source })
    }
    if (kind === 'translation' || kind === 'writing') {
      if (kind === 'translation') title = '翻译专项'
      const expressions = selection === 'day' || kind === 'writing' ? daily.expressions : writing.translation_phrases.filter(x => selection === 'all' || x.group === selection)
      if (selection !== 'task') rows.push(...expressions.map(x => ({ prompt: x.zh, answer: x.en, detail: x.group + ' · ' + x.source, lines: 1 })))
      const exercises = task === 'none' ? [] : task === 'all' ? writing.translation_tasks :
        [writing.translation_tasks.find(x => x.id === task) ?? daily.translation]
      rows.push(...exercises.map(x => ({ prompt: x.title + '\n' + x.text, detail: x.source + ' · 原资料未附参考译文', lines: 14 })))
    }
    if (amount) rows = rows.slice(0, Math.max(1, Number(amount)))
    if (!rows.length) {
      setMessage('当前筛选没有可打印材料。按日期打印词汇时，请先在今日学习生成该日计划。')
      setSheet(undefined)
      return
    }
    const next = quiz ? 'quiz' : 'study'
    setMode(next)
    setSheet({ title, day, rows, mode: next, note })
    setMessage('')
  }

  return <>
    <div className="panel print-controls">
      <div className="fields">
        <label>资料<select value={kind} onChange={e => { setKind(e.target.value as PrintKind); setSelection('day') }}>
          <option value="cards">词汇、短语与句子</option><option value="context">写作核心语境</option><option value="essay">范文</option><option value="translation">翻译专项</option><option value="writing">当日写作与翻译</option>
        </select></label>
        <label>版式<select value={quiz ? 'quiz' : 'study'} onChange={e => setQuiz(e.target.value === 'quiz')}><option value="study">双语背诵</option><option value="quiz">纸质默写 / 练习</option></select></label>
        <label>数量上限<input type="number" min="1" max="2000" placeholder="全部" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        {kind === 'cards' && <>
          <label>范围<select value={range} onChange={e => setRange(e.target.value)}><option value="day">所选日期的计划</option><option value="all">全词库（原顺序）</option><option value="random">全词库（随机抽取）</option></select></label>
          <label>卡片类型<select value={cardType} onChange={e => setCardType(e.target.value)}><option value="all">全部</option><option value="word">单词</option><option value="phrase">短语</option><option value="sentence">双语句</option></select></label>
          <label>主题<select value={theme} onChange={e => setTheme(e.target.value)}><option value="">全部主题</option>{vocab.themes.map(t => <option value={t.id} key={t.id}>{t.zh}</option>)}</select></label>
          <label>题库<select value={bank} onChange={e => setBank(e.target.value)}><option value="">全部题库</option>{vocab.banks.map(b => <option key={b.id}>{b.id}</option>)}</select></label>
          <label>掌握程度<select value={mastery} onChange={e => setMastery(e.target.value)}><option value="">全部</option><option value="new">未学</option><option value="wrong">错题</option>{Object.entries(grades).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          {quiz && <label>默写方向<select value={direction} onChange={e => setDirection(e.target.value as Direction)}><option value="zh">中译英</option><option value="en">英译中</option></select></label>}
          <label className="inline"><input type="checkbox" checked={form} onChange={e => setForm(e.target.checked)} />优先使用真题词形</label>
        </>}
        {kind === 'context' && <label>语境<select value={selection} onChange={e => setSelection(e.target.value)}><option value="day">当日语境</option><option value="all">全部语境</option>{writing.contexts.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}
        {kind === 'essay' && <>
          <label>范文<select value={selection} onChange={e => setSelection(e.target.value)}><option value="day">当日范文</option>{writing.essays.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
          <label>背诵阶段<select value={stage} onChange={e => setStage(Number(e.target.value))}><option value="0">随所选范文</option>{essaySteps.slice(1).map((x, i) => <option key={x} value={i + 1}>{x}</option>)}</select></label>
        </>}
        {kind === 'translation' && <>
          <label>翻译表达<select value={selection} onChange={e => setSelection(e.target.value)}><option value="day">当日表达</option><option value="all">全部表达</option><option value="task">只打印原题</option>{groups.map(g => <option key={g}>{g}</option>)}</select></label>
          <label>翻译练习<select value={task} onChange={e => setTask(e.target.value)}><option value="day">当日原题</option><option value="all">全部原题</option><option value="none">仅表达</option>{writing.translation_tasks.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
        </>}
      </div>
      <div className="actions">
        <button className="primary" onClick={generate}>生成打印预览</button>
        {sheet?.mode === 'quiz' && <>
          <button aria-pressed={mode === 'quiz'} onClick={() => setMode('quiz')}>题目</button>
          <button aria-pressed={mode === 'answer'} onClick={() => setMode('answer')}>独立参考答案</button>
        </>}
        {sheet && <button onClick={() => window.print()}>打印 / 另存 PDF</button>}
      </div>
      {message && <p role="status">{message}</p>}
    </div>
    {sheet && <section className="print-sheet" aria-label="打印预览">
      <h2>{sheet.title}{mode === 'answer' && ' · 参考答案'}</h2>
      <p className="print-subtitle">{sheet.day} · 共 {sheet.rows.length} 项</p>
      {mode === 'answer' && <p>答案沿用题目编号。翻译原题未附参考译文。</p>}
      <table>
        <thead><tr><th scope="col">序号</th><th scope="col">{mode === 'quiz' ? '题目与作答区' : '学习资料'}</th></tr></thead>
        <tbody>{sheet.rows.map((row, i) => <tr key={i}>
          <td>{i + 1}</td><td><div className="print-block">
            <div className="preserve">{row.prompt}</div>
            {mode !== 'quiz' && row.answer && <div className="print-answer">{row.answer}</div>}
            {mode !== 'quiz' && row.detail && <small>{row.detail}</small>}
            {(!row.answer || mode === 'quiz') && mode !== 'answer' && Array.from({ length: row.lines ?? 0 }, (_, index) => <div key={index} className="writing-line" />)}
          </div></td>
        </tr>)}</tbody>
      </table>
      {sheet.note && <p>{sheet.note}</p>}
    </section>}
  </>
}