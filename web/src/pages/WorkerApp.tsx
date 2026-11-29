import { useCallback, useEffect, useState } from 'react'
import Loading from '../lib/Loading'
import { useAuth, ROLE_LABEL } from '../lib/auth'
import { callApi } from '../lib/api'
import { uploadPhotos } from '../lib/photos'
import { chipOf, cleanDesc } from '../lib/ui'
import { supabase } from '../lib/supabase'
import DateRange from '../lib/DateRange'
import * as XLSX from 'xlsx'

interface Item { id: number; urgent_label?: string | null; host_note?: string | null; done_date?: string | null; type: string; description: string | null; status: string; urgent: boolean; planned_date: string | null; property: { name: string; address?: string | null } | null }
interface Detail {
  order: { id: number; type: string; description: string | null; status: string; urgent: boolean; planned_date: string | null; damage_report: string | null; urgent_text?: string | null }
  notes?: { label: string; text: string }[]
  property: { name: string; address: string | null }
  access: { lock_location: string | null; lock_code: string | null; notes: string | null } | null
  accessHidden: boolean
}

function useWide() {
  const q = '(min-width: 900px)'
  const [w, setW] = useState(() => window.matchMedia(q).matches)
  useEffect(() => { const m = window.matchMedia(q); const f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return w
}

// 排序：当天入住（最紧）→ 次日入住 → 其他紧急 → 普通单；已完成的放最后
const rank = (o: Item) => o.status === '已完成' ? 9 : !o.urgent ? 3 : o.urgent_label === '当天入住' ? 0 : o.urgent_label === '次日入住' ? 1 : 2

export default function WorkerApp() {
  const { profile, signOut } = useAuth()
  const [items, setItems] = useState<Item[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const isClean = profile?.role === 'cleaner'
  const [pwOpen, setPwOpen] = useState(false)
  const wide = useWide()

  const load = useCallback(async () => {
    const [r, e] = await callApi<{ orders: Item[] }>('worker-orders', {})
    if (e) setErr(e); else setItems(r!.orders)
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  return (
    <div className={wide ? 'mobile wide' : 'mobile'}>
      <header><div><b>{isClean ? '清洁任务' : '维修工单'}</b><div className="small">{profile?.name} · {ROLE_LABEL[profile!.role]}</div></div><span style={{ display: 'flex', gap: 8 }}><button onClick={() => setPwOpen(true)}>修改密码</button><button onClick={signOut}>退出</button></span></header>
      {pwOpen && <PasswordModal onClose={() => setPwOpen(false)} />}
      {err && <div className="err-box">{err}</div>}
      {(() => {
        const list = (
          <>
            {!loading && items.length > 0 && <p className="muted small" style={{ margin: 0 }}>排序：当天入住的最紧急，排第一；然后是次日入住的，再是其他紧急；其余按退房日从早到晚，已完成的放最后。</p>}
            {loading && <Loading />}
            {!loading && !items.length && <p className="muted pad">这里没有任务。助理派单后会出现在这里。</p>}
            {[...items].sort((a, b) => rank(a) - rank(b) || (a.planned_date ?? '9999').localeCompare(b.planned_date ?? '9999')).map((o) => (
            <button key={o.id} className={`${o.urgent && o.status !== '已完成' ? (o.urgent_label === '当天入住' ? 'mcard urgent now' : 'mcard urgent') : 'mcard'}${wide && open === o.id ? ' on' : ''}`} onClick={() => setOpen(o.id)}>
              <div className="mcard-top">
                <span className="mcard-name"><b>{o.property?.address || o.property?.name}</b>{o.urgent && o.status !== '已完成' && <span className="chip amber">紧急{o.urgent_label ? ` · ${o.urgent_label}` : ''}</span>}</span>
                {o.status !== '已派单' && <span className={chipOf(o.status)} style={{ marginLeft: 0 }}>{o.status}</span>}
              </div>
              {o.property?.address && <div className="muted small">{o.property.name}</div>}
              <div className="mcard-desc">{o.type} · {cleanDesc(o.description)}</div>
              {o.host_note && <div className="small" style={{ background: '#fff8e6', borderRadius: 6, padding: '4px 8px', margin: '4px 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', textAlign: 'left' }}><b>助理备注：</b>{o.host_note}</div>}
              {o.planned_date && <div className="muted small">{o.type === '清洁' ? '退房日' : '计划日'}：{o.planned_date.slice(5)}</div>}
            </button>
          ))}
          </>
        )
        // 清洁公司电脑端：主页面就是任务表格（可导出），点某一行的“处理”在弹窗里看详情、上传照片、提交
        if (wide && isClean) return (
          <>
            {loading ? <Loading /> : <CleanTable items={items} onOpen={setOpen} />}
            {open !== null && (
              <div className="modal-bg" onClick={() => setOpen(null)}>
                <div className="modal" style={{ width: 760, maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
                  <OrderView key={open} id={open} isClean wide onChanged={load} onBack={() => { setOpen(null); load() }} />
                  <button className="ghost" onClick={() => { setOpen(null); load() }}>关闭</button>
                </div>
              </div>
            )}
          </>
        )
        if (wide) return (
          <div className="wgrid">
            <div className="wlist">{list}</div>
            <div className="wdetail">{open === null ? <p className="muted pad">点左边的任务，在这里查看和处理。</p> : <OrderView key={open} id={open} isClean={isClean} wide onChanged={load} onBack={() => { setOpen(null); load() }} />}</div>
          </div>
        )
        return open === null ? list : <OrderView id={open} isClean={isClean} onChanged={load} onBack={() => { setOpen(null); load() }} />
      })()}
    </div>
  )
}

function OrderView({ id, isClean, onBack, onChanged, wide }: { id: number; isClean: boolean; onBack: () => void; onChanged?: () => void; wide?: boolean }) {
  const [d, setD] = useState<Detail | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [over, setOver] = useState(false)
  const [amount, setAmount] = useState('')
  const [damage, setDamage] = useState(false)
  const [text, setText] = useState('')
  const [done, setDone] = useState('')

  const load = useCallback(async () => {
    const [r, e] = await callApi<Detail>('worker-order', { orderId: id })
    if (e) setErr(e); else setD(r)
  }, [id])
  useEffect(() => { load() }, [load])

  const act = async (action: string, extra: Record<string, unknown> = {}, needPhotos = false) => {
    setBusy(true); setErr('')
    try {
      const photos = needPhotos ? await uploadPhotos(id, files) : []
      const [, e] = await callApi('worker-act', { orderId: id, action, photos, ...extra })
      if (e) { setErr(e); setBusy(false); return }
      setFiles([]); setAmount(''); setText(''); setDamage(false)
      setDone(action === 'accept' ? '已接单，下面可以看到地址和进门方式。' : action === 'damage' ? '已上报，助理会马上收到。你可以接着清洁。' : '已提交，谢谢。')
      await load()
      onChanged?.()
    } catch (x) { setErr((x as Error).message) }
    setBusy(false)
  }

  if (!d) return <div>{!wide && <button className="back" onClick={onBack}>← 返回列表</button>}{err ? <div className="err-box">{err}</div> : <Loading />}</div>
  const st = d.order.status
  // 每次拍照或选图都是“加进去”，不会覆盖前面的：连续点“拍照”就是连拍，“从相册选”可以一次选多张
  const addFiles = (list: FileList | null) => {
    const add = Array.from(list ?? []).filter((f) => f.type.startsWith('image/'))
    if (!add.length) return
    setFiles((prev) => {
      const key = (f: File) => `${f.name}|${f.size}|${f.lastModified}`
      const seen = new Set(prev.map(key))
      return [...prev, ...add.filter((f) => !seen.has(key(f)))]
    })
  }
  const picker = (
    <div className="photo-picker">
      {wide ? (
        // 电脑端：一个框，点一下选多张，或者直接把照片拖进来
        <label className={`file${over ? ' over' : ''}`} style={{ display: 'block', cursor: 'pointer', padding: '22px 14px' }}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files) }}>
          🖼 点击选择照片（可一次选多张），或把照片拖到这里
          <input type="file" accept="image/*" multiple onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
        </label>
      ) : (
      <div className="photo-btns">
        <label className="file">📷 拍照
          <input type="file" accept="image/*" capture="environment" onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
        </label>
        <label className="file">🖼 从相册选（可多选）
          <input type="file" accept="image/*" multiple onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
        </label>
      </div>
      )}
      <p className="muted small" style={{ margin: '6px 0' }}>已选 {files.length} 张{files.length > 0 && <> · <button type="button" className="linkish" onClick={() => setFiles([])}>全部清空</button></>}</p>
      {files.length > 0 && <div className="photo-grid">{files.map((f, i) => (
        <div className="photo-cell" key={`${f.name}${f.size}${i}`}>
          <img src={URL.createObjectURL(f)} alt="" />
          <button type="button" aria-label="删除" onClick={() => setFiles((p) => p.filter((_, k) => k !== i))}>×</button>
        </div>
      ))}</div>}
    </div>
  )

  return (
    <div>
      {busy && <Loading text="正在提交，照片较多时请稍等" />}
      {!wide && <button className="back" onClick={onBack}>← 返回列表</button>}
      <section className="card">
        <h2>{d.property.name} {d.order.urgent && <span className="chip amber">紧急</span>}</h2>
        <p>{d.order.type} · {cleanDesc(d.order.description)}</p>
        {!!d.notes?.length && <div style={{ background: "#fff8e6", borderRadius: 8, padding: "8px 10px", margin: "8px 0" }}>{d.notes.map((n) => <div key={n.label} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: '2px 0' }}><b>{n.label}：</b>{n.text}</div>)}</div>}
        <span className={chipOf(st)} style={{ marginLeft: 0 }}>{st}</span>
        {d.order.urgent && st !== '已完成' && <p className="warn">{d.order.urgent_text ?? '紧急：请优先安排。'}{isClean && ' 进门发现损坏要马上上报，不要等到清洁结束。'}</p>}
        {d.property.address && <p><b>地址：</b>{d.property.address}</p>}
        {d.access && <p><b>锁盒：</b>{d.access.lock_location ?? '—'} / {d.access.lock_code ?? '—'}{!isClean && <><br /><b>备注：</b>{d.access.notes ?? '—'}</>}</p>}
        {d.accessHidden && !isClean && st === '已派单' && <p className="muted small">接单后才显示详细地址和进门方式，完成后自动隐藏。</p>}
        {d.order.damage_report && <p className="muted small">已上报损坏：{d.order.damage_report}</p>}
      </section>
      {done && <div className="ok">{done}</div>}
      {err && <div className="err-box">{err}</div>}

      {!isClean && st === '已派单' && <button className="primary big" disabled={busy} onClick={() => act('accept')}>接单</button>}
      {!isClean && st === '已接单' && (
        <section className="card">
          <h3>完成情况</h3>
          <label>实际费用（$）<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          {picker}
          <button className="primary big" disabled={busy || !amount || !files.length} onClick={() => act('complete', { amount }, true)}>{busy ? '提交中…' : '提交完成'}</button>
          <p className="muted small">提交后等助理确认费用，确认后你不能再改。</p>
        </section>
      )}
      {isClean && st === '已派单' && !damage && (
        <section className="card">
          <h3>清洁完成</h3>
          {picker}
          <button className="primary big" disabled={busy || !files.length} onClick={() => act('complete', {}, true)}>{busy ? '提交中…' : '没有问题，提交清洁照片'}</button>
          <button className="ghost big" onClick={() => { setDamage(true); setFiles([]) }}>进门就发现损坏？上报损坏</button>
        </section>
      )}
      {isClean && st === '已派单' && damage && (
        <section className="card">
          <h3>上报损坏</h3>
          <p className="muted small">先拍照、写清楚再上报，助理会马上收到。上报后你可以接着清洁。</p>
          <label>损坏情况<textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} /></label>
          {picker}
          <button className="primary big" disabled={busy || !text.trim() || !files.length} onClick={() => act('damage', { text }, true)}>{busy ? '提交中…' : '提交上报'}</button>
          <button className="ghost big" onClick={() => { setDamage(false); setFiles([]) }}>← 取消，回到任务</button>
        </section>
      )}
    </div>
  )
}

function PasswordModal({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [msg, setMsg] = useState('')
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (a.length < 8) { setMsg('密码至少 8 位。'); return }
    if (a !== b) { setMsg('两次输入的密码不一样。'); return }
    setBusy(true); setMsg('')
    const { error } = await supabase.auth.updateUser({ password: a })
    setBusy(false)
    if (error) { setMsg(`修改失败：${error.message}`); return }
    setOk(true)
  }
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" style={{ width: 'min(92vw, 420px)' }} onClick={(e) => e.stopPropagation()}>
        <h2>修改密码</h2>
        {ok ? <>
          <p>密码已修改，下次登录请用新密码。</p>
          <div className="btn-row"><button onClick={onClose}>好的</button></div>
        </> : <>
          <label>新密码（至少 8 位）<input type="password" autoFocus value={a} onChange={(e) => setA(e.target.value)} /></label>
          <label>再输入一次<input type="password" value={b} onChange={(e) => setB(e.target.value)} /></label>
          {msg && <div className="err">{msg}</div>}
          <div className="btn-row"><button disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button><button className="ghost" onClick={onClose}>取消</button></div>
        </>}
      </div>
    </div>
  )
}

// 清洁公司电脑端：按退房日期列出自己的清洁任务，一键导出 Excel（对账、做账用）
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
function CleanTable({ items, onOpen }: { items: Item[]; onOpen: (id: number) => void }) {
  const now = new Date()
  const [from, setFrom] = useState(ymd(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [to, setTo] = useState(ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0)))
  const [st, setSt] = useState('全部')
  const rows = items
    .filter((o) => o.type === '清洁' && o.status !== '已取消' && (o.planned_date ?? '') >= from && (o.planned_date ?? '') <= to && (st === '全部' || o.status === st))
    .sort((a, b) => (a.planned_date ?? '').localeCompare(b.planned_date ?? '') || (a.property?.name ?? '').localeCompare(b.property?.name ?? ''))
  const setMonth = (k: number) => { setFrom(ymd(new Date(now.getFullYear(), now.getMonth() + k, 1))); setTo(ymd(new Date(now.getFullYear(), now.getMonth() + k + 1, 0))) }
  const [exportErr, setExportErr] = useState('')
  const exportXlsx = () => {
    setExportErr('')
    try {
      const data = rows.map((o) => ({ 退房日: o.planned_date ?? '', 房源: o.property?.name ?? '', 地址: o.property?.address ?? '', 助理备注: o.host_note ?? '', 紧急: o.urgent && o.status !== '已完成' ? (o.urgent_label ?? '紧急') : '', 状态: o.status, 完成日: o.done_date ?? '' }))
      const ws = XLSX.utils.json_to_sheet(data)
      ws['!cols'] = [{ wch: 12 }, { wch: 22 }, { wch: 34 }, { wch: 36 }, { wch: 10 }, { wch: 10 }, { wch: 12 }]
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, '清洁任务')
      // 自己生成文件并触发下载（和别处的 CSV 导出同一种方式），不用库自带的 writeFile
      const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      a.download = `清洁任务_${from}至${to}.xlsx`
      document.body.appendChild(a); a.click(); a.remove()
    } catch (e) { setExportErr(`导出失败：${e instanceof Error ? e.message : String(e)}`) }
  }
  return (
    <div>
      <div className="btn-row" style={{ marginBottom: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="muted small">退房日</span>
        <DateRange from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
        <button className="ghost" onClick={() => setMonth(0)}>本月</button>
        <button className="ghost" onClick={() => setMonth(-1)}>上个月</button>
        <select value={st} onChange={(e) => setSt(e.target.value)} style={{ minHeight: 36 }}><option>全部</option><option>已派单</option><option>已完成</option></select>
        <button className="primary small-btn" disabled={!rows.length} onClick={exportXlsx}>导出 Excel（{rows.length} 条）</button>
      </div>
      {!rows.length && <p className="muted small">当前筛选下没有任务，所以导出按钮是灰的。请改一下上面的退房日范围或状态。</p>}
      {exportErr && <div className="err-box">{exportErr}</div>}
      <div className="table-wrap">
        <table style={{ minWidth: 900 }}>
          <thead><tr><th>退房日</th><th>房源</th><th>地址</th><th>助理备注</th><th>状态</th><th>完成日</th><th>操作</th></tr></thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td>{o.planned_date ?? '—'}</td>
                <td><b>{o.property?.name}</b>{o.urgent && o.status !== '已完成' && <span className="chip amber">{o.urgent_label ?? '紧急'}</span>}</td>
                <td>{o.property?.address ?? '—'}</td>
                <td style={{ whiteSpace: 'pre-wrap', minWidth: 160 }}>{o.host_note ?? '—'}</td>
                <td><span className={chipOf(o.status)}>{o.status}</span></td><td>{o.done_date ?? '—'}</td>
                <td><button className="ghost" onClick={() => onOpen(o.id)}>{o.status === '已派单' ? '处理 / 传照片' : '查看'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="muted pad">这段时间没有清洁任务。</p>}
      </div>
      <p className="muted small">地址和助理备注只在“已派单”阶段显示，做完后自动隐藏，导出的表格也一样。</p>
    </div>
  )
}
