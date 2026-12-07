import { useAuth } from '../lib/auth'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { callApi } from '../lib/api'

type Inv = { label: string; path: string; ok: boolean; error?: string; total?: number; fields?: { key: string; filled: number; sample: string }[]; links?: { where: string; n: number }[] }

type Row = Record<string, unknown>
const cell = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v))

function Block({ title, count, rows, cols }: { title: string; count: number | null; rows: Row[]; cols: [string, string][] }) {
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>{title}（共 {count ?? '…'} 条，下面是最新 8 条）</h3>
      <div className="table-wrap" style={{ border: 0 }}>
        <table style={{ minWidth: 700 }}>
          <thead><tr>{cols.map(([, l]) => <th key={l}>{l}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{cols.map(([k]) => <td key={k}>{cell(r[k])}</td>)}</tr>)}</tbody>
        </table>
        {!rows.length && <p className="muted pad">还没有数据。</p>}
      </div>
    </section>
  )
}


// ===== Hostaway 房源配对：列出 Hostaway 里没关联到档案的房源，手动选档案配上 =====
type HL = { id: number; internal: string; name: string; external: string; address?: string; dup?: { id: number; name: string; hostaway_id: number } | null }
type UP = { id: number; name: string; legacy: boolean }
const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ').trim()
const score = (a: string, b: string) => {
  const A = new Set(norm(a).split(' ').filter(Boolean)), B = new Set(norm(b).split(' ').filter(Boolean))
  if (!A.size || !B.size) return 0
  let n = 0; A.forEach((w) => { if (B.has(w)) n++ })
  return n / Math.max(A.size, B.size)
}
function LinkPanel() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [data, setData] = useState<{ hostaway: HL[]; unlinked: UP[]; total: number } | null>(null)
  const [pick, setPick] = useState<Record<number, string>>({})
  const [saving, setSaving] = useState<number | null>(null)
  const [msg, setMsg] = useState('')
  const load = async () => {
    setBusy(true); setErr(''); setMsg('')
    const [r, e] = await callApi<{ hostaway: HL[]; unlinked: UP[]; total: number }>('hostaway-inventory', { action: 'list' })
    setBusy(false)
    if (e || !r) { setErr(e ?? '读取失败'); return }
    setData(r)
    const init: Record<number, string> = {}
    for (const h of r.hostaway) {
      const best = r.unlinked.map((u) => ({ u, sc: Math.max(score(u.name, h.internal), score(u.name, h.name), score(u.name, h.external)) })).sort((a, b) => b.sc - a.sc)[0]
      if (best && best.sc >= 0.5) init[h.id] = String(best.u.id)
    }
    setPick(init)
  }
  const link = async (h: HL) => {
    const pid = pick[h.id]; if (!pid) return
    setSaving(h.id); setErr('')
    const [r, e] = await callApi<{ ok: boolean; warn?: string | null }>('hostaway-inventory', { action: 'link', property_id: Number(pid), hostaway_id: h.id })
    setSaving(null)
    if (e) { setErr(e); return }
    setMsg(`已配对：${h.internal || h.name}${r?.warn ? `（提示：${r.warn}）` : ''}`)
    setData((d) => d && { ...d, hostaway: d.hostaway.filter((x) => x.id !== h.id), unlinked: d.unlinked.filter((u) => String(u.id) !== pid) })
  }
  const create = async (h: HL) => {
    setSaving(h.id); setErr('')
    const [r, e] = await callApi<{ ok: boolean; warn?: string | null }>('hostaway-inventory', { action: 'create', hostaway_id: h.id, name: (h.internal || h.name).trim(), address: h.address ?? '' })
    setSaving(null)
    if (e) { setErr(e); return }
    setMsg(`已新建档案：${h.internal || h.name}（记得到“房源档案”里分配助理、补全资料）${r?.warn ? `（提示：${r.warn}）` : ''}`)
    setData((d) => d && { ...d, hostaway: d.hostaway.filter((x) => x.id !== h.id) })
  }
  const act = async (h: HL, action: 'addlisting' | 'ignore', okMsg: string) => {
    setSaving(h.id); setErr('')
    const [r, e] = await callApi<{ ok: boolean; warn?: string | null }>('hostaway-inventory', { action, hostaway_id: h.id, property_id: h.dup?.id })
    setSaving(null)
    if (e) { setErr(e); return }
    setMsg(`${okMsg}：${h.internal || h.name}${r?.warn ? `（提示：${r.warn}）` : ''}`)
    setData((d) => d && { ...d, hostaway: d.hostaway.filter((x) => x.id !== h.id) })
  }
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Hostaway 房源配对</h3>
      <p className="muted small">同步是按房源名字自动配对的，名字对不上的会留在这里。选好对应的房源档案、点“配对”，这套房的订单和评价就会归到它名下；如果系统里根本没有这套房，点“新建档案”，会按 Hostaway 里的名字新建一条。已经系统推荐了名字最像的，请核对后再点。</p>
      <button className="primary small-btn" onClick={load} disabled={busy}>{busy ? '读取中，约十几秒…' : data ? '重新读取' : '读取对不上的房源'}</button>
      {err && <p className="error">{err}</p>}
      {msg && <p className="small" style={{ color: '#0a7a56', whiteSpace: 'pre-line' }}>{msg}</p>}
      {data && (
        <>
          <p className="muted small">Hostaway 一共 {data.total} 套房源；没关联档案的有 {data.hostaway.length} 套；档案里还没关联 Hostaway 的有 {data.unlinked.length} 套。</p>
          {data.hostaway.length > 0 && (
            <div className="table-wrap" style={{ border: 0 }}>
              <table style={{ minWidth: 760, width: '100%' }}>
                <thead><tr><th>Hostaway 房源（内部名）</th><th>Hostaway ID</th><th>对应的房源档案</th><th>操作</th></tr></thead>
                <tbody>{data.hostaway.map((h) => (
                  <tr key={h.id}>
                    <td>{h.internal || h.name}{h.internal && h.name && h.name !== h.internal && <div className="muted small">{h.name}</div>}{h.dup && <div className="small" style={{ color: '#9a5a00' }}>档案里已有同名房源「{h.dup.name}」，它关联的是另一个 Hostaway ID：{h.dup.hostaway_id}（这里的 {h.id} 可能是 Hostaway 里重复建的房源）</div>}</td>
                    <td>{h.id}</td>
                    <td>{h.dup ? <span className="muted small">已有同名档案</span> : <select value={pick[h.id] ?? ''} onChange={(e) => setPick({ ...pick, [h.id]: e.target.value })}>
                      <option value="">选择档案…</option>
                      {data.unlinked.map((u) => <option key={u.id} value={u.id}>{u.name}{u.legacy ? '（旧房源）' : ''}</option>)}
                    </select>}</td>
                    <td>
                      {h.dup ? <button disabled={saving === h.id} title="同一套房在 Hostaway 里的另一个 listing：订单、评价归到这套房名下" onClick={() => act(h, 'addlisting', '已并入')}>并入「{h.dup.name}」</button>
                        : <><button disabled={!pick[h.id] || saving === h.id} onClick={() => link(h)}>{saving === h.id ? '处理中…' : '配对'}</button><button className="ghost" disabled={saving === h.id} title="系统里没有这套房：按 Hostaway 的名字新建一条房源档案" onClick={() => create(h)}>新建档案</button></>}
                      <button className="ghost" disabled={saving === h.id} title="重复或已下架的 listing：以后不再提示" onClick={() => act(h, 'ignore', '已忽略')}>忽略</button>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {data.hostaway.length === 0 && <p className="muted small">Hostaway 里的房源都已经关联了档案。</p>}
        </>
      )}
    </section>
  )
}

// ===== 合并重复房源：同一套房在系统里建了多条档案时，把它们合成一条 =====
export function MergePanel({ mineOnly = false }: { mineOnly?: boolean }) {
  const { profile } = useAuth()
  const [props, setProps] = useState<{ id: number; name: string; hostaway_id: number | null; assistant_id: string | null; assistant: { name: string } | { name: string }[] | null }[]>([])
  const [sureKey, setSureKey] = useState('')
  const [target, setTarget] = useState('')
  const [source, setSource] = useState('')
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  useEffect(() => {
    let q = supabase.from('properties').select('id, name, hostaway_id, assistant_id, assistant:profiles!assistant_id(name)').order('name').limit(2000)
    if (mineOnly && profile?.id) q = q.eq('assistant_id', profile.id)   // 助理只能合并分配给自己的房源
    q.then(({ data }) => setProps((data ?? []) as never))
  }, [msg, mineOnly, profile?.id])
  const nm = (id: string) => props.find((p) => String(p.id) === id)?.name ?? ''
  const run = async (tid: string, sid: string) => {
    setBusy(true); setErr(''); setMsg('')
    const { data, error } = await supabase.rpc('merge_properties', { p_target: Number(tid), p_source: Number(sid) })
    setBusy(false); setSure(false); setSureKey('')
    if (error) { setErr(/schema cache|does not exist/i.test(error.message) ? `函数还没生效：${error.message}（跑过迁移 079 后在 SQL Editor 再执行 notify pgrst, 'reload schema'; 刷新接口缓存）` : error.message); return }
    const NAMES: Record<string, string> = { reviews: '评价', reservations: '订单', owner_statements: '房东结算', property_details: '房源基本情况', property_contracts: '合同信息', calendar_snapshots: '日历数据', work_orders: '工单', claims: '索赔', ledger: '款项记录', cleaning_fees: '清洁费', property_account_info: '账号信息', onboarding_steps: '上线步骤', handover_notes: '交接备注', todo_snoozes: '暂不提醒记录', property_listings: '其他 listing' }
    const entries = Object.entries((data ?? {}) as Record<string, { moved: number; skipped: number }>).map(([t, v]) => ({ name: NAMES[t.replace('public.', '')] ?? t.replace('public.', ''), ...v }))
    const moved = entries.filter((e) => e.moved > 0).map((e) => `${e.name} ${e.moved} 条`)
    const dropped = entries.filter((e) => e.skipped > 0).map((e) => `${e.name} ${e.skipped} 条`)
    setMsg([
      `已把「${nm(sid)}」合并到「${nm(tid)}」，「${nm(sid)}」这条档案已删除。`,
      moved.length ? `已转到「${nm(tid)}」名下：${moved.join('、')}。` : `没有需要转移的数据。`,
      dropped.length ? `没有转移（「${nm(tid)}」自己已经有了，以它的为准，被并入的那份已丢弃）：${dropped.join('、')}。` : '',
    ].filter(Boolean).join('\n'))
    setTarget(''); setSource('')
  }
  const go = () => run(target, source)
  // 名字类似的房源：去掉 New / 最新 / Old / Long / 备用 这类后缀后，名字一样的归为一组，保留已分配助理、名字没有后缀、名字短的那条
  const SUF = /\b(new|old|long|backup|back up)\b|最新|新版|新|备用/gi
  const keyOf = (n: string) => n.toLowerCase().replace(SUF, ' ').replace(/[\s\-_()（）]+/g, ' ').trim()
  const hasSuf = (n: string) => { SUF.lastIndex = 0; return SUF.test(n) }
  const whoName = (p: { assistant: { name: string } | { name: string }[] | null }) => (Array.isArray(p.assistant) ? p.assistant[0]?.name : p.assistant?.name) ?? ''
  const sugg = (() => {
    const g = new Map<string, typeof props>()
    for (const p of props) { const k = keyOf(p.name); if (k) g.set(k, [...(g.get(k) ?? []), p]) }
    const out: { keep: (typeof props)[number]; src: (typeof props)[number] }[] = []
    for (const list of g.values()) {
      if (list.length < 2) continue
      const sorted = [...list].sort((a, b) => Number(!!b.assistant_id) - Number(!!a.assistant_id) || Number(hasSuf(a.name)) - Number(hasSuf(b.name)) || a.name.length - b.name.length)
      for (const src of sorted.slice(1)) out.push({ keep: sorted[0], src })
    }
    // 按负责人的名字排序（未分配的排最后），同一个人的再按房源名字排
    const who = (p: (typeof props)[number]) => whoName(p) || '\uffff'
    return out.sort((a, b) => who(a.keep).localeCompare(who(b.keep)) || a.keep.name.localeCompare(b.keep.name) || a.src.name.localeCompare(b.src.name))
  })()
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>合并重复房源</h3>
      <p className="muted small">同一套房在系统里有多条档案时用（比如 Castle Hill 01 / Castle Hill 01 New / Castle Hill 01 最新）。选好“保留哪条”和“并入哪条”：并入那条的订单、评价、清洁单、款项、索赔、结算等全部转到保留的这条，它的 Hostaway listing 变成保留那条的“其他 listing”，然后并入那条档案被删除。<b>不能撤销</b>，合并前请先确认两条是同一套房。</p>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label>保留这条<select value={target} onChange={(e) => { setTarget(e.target.value); setSure(false) }}><option value="">选择房源…</option>{props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>并入这条（会被删除）<select value={source} onChange={(e) => { setSource(e.target.value); setSure(false) }}><option value="">选择房源…</option>{props.filter((p) => String(p.id) !== target).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        {!sure
          ? <button className="primary small-btn" disabled={!target || !source} onClick={() => setSure(true)}>合并</button>
          : <><button className="primary small-btn" style={{ background: '#b3261e', borderColor: '#b3261e' }} disabled={busy} onClick={go}>{busy ? '合并中…' : `确认：把「${nm(source)}」并入「${nm(target)}」`}</button><button className="ghost" onClick={() => setSure(false)}>取消</button></>}
      </div>
      {sugg.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <b>名字类似的房源（{sugg.length}）</b><span className="muted small">　点「合并」就把右边并入左边；不是同一套房的不要点</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {sugg.map(({ keep, src }) => {
              const k = `${keep.id}-${src.id}`
              return (
                <div key={k} className="btn-row" style={{ margin: 0, alignItems: 'center', gap: 10 }}>
                  <span>保留 <b>{keep.name}</b> <span className="muted small">{whoName(keep) || '未分配'}</span></span>
                  <span className="muted">←</span>
                  <span>并入 <b>{src.name}</b> <span className="muted small">{whoName(src) || '未分配'}</span></span>
                  {sureKey === k
                    ? <><button className="primary small-btn" style={{ background: '#b3261e', borderColor: '#b3261e' }} disabled={busy} onClick={() => run(String(keep.id), String(src.id))}>{busy ? '合并中…' : '确认合并（不能撤销）'}</button><button className="ghost" onClick={() => setSureKey('')}>取消</button></>
                    : <button className="primary small-btn" disabled={busy} onClick={() => setSureKey(k)}>合并</button>}
                </div>
              )
            })}
          </div>
        </div>
      )}
      {err && <p className="error">{err}</p>}
      {msg && <p className="small" style={{ color: '#0a7a56' }}>{msg}</p>}
    </section>
  )
}

export default function DataCheck() {
  const [res, setRes] = useState<{ n: number | null; rows: Row[] }>({ n: null, rows: [] })
  const [rev, setRev] = useState<{ n: number | null; rows: Row[] }>({ n: null, rows: [] })
  const [cal, setCal] = useState<{ n: number | null; rows: Row[] }>({ n: null, rows: [] })
  const [inv, setInv] = useState<Inv[] | null>(null)
  const [invBusy, setInvBusy] = useState(false)
  const [invErr, setInvErr] = useState('')
  const runInv = async () => {
    setInvBusy(true); setInvErr('')
    const [r, e] = await callApi<{ resources: Inv[] }>('hostaway-inventory', {})
    setInvBusy(false)
    if (e) setInvErr(e); else setInv(r?.resources ?? [])
  }
  const downloadInv = () => {
    const lines = (inv ?? []).flatMap((x) => [
      `## ${x.label}  (${x.path})  ${x.ok ? `抽样 ${x.total} 条，${x.fields?.length} 个字段` : `读取失败：${x.error}`}`,
      ...(x.links ? [`平台链接：${x.links.length ? x.links.map((l) => `${l.where} ${l.n}条`).join('；') : '没有找到 Airbnb/Booking 链接'}`] : []),
      ...(x.fields ?? []).map((f) => `${f.key}\t${f.filled}/${x.total}\t${f.sample}`),
      '',
    ])
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = 'hostaway-字段盘点.txt'; a.click(); URL.revokeObjectURL(url)
  }
  const [calErr, setCalErr] = useState('')
  const [raw, setRaw] = useState<{ review: string; reservation: string }>({ review: '', reservation: '' })

  useEffect(() => {
    // 原始数据样本（去掉客人姓名、联系方式等个人信息和评价正文）
    const strip = (o: Record<string, unknown> | null) => {
      if (!o) return ''
      const bad = /name|email|phone|text|comment|content|message|address|note|password|code/i
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(o)) out[k] = bad.test(k) ? '(已隐藏)' : v
      return JSON.stringify(out, null, 1)
    }
    supabase.from('reviews').select('raw').order('reviewed_at', { ascending: false }).limit(1).then(({ data }) => setRaw((x) => ({ ...x, review: strip((data?.[0]?.raw ?? null) as never) })))
    supabase.from('reservations').select('raw').order('arrival_date', { ascending: false }).limit(1).then(({ data }) => setRaw((x) => ({ ...x, reservation: strip((data?.[0]?.raw ?? null) as never) })))
    supabase.from('reservations').select('id, channel_name, status, guest_name, arrival_date, departure_date, nights, total_price, cleaning_fee, currency, property:properties(name)', { count: 'exact' }).order('arrival_date', { ascending: false }).limit(8)
      .then(({ data, count }) => setRes({ n: count, rows: (data ?? []).map((r: any) => ({ ...r, property: r.property?.name })) }))
    supabase.from('reviews').select('id, channel_name, rating, reviewed_at, property:properties(name)', { count: 'exact' }).order('reviewed_at', { ascending: false }).limit(8)
      .then(({ data, count }) => setRev({ n: count, rows: (data ?? []).map((r: any) => ({ ...r, property: r.property?.name })) }))
    // 日历表很大：先取最新快照日，再只看那一天，避免全表排序超时
    ;(async () => {
      const { data: last, error: e1 } = await supabase.from('calendar_snapshots').select('snapshot_date').order('snapshot_date', { ascending: false }).limit(1)
      if (e1) { setCalErr(e1.message); return }
      const snap = last?.[0]?.snapshot_date
      if (!snap) { setCal({ n: 0, rows: [] }); return }
      const { data, count, error } = await supabase.from('calendar_snapshots')
        .select('date, snapshot_date, price, status, is_available, min_stay, property:properties(name)', { count: 'estimated' })
        .eq('snapshot_date', snap).order('property_id').order('date').limit(8)
      if (error) setCalErr(error.message)
      setCal({ n: count, rows: (data ?? []).map((r: any) => ({ ...r, property: r.property?.name })) })
    })()
  }, [])

  return (
    <div>
      <h1>同步数据检查</h1>
      <p className="muted">看一眼 Hostaway 同步下来的数据对不对：哪一列是空的，说明字段还没对上，告诉开发就行。</p>
      <LinkPanel />
      <MergePanel />
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Hostaway 字段盘点</h3>
        <p className="muted small">看你的 Hostaway 账号实际能拿到哪些内容、每个字段有多少条填了值。姓名、联系方式、密码、评价正文不会显示。</p>
        <button className="btn primary" onClick={runInv} disabled={invBusy}>{invBusy ? '盘点中，约十几秒…' : '开始盘点'}</button>
        {inv && <button className="ghost" style={{ marginLeft: 8 }} onClick={downloadInv}>下载结果（发给开发）</button>}
        {invErr && <p className="error">{invErr}</p>}
        {inv?.map((x) => (
          <details key={x.label} style={{ marginTop: 10 }}>
            <summary><b>{x.label}</b> <span className="muted small">{x.ok ? `抽样 ${x.total} 条，${x.fields?.length} 个字段` : `读取失败：${x.error}`}</span></summary>
            {x.links && <p className="small">平台链接：{x.links.length ? x.links.map((l) => `${l.where}（${l.n} 条）`).join('；') : '没有在这份数据里找到 Airbnb / Booking 链接'}</p>}
            {x.ok && <div className="table-wrap" style={{ border: 0 }}><table style={{ minWidth: 520 }}>
              <thead><tr><th>字段</th><th>有值</th><th>示例</th></tr></thead>
              <tbody>{x.fields?.map((f) => <tr key={f.key}><td>{f.key}</td><td>{f.filled}/{x.total}</td><td>{f.sample || '—'}</td></tr>)}</tbody>
            </table></div>}
          </details>
        ))}
      </section>
      <Block title="订单" count={res.n} rows={res.rows} cols={[['property', '房源'], ['channel_name', '渠道'], ['status', '状态'], ['guest_name', '客人'], ['arrival_date', '入住'], ['departure_date', '退房'], ['nights', '晚数'], ['total_price', '总价'], ['cleaning_fee', '清洁费']]} />
      <Block title="评价" count={rev.n} rows={rev.rows} cols={[['property', '房源'], ['channel_name', '渠道'], ['rating', '评分'], ['reviewed_at', '时间']]} />
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>原始数据样本（排查字段用，已隐藏姓名、联系方式、正文）</h3>
        <p className="muted small">如果上面某一列是空的，把这里对应的内容复制发给开发。</p>
        <b>评价</b><pre className="raw">{raw.review || '…'}</pre>
        <b>订单</b><pre className="raw">{raw.reservation || '…'}</pre>
      </section>
      {calErr && <p className="error">日历价格读取出错：{calErr}</p>}
      <Block title="日历价格快照" count={cal.n} rows={cal.rows} cols={[['property', '房源'], ['date', '日期'], ['price', '价格'], ['status', '状态'], ['is_available', '可订'], ['min_stay', '最少晚数'], ['snapshot_date', '快照日']]} />
    </div>
  )
}
