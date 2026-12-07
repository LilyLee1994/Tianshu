import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const sydney = (offset: number) => {
  const d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' }) + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`

// 总览里的值班卡：今天、明天谁值电话客服（按整天排）
export default function DutyCard() {
  const today = sydney(0), tomorrow = sydney(1)
  const [who, setWho] = useState<{ today: string[]; tomorrow: string[] } | null>(null)

  useEffect(() => {
    (async () => {
      const [p, ph] = await Promise.all([
        supabase.from('profiles').select('id, name').in('role', ['assistant', 'onboarding']).eq('active', true),
        supabase.from('phone_shifts').select('user_id, date').in('date', [today, tomorrow]),
      ])
      const nameOf = new Map(((p.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))
      const pick = (d: string) => [...new Set((ph.error ? [] : (ph.data ?? [])).filter((x) => String(x.date) === d).map((x) => nameOf.get(x.user_id as string)).filter(Boolean) as string[])].sort()
      setWho({ today: pick(today), tomorrow: pick(tomorrow) })
    })()
  }, [today, tomorrow])

  if (!who) return null
  const box = (title: string, date: string, names: string[]) => (
    <div className="duty-box">
      <h3>{title}<span className="muted small">　{md(date)}</span></h3>
      <div className="duty-chips">
        {names.map((n) => <span key={n} className="chip green">{n}</span>)}
        {!names.length && <span className="muted">没有安排</span>}
      </div>
    </div>
  )
  return <div className="duty">{box('今天电话客服', today, who.today)}{box('明天电话客服', tomorrow, who.tomorrow)}</div>
}
