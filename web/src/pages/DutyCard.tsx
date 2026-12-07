import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const BLOCKS = ['上午', '下午', '晚上']
const sydney = (offset: number) => {
  const d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' }) + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}

// 总览里的值班卡：今天谁接电话客服，明天谁上班
export default function DutyCard() {
  const [data, setData] = useState<{ phone: Record<string, string[]>; work: { name: string; home: boolean }[]; off: string[]; unsubmitted: string[] } | null>(null)
  const today = sydney(0), tomorrow = sydney(1)

  useEffect(() => {
    (async () => {
      const [p, ph, sh, sm] = await Promise.all([
        supabase.from('profiles').select('id, name').eq('role', 'assistant').eq('active', true).order('name'),
        supabase.from('phone_shifts').select('user_id, block').eq('date', today),
        supabase.from('shifts').select('user_id, kind').eq('date', tomorrow),
        supabase.from('shift_months').select('user_id, status').eq('month', `${tomorrow.slice(0, 7)}-01`),
      ])
      const people = (p.data ?? []) as { id: string; name: string }[]
      const nameOf = new Map(people.map((x) => [x.id, x.name]))
      const phone: Record<string, string[]> = Object.fromEntries(BLOCKS.map((b) => [b, []]))
      for (const x of ph.error ? [] : (ph.data ?? [])) { const n = nameOf.get(x.user_id as string); if (n && phone[x.block as string]) phone[x.block as string].push(n) }
      const kind = new Map((sh.data ?? []).map((x) => [x.user_id as string, x.kind as string]))
      const submitted = new Set((sm.data ?? []).filter((x) => x.status === '已提交').map((x) => x.user_id as string))
      setData({
        phone,
        work: people.filter((x) => kind.get(x.id) !== '休息').map((x) => ({ name: x.name, home: kind.get(x.id) === '居家' })),
        off: people.filter((x) => kind.get(x.id) === '休息').map((x) => x.name),
        unsubmitted: people.filter((x) => !submitted.has(x.id)).map((x) => x.name),
      })
    })()
  }, [today, tomorrow])

  if (!data) return null
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`
  return (
    <div className="duty">
      <div className="duty-box">
        <h3>今天电话客服<span className="muted small">　{md(today)}（悉尼）</span></h3>
        <div className="duty-blocks">
          {BLOCKS.map((b) => (
            <div key={b} className="duty-block">
              <span className="duty-k">{b}</span>
              <span>{data.phone[b].length ? data.phone[b].join('、') : <span className="muted">暂无人</span>}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="duty-box">
        <h3>明天谁上班<span className="muted small">　{md(tomorrow)}</span></h3>
        <div className="duty-chips">
          {data.work.map((w) => <span key={w.name} className={w.home ? 'chip blue' : 'chip green'}>{w.name}{w.home ? '（居家）' : ''}</span>)}
          {!data.work.length && <span className="muted">没有人上班</span>}
        </div>
        {data.off.length > 0 && <p className="muted small" style={{ margin: '8px 0 0' }}>休息：{data.off.join('、')}</p>}
        {data.unsubmitted.length > 0 && <p className="muted small" style={{ margin: '4px 0 0' }}>还没提交排班（默认算上班）：{data.unsubmitted.join('、')}</p>}
      </div>
    </div>
  )
}
