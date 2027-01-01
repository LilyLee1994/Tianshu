import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { callApi } from '../lib/api'

type Kind = '休息' | '居家'
interface Member { id: string; name: string; partner_id: string | null; backup_id: string | null }
interface Req { id: number; user_id: string; month: string; reason: string | null; status: string }

const pad = (n: number) => String(n).padStart(2, '0')
// 每月 27 号（悉尼时间）开放下个月；之前只能填当月
export const OPEN_DAY = 27
export function openMonth() {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date()).split('-').map(Number)
  const t = d >= OPEN_DAY ? (m === 12 ? [y + 1, 1] : [y, m + 1]) : [y, m]
  return `${t[0]}-${String(t[1]).padStart(2, '0')}`
}
// 按悉尼时间算“本月/下月”，和服务器一致（在中国晚上 9 点后，悉尼已经是第二天）
const monthOf = (offset: number) => { const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date()).split('-').map(Number); const t = new Date(y, m - 1 + offset, 1); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}` }
const daysIn = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate() }
const firstDow = (m: string) => { const [y, mo] = m.split('-').map(Number); return (new Date(y, mo - 1, 1).getDay() + 6) % 7 } // 周一 = 0
const dayStr = (m: string, d: number) => `${m}-${pad(d)}`
const NEXT: Record<string, Kind | undefined> = { '': '休息', 休息: '居家', 居家: undefined }

type Plan = Record<number, Kind> // 日 → 类型
const BLOCKS = ['全天']   // 电话客服按整天排（数据库里的值是“全天”）
type Phone = Record<number, string[]>   // 日 → 当天值电话的时段

export default function Shifts() {
  const { profile } = useAuth()
  const isAssistant = profile?.role === 'assistant' || profile?.role === 'onboarding'
  const isAdmin = profile?.role === 'admin'
  const [month, setMonth] = useState(openMonth())
  const [team, setTeam] = useState<Member[]>([])
  const [plans, setPlans] = useState<Record<string, Plan>>({})        // 已保存的：用户 → 日 → 类型
  const [status, setStatus] = useState<Record<string, string>>({})     // 用户 → 草稿/已提交
  const [reqs, setReqs] = useState<Req[]>([])
  const [mine, setMine] = useState<Plan>({})                            // 我正在编辑的
  const [phones, setPhones] = useState<Record<string, Phone>>({})      // 已保存的电话客服：用户 → 日 → 时段
  const [myPhone, setMyPhone] = useState<Phone>({})                     // 我正在编辑的电话客服
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)   // 保存搭档 / 备选时用，不影响“提交并锁定”按钮
  const [msg, setMsg] = useState('')
  const [reason, setReason] = useState('')
  const [pick, setPick] = useState<{ partner: string; backup: string } | null>(null)   // 没锁定时，搭档/备选先记在页面上，提交时一起保存

  const load = useCallback(async () => {
    const from = `${month}-01`, last = dayStr(month, daysIn(month))
    const [p, s, m, r, ph] = await Promise.all([
      supabase.from('profiles').select('id, name, partner_id, backup_id').in('role', ['assistant', 'onboarding']).eq('active', true).order('name'),
      supabase.from('shifts').select('user_id, date, kind').gte('date', from).lte('date', last).limit(5000),
      supabase.from('shift_months').select('user_id, status').eq('month', from),
      supabase.from('shift_requests').select('*').eq('month', from).eq('status', '待审批'),
      supabase.from('phone_shifts').select('user_id, date, block').gte('date', from).lte('date', last).limit(5000),
    ])
    setTeam((p.data ?? []) as Member[])
    const pl: Record<string, Plan> = {}
    for (const x of s.data ?? []) (pl[x.user_id] ??= {})[Number(String(x.date).slice(8, 10))] = x.kind as Kind
    setPlans(pl)
    setStatus(Object.fromEntries((m.data ?? []).map((x) => [x.user_id, x.status])))
    setReqs((r.data ?? []) as Req[])
    const pp: Record<string, Phone> = {}
    for (const x of ph.error ? [] : (ph.data ?? [])) ((pp[x.user_id] ??= {})[Number(String(x.date).slice(8, 10))] ??= []).push(x.block)
    setPhones(pp)
    setMine(pl[profile?.id ?? ''] ?? {})
    setMyPhone(pp[profile?.id ?? ''] ?? {})
  }, [month, profile?.id])
  useEffect(() => { load() }, [load])

  const name = (id: string | null) => team.find((t) => t.id === id)?.name ?? '—'
  const me = team.find((t) => t.id === profile?.id)
  useEffect(() => { if (me) setPick({ partner: me.partner_id ?? '', backup: me.backup_id ?? '' }) }, [me?.id, me?.partner_id, me?.backup_id]) // eslint-disable-line react-hooks/exhaustive-deps
  const notOpen = month > openMonth()
  const locked = status[profile?.id ?? ''] === '已提交' || notOpen
  const nRest = Object.values(mine).filter((k) => k === '休息').length
  const nHome = Object.values(mine).filter((k) => k === '居家').length

  // 当天谁负责：本人上班（含居家）就是本人；休息则搭档，搭档也休息则备选，都没有转管理员
  const coverOf = (m: Member, day: number, src: Record<string, Plan>): { who: string | null; note: string } => {
    const rest = (id: string | null) => !!id && src[id]?.[day] === '休息'
    if (!rest(m.id)) return { who: m.id, note: '' }
    if (m.partner_id && !rest(m.partner_id)) return { who: m.partner_id, note: '' }
    if (m.backup_id && !rest(m.backup_id)) return { who: m.backup_id, note: '搭档同天休息，转备选' }
    return { who: null, note: m.partner_id ? '搭档同天休息，备选也没人，转管理员' : '没有设置搭档，转管理员' }
  }

  const act = async (body: Record<string, unknown>, ok: string) => {
    const isPartner = body.action === 'set_partner'
    ;(isPartner ? setSaving : setBusy)(true); setMsg('')
    const [, e] = await callApi('shifts', body)
    ;(isPartner ? setSaving : setBusy)(false)
    if (e) { setMsg(e); return false }
    setMsg(ok); await load(); return true
  }

  const submit = async () => {
    if (nRest !== 4 || nHome !== 4) { setMsg('必须正好选 4 天休息和 4 天居家办公才能提交。'); return }
    if (!window.confirm('提交后会锁定，要改需要管理员批准。确定提交吗？')) return
    const rest = Object.entries(mine).filter(([, k]) => k === '休息').map(([d]) => dayStr(month, Number(d)))
    const home = Object.entries(mine).filter(([, k]) => k === '居家').map(([d]) => dayStr(month, Number(d)))
    const phone = Object.entries(myPhone).flatMap(([d, bs]) => bs.map((block) => ({ date: dayStr(month, Number(d)), block })))
    await act({ action: 'submit', month, rest, home, phone, partner_id: pick?.partner ?? '', backup_id: pick?.backup ?? '' }, '已提交并锁定。')
  }

  // 其他人这天的安排（我自己的不算），用来选日子时避开别人
  const othersOn = (d: number, k: Kind) => team.filter((t) => t.id !== profile?.id && plans[t.id]?.[d] === k).map((t) => t.name).join('、')
  const cells = useMemo(() => [...Array(firstDow(month)).fill(0), ...Array.from({ length: daysIn(month) }, (_, i) => i + 1)], [month])
  const myCover = me ? Object.keys(mine).map(Number).filter((d) => mine[d] === '休息').sort((a, b) => a - b).map((d) => ({ d, ...coverOf(me, d, { ...plans, [me.id]: mine }) })) : []
  const myReq = reqs.find((r) => r.user_id === profile?.id)
  const days = Array.from({ length: daysIn(month) }, (_, i) => i + 1)

  return (
    <div>
      <div className="title-row">
        <h1>排班</h1>
        <span className="btn-row" style={{ margin: 0 }}>
          <button className={month === monthOf(0) ? 'pill on' : 'pill'} onClick={() => setMonth(monthOf(0))}>本月</button>
          <button className={month === monthOf(1) ? 'pill on' : 'pill'} onClick={() => setMonth(monthOf(1))}>下月{monthOf(1) > openMonth() ? '（未开放）' : ''}</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </span>
      </div>
      <p className="muted small">每人每月休息 4 天、居家办公 4 天，月底自己填下个月的，提交后锁定，要改须管理员批准。电话客服是额外的工作，选了的那天不能休息或居家。搭档和备选自己选，随时可以改（管理员也能改）。居家办公日仍算在岗，不转给搭档；休息日的房源转给搭档。</p>
      {msg && <p className="muted">{msg}</p>}

      {isAssistant && (
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="title-row">
            <h3 style={{ margin: 0 }}>我的排班（{month}）</h3>
            <span className={locked ? 'chip blue' : 'chip amber'}>{notOpen ? `${OPEN_DAY} 号开放` : locked ? '已提交，已锁定' : '还没提交'}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, maxWidth: 720, margin: '12px 0' }}>
            {['一', '二', '三', '四', '五', '六', '日'].map((w) => <div key={w} className="muted small" style={{ textAlign: 'center' }}>{w}</div>)}
            {cells.map((d, i) => d === 0 ? <div key={i} /> : (
              <button key={i} className="ghost" disabled={locked}
                onClick={() => { setMine((p) => { const n = { ...p }; const nx = NEXT[p[d] ?? '']; if (nx) n[d] = nx; else delete n[d]; return n }); setMyPhone((p) => { if (!p[d]) return p; const n = { ...p }; delete n[d]; return n }) }}
                style={{ minHeight: 52, padding: 4, background: mine[d] === '休息' ? '#fde8e6' : mine[d] === '居家' ? '#e3f0fa' : undefined }}>
                <div>{d}</div><div className="small">{mine[d] ?? ''}</div>
                {othersOn(d, '休息') && <div className="muted" style={{ fontSize: 10, lineHeight: 1.2, marginTop: 2 }} title={`${othersOn(d, '休息')} 这天休息`}>{othersOn(d, '休息')}休</div>}
              </button>
            ))}
          </div>
          <p className="muted small" style={{ margin: '0 0 6px' }}>日期下面的小字是这天别人已经选了休息的人（已提交的才会显示），选日子时可以避开。下面“团队排班”能看到所有人的完整安排。</p>
          <p>休息 <b>{nRest}</b>/4 · 居家办公 <b>{nHome}</b>/4 <span className="muted small">　点日期切换：空 → 休息 → 居家 → 空</span></p>
          <div style={{ margin: '4px 0 14px' }}>
            <b>电话客服（额外的工作）</b>
            <span className="muted small">　选自己整天接电话的日子，休息、居家的那天不能选。不接电话就不用选。</span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, maxWidth: 720, margin: '8px 0' }}>
              {['一', '二', '三', '四', '五', '六', '日'].map((w) => <div key={w} className="muted small" style={{ textAlign: 'center' }}>{w}</div>)}
              {cells.map((d, i) => d === 0 ? <div key={i} /> : (
                <div key={i} style={{ border: '1px solid var(--line, #e1eee6)', borderRadius: 10, padding: 4, background: mine[d] ? '#f6f8f7' : '#fff', opacity: mine[d] ? 0.55 : 1 }}>
                  <div className="small" style={{ textAlign: 'center' }}>{d}</div>
                  {mine[d]
                    ? <div className="muted" style={{ fontSize: 10, textAlign: 'center' }}>{mine[d]}</div>
                    : <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 }}>
                        {BLOCKS.map((b) => {
                          const on = !!myPhone[d]?.includes(b)
                          return <button key={b} type="button" data-nopending disabled={locked} className={on ? 'primary' : 'ghost'}
                            onClick={() => setMyPhone((p) => { const cur = p[d] ?? []; const nx = on ? cur.filter((x) => x !== b) : [...cur, b]; const n = { ...p }; if (nx.length) n[d] = nx; else delete n[d]; return n })}
                            style={{ minHeight: 22, padding: '0 4px', fontSize: 11, borderRadius: 999 }}>电话客服</button>
                        })}
                      </div>}
                </div>
              ))}
            </div>
            <p className="small" style={{ margin: 0 }}>已选 {Object.keys(myPhone).length} 天电话客服。</p>
          </div>
          {me && (<>
            <div className="btn-row" style={{ alignItems: 'center' }}>
              <span className="small">搭档（你休息时帮你看房源）</span>
              <select value={locked ? me.partner_id ?? '' : pick?.partner ?? ''} disabled={saving} onChange={(e) => locked ? act({ action: 'set_partner', user_id: me.id, partner_id: e.target.value, backup_id: me.backup_id }, '已保存。') : setPick({ partner: e.target.value, backup: pick?.backup === e.target.value ? '' : pick?.backup ?? '' })}>
                <option value="">请选择</option>{team.filter((x) => x.id !== me.id && x.id !== (locked ? me.backup_id : pick?.backup)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <span className="small">备选（搭档也休息时）</span>
              <select value={locked ? me.backup_id ?? '' : pick?.backup ?? ''} disabled={saving} onChange={(e) => locked ? act({ action: 'set_partner', user_id: me.id, partner_id: me.partner_id, backup_id: e.target.value }, '已保存。') : setPick({ partner: pick?.partner ?? '', backup: e.target.value })}>
                <option value="">不设置</option>{team.filter((x) => x.id !== me.id && x.id !== (locked ? me.partner_id : pick?.partner)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </div>
            {saving && <p className="muted small">保存中…</p>}
            {msg && <p className={msg.startsWith('已') ? 'muted small' : 'err'}>{msg}</p>}
            {!(locked ? me.partner_id : pick?.partner) && <p className="warn small">还没选搭档：你休息的那几天，房源会转给管理员。</p>}
            {!locked && <p className="muted small">搭档和备选会在你点“提交并锁定”时一起保存。</p>}
          </>)}
          {myCover.length > 0 && (
            <div className="small" style={{ marginBottom: 8 }}>
              <b>代班预览</b>
              {myCover.map((c) => <div key={c.d}>{month.slice(5)}/{pad(c.d)} 休息 → {c.who ? `${name(c.who)} 代班${c.note ? `（${c.note}）` : ''}` : <span style={{ color: '#b3261e' }}>{c.note}</span>}</div>)}
            </div>
          )}
          <div className="btn-row">
            {notOpen && <span className="muted small">每月 {OPEN_DAY} 号开放填写下个月的排班，现在还不能选，可以先看别人已经提交的安排。</span>}
            {!locked && <button disabled={busy || nRest !== 4 || nHome !== 4} onClick={submit}>{busy ? '提交中…' : '提交并锁定'}</button>}
            {!locked && (nRest !== 4 || nHome !== 4) && <span className="warn small">还差：休息 {Math.max(0, 4 - nRest)} 天、居家办公 {Math.max(0, 4 - nHome)} 天{nRest > 4 ? `；休息多选了 ${nRest - 4} 天` : ''}{nHome > 4 ? `；居家多选了 ${nHome - 4} 天` : ''}</span>}
            {locked && !notOpen && !myReq && <>
              <input placeholder="变更原因" value={reason} onChange={(e) => setReason(e.target.value)} />
              <button className="ghost" disabled={busy} onClick={async () => { if (await act({ action: 'request', month, reason }, '已提交变更申请，等管理员批准。')) setReason('') }}>申请变更</button>
            </>}
            {myReq && <span className="muted small">变更申请已提交，等管理员批准。批准后这个月会解锁，改完重新提交。</span>}
          </div>
        </section>
      )}

      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>{isAdmin ? '全局排班' : '团队排班'}（{month}）</h3>
        {isAdmin && reqs.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <b>待批准的变更</b>
            {reqs.map((r) => (
              <div key={r.id} className="btn-row" style={{ margin: '6px 0' }}>
                <span>{name(r.user_id)}：{r.reason || '（没写原因）'}</span>
                <button className="ghost" disabled={busy} onClick={() => act({ action: 'decide', id: r.id, approve: true }, '已批准，该月已解锁。')}>批准</button>
                <button className="ghost" disabled={busy} onClick={() => act({ action: 'decide', id: r.id, approve: false }, '已驳回。')}>驳回</button>
              </div>
            ))}
          </div>
        )}
        {(
          <div className="table-wrap" style={{ border: 0 }}>
            <table style={{ minWidth: 1500 }}>
              <thead><tr><th>助理</th><th>搭档</th><th>备选</th><th>状态</th>{days.map((d) => <th key={d} style={{ padding: '6px 2px', textAlign: 'center' }}>{d}</th>)}</tr></thead>
              <tbody>
                {team.map((t) => (
                  <tr key={t.id} style={t.id === profile?.id ? { background: '#f3f9f8' } : undefined}>
                    <td>{t.name}{t.id === profile?.id && <span className="muted small">（我）</span>}</td>
                    {(['partner_id', 'backup_id'] as const).map((k) => (
                      <td key={k}>
                        {!(isAdmin || t.id === profile?.id) ? name(t[k]) : <select value={t[k] ?? ''} disabled={busy} onChange={(e) => act({ action: 'set_partner', user_id: t.id, partner_id: k === 'partner_id' ? e.target.value : t.partner_id, backup_id: k === 'backup_id' ? e.target.value : t.backup_id }, '已保存。')}>
                          <option value="">—</option>{team.filter((x) => x.id !== t.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                        </select>}
                      </td>
                    ))}
                    <td><span className={status[t.id] === '已提交' ? 'chip green' : 'chip amber'} style={{ marginLeft: 0 }}>{status[t.id] === '已提交' ? '已提交' : '未提交'}</span></td>
                    {days.map((d) => {
                      const k = plans[t.id]?.[d]
                      const clash = k === '休息' && !!t.partner_id && plans[t.partner_id]?.[d] === '休息'
                      return (
                        <td key={d} style={{ padding: 0, textAlign: 'center' }}>
                          <button className="ghost" disabled={busy || !isAdmin} title={clash ? '和搭档同天休息' : ''}
                            onClick={() => act({ action: 'admin_set', user_id: t.id, date: dayStr(month, d), kind: NEXT[k ?? ''] ?? null }, '已修改。')}
                            style={{ minHeight: 30, minWidth: 30, padding: 0, background: clash ? '#f8c9c4' : k === '休息' ? '#fde8e6' : k === '居家' ? '#e3f0fa' : undefined, border: clash ? '1px solid #b3261e' : undefined }}>
                            {k === '休息' ? '休' : k === '居家' ? '居' : ''}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
                <tr style={{ fontWeight: 600 }}>
                  <td colSpan={4}>当天在岗人数（居家算在岗）</td>
                  {days.map((d) => { const n = team.filter((t) => plans[t.id]?.[d] !== '休息').length; return <td key={d} style={{ textAlign: 'center', color: n === 0 ? '#b3261e' : undefined }}>{n}</td> })}
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <div style={{ marginTop: 14 }}>
          <b>电话客服排班</b><span className="muted small">　每天是谁在接电话（已提交的才会显示）</span>
          <div className="table-wrap" style={{ border: 0, marginTop: 6 }}>
            <table style={{ minWidth: 1500 }}>
              <thead><tr><th>日期</th>{days.map((d) => <th key={d} style={{ padding: '6px 2px', textAlign: 'center' }}>{d}</th>)}</tr></thead>
              <tbody>{BLOCKS.map((b) => (
                <tr key={b}>
                  <td>当天接电话的人</td>
                  {days.map((d) => { const who = team.filter((t) => phones[t.id]?.[d]?.includes(b)).map((t) => t.name); return <td key={d} title={who.join('、')} style={{ textAlign: 'center', padding: '2px', fontSize: 12, background: who.length ? '#e6f4ea' : undefined, color: who.length ? '#1f6b34' : '#b9c7be' }}>{who.length ? who.map((n) => n.slice(0, 2)).join(' ') : '·'}</td> })}
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="muted small" style={{ margin: '4px 0 0' }}>绿色是有人值，灰点是这天暂时没人接电话。把鼠标移到格子上能看到全名。</p>
        </div>
        {isAdmin ? <p className="muted small">点格子切换：空 → 休 → 居 → 空，管理员可以直接改，不受锁定限制。红框表示和搭档同一天休息，需要调整；在岗人数红色表示当天没人在岗。</p> : <p className="muted small">休 = 休息，居 = 居家办公。红框表示和搭档同一天休息；表里没填的人是还没提交。</p>}
        {isAdmin && !team.length && <p className="muted pad">还没有客服助理账号。</p>}
      </section>
    </div>
  )
}
