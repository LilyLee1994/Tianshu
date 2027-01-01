import { useCallback, useEffect, useMemo, useState } from 'react'
import DateRange from '../lib/DateRange'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { coveredAssistantIds } from '../lib/cover'
import { today, matchQ } from '../lib/ui'

const PLATFORMS = ['Airbnb', 'Booking.com', 'Vrbo', 'Terri Scheer', 'Turvi', '直订', '线下', '其他']
const KINDS = ['收款', '押金收取', '线下转账', '退款', '协商退款', '清洁问题退款', '押金退还', '线下转出', '平台扣款', '赔付房东', '垫付费用', '清洁公司费用', '除草除虫']
const OUT_KINDS = ['退款', '协商退款', '清洁问题退款', '押金退还', '线下转出', '平台扣款', '赔付房东', '垫付费用', '清洁公司费用', '除草除虫']  // 这几种是支出，金额存成负数
const EFFECTS = ['无', '补房东', '扣房东', '特殊折扣']
const CATS = ['房费', '清洁费', '早入住', '晚退房', '加人/加晚', '延长入住', '取消订单', '投诉补偿', '预防差评', '删差评', '清洁问题', '钥匙/门禁', '房东报销', '索赔', '押金', '维修加价', '额外清洁', '跑腿', '其他']
const PAYERS = ['公司', '房东', '清洁公司', '客人', '平台', '无责任']
// Hostaway 的订单号很长（373921-guest-32473615-confirmation-HMCB8T8HDQ），只留最后的确认码 HMCB8T8HDQ
const shortRef = (r: string | null | undefined) => (r ?? '').match(/confirmation-([A-Za-z0-9]+)\s*$/)?.[1] ?? (r ?? '')
const m = (n: number) => `$${Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

interface Row {
  id: number; property_id: number; occurred_date: string; platform: string; order_ref: string | null; guest_name: string | null
  check_in: string | null; check_out: string | null; kind: string; category: string; amount: number; reason: string | null
  payer: string | null; affects_owner: boolean; owner_effect: string; reconciled: boolean; claim_id?: number | null; work_order_id?: number | null; order_adjusted_at?: string | null; recover_status?: string
  property: { name: string; assistant_id: string | null } | null
}
interface Prop { id: number; name: string; assistant_id: string | null }
interface Resv { id: number; guest_name: string | null; arrival_date: string; departure_date: string; channel_name: string | null; status: string | null; ref: string | null }

export default function CompanyFunds() {
  const { profile } = useAuth()
  const nav = useNavigate()
  const isAssistant = profile?.role === 'assistant'
  const isAdmin = profile?.role === 'admin'
  const canReconcile = isAdmin || profile?.role === 'finance'
  const [cover, setCover] = useState<Set<string>>(new Set())
  useEffect(() => { if (isAssistant && profile) coveredAssistantIds(profile.id).then(setCover) }, [profile?.id, isAssistant]) // eslint-disable-line react-hooks/exhaustive-deps
  const [rows, setRows] = useState<Row[]>([])
  const [props, setProps] = useState<Prop[]>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [platform, setPlatform] = useState('')
  const [kind, setKind] = useState('')
  const [rec, setRec] = useState('')
  const [q, setQ] = useState('')
  // 上面填的是“条件”，点“搜索”才生效（回车也行）
  const [ap, setAp] = useState({ from: '', to: '', platform: '', kind: '', rec: '', q: '' })
  const doSearch = () => setAp({ from, to, platform, kind, rec, q })
  const reset = () => { setFrom(''); setTo(''); setPlatform(''); setKind(''); setRec(''); setQ(''); setAp({ from: '', to: '', platform: '', kind: '', rec: '', q: '' }) }
  const quick = (a: string, b: string) => { setFrom(a); setTo(b); setAp({ from: a, to: b, platform, kind, rec, q }) }
  const [edit, setEdit] = useState<Row | 'new' | null>(null)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const [l, p] = await Promise.all([
      supabase.from('ledger').select('*, property:properties(name, assistant_id)').order('occurred_date', { ascending: false }).order('id', { ascending: false }).limit(3000),
      supabase.from('properties').select('id, name, assistant_id').order('name'),
    ])
    if (l.error) setMsg(`读取出错：${l.error.message}（是否已运行 038 迁移？）`)
    setRows((l.data ?? []) as never); setProps((p.data ?? []) as never)
  }, [])
  useEffect(() => { load() }, [load])

  const myProps = useMemo(() => isAssistant ? props.filter((x) => !!x.assistant_id && cover.has(x.assistant_id)) : props, [props, isAssistant, cover])
  const shown = useMemo(() => rows.filter((r) => {
    if (isAssistant && !(r.property?.assistant_id && cover.has(r.property.assistant_id))) return false
    if (ap.from && r.occurred_date < ap.from) return false
    if (ap.to && r.occurred_date > ap.to) return false
    if (ap.platform && r.platform !== ap.platform) return false
    if (ap.kind && r.kind !== ap.kind) return false
    if (ap.rec === 'no' && r.reconciled) return false
    if (ap.rec === 'yes' && !r.reconciled) return false
    if (ap.q && !matchQ(`${r.property?.name} ${r.guest_name ?? ''} ${r.order_ref ?? ''} ${r.reason ?? ''}`, ap.q)) return false
    return true
  }), [rows, isAssistant, cover, ap])
  const visible = rows.filter((r) => !isAssistant || (r.property?.assistant_id && cover.has(r.property.assistant_id))).length
  // 特殊折扣：要在 Hostaway 订单里平账，财务/管理员平完账点“已平账”之后才按 0 计；没点之前照常计入
  const isFlat = (r: Row) => (r.owner_effect === '特殊折扣' && !!r.order_adjusted_at) || r.recover_status === '已追回'   // 已追回：客人已经把垫付的钱付回来了
  const counted = shown.filter((r) => !isFlat(r))
  const flat = shown.length - counted.length
  const inn = counted.filter((r) => r.amount > 0).reduce((n, r) => n + Number(r.amount), 0)
  const out = counted.filter((r) => r.amount < 0).reduce((n, r) => n - Number(r.amount), 0)
  const todo = shown.filter((r) => !r.reconciled).length

  const toggleRecover = async (r: Row) => {
    const { error } = await supabase.from('ledger').update({ recover_status: r.recover_status === '已追回' ? '待追回' : '已追回' }).eq('id', r.id)
    if (error) setMsg(error.code === '42703' ? '保存失败：还没运行 071 迁移。' : error.message); else load()
  }
  const toggleAdj = async (r: Row) => {
    const { error } = await supabase.from('ledger').update({ order_adjusted_at: r.order_adjusted_at ? null : new Date().toISOString() }).eq('id', r.id)
    if (error) setMsg(error.code === '42703' ? '保存失败：还没运行 070 迁移。' : error.message); else load()
  }
  const toggleRec = async (r: Row) => {
    const { error } = await supabase.from('ledger').update({ reconciled: !r.reconciled }).eq('id', r.id)
    if (error) setMsg(error.message); else load()
  }

  const exportCsv = () => {
    const head = ['日期', '房源', '平台', '客人', '订单号', '入住', '退房', '类型', '类别', '金额', '责任方', '对房东结算', '已对账', '原因']
    const lines = shown.map((r) => [r.occurred_date, r.property?.name ?? '', r.platform, r.guest_name ?? '', r.order_ref ?? '', r.check_in ?? '', r.check_out ?? '', r.kind, r.category, isFlat(r) ? 0 : r.amount, r.payer ?? '', r.owner_effect, r.reconciled ? '是' : '否', r.reason ?? ''])
    const csv = '\ufeff' + [head, ...lines].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `公司款项${ap.from || ap.to ? `_${ap.from || '起'}至${ap.to || '今'}` : ''}.csv`; a.click()
  }

  return (
    <div>
      <div className="title-row"><h1>公司款项</h1><button onClick={() => setEdit('new')}>+ 新增款项</button></div>
      <p className="muted small">记录每一笔和订单相关的收款、退款、押金、线下转账。支出类型有：退款、协商退款、清洁问题退款、退押金、线下转出、平台扣款、赔付房东、垫付费用、清洁公司费用、除草除虫，金额都填正数，系统自动记成支出。“对房东结算”选“补房东”或“扣房东”的，会自动计入当月房东结算（选“无”表示公司自己消化，或已在 Hostaway 订单里改好）。索赔到账的钱，只有公司留下的部分会记在这里，给房东的部分不记。</p>
      <div className="btn-row" style={{ marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span className="muted small">日期</span>
        <DateRange from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
        <button className="ghost" onClick={() => { const n = new Date(), y = n.getFullYear(), m = n.getMonth(); const f = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; quick(f(new Date(y, m, 1)), f(new Date(y, m + 1, 0))) }}>本月</button>
        <button className="ghost" onClick={() => { const n = new Date(), y = n.getFullYear(), m = n.getMonth(); const f = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; quick(f(new Date(y, m - 1, 1)), f(new Date(y, m, 0))) }}>上个月</button>
      </div>
      <div className="btn-row" style={{ marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={platform} onChange={(e) => setPlatform(e.target.value)}><option value="">全部平台</option>{PLATFORMS.map((x) => <option key={x}>{x}</option>)}</select>
        <select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">全部类型</option>{KINDS.map((x) => <option key={x}>{x}</option>)}</select>
        <select value={rec} onChange={(e) => setRec(e.target.value)}><option value="">对账：全部</option><option value="no">未对账</option><option value="yes">已对账</option></select>
        <input placeholder="搜索房源、客人、订单号、原因" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') doSearch() }} style={{ minWidth: 240 }} />
        <button onClick={doSearch}>搜索</button>
        <button className="ghost" onClick={reset}>重置</button>
        <button className="ghost" onClick={exportCsv}>导出 CSV</button>
      </div>
      <p className="muted small" style={{ margin: '0 0 8px' }}>
        {shown.length} 条 · 收入 <span style={{ color: '#1f6b34' }}>{m(inn)}</span> · 支出 <span style={{ color: '#a3271c' }}>{m(out)}</span> · 合计 {inn - out < 0 ? '−' : ''}{m(inn - out)}{flat > 0 && <span className="muted small">（另有 {flat} 条特殊折扣已平账，按 $0 计）</span>} · 未对账 {todo} 条
      </p>
      {msg && <p className="err">{msg}</p>}
      <div className="table-wrap">
        <table style={{ minWidth: 1100 }}>
          <thead><tr><th>日期</th><th>房源</th><th>平台</th><th>客人 / 订单号</th><th>类型 · 类别</th><th style={{ textAlign: 'right' }}>金额</th><th style={{ whiteSpace: 'nowrap' }}>责任方</th><th>对房东结算</th><th style={{ whiteSpace: 'nowrap' }}>已对账</th><th>原因</th><th></th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{r.occurred_date.slice(5)}</td><td>{r.property?.name}</td><td>{r.platform}</td>
              <td>{r.guest_name ?? '—'}{r.order_ref && <div className="muted small">{shortRef(r.order_ref)}</div>}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{r.kind} · {r.category}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: isFlat(r) ? '#7b8794' : r.amount > 0 ? '#1f6b34' : '#a3271c' }}>
                {isFlat(r)
                  ? <><span style={{ textDecoration: 'line-through' }}>{r.amount > 0 ? '+' : '−'}{m(Number(r.amount))}</span><div className="small">{r.recover_status === '已追回' ? '已追回，计 $0' : '已平账，计 $0'}</div></>
                  : <>{r.amount > 0 ? '+' : '−'}{m(Number(r.amount))}{r.owner_effect === '特殊折扣' && <div className="small" style={{ color: '#b26b00' }}>待平账</div>}{r.recover_status === '待追回' && <div className="small" style={{ color: '#b26b00' }}>待向客人追回</div>}</>}
              </td>
              <td style={{ whiteSpace: 'nowrap' }}>{r.payer ?? '—'}</td>
              <td>{r.owner_effect !== '无' ? <span className="chip amber" style={{ marginLeft: 0 }}>{r.owner_effect}</span> : '—'}</td>
              <td>{canReconcile ? <input type="checkbox" style={{ width: 'auto', minHeight: 0 }} checked={r.reconciled} onChange={() => toggleRec(r)} /> : r.reconciled ? '✓' : '—'}</td>
              <td style={{ maxWidth: 260 }}>{r.reason ?? ''}</td>
              <td><span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>{r.amount < 0 && r.recover_status && r.recover_status !== '无' && <button className="task-btn" onClick={() => toggleRecover(r)}>{r.recover_status === '已追回' ? '撤销已追回' : '标记已追回'}</button>}{r.owner_effect === '特殊折扣' && canReconcile && <button className="task-btn" onClick={() => toggleAdj(r)}>{r.order_adjusted_at ? '撤销平账' : '标记已平账'}</button>}{r.claim_id ? <a className="src-link" onClick={() => nav(`/claims?id=${r.claim_id}`)}>来自索赔 ›</a> : r.work_order_id ? <a className="src-link" onClick={() => nav(`/repairs?id=${r.work_order_id}`)}>来自维修 ›</a> : <button className="task-btn" onClick={() => setEdit(r)}>编辑</button>}</span></td>
            </tr>
          ))}</tbody>
        </table>
        {!shown.length && <p className="muted pad">{visible ? `没有符合当前条件的记录（你能看到的一共 ${visible} 条）。点“重置”可以清空条件。` : '系统里还没有任何款项记录，点右上角“+ 新增款项”开始记。'}</p>}
      </div>
      {edit && <EditModal row={edit === 'new' ? null : edit} props={myProps} isAdmin={isAdmin} onClose={() => setEdit(null)} onSaved={(t) => { setEdit(null); setMsg(''); void t; load() }} />}
    </div>
  )
}

export function EditModal({ row, props, isAdmin, onClose, onSaved, defaultProperty, complaint }: { row: Row | null; props: Prop[]; isAdmin: boolean; onClose: () => void; onSaved: (t: string) => void; defaultProperty?: number; complaint?: { id: number; content: string; result: string | null } }) {
  const [f, setF] = useState({
    property_id: row ? String(row.property_id) : defaultProperty ? String(defaultProperty) : '', occurred_date: row?.occurred_date ?? today(), platform: row?.platform ?? 'Airbnb',
    order_ref: row?.order_ref ?? '', guest_name: row?.guest_name ?? '', check_in: row?.check_in ?? '', check_out: row?.check_out ?? '',
    kind: row?.kind ?? '收款', category: row?.category ?? '房费', amount: row ? String(Math.abs(Number(row.amount))) : '',
    recover: row?.recover_status ?? '无', payer: row?.payer ?? '', owner_effect: row?.owner_effect ?? '无', reason: row?.reason ?? complaint?.content ?? '',
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const role = useAuth().profile?.role, meId = useAuth().profile?.id
  const canComplaint = !row && !complaint && (role === 'admin' || role === 'assistant')
  const [asComplaint, setAsComplaint] = useState<boolean | null>(null)   // null = 还没手动选过，按类别自动决定
  const wantComplaint = canComplaint && (asComplaint ?? f.category === '投诉补偿')
  const set = (k: string, v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  // 订单下拉：选了房源就列出这套房近 2 个月的订单（最近的排最前），选中后自动带出客人、订单号、入住和退房日期
  const [resvs, setResvs] = useState<Resv[]>([])
  const [manual, setManual] = useState(!!row && !!(row.order_ref || row.guest_name))   // 编辑老记录时先显示原来填的，需要换再选
  useEffect(() => {
    if (!f.property_id) { setResvs([]); return }
    const d = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
    supabase.from('reservations').select('id, guest_name, arrival_date, departure_date, channel_name, status, ref:raw->>channelReservationId')
      .eq('property_id', Number(f.property_id)).gte('departure_date', d(-60)).lte('arrival_date', d(30))
      .not('status', 'in', '(declined,expired,inquiry,inquiryPreapproved,inquiryDenied,inquiryTimedout,inquiryNotPossible,ownerStay)')
      .order('arrival_date', { ascending: false }).limit(100)
      .then(({ data }) => setResvs((data ?? []) as unknown as Resv[]))
  }, [f.property_id])
  const resvOf = (ref: string, guest: string) => String(resvs.find((r) => (shortRef(r.ref) || String(r.id)) === ref && (r.guest_name ?? '') === guest)?.id ?? '')
  const pickResv = (v: string) => {
    if (v === '__manual') { setManual(true); return }
    setManual(false)
    const r = resvs.find((x) => String(x.id) === v)
    if (!r) { setF((x) => ({ ...x, guest_name: '', order_ref: '', check_in: '', check_out: '' })); return }
    const ch = (r.channel_name ?? '').toLowerCase()
    setF((x) => ({ ...x, guest_name: r.guest_name ?? '', order_ref: shortRef(r.ref) || String(r.id), check_in: r.arrival_date, check_out: r.departure_date,
      platform: ch.includes('airbnb') ? 'Airbnb' : ch.includes('booking') ? 'Booking.com' : x.platform }))
  }
  const save = async () => {
    const n = Number(f.amount)
    if (!f.property_id) { setErr('请选房源。'); return }
    if (!f.amount.trim() || Number.isNaN(n) || n <= 0) { setErr('金额填正数就行，退款、退押金系统会自动记成支出。'); return }
    setBusy(true); setErr('')
    const body = {
      property_id: Number(f.property_id), occurred_date: f.occurred_date, platform: f.platform, order_ref: f.order_ref.trim() || null, guest_name: f.guest_name.trim() || null,
      check_in: f.check_in || null, check_out: f.check_out || null, kind: f.kind, category: f.category,
      amount: OUT_KINDS.includes(f.kind) ? -Math.abs(n) : Math.abs(n), payer: f.payer || null, owner_effect: f.owner_effect, ...(f.recover !== (row?.recover_status ?? '无') ? { recover_status: OUT_KINDS.includes(f.kind) ? f.recover : '无' } : {}), affects_owner: f.owner_effect === '补房东' || f.owner_effect === '扣房东', reason: f.reason.trim() || null,
    }
    const { error } = row ? await supabase.from('ledger').update(body).eq('id', row.id) : await supabase.from('ledger').insert(body)
    if (!error && wantComplaint) {
      const { error: ce } = await supabase.from('complaints').insert({ property_id: Number(f.property_id), occurred_on: f.occurred_date, content: f.reason.trim() || `${f.kind}（${f.category}）`, result: `${f.kind} $${n}（${f.category}）`, status: '已解决', created_by: meId })
      if (ce) { setBusy(false); setErr(`款项已保存，但同步到客诉失败：${ce.message}。请不要再点保存，到“客诉”页手动记一条。`); return }
    }
    if (!error && complaint) {
      const line = `${f.kind} $${n}（${f.category}）`
      const { error: ce } = await supabase.from('complaints').update({ result: complaint.result ? `${complaint.result}\n${line}` : line, status: '已解决', updated_at: new Date().toISOString() }).eq('id', complaint.id)
      if (ce) { setBusy(false); setErr(`款项已保存，但写回客诉失败：${ce.message}。请不要再点保存，到客诉里手动补处理结果。`); return }
    }
    setBusy(false)
    if (error) { setErr(error.code === '42703' || /recover_status/.test(error.message) ? '保存失败：还没运行 071 迁移。' : `保存失败：${error.message}`); return }
    onSaved('ok')
  }
  const del = async () => {
    if (!row || !window.confirm('删除这条款项？')) return
    const { error } = await supabase.from('ledger').delete().eq('id', row.id)
    if (error) { setErr(error.message); return }
    onSaved('del')
  }
  const out = OUT_KINDS.includes(f.kind)
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <h2>{row ? '编辑款项' : '新增款项'}</h2>
        <label>房源<select value={f.property_id} onChange={(e) => set('property_id', e.target.value)}><option value="">请选择</option>{props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <div className="form-grid">
          <label>日期<input type="date" value={f.occurred_date} onChange={(e) => set('occurred_date', e.target.value)} /></label>
          <label>平台<select value={f.platform} onChange={(e) => set('platform', e.target.value)}>{PLATFORMS.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label style={{ gridColumn: '1 / -1' }}>订单（选填，近 2 个月，最近的在最前）
            <select value={manual ? '__manual' : resvOf(f.order_ref, f.guest_name)} onChange={(e) => pickResv(e.target.value)} disabled={!f.property_id}>
              <option value="">{f.property_id ? '不关联订单' : '先选房源'}</option>
              {resvs.map((r) => <option key={r.id} value={String(r.id)}>{r.guest_name ?? '（无姓名）'} · {r.arrival_date.slice(5)} ~ {r.departure_date.slice(5)} · #{shortRef(r.ref) || r.id}{/cancel/i.test(r.status ?? '') ? ' · 已取消' : ''}</option>)}
              <option value="__manual">订单不在列表里，手动填写…</option>
            </select>
          </label>
          {manual && <>
            <label>客人姓名<input value={f.guest_name} onChange={(e) => set('guest_name', e.target.value)} /></label>
            <label>订单号<input value={f.order_ref} onChange={(e) => set('order_ref', e.target.value)} /></label>
          </>}
          <label>款项类型<select value={f.kind} onChange={(e) => { set('kind', e.target.value); if (e.target.value === '清洁公司费用' && !['额外清洁', '跑腿'].includes(f.category)) set('category', '额外清洁') }}><optgroup label="收入">{KINDS.filter((x) => !OUT_KINDS.includes(x)).map((x) => <option key={x}>{x}</option>)}</optgroup><optgroup label="支出">{OUT_KINDS.map((x) => <option key={x}>{x}</option>)}</optgroup></select></label>
          <label>类别<select value={f.category} onChange={(e) => set('category', e.target.value)}>{CATS.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>金额（$，填正数）<input inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></label>
          <label>责任方<select value={f.payer} onChange={(e) => set('payer', e.target.value)}><option value="">不填</option>{PAYERS.map((x) => <option key={x}>{x}</option>)}</select></label>
        </div>
        <p className="muted small" style={{ margin: 0 }}>这一笔记为 <b style={{ color: out ? '#a3271c' : '#1f6b34' }}>{out ? '支出' : '收入'}</b>。</p>
        {out && <label>向客人追回<select value={f.recover} onChange={(e) => set('recover', e.target.value)}><option>无</option><option>待追回</option><option>已追回</option></select></label>}
        {out && <p className="muted small" style={{ margin: 0 }}>公司先垫付、之后要向客人收回的（比如跑腿、额外清洁），只记这一笔支出，选“待追回”；客人付了之后，在列表里点“标记已追回”，这笔就按 $0 计，不用再另外记一笔收款。</p>}
        <label>对房东结算<select value={f.owner_effect} onChange={(e) => set('owner_effect', e.target.value)}>{EFFECTS.map((x) => <option key={x}>{x}</option>)}</select></label>
        <p className="muted small" style={{ margin: 0 }}>无＝公司自己消化，或已在 Hostaway 订单里改好；补房东＝要多给房东这笔钱；扣房东＝要从房东款里扣掉这笔钱；特殊折扣＝这笔钱要去 Hostaway 订单里平账，不会单独补扣房东。财务或管理员平完账后，在列表里点“标记已平账”，这条才按 $0 计；没点之前照常计入收支。其他情况金额都按上面填的数计算。</p>
        <label>原因说明<input value={f.reason} onChange={(e) => set('reason', e.target.value)} placeholder="例如：客人投诉，退部分房费" /></label>
        {canComplaint && <div><label className="check"><input type="checkbox" checked={wantComplaint} onChange={(e) => setAsComplaint(e.target.checked)} />同时记为客诉</label><p className="muted small" style={{ margin: '4px 0 0' }}>勾选后，保存时会在“客诉”里自动记一条（原因说明作为客诉内容，款项作为处理结果）。</p></div>}
        {err && <div className="err">{err}</div>}
        <div className="btn-row">
          <button disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button>
          <button className="ghost" onClick={onClose}>取消</button>
          {row && isAdmin && <button className="ghost" style={{ marginLeft: 'auto' }} onClick={del}>删除</button>}
        </div>
      </div>
    </div>
  )
}
