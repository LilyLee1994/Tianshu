import { useNavigate, useSearchParams } from 'react-router-dom'
import { callApi } from '../lib/api'
import Loading from '../lib/Loading'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { chipOf, money, today, cleanDesc } from '../lib/ui'
import { signedUrls } from '../lib/photos'
import { useAuth } from '../lib/auth'
import { coveredAssistantIds } from '../lib/cover'

type OType = '清洁' | '维修' | '除草' | '除虫'
interface Order {
  id: number; property_id: number; type: OType; executor: string | null; description: string | null
  assigned_to: string | null; vendor_name: string | null; planned_date: string | null; done_date: string | null
  reservation_id?: number | null; status: string; amount: number | null; payer: string; owner_notified: boolean; urgent: boolean; created_at: string
  photos: string[]; damage_photos: string[]; damage_report: string | null; damage_handled?: boolean; settled_at?: string | null; owner_charge?: number | null; remark?: string | null
  property: { name: string; assistant_id: string | null } | null; worker: { name: string } | null
}
export interface ResvNotes { c: string | null; g: string | null; h: string | null }
interface Worker { id: string; name: string; role: string }
interface Prop { id: number; name: string; assistant_id: string | null }

export const flowOf = (type: OType, exec: string | null) => {
  if (type === '清洁') return ['待派单', '已派单', '已完成']
  if ((type === '除草' || type === '除虫') && exec === '房东自己') return ['待通知房东', '已通知房东', '房东已完成', '已完成']
  if (type === '除草' || type === '除虫') return ['待派单', '已派单', '待确认费用', '已完成']
  return ['待派单', '已派单', '已接单', '待确认费用', '已完成']
}
const FILTERS = ['全部', '待派单', '已派单', '已完成']                   // 清洁单页（维修单在“维修”页）
const REPAIR_FILTERS = ['全部', '待派单', '进行中', '待确认费用', '已完成']   // 维修页

export default function Orders({ scope = 'other' }: { scope?: 'repair' | 'other' }) {
  const isRepair = scope === 'repair'
  const nav = useNavigate()
  const { profile } = useAuth()
  const isAssistant = profile?.role === 'assistant'
  const [cover, setCover] = useState<Set<string>>(new Set())
  useEffect(() => { if (isAssistant && profile) coveredAssistantIds(profile.id).then(setCover) }, [profile?.id, isAssistant]) // eslint-disable-line react-hooks/exhaustive-deps
  const mineAid = (aid: string | null | undefined) => !isAssistant || (!!aid && cover.has(aid))
  const [rows, setRows] = useState<Order[]>([])
  const [workers, setWorkers] = useState<Worker[]>([])
  const [notes, setNotes] = useState<Record<number, ResvNotes>>({})
  const [props, setProps] = useState<Prop[]>([])
  const [filter, setFilter] = useState('全部')
  const [adding, setAdding] = useState(false)
  const [dispatching, setDispatching] = useState(false)
  const [genBusy, setGenBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [qp] = useSearchParams()
  const focusId = Number(qp.get('id')) || null

  const load = useCallback(async () => {
    const [o, w, p] = await Promise.all([
      supabase.from('work_orders').select('*, property:properties(name, assistant_id), worker:profiles!assigned_to(name)').order('created_at', { ascending: false }),
      supabase.from('profiles').select('id, name, role').in('role', ['repairman', 'cleaner']).eq('active', true),
      supabase.from('properties').select('id, name, assistant_id').order('name'),
    ])
    if (o.error) setErr(o.error.message); else {
      const list = o.data as unknown as Order[]
      setRows(list)
      // 清洁单对应订单的助理备注（订单备注、客人留言不显示），只取还没完成的清洁单，分批查
      const rids = [...new Set(list.filter((x) => x.type === '清洁' && x.reservation_id && !['已完成', '已取消'].includes(x.status)).map((x) => Number(x.reservation_id)))]
      const m: Record<number, ResvNotes> = {}
      for (let i = 0; i < rids.length; i += 80) {
        const { data: rs } = await supabase.from('reservations').select('id, h:raw->>hostNote').in('id', rids.slice(i, i + 80))
        ;(rs ?? []).forEach((r) => { const x = r as unknown as { id: number } & ResvNotes; m[x.id] = { c: null, g: null, h: x.h?.trim() || null } })
      }
      setNotes(m)
    }
    if (w.data) setWorkers(w.data as Worker[])
    if (p.data) setProps(p.data as Prop[])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const update = async (id: number, patch: Record<string, unknown>, ok: string) => {
    setErr(''); setMsg('')
    const { data, error } = await supabase.from('work_orders').update(patch).eq('id', id).select('id')
    if (error || !data?.length) { setErr(error?.message ?? '没有权限：只有这个房源的主责助理、管理员、运营和财务能改这张工单。'); return }
    setMsg(ok); load()
    if (patch.status === '已派单') void callApi('worker-act', { action: 'notify', orderId: id })   // 派单后微信通知师傅（没填微信 token 就跳过）
  }

  const remove = async (o: Order) => {
    setErr(''); setMsg('')
    const { data, error } = await supabase.from('work_orders').delete().eq('id', o.id).select('id')
    if (error || !data?.length) { setErr(error?.message ?? '没有权限：只有这个房源的主责助理和管理员能删除，并且已完成的工单不能删。若刚更新过系统，请先运行 076 迁移。'); return }
    setMsg('已删除这张工单。'); load()
  }

  // 管理员手动生成明天退房的清洁单（平时每天北京时间下午 3 点自动生成）
  const generateClean = async () => {
    setErr(''); setMsg(''); setGenBusy(true)
    const [r, e] = await callApi<{ date: string; reservationsRefreshed: number; cleaning: { created: number; cancelled: number } }>('cron-hostaway', { mode: 'cleaning' })
    setGenBusy(false)
    if (e) { setErr(e); return }
    setMsg(`已生成 ${r!.date} 退房的清洁单：新增 ${r!.cleaning.created} 张${r!.cleaning.cancelled ? `，因订单取消作废 ${r!.cleaning.cancelled} 张` : ''}（核对了 ${r!.reservationsRefreshed} 个相关订单）。`)
    load()
  }
  const pendingClean = rows.filter((r) => r.type === '清洁' && r.status === '待派单' && mineAid(r.property?.assistant_id))

  const inScope = (r: Order) => (r.type === '维修') === isRepair
  const matchFilter = (r: Order) => filter === '全部' || (isRepair ? (filter === '进行中' ? ['已派单', '已接单'].includes(r.status) : r.status === filter) : r.status === filter)
  const list = rows.filter((r) => inScope(r) && mineAid(r.property?.assistant_id) && (matchFilter(r) || r.id === focusId))
  // 旧链接 /orders?id=（维修单）和 /repairs?id=（其他工单）互相跳到对的页面
  useEffect(() => {
    if (!focusId || loading) return
    const hit = rows.find((r) => r.id === focusId)
    if (hit && !inScope(hit)) nav(`${isRepair ? '/orders' : '/repairs'}?id=${focusId}`, { replace: true })
  }, [focusId, loading, rows]) // eslint-disable-line react-hooks/exhaustive-deps
  // 从总览点进来：滚到这张工单并高亮
  useEffect(() => {
    if (!focusId || loading) return
    document.getElementById(`wo-${focusId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [focusId, loading, rows.length])
  if (loading) return <Loading />

  return (
    <div>
      <div className="title-row">{isRepair ? <h2 style={{ margin: 0 }}>维修单</h2> : <h1>清洁单</h1>}<span className="btn-row" style={{ margin: 0 }}>{!isRepair && profile?.role === 'admin' && <button className="ghost" disabled={genBusy} onClick={generateClean}>{genBusy ? '生成中…' : '生成明天的清洁单'}</button>}{!isRepair && <button className="ghost" disabled={!pendingClean.length} onClick={() => setDispatching(true)}>一键派发清洁单（{pendingClean.length}）</button>}<button className="primary small-btn" onClick={() => setAdding(true)}>{isRepair ? '＋ 新建维修单' : '＋ 新建清洁单'}</button></span></div>
      <div className="pills">{(isRepair ? REPAIR_FILTERS : FILTERS).map((f) => <button key={f} className={f === filter ? 'pill on' : 'pill'} onClick={() => setFilter(f)}>{f}</button>)}</div>
      {msg && <div className="ok">{msg}</div>}
      {err && <div className="err-box">{err}</div>}
      <div className="table-wrap">
        <table style={{ minWidth: 980 }}>
          <thead><tr><th>{isRepair ? '日期' : '退房日'}</th><th>房源</th><th>{isRepair ? '内容' : '备注'}</th><th>{isRepair ? '师傅' : '执行'}</th><th>状态</th><th>费用</th><th>操作</th></tr></thead>
          <tbody>
            {list.map((o) => <OrderRow key={o.id} o={o} workers={workers} notes={o.reservation_id ? notes[Number(o.reservation_id)] : undefined} onUpdate={update} onRemove={remove} focus={o.id === focusId} hideType />)}
          </tbody>
        </table>
        {!list.length && <p className="muted pad">{isRepair ? '没有符合条件的维修单。' : '还没有清洁单。'}</p>}
      </div>
      {dispatching && <DispatchCleaning orders={pendingClean} cleaners={workers.filter((w) => w.role === 'cleaner')} onClose={() => setDispatching(false)} onDone={(m) => { setDispatching(false); setMsg(m); load() }} />}
      {adding && <AddOrder isRepair={isRepair} props={props.filter((x) => mineAid(x.assistant_id))} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setMsg(isRepair ? '已新建维修单。' : '已新建清洁单。'); load() }} />}
    </div>
  )
}

function OrderRow({ o, workers, notes, onUpdate, onRemove, focus, hideType }: { o: Order; notes?: ResvNotes; workers: Worker[]; focus?: boolean; hideType?: boolean; onUpdate: (id: number, patch: Record<string, unknown>, ok: string) => void; onRemove: (o: Order) => void }) {
  const [editing, setEditing] = useState(false)
  const flow = flowOf(o.type, o.executor)
  const idx = flow.indexOf(o.status)
  const next = idx >= 0 && idx < flow.length - 1 ? flow[idx + 1] : ''
  const nav = useNavigate()
  const [pick, setPick] = useState('')
  const [vendor, setVendor] = useState('')
  const [amt, setAmt] = useState(o.amount?.toString() ?? '')
  const [pics, setPics] = useState<string[] | null>(null)
  const showPics = async () => setPics(await signedUrls([...(o.damage_photos ?? []), ...(o.photos ?? [])]))
  const nPics = (o.photos?.length ?? 0) + (o.damage_photos?.length ?? 0)
  const [payer, setPayer] = useState(o.payer)
  const [charge, setCharge] = useState(o.owner_charge?.toString() ?? '')
  const need = o.type === '清洁' ? 'cleaner' : 'repairman'
  const cands = workers.filter((w) => w.role === need)
  const who = o.worker?.name ?? o.vendor_name ?? o.executor ?? '—'

  let action: React.ReactNode = null
  if (o.status === '待派单') {
    action = (
      <span className="btn-row" style={{ margin: 0 }}>
        {o.type === '除草' || o.type === '除虫'
          ? <input style={{ minHeight: 36, width: 120 }} placeholder="师傅/公司名" value={vendor} onChange={(e) => setVendor(e.target.value)} />
          : <select style={{ minHeight: 36 }} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">选{o.type === '清洁' ? '清洁公司' : '维修师傅'}</option>{cands.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}
        <button className="ghost" disabled={!pick && !vendor.trim()} onClick={() => onUpdate(o.id, pick ? { assigned_to: pick, status: next } : { vendor_name: vendor.trim(), status: next }, '已派单。')}>派单 →</button>
      </span>
    )
  } else if (o.status === '待确认费用') {
    action = (
      <span className="btn-row" style={{ margin: 0 }}>
        <input style={{ minHeight: 36, width: 90 }} placeholder={o.type === '维修' ? '师傅成本' : '金额'} title={o.type === '维修' ? '付给师傅的钱' : ''} value={amt} onChange={(e) => setAmt(e.target.value)} />
        <select style={{ minHeight: 36 }} value={payer} onChange={(e) => setPayer(e.target.value)}><option>待定</option><option>公司</option><option>房东</option></select>
        {o.type === '维修' && payer === '房东' && <input style={{ minHeight: 36, width: 100 }} placeholder={amt ? `收房东（默认${amt}）` : '收房东'} title="向房东收取的金额，可以比师傅成本高" value={charge} onChange={(e) => setCharge(e.target.value)} />}
        <button className="ghost" disabled={!amt.trim() || payer === '待定' || (charge.trim() !== '' && Number.isNaN(Number(charge)))} onClick={() => onUpdate(o.id, { amount: Number(amt), payer, ...(o.type === '维修' ? { owner_charge: payer === '房东' && charge.trim() !== '' ? Number(charge) : null } : {}), status: '已完成', done_date: today() }, '费用已确认，工单完成。')}>确认费用</button>
      </span>
    )
  } else if (o.type === '清洁' && next === '已完成') {
    action = <span className="muted small">等清洁公司提交照片</span>
  } else if (next) {
    action = <button className="ghost" onClick={() => onUpdate(o.id, { status: next, ...(next === '已完成' ? { done_date: today() } : {}) }, `已更新为“${next}”。`)}>→ {next}</button>
  }

  return (
    <tr id={`wo-${o.id}`} className={focus ? 'focus-row' : undefined}>
      <td>{(o.type === '清洁' && o.planned_date ? o.planned_date : o.created_at).slice(5, 10).replace('-', '/')}</td>
      <td><b>{o.property?.name}</b>{o.urgent && <span className="chip amber">次日入住</span>}</td>
      {!hideType && <td>{o.type}</td>}<td>{(() => { const d = cleanDesc(o.description); const t = o.type === '维修' ? d : (/^退房清洁/.test(d) ? '' : d); const has = t || o.remark || notes || o.damage_report; return t || (has ? null : '—') })()}{o.remark && <div className="muted small">备注：{o.remark}</div>}{notes && <ResvNoteBox n={notes} />}{o.damage_report && <div className="muted small">清洁上报损坏：{o.damage_report} <button className="task-btn" onClick={() => nav(`/claims?property=${o.property_id}`)}>已转入索赔，去查看</button></div>}</td><td>{who}</td>
      <td><span className={chipOf(o.status)}>{o.status}</span></td>
      <td>{o.type === '清洁' ? '—' : o.type === '维修' && o.payer === '房东' && o.owner_charge != null && Number(o.owner_charge) !== Number(o.amount) ? <>成本 {money(o.amount)}<div className="muted small">收房东 {money(o.owner_charge)}（赚 {money(Number(o.owner_charge) - Number(o.amount ?? 0))}）</div></> : `${money(o.amount)}（${o.payer}）`}{o.type === '维修' && o.status === '已完成' && <div>{o.settled_at ? <span className="chip green" style={{ marginLeft: 0 }}>已和师傅结算</span> : <span className="muted small">未和师傅结算</span>}</div>}</td>
      <td>{action}
        <div className="btn-row" style={{ margin: '4px 0 0' }}>
          <button className="task-btn" onClick={() => setEditing(true)}>编辑</button>
          {o.status !== '已完成' && <button className="task-btn" style={{ color: '#c0392b' }} onClick={() => { if (window.confirm(`确定删除「${o.property?.name} · ${o.type}」这张工单吗？${o.status === '已派单' ? '它已经派出去了，对方会看不到这张单。' : ''}删除后不能恢复。`)) onRemove(o) }}>删除</button>}
        </div>
        {editing && <EditOrder o={o} onClose={() => setEditing(false)} onSave={(patch) => { setEditing(false); onUpdate(o.id, patch, '已保存修改。') }} />}
        {nPics > 0 && <button className="ghost" onClick={showPics}>看照片（{nPics}）</button>}
        {pics && <div className="modal-bg" onClick={() => setPics(null)}><div className="modal" style={{ width: 720 }} onClick={(e) => e.stopPropagation()}><h2>{o.property?.name} · 照片</h2><div className="pics">{pics.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} /></a>)}{!pics.length && <p className="muted">照片加载失败。</p>}</div><button className="ghost" onClick={() => setPics(null)}>关闭</button></div></div>}
      </td>
    </tr>
  )
}

function AddOrder({ props, isRepair, onClose, onSaved }: { props: Prop[]; isRepair: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ property_id: '', type: (isRepair ? '维修' : '清洁') as OType, description: '', executor: '公司派人', planned_date: '', urgent: false, owner_notified: false })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    if (!f.property_id) { setErr('请选房源。'); return }
    if (!f.description.trim()) { setErr('请写一下内容。'); return }
    const lawn = f.type === '除草' || f.type === '除虫'
    const executor = lawn ? f.executor : null
    setBusy(true); setErr('')
    const { error } = await supabase.from('work_orders').insert({
      property_id: Number(f.property_id), type: f.type, description: f.description.trim(), executor,
      planned_date: f.planned_date || null, urgent: f.urgent, owner_notified: f.type === '维修' ? f.owner_notified : false,
      status: flowOf(f.type, executor)[0],
    })
    setBusy(false)
    if (error) { setErr(`保存失败：${error.message}`); return }
    onSaved()
  }
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{isRepair ? '新建维修单' : '新建清洁单'}</h2>
        <label>房源<select value={f.property_id} onChange={(e) => setF({ ...f, property_id: e.target.value })}><option value="">请选择</option>{props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        {(f.type === '除草' || f.type === '除虫') && <label>谁来做<select value={f.executor} onChange={(e) => setF({ ...f, executor: e.target.value })}><option>公司派人</option><option>房东自己</option></select></label>}
        <label>内容<textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <label>计划日期（选填）<input type="date" value={f.planned_date} onChange={(e) => setF({ ...f, planned_date: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} />次日有客人入住（紧急）</label>
        {f.type === '维修' && <label className="check"><input type="checkbox" checked={f.owner_notified} onChange={(e) => setF({ ...f, owner_notified: e.target.checked })} />已经通知房东</label>}
        {err && <div className="err">{err}</div>}
        <div className="btn-row"><button className="primary small-btn" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button><button className="ghost" onClick={onClose}>取消</button></div>
      </div>
    </div>
  )
}

function EditOrder({ o, onClose, onSave }: { o: Order; onClose: () => void; onSave: (patch: Record<string, unknown>) => void }) {
  const [desc, setDesc] = useState(cleanDesc(o.description) ?? '')
  const [date, setDate] = useState(o.planned_date ?? '')
  const [urgent, setUrgent] = useState(o.urgent)
  const [remark, setRemark] = useState(o.remark ?? '')
  const tag = (o.description ?? '').match(/^【索赔#\d+】/)?.[0] ?? ''   // 索赔标记原样保留，不让它被改没
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>编辑工单 · {o.property?.name} · {o.type}</h2>
        <label>内容<input value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
        <label>计划日期（清洁单就是退房日）<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> 标记为紧急</label>
        <label>备注（只有员工能看到）<textarea rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} /></label>
        <div className="btn-row">
          <button className="primary small-btn" onClick={() => onSave({ description: `${tag}${desc.trim()}` || null, planned_date: date || null, urgent, remark: remark.trim() || null })}>保存</button>
          <button className="ghost" onClick={onClose}>取消</button>
        </div>
      </div>
    </div>
  )
}

// 一键派发清洁单：选清洁公司、勾选要派的单，一次派出去并往清洁群发一条汇总
function DispatchCleaning({ orders, cleaners, onClose, onDone }: { orders: Order[]; cleaners: Worker[]; onClose: () => void; onDone: (msg: string) => void }) {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  const sorted = [...orders].sort((a, b) => Number(b.urgent) - Number(a.urgent) || String(a.planned_date ?? '').localeCompare(String(b.planned_date ?? '')))
  // 默认勾选：今天和明天退房的（提前一天派）；更远的不勾，需要时自己勾
  const [sel, setSel] = useState<Set<number>>(new Set(sorted.filter((o) => (o.planned_date ?? '') <= tomorrow).map((o) => o.id)))
  const [who, setWho] = useState(cleaners.length === 1 ? cleaners[0].id : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const toggle = (id: number) => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const go = async () => {
    setBusy(true); setErr('')
    const ids = [...sel]
    const { data, error } = await supabase.from('work_orders').update({ assigned_to: who, status: '已派单' }).in('id', ids).eq('status', '待派单').select('id')
    if (error || !data?.length) { setBusy(false); setErr(error?.message ?? '没有权限，或这些单已经被派过了。'); return }
    const [, e] = await callApi('worker-act', { action: 'notify-cleaning', orderIds: data.map((d) => d.id) })
    setBusy(false)
    onDone(e ? `已派发 ${data.length} 张清洁单，但清洁群通知没发出去：${e}` : `已派发 ${data.length} 张清洁单，并通知了清洁群。`)
  }
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" style={{ width: 560 }} onClick={(e) => e.stopPropagation()}>
        <h2>一键派发清洁单</h2>
        <label>派给
          <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">选择清洁公司</option>{cleaners.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        </label>
        <div className="btn-row" style={{ margin: '4px 0' }}>
          <button className="task-btn" onClick={() => setSel(new Set(sorted.map((o) => o.id)))}>全选</button>
          <button className="task-btn" onClick={() => setSel(new Set())}>全不选</button>
          <span className="muted small">已选 {sel.size} / {sorted.length} 张</span>
        </div>
        <div style={{ maxHeight: 320, overflowY: 'auto' }}>
          {sorted.map((o) => (
            <label key={o.id} className="check" style={{ padding: '6px 0', borderBottom: '1px solid #eef1f4' }}>
              <input type="checkbox" checked={sel.has(o.id)} onChange={() => toggle(o.id)} />
              <span><b>{o.property?.name}</b> · 退房 {(o.planned_date ?? '').slice(5) || '—'}{o.urgent && <span className="chip amber">紧急</span>}</span>
            </label>
          ))}
        </div>
        <p className="muted small">派发后，清洁公司在手机端能看到这些单，清洁群会收到一条汇总，当天有入住的排最前面。默认勾选今天和明天退房的。</p>
        {err && <div className="err">{err}</div>}
        <div className="btn-row">
          <button className="primary small-btn" disabled={busy || !who || !sel.size} onClick={go}>{busy ? '派发中…' : `派发 ${sel.size} 张并通知`}</button>
          <button className="ghost" onClick={onClose}>取消</button>
        </div>
      </div>
    </div>
  )
}

// 清洁单对应订单的备注：默认只显示前 60 个字，点“展开”看全文
function ResvNoteBox({ n }: { n: ResvNotes }) {
  const [open, setOpen] = useState(false)
  const items = [['助理备注', n.h]].filter(([, v]) => v) as [string, string][]
  if (!items.length) return null
  const long = items.some(([, v]) => v.length > 60)
  return (
    <div className="small" style={{ marginTop: 4, padding: '4px 8px', background: '#fff8e6', borderRadius: 6, maxWidth: 360 }}>
      {items.map(([k, v]) => <div key={k} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}><b>{k}：</b>{open || v.length <= 60 ? v : `${v.slice(0, 60)}…`}</div>)}
      {long && <button className="task-btn" onClick={() => setOpen(!open)}>{open ? '收起' : '展开'}</button>}
    </div>
  )
}
