import { useCallback, useEffect, useMemo, useState } from 'react'
import { EditModal } from './CompanyFunds'
import { ProfitButton } from './PropertyProfit'
import Loading from '../lib/Loading'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { callApi } from '../lib/api'
import Copy from '../lib/Copy'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { HistoryModal } from '../lib/History'
import HandoverCard from './HandoverCard'
import { coveredAssistantIds } from '../lib/cover'

interface Details {
  self_operated?: boolean
  bedrooms: number | null; bathrooms: number | null; max_guests: number | null; beds: string | null; appliances: string[]
  lock_location: string | null; lock_code: string | null; wifi_name: string | null; wifi_password: string | null
  parking: string | null; bin_day: string | null; notes: string | null; guidebook_url?: string | null; stra_number?: string | null
}
interface Contract {
  water: string; power: string; gas: string; internet: string; recharge_back: string
  end_date: string | null; base_status: '筹备中' | '运营中' | '已停止'
}
interface Row {
  id: number; name: string; address: string | null; region: string | null; assistant_id: string | null
  airbnb_url: string | null; booking_url: string | null; commission_rate: number | null; airbnb_account: PlatformAccount | null; account_info: { old_accounts: string[] | null } | null; legacy: boolean; hostaway_id: number | null; cleaning_by: string; cleaner_id: string | null; cleaner: { name: string } | null
  assistant: { name: string } | null
  property_details: Details | null
  property_contracts: Contract | null
}
interface Assistant { id: string; name: string }

const dash = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v))
const PAY = ['未填', '房东', '公司代缴']

export function statusOf(c: Contract | null, legacy = false) {
  if (c?.base_status === '已停止') return '已停止'
  if (legacy) return '运营中'
  if (!c) return '待登记合同'
  const full = [c.water, c.power, c.gas, c.internet].every((x) => x !== '未填') && !!c.end_date
  if (!full) return '待登记合同'
  return c.base_status === '筹备中' ? '可上线' : '运营中'
}
const statusClass = (s: string) => (s === '待登记合同' ? 'chip amber' : s === '可上线' ? 'chip blue' : s === '已停止' ? 'chip gray' : 'chip green')

export default function Properties() {
  const { profile } = useAuth()
  const isAdmin = profile?.role === 'admin'
  const isAssistant = profile?.role === 'assistant'
  const isOnb = profile?.role === 'onboarding'   // 上线专员：能新增、编辑所有房源
  const [rows, setRows] = useState<Row[]>([])
  const [extras, setExtras] = useState<Record<number, { hostaway_id: number; name: string | null; airbnb_url: string | null; booking_url: string | null }[]>>({})   // 一套房的其他 listing
  const [assistants, setAssistants] = useState<Assistant[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [scope, setScope] = useState<'mine' | 'all'>('mine')
  const [cover, setCover] = useState<Set<string>>(new Set())   // 今天由我代班的人（含我自己）
  useEffect(() => { if (isAssistant && profile) coveredAssistantIds(profile.id).then(setCover) }, [profile?.id, isAssistant])
  const [q, setQ] = useState('')
  const [qp] = useSearchParams()
  const [sel, setSel] = useState<number | null>(Number(qp.get('id')) || null)
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [msg, setMsg] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncErr, setSyncErr] = useState('')
  const [syncKeys, setSyncKeys] = useState('')

  const load = useCallback(async () => {
    const [p, a] = await Promise.all([
      supabase.from('properties')
        .select('id, name, address, region, assistant_id, airbnb_url, booking_url, commission_rate, legacy, hostaway_id, cleaning_by, airbnb_account:platform_accounts!airbnb_account_id(id, login, needs_verification, note, password, google_password), account_info:property_account_info(old_accounts), assistant:profiles!assistant_id(name), property_details(*), property_contracts(*)')
        .order('name'),
      supabase.from('profiles').select('id, name').eq('role', 'assistant').eq('active', true).order('name'),
    ])
    if (p.error) setErr(p.error.message)
    else setRows(p.data as unknown as Row[])
    if (a.data) setAssistants(a.data as Assistant[])
    const ex = await supabase.from('property_listings').select('hostaway_id, property_id, name, airbnb_url, booking_url').not('property_id', 'is', null).limit(2000)
    const m: typeof extras = {}
    if (!ex.error) for (const x of ex.data ?? []) (m[x.property_id as number] ??= []).push(x as never)
    setExtras(m)
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '')
  const list = useMemo(() => {
    const base = isAssistant && scope === 'mine' ? rows.filter((r) => r.assistant_id === profile?.id || (!!r.assistant_id && cover.has(r.assistant_id))) : rows
    const k = norm(q)
    if (!k) return base
    // 由严到宽，前一档有结果就不再往下找：名字开头 → 名字里某个词的开头 → 名字中间包含 → 地址包含
    const tiers: ((r: Row) => boolean)[] = [
      (r) => norm(r.name).startsWith(k),
      (r) => r.name.toLowerCase().split(/[\s\-_/,.()（）]+/).some((w) => w.startsWith(k)),
      (r) => norm(r.name).includes(k),
      (r) => norm(r.address ?? '').includes(k),
    ]
    for (const t of tiers) { const hit = base.filter(t); if (hit.length) return hit }
    return []
  }, [rows, q, scope, isAssistant, profile, cover])
  const cur = list.find((r) => r.id === sel) ?? list[0]
  const canEdit = !!cur && (isAdmin || isOnb || (isAssistant && cur.assistant_id === profile?.id))

  if (loading) return <Loading />
  if (err) return <p className="err">读取失败：{err}</p>

  const sync = async () => {
    setSyncing(true); setSyncErr(''); setMsg('')
    const [r, e] = await callApi<{ total: number; created: number; updated: number; skipped: string[]; sampleKeys: string[] }>('hostaway-sync', {})
    setSyncing(false)
    if (e || !r) { setSyncErr(e ?? '同步失败'); return }
    setMsg(`Hostaway 同步完成：共 ${r.total} 个，新增 ${r.created}，更新 ${r.updated}${r.skipped.length ? `，跳过 ${r.skipped.length}（${r.skipped.slice(0, 3).join('；')}）` : ''}。`)
    setSyncKeys(r.sampleKeys.join('、'))
    await load()
  }

  const afterSave = async (text: string) => { setEditing(false); setAdding(false); setMsg(text); await load() }

  return (
    <div>
      <div className="title-row">
        <h1>房源档案</h1>
        {(isAdmin || isAssistant || isOnb) && <span className="btn-row" style={{ margin: 0 }}>{isAdmin && <button className="ghost" disabled={syncing} onClick={sync}>{syncing ? '同步中…' : '从 Hostaway 同步'}</button>}<button className="primary small-btn" onClick={() => { setAdding(true); setEditing(false) }}>＋ 新增房源</button></span>}
      </div>
      {msg && <div className="ok">{msg}</div>}
      {syncErr && <div className="err-box">{syncErr}</div>}
      {syncKeys && <details className="muted small" style={{ marginBottom: 12 }}><summary>Hostaway 返回的字段（排查用，可以复制发给开发）</summary><div style={{ wordBreak: 'break-all' }}>{syncKeys}</div></details>}
      {isAssistant && (
        <div className="pills">
          <button className={scope === 'mine' ? 'pill on' : 'pill'} onClick={() => { setScope('mine'); setEditing(false) }}>{cover.size > 1 ? '自己的房源（含代班）' : '自己的房源'}</button>
          <button className={scope === 'all' ? 'pill on' : 'pill'} onClick={() => { setScope('all'); setEditing(false) }}>全部房源</button>
        </div>
      )}
      <input className="search" placeholder="输入房源名或地址，边打边筛" value={q} onChange={(e) => setQ(e.target.value)} />

      {isAssistant && scope === 'all' ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>房源</th><th>地址</th><th>主责助理</th><th>锁盒位置 / 密码</th><th>WiFi / 密码</th><th>停车</th><th>垃圾日</th><th>注意事项</th></tr></thead>
            <tbody>
              {list.map((r) => {
                const d = r.property_details
                return (
                  <tr key={r.id}>
                    <td><b>{r.name}</b></td><td>{dash(r.address)}</td><td>{dash(r.assistant?.name)}</td>
                    <td>{dash(d?.lock_location)} / {dash(d?.lock_code)}</td><td>{dash(d?.wifi_name)} / {dash(d?.wifi_password)}</td>
                    <td>{dash(d?.parking)}</td><td>{dash(d?.bin_day)}</td><td>{dash(d?.notes)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!list.length && <p className="muted pad">没有匹配的房源。</p>}
        </div>
      ) : (
        <div className="split">
          <div className="side-list">
            {list.map((r) => (
              <button key={r.id} className={cur?.id === r.id ? 'item on' : 'item'} onClick={() => { setSel(r.id); setEditing(false); setMsg('') }}>
                <span style={statusOf(r.property_contracts, r.legacy) === '已停止' ? { color: '#8a9a92' } : undefined}>{r.name}</span><span className={statusClass(statusOf(r.property_contracts, r.legacy))}>{statusOf(r.property_contracts, r.legacy)}</span>
              </button>
            ))}
            {!list.length && <p className="muted pad">{isAssistant ? '你还没有被分配房源。' : '还没有房源，点右上角“新增房源”。'}</p>}
          </div>
          {cur && (editing
            ? <EditForm key={cur.id} row={cur} isAdmin={isAdmin || isOnb} assistants={assistants} onCancel={() => setEditing(false)} onSaved={() => afterSave('已保存。')} />
            : <Detail row={cur} extras={extras[cur.id] ?? []} canEdit={canEdit} isAdmin={isAdmin} onEdit={() => { setEditing(true); setMsg('') }} onChanged={load} />)}
        </div>
      )}

      {adding && <AddModal assistants={assistants} meId={isAssistant ? profile?.id ?? '' : ''} onClose={() => setAdding(false)} onSaved={(n, ob) => afterSave(`已新增房源 ${n}，请补充基本情况和合同。${ob}`)} />}
    </div>
  )
}

interface PlatformAccount { id: number; login: string; needs_verification: boolean; note: string | null; password: string | null; google_password: string | null }

function AccountBlock({ a, old, propertyId, canEdit, onChanged }: { a: PlatformAccount | null; old: string[]; propertyId: number; canEdit: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false)
  // 老账号的密码：按邮箱去已录入的账号里查
  const [found, setFound] = useState<Record<string, { password: string | null; google_password: string | null }>>({})
  const key = old.join(',')
  useEffect(() => {
    if (!old.length) { setFound({}); return }
    supabase.from('platform_accounts').select('login, password, google_password').in('login', old).then(({ data }) => {
      setFound(Object.fromEntries((data ?? []).map((x) => [String(x.login).toLowerCase(), x])))
    })
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="plat" style={{ display: 'block', marginTop: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <b>平台账号（Airbnb）</b>
        {canEdit && <button className="ghost" onClick={() => setEditing(true)}>编辑账号</button>}
      </div>
      {editing && <AccountEditModal a={a} old={old} found={found} propertyId={propertyId} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged() }} />}
      <dl style={{ marginTop: 8 }}>
        {a ? <>
          <dt>登录邮箱</dt><dd>{a.login}<Copy text={a.login} /></dd>
          <dt>Airbnb 密码</dt><dd>{a.password ? <>{a.password}<Copy text={a.password} /></> : '—'}</dd>
          <dt>Google 密码</dt><dd>{a.google_password ? <>{a.google_password}<Copy text={a.google_password} /></> : '—'}</dd>
        </> : <><dt>登录邮箱</dt><dd className="muted">还没有绑定账号</dd></>}
        {old.map((email) => {
          const f = found[email.toLowerCase()]
          return (
            <div key={email} style={{ display: 'contents' }}>
              <dt>老账号</dt>
              <dd style={{ whiteSpace: 'nowrap' }}>
                {email}<Copy text={email} />
                {f?.password && <><span className="muted small">　密码 </span>{f.password}<Copy text={f.password} /></>}
                {f?.google_password && f.google_password !== f.password && <><span className="muted small">　Google </span>{f.google_password}<Copy text={f.google_password} /></>}
                {!f && <span className="muted small">　（没有找到这个账号的密码）</span>}
              </dd>
            </div>
          )
        })}
      </dl>
    </div>
  )
}

// 编辑平台账号：改当前账号的邮箱/密码；房子重新上线换了新账号时，旧账号自动变成“老账号”；老账号也能增删改
function AccountEditModal({ a, old, found, propertyId, onClose, onSaved }: {
  a: PlatformAccount | null; old: string[]; found: Record<string, { password: string | null; google_password: string | null }>
  propertyId: number; onClose: () => void; onSaved: () => void
}) {
  const [replace, setReplace] = useState(!a)
  const [cur, setCur] = useState({ login: a?.login ?? '', password: a?.password ?? '', google: a?.google_password ?? '' })
  const [olds, setOlds] = useState(old.map((e) => ({ email: e, password: found[e.toLowerCase()]?.password ?? '', google: found[e.toLowerCase()]?.google_password ?? '' })))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const startReplace = () => { setReplace(true); setCur({ login: '', password: '', google: '' }) }
  const cancelReplace = () => { setReplace(false); setCur({ login: a?.login ?? '', password: a?.password ?? '', google: a?.google_password ?? '' }) }

  const save = async () => {
    const login = cur.login.trim()
    if (!login) { setErr('登录邮箱要填。'); return }
    if (olds.some((o) => !o.email.trim())) { setErr('老账号的邮箱不能空，不要的请点删除。'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('save_property_accounts', {
      p_property: propertyId, p_replace: replace, p_login: login, p_password: cur.password, p_google: cur.google,
      p_olds: olds.map((o) => ({ email: o.email, password: o.password, google: o.google })),
    })
    setBusy(false)
    if (error) { setErr(error.code === '23505' ? '这个邮箱已经有账号了，要换成它请用“换新账号”。' : error.code === '42883' || error.code === 'PGRST202' ? '保存失败：还没运行 037 迁移。' : `保存失败：${error.message}`); return }
    onSaved()
  }
  const upd = (i: number, k: 'email' | 'password' | 'google', v: string) => setOlds(olds.map((o, j) => j === i ? { ...o, [k]: v } : o))
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <h2>编辑账号</h2>
        <h3 style={{ margin: 0 }}>{replace && a ? '新账号' : '当前账号'}</h3>
        {replace && a && <p className="muted small" style={{ margin: 0 }}>保存后，原来的 {a.login} 会自动变成这套房的老账号。</p>}
        <label>登录邮箱<input value={cur.login} onChange={(e) => setCur({ ...cur, login: e.target.value })} /></label>
        <div className="form-grid">
          <label>Airbnb 密码<input value={cur.password} onChange={(e) => setCur({ ...cur, password: e.target.value })} /></label>
          <label>Google 密码<input value={cur.google} onChange={(e) => setCur({ ...cur, google: e.target.value })} /></label>
        </div>
        {a && !replace && <div><button className="ghost" onClick={startReplace}>这套房换新账号了</button></div>}
        {a && replace && <div><button className="ghost" onClick={cancelReplace}>不换了，只改当前账号</button></div>}
        <h3 style={{ margin: '8px 0 0' }}>老账号</h3>
        {!olds.length && <p className="muted small" style={{ margin: 0 }}>没有老账号。</p>}
        {olds.map((o, i) => (
          <div key={i} className="old-acc">
            <div className="old-acc-top">
              <input placeholder="老账号邮箱" value={o.email} onChange={(e) => upd(i, 'email', e.target.value)} />
              <button className="task-btn" onClick={() => setOlds(olds.filter((_, j) => j !== i))}>删除</button>
            </div>
            <div className="old-acc-pw">
              <input placeholder="Airbnb 密码" value={o.password} onChange={(e) => upd(i, 'password', e.target.value)} />
              <input placeholder="Google 密码" value={o.google} onChange={(e) => upd(i, 'google', e.target.value)} />
            </div>
          </div>
        ))}
        <div><button className="ghost" onClick={() => setOlds([...olds, { email: '', password: '', google: '' }])}>+ 加老账号</button></div>
        {err && <div className="err">{err}</div>}
        <div className="btn-row">
          <button className="primary small-btn" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button>
          <button className="ghost" onClick={onClose}>取消</button>
        </div>
      </div>
    </div>
  )
}

function Detail({ row: r, extras, canEdit, isAdmin, onEdit, onChanged }: { row: Row; extras: { hostaway_id: number; name: string | null; airbnb_url: string | null; booking_url: string | null }[]; canEdit: boolean; isAdmin: boolean; onEdit: () => void; onChanged: () => void }) {
  const [hist, setHist] = useState(false)
  const [addFund, setAddFund] = useState(false)
  const [fundMsg, setFundMsg] = useState('')
  const nav = useNavigate()
  const [rt, setRt] = useState<Record<string, { n: number; avg: number }>>({})
  useEffect(() => {
    supabase.from('review_stats').select('channel_name, n, avg_rating').eq('property_id', r.id).then(({ data }) => {
      const m: Record<string, { n: number; avg: number }> = {}
      for (const x of data ?? []) m[x.channel_name ?? ''] = { n: x.n, avg: Number(x.avg_rating) }
      setRt(m)
    })
  }, [r.id])
  const ratingText = (ch: string, five: boolean) => rt[ch] ? `评分 ${five ? (rt[ch].avg / 2).toFixed(2) + ' 星' : rt[ch].avg.toFixed(2) + ' 分'}（${rt[ch].n} 条评价）` : '暂无评价'
  const onb = useAuth().profile?.role === 'onboarding'   // 上线专员：只要编辑，不要其他按钮
  const [delSure, setDelSure] = useState(false)
  const [delBusy, setDelBusy] = useState(false)
  const [delErr, setDelErr] = useState('')
  const [delBlock, setDelBlock] = useState<string[]>([])   // 挡住删除的关联记录，如「工单 3 条」
  const TBL: Record<string, string> = { work_orders: '工单', reservations: '订单', reviews: '评价', claims: '索赔', ledger: '款项', owner_statements: '房东结算', calendar_snapshots: '日历快照' }
  const doDelete = async () => {
    setDelBusy(true); setDelErr(''); setDelBlock([])
    const { error, count } = await supabase.from('properties').delete({ count: 'exact' }).eq('id', r.id)
    if (error) {
      if (error.code === '23503') {
        const t = /on table "([^"]+)"\s*$/.exec(error.message)?.[1] ?? /table "([^"]+)"/.exec(error.details ?? '')?.[1]
        let n = ''
        if (t) { const c = await supabase.from(t).select('*', { count: 'exact', head: true }).eq('property_id', r.id); if (c.count !== null) n = ` ${c.count} 条` }
        setDelBlock([`${t ? (TBL[t] ?? t) : '关联记录'}${n}`])
        setDelErr('这套房名下还有记录，不能直接删除（可能是已取消、已完成的旧记录，页面上看不到）。')
      } else setDelErr(`删除失败：${error.message}`)
      setDelBusy(false); return
    }
    setDelBusy(false)
    if (!count) { setDelErr('没有删除成功（可能没有权限）。'); return }
    setDelSure(false); onChanged()
  }
  const doForce = async () => {
    setDelBusy(true); setDelErr('')
    const { error } = await supabase.rpc('delete_property_with_data', { p_id: r.id })
    setDelBusy(false)
    if (error) { setDelErr(/schema cache|does not exist/i.test(error.message) ? '还没有执行迁移 082，请先在 Supabase 里运行。' : `删除失败：${error.message}`); return }
    setDelSure(false); setDelBlock([]); onChanged()
  }
  const d = r.property_details, c = r.property_contracts, st = statusOf(c, r.legacy)
  return (
    <section className="card">
      <div className="title-row">
        <h2>{r.name} <span className={statusClass(st)}>{st}</span> <span className={d?.self_operated ? 'chip amber' : 'chip'}>{d?.self_operated ? '自营' : '房东托管'}</span></h2>
        <span className="btn-row" style={{ margin: 0 }}>{!onb && <><button className="ghost" onClick={() => nav(`/reviews?property=${r.id}`)}>差评</button><button className="ghost" onClick={() => nav(`/claims?property=${r.id}`)}>索赔</button></>}{canEdit && !onb && <button className="ghost" onClick={() => { setFundMsg(''); setAddFund(true) }}>新增款项</button>}{canEdit && <button className="ghost" onClick={onEdit}>编辑</button>}{isAdmin && <ProfitButton propertyId={r.id} name={r.name} />}{isAdmin && <button className="ghost" onClick={() => setHist(true)}>修改记录</button>}{isAdmin && <button className="ghost" style={{ color: '#b3261e', borderColor: '#e8b9b5' }} onClick={() => { setDelErr(''); setDelSure(true) }}>删除房源</button>}</span>
      {delSure && <div className="err-box" style={{ marginBottom: 12 }}><b>确认删除「{r.name}」？</b> 删除后不能恢复。如果只是重复的房源，请改用“同步数据检查”里的“合并重复房源”。<div className="btn-row" style={{ marginTop: 8 }}><button className="primary small-btn" style={{ background: '#b3261e', borderColor: '#b3261e' }} disabled={delBusy} onClick={doDelete}>{delBusy ? '删除中…' : '确认删除'}</button><button className="ghost" onClick={() => setDelSure(false)}>取消</button></div>{delErr && <p className="error" style={{ margin: '8px 0 0' }}>{delErr}{delBlock.length > 0 && <> 挡住的是：<b>{delBlock.join('、')}</b>。</>}</p>}{delBlock.length > 0 && <div style={{ marginTop: 8 }}><p className="small" style={{ margin: '0 0 6px' }}>如果这是测试房源或误建的房源，可以连同它名下所有订单、工单、款项、索赔等记录一起删除，<b>不能恢复</b>。</p><button className="primary small-btn" style={{ background: '#7a1610', borderColor: '#7a1610' }} disabled={delBusy} onClick={doForce}>{delBusy ? '删除中…' : '连同这些记录一起删除'}</button></div>}</div>}
      </div>
      <dl>
        <dt>地址</dt><dd>{dash(r.address)}</dd>
        <dt>区域</dt><dd>{dash(r.region)}</dd>
        <dt>Hostaway ID</dt><dd>{r.hostaway_id ?? <span className="muted">未关联（点编辑填写）</span>}</dd>
        <dt>主责助理</dt><dd>{dash(r.assistant?.name)}</dd>
        <dt>清洁由谁做</dt><dd>{r.cleaning_by === '房东自己' ? '房东自己' : 'Alisa'}</dd>
        <dt>户型</dt><dd>{dash(d?.bedrooms)} 房 {dash(d?.bathrooms)} 卫 · 可住 {dash(d?.max_guests)} 人</dd>
        <dt>床</dt><dd>{dash(d?.beds)}</dd>
        <dt>家电设施</dt><dd>{d?.appliances?.length ? d.appliances.join('、') : '—'}</dd>
        <dt>锁盒</dt><dd>{dash(d?.lock_location)} / {dash(d?.lock_code)}</dd>
        <dt>WiFi</dt><dd>{dash(d?.wifi_name)} / {dash(d?.wifi_password)}</dd>
        <dt>停车 / 垃圾日</dt><dd>{dash(d?.parking)} / {dash(d?.bin_day)}</dd>
        <dt>STRA 编号</dt><dd>{d?.stra_number ? <>{d.stra_number}<Copy text={d.stra_number} /></> : '—'}</dd>
        <dt>Guidebook</dt><dd>{d?.guidebook_url ? <a href={d.guidebook_url} target="_blank" rel="noreferrer">打开</a> : '—'}</dd>
        <dt>注意事项</dt><dd>{dash(d?.notes)}</dd>
        {<>
          <dt>水电燃气网络</dt>
          <dd>水 {dash(c?.water)} · 电 {dash(c?.power)} · 燃气 {dash(c?.gas)} · 网络 {dash(c?.internet)}</dd>
          <dt>合同</dt><dd>到期 {dash(c?.end_date)} · 代缴费用是否扣回 {dash(c?.recharge_back)}</dd>
        </>}
      </dl>
      <div className="plats">
        <div className="plat"><b>Airbnb</b>{r.airbnb_url ? <a href={r.airbnb_url.startsWith('http') ? r.airbnb_url : `https://${r.airbnb_url}`} target="_blank" rel="noreferrer">打开房源页</a> : <span className="muted">还没填链接</span>}<span className="muted small">{ratingText('Airbnb', true)}</span></div>
        <div className="plat"><b>Booking</b>{r.booking_url ? <a href={r.booking_url.startsWith('http') ? r.booking_url : `https://${r.booking_url}`} target="_blank" rel="noreferrer">打开房源页</a> : <span className="muted">还没填链接</span>}<span className="muted small">{ratingText('Booking.com', false)}</span></div>
      </div>
      {extras.length > 0 && (
        <div className="plats">
          {extras.map((x) => {
            const href = (u: string) => (u.startsWith('http') ? u : `https://${u}`)
            return (
              <div className="plat" key={x.hostaway_id}>
                <b>另一个 listing</b><span className="small">{x.name || `Hostaway ${x.hostaway_id}`}</span>
                {x.airbnb_url ? <a href={href(x.airbnb_url)} target="_blank" rel="noreferrer">Airbnb 房源页</a> : <span className="muted small">Airbnb 链接待同步</span>}
                {x.booking_url && <a href={href(x.booking_url)} target="_blank" rel="noreferrer">Booking 房源页</a>}
              </div>
            )
          })}
        </div>
      )}
      <HandoverCard propertyId={r.id} assistantId={r.assistant_id} />
      {(r.airbnb_account || canEdit) && <AccountBlock a={r.airbnb_account} old={r.account_info?.old_accounts ?? []} propertyId={r.id} canEdit={canEdit} onChanged={onChanged} />}
      {fundMsg && <p className="ok small">{fundMsg}</p>}
      {addFund && <EditModal row={null} defaultProperty={r.id} props={[{ id: r.id, name: r.name, assistant_id: r.assistant_id }]} isAdmin={isAdmin} onClose={() => setAddFund(false)} onSaved={() => { setAddFund(false); setFundMsg('已新增一条款项，可以在“公司款项”里查看。') }} />}
      {hist && <HistoryModal title={r.name} filters={[{ table: 'properties', id: r.id }, { table: 'property_details', id: r.id }, { table: 'property_contracts', id: r.id }, { table: 'property_account_info', id: r.id }]} onClose={() => setHist(false)} />}
      {st === '待登记合同' && <p className="warn">水电燃气网络和合同到期日填完整后，房源才算“运营中”。</p>}
    </section>
  )
}

function EditForm({ row, isAdmin, assistants, onCancel, onSaved }: { row: Row; isAdmin: boolean; assistants: Assistant[]; onCancel: () => void; onSaved: () => void }) {
  const d = row.property_details, c = row.property_contracts
  const [p, setP] = useState({ name: row.name, address: row.address ?? '', region: row.region ?? '', assistant_id: row.assistant_id ?? '', airbnb_url: row.airbnb_url ?? '', booking_url: row.booking_url ?? '', hostaway_id: row.hostaway_id?.toString() ?? '', cleaning_by: row.cleaning_by ?? '清洁公司', commission: row.commission_rate != null ? String(Math.round(Number(row.commission_rate) * 10000) / 100) : '15' })
  const [dt, setDt] = useState({
    bedrooms: d?.bedrooms?.toString() ?? '', bathrooms: d?.bathrooms?.toString() ?? '', max_guests: d?.max_guests?.toString() ?? '',
    beds: d?.beds ?? '', appliances: (d?.appliances ?? []).join('，'),
    lock_location: d?.lock_location ?? '', lock_code: d?.lock_code ?? '', wifi_name: d?.wifi_name ?? '', wifi_password: d?.wifi_password ?? '',
    self_operated: d?.self_operated ?? false,
    parking: d?.parking ?? '', bin_day: d?.bin_day ?? '', notes: d?.notes ?? '', guidebook_url: d?.guidebook_url ?? '', stra_number: d?.stra_number ?? '',
  })
  const [ct, setCt] = useState({
    water: c?.water ?? '未填', power: c?.power ?? '未填', gas: c?.gas ?? '未填', internet: c?.internet ?? '未填',
    recharge_back: c?.recharge_back ?? '未填', end_date: c?.end_date ?? '', base_status: c?.base_status ?? '运营中',
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const num = (v: string) => (v.trim() === '' ? null : Number(v))
  const txt = (v: string) => (v.trim() === '' ? null : v.trim())

  const save = async () => {
    if (!p.name.trim()) { setErr('房源名称不能为空。'); return }
    setBusy(true); setErr('')
    const jobs = [
      supabase.from('property_details').update({
        bedrooms: num(dt.bedrooms), bathrooms: num(dt.bathrooms), max_guests: num(dt.max_guests), beds: txt(dt.beds),
        appliances: dt.appliances.split(/[,，、]/).map((x) => x.trim()).filter(Boolean),
        lock_location: txt(dt.lock_location), lock_code: txt(dt.lock_code), wifi_name: txt(dt.wifi_name), wifi_password: txt(dt.wifi_password),
        parking: txt(dt.parking), bin_day: txt(dt.bin_day), notes: txt(dt.notes), guidebook_url: txt(dt.guidebook_url), stra_number: txt(dt.stra_number),
        ...(dt.self_operated !== (d?.self_operated ?? false) ? { self_operated: dt.self_operated } : {}),
      }).eq('property_id', row.id).select('property_id'),
    ]
    jobs.push(supabase.from('property_contracts').update({ ...ct, end_date: ct.end_date || null }).eq('property_id', row.id).select('property_id'))
    if (isAdmin) jobs.push(supabase.from('properties').update({
      name: p.name.trim(), address: txt(p.address), region: txt(p.region), assistant_id: p.assistant_id || null, airbnb_url: txt(p.airbnb_url), booking_url: txt(p.booking_url), hostaway_id: num(p.hostaway_id), cleaning_by: p.cleaning_by, commission_rate: Math.min(100, Math.max(0, Number(p.commission) || 15)) / 100,
    }).eq('id', row.id).select('id'))
    if (!isAdmin && num(p.hostaway_id) !== (row.hostaway_id ?? null)) {
      const { error: he } = await supabase.rpc('set_hostaway_id', { p_property: row.id, p_id: num(p.hostaway_id) })
      if (he) { setBusy(false); setErr(he.code === '42883' || he.code === 'PGRST202' ? '保存失败：还没运行 057 迁移。' : `Hostaway ID 保存失败：${he.message}`); return }
    }
    const res = await Promise.all(jobs)
    setBusy(false)
    const bad = res.find((r) => r.error || !r.data?.length)
    if (bad) { setErr(bad.error ? `保存失败：${bad.error.message}` : '保存失败：没有权限，或这条记录不存在。'); return }
    onSaved()
  }

  const f = (label: string, value: string, on: (v: string) => void, multi = false) => (
    <label>{label}{multi ? <textarea rows={2} value={value} onChange={(e) => on(e.target.value)} /> : <input value={value} onChange={(e) => on(e.target.value)} />}</label>
  )
  const sel = (label: string, value: string, opts: string[], on: (v: string) => void) => (
    <label>{label}<select value={value} onChange={(e) => on(e.target.value)}>{opts.map((o) => <option key={o} value={o}>{o === '清洁公司' ? 'Alisa' : o}</option>)}</select></label>
  )

  return (
    <section className="card">
      <h2>编辑 {row.name}</h2>
      <div className="form-grid">
        {f('Hostaway 房源 ID（填了才能同步订单、日历和差评；在 Hostaway 房源页网址里能找到）', p.hostaway_id, (v) => setP({ ...p, hostaway_id: v }))}
        <label>运营模式<select value={dt.self_operated ? '自营' : '托管'} onChange={(e) => setDt({ ...dt, self_operated: e.target.value === '自营' })}><option value="托管">房东托管</option><option value="自营">自营（公司租下来运营）</option></select></label>
        {isAdmin && <>
          {f('房源名称', p.name, (v) => setP({ ...p, name: v }))}
          {f('地址', p.address, (v) => setP({ ...p, address: v }))}
          {f('区域', p.region, (v) => setP({ ...p, region: v }))}
          {sel('清洁由谁做（房东自己做的，不生成清洁单）', p.cleaning_by, ['清洁公司', '房东自己'], (v) => setP({ ...p, cleaning_by: v }))}
          {f('佣金比例（%，房东结算用）', p.commission, (v) => setP({ ...p, commission: v }))}
          {f('Airbnb 房源链接', p.airbnb_url, (v) => setP({ ...p, airbnb_url: v }))}
          {f('Booking 房源链接', p.booking_url, (v) => setP({ ...p, booking_url: v }))}
          <label>主责助理<select value={p.assistant_id} onChange={(e) => setP({ ...p, assistant_id: e.target.value })}>
            <option value="">未分配</option>{assistants.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select></label>
        </>}
        {f('几房', dt.bedrooms, (v) => setDt({ ...dt, bedrooms: v }))}
        {f('几卫', dt.bathrooms, (v) => setDt({ ...dt, bathrooms: v }))}
        {f('可住人数', dt.max_guests, (v) => setDt({ ...dt, max_guests: v }))}
        {f('床（几张、什么床）', dt.beds, (v) => setDt({ ...dt, beds: v }))}
        {f('家电与设施（逗号隔开）', dt.appliances, (v) => setDt({ ...dt, appliances: v }), true)}
        {f('锁盒位置', dt.lock_location, (v) => setDt({ ...dt, lock_location: v }))}
        {f('锁盒密码', dt.lock_code, (v) => setDt({ ...dt, lock_code: v }))}
        {f('WiFi 名称', dt.wifi_name, (v) => setDt({ ...dt, wifi_name: v }))}
        {f('WiFi 密码', dt.wifi_password, (v) => setDt({ ...dt, wifi_password: v }))}
        {f('停车', dt.parking, (v) => setDt({ ...dt, parking: v }))}
        {f('收垃圾日', dt.bin_day, (v) => setDt({ ...dt, bin_day: v }))}
        {f('STRA 编号', dt.stra_number, (v) => setDt({ ...dt, stra_number: v }))}
        {f('Guidebook 链接', dt.guidebook_url, (v) => setDt({ ...dt, guidebook_url: v }))}
        {f('注意事项', dt.notes, (v) => setDt({ ...dt, notes: v }), true)}
      </div>
      {<><h3>合同与水电燃气</h3>
      <div className="form-grid">
        {sel('水', ct.water, PAY, (v) => setCt({ ...ct, water: v }))}
        {sel('电', ct.power, PAY, (v) => setCt({ ...ct, power: v }))}
        {sel('燃气', ct.gas, PAY, (v) => setCt({ ...ct, gas: v }))}
        {sel('网络', ct.internet, PAY, (v) => setCt({ ...ct, internet: v }))}
        {sel('代缴费用是否从房东结算里扣回', ct.recharge_back, ['未填', '是', '否'], (v) => setCt({ ...ct, recharge_back: v }))}
        <label>合同到期日<input type="date" value={ct.end_date} onChange={(e) => setCt({ ...ct, end_date: e.target.value })} /></label>
        {sel('运营阶段', ct.base_status, ['筹备中', '运营中', '已停止'], (v) => setCt({ ...ct, base_status: v as Contract['base_status'] }))}
      </div></>}
      {err && <div className="err">{err}</div>}
      <div className="btn-row">
        <button className="primary small-btn" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button>
        <button className="ghost" onClick={onCancel}>取消</button>
      </div>
    </section>
  )
}

function AddModal({ assistants, meId, onClose, onSaved }: { assistants: Assistant[]; meId: string; onClose: () => void; onSaved: (name: string, obNote: string) => void }) {
  const [f, setF] = useState({ name: '', address: '', region: '', assistant_id: meId })
  const [startOb, setStartOb] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    if (!f.name.trim()) { setErr('请填房源名称。'); return }
    setBusy(true); setErr('')
    const { data, error } = await supabase.from('properties').insert({
      name: f.name.trim(), address: f.address.trim() || null, region: f.region.trim() || null, assistant_id: f.assistant_id || null,
    }).select('id').single()
    if (error || !data) { setBusy(false); setErr(error?.code === '23505' ? '这个房源名称已经有了。' : `保存失败：${error?.message}`); return }
    // 同时开始上线流程：按标准模板生成步骤
    let note = ''
    if (startOb) {
      const { data: tpl, error: e1 } = await supabase.from('onboarding_template').select('seq, name, owner').order('seq')
      const e2 = e1 || !tpl?.length ? e1 : (await supabase.from('onboarding_steps').insert(tpl.map((t) => ({ property_id: data.id, seq: t.seq, name: t.name, owner: t.owner === '主责助理' ? (assistants.find((a) => a.id === f.assistant_id)?.name ?? '待分配') : t.owner })))).error
      note = e1 || e2 || !tpl?.length ? `（上线流程没生成：${(e1 ?? e2)?.message ?? '模板是空的'}，可以到“新房源上线”页再开始。）` : '已开始上线流程，在“新房源上线”里跟进。'
    }
    setBusy(false)
    onSaved(f.name.trim(), note)
  }
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>新增房源</h2>
        <label>房源名称（必填）<input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>地址<input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
        <label>区域<input value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} /></label>
        {meId ? <p className="muted small" style={{ margin: 0 }}>新增的房源会分配给你。</p> : <label>主责助理<select value={f.assistant_id} onChange={(e) => setF({ ...f, assistant_id: e.target.value })}>
          <option value="">先不分配</option>{assistants.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>}
        <label className="check"><input type="checkbox" checked={startOb} onChange={(e) => setStartOb(e.target.checked)} />同时开始上线流程（按标准步骤）</label>
        {err && <div className="err">{err}</div>}
        <div className="btn-row">
          <button className="primary small-btn" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button>
          <button className="ghost" onClick={onClose}>取消</button>
        </div>
      </div>
    </div>
  )
}
