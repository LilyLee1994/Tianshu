import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'

const sydney = (offset: number) => {
  const d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' }) + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}

// 总览右上角的几行小字：今天、明天谁值电话客服（按整天排）；明天我的搭档休息时再提醒一句
export default function DutyCard() {
  const { profile } = useAuth()
  const today = sydney(0), tomorrow = sydney(1)
  const [info, setInfo] = useState<{ today: string[]; tomorrow: string[]; partnerRest: string | null } | null>(null)

  useEffect(() => {
    (async () => {
      const [p, ph, rest] = await Promise.all([
        supabase.from('profiles').select('id, name, partner_id').in('role', ['assistant', 'onboarding']).eq('active', true),
        supabase.from('phone_shifts').select('user_id, date').in('date', [today, tomorrow]),
        supabase.from('shifts').select('user_id').eq('date', tomorrow).eq('kind', '休息'),
      ])
      const people = (p.data ?? []) as { id: string; name: string; partner_id: string | null }[]
      const nameOf = new Map(people.map((x) => [x.id, x.name]))
      const pick = (d: string) => [...new Set((ph.error ? [] : (ph.data ?? [])).filter((x) => String(x.date) === d).map((x) => nameOf.get(x.user_id as string)).filter(Boolean) as string[])].sort()
      const me = people.find((x) => x.id === profile?.id)
      const resting = new Set((rest.data ?? []).map((x) => x.user_id as string))
      setInfo({ today: pick(today), tomorrow: pick(tomorrow), partnerRest: me?.partner_id && resting.has(me.partner_id) ? nameOf.get(me.partner_id) ?? null : null })
    })()
  }, [today, tomorrow, profile?.id])

  if (!info) return null
  const line = (label: string, names: string[]) => <div>{label}：{names.length ? <b>{names.join('、')}</b> : <span className="muted">没有安排</span>}</div>
  return (
    <div className="duty-mini">
      {line('今天电话客服', info.today)}
      {line('明天电话客服', info.tomorrow)}
      {info.partnerRest && <div>明天你的搭档 <b>{info.partnerRest}</b> 休息</div>}
    </div>
  )
}
