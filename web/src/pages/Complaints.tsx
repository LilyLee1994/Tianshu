import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { EditModal } from './CompanyFunds'

interface Row { id: number; created_by: string | null; occurred_on: string | null; property_id: number | null; content: string; result: string | null; status: string; created_at: string; property: { name: string; assistant_id: string | null } | null; creator: { name: string } | null }
interface Prop { id: number; name: string; assistant_id: string | null }

// 客诉记录：助理手动登记，内容和处理结果自己写
export default function Complaints() {
  const { profile } = useAuth()
  const isAssistant = profile?.role === 'assistant'
  const del = async (id: number) => {
    const { error } = await supabase.from('complaints').delete().eq('id', id)
    setDelId(null)
    if (error) setMsg(error.message); else { setMsg('已删除。'); load() }
  }
  const canEdit = profile?.role === 'admin' || isAssistant
  const [rows, setRows] = useState<Row[]>([])
  const [props, setProps] = useState<Prop[]>([])
  const [all, setAll] = useState(!isAssistant)
  const [tab, setTab] = useState<'处理中' | '已解决'>('处理中')
  const [edit, setEdit] = useState<{ id?: number; status: string; occurred_on: string; property_id: string; content: string; result: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [delId, setDelId] = useState<number | null>(null)
  const [fundFor, setFundFor] = useState<Row | null>(null)
  const [msg, setMsg] = useState('')
  const [sp, setSp] = useSearchParams()
  const pid = sp.get('property')
  useEffect(() => { if (pid && canEdit) { setEdit({ status: '处理中', occurred_on: new Date().toLocaleDateString('sv'), property_id: pid, content: '', result: '' }); setAll(true); setSp({}, { replace: true }) } }, [pid]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('complaints').select('id, created_by, occurred_on, property_id, content, result, status, created_at, property:properties(name, assistant_id), creator:profiles!created_by(name)').order('occurred_on', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(500),
      supabase.from('properties').select('id, name, assistant_id').order('name'),
    ])
    if (a.error) setMsg(`读取出错：${a.error.message}（是否已运行 094 迁移？）`)
    setRows((a.data ?? []) as never); setProps((b.data ?? []) as never)
  }, [])
  useEffect(() => { load() }, [load])

  const shown = rows.filter((r) => r.status === tab && (all || r.property?.assistant_id === profile?.id || r.creator === null))
  const mineProps = props.filter((p) => all || p.assistant_id === profile?.id)

  const save = async () => {
    if (!edit) return
    if (!edit.occurred_on) { setMsg('请填客诉时间。'); return }
    if (!edit.property_id) { setMsg('请选择房源。'); return }
    if (!edit.content.trim()) { setMsg('请写客诉内容。'); return }
    setBusy(true)
    const body = { status: edit.status, occurred_on: edit.occurred_on, property_id: Number(edit.property_id), content: edit.content.trim(), result: edit.result.trim() || null, updated_at: new Date().toISOString() }
    const { error } = edit.id ? await supabase.from('complaints').update(body).eq('id', edit.id) : await supabase.from('complaints').insert({ ...body, created_by: profile?.id })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setEdit(null); setMsg('已保存。'); load()
  }
  const setStatus = async (r: Row, status: string) => {
    const { error } = await supabase.from('complaints').update({ status, updated_at: new Date().toISOString() }).eq('id', r.id)
    if (error) setMsg(error.message); else load()
  }

  return (
    <div>
      <div className="title-row"><span className="btn-row" style={{ margin: 0, alignItems: 'center' }}>
          <h1 style={{ margin: '0 16px 0 0' }}>客诉</h1>
          <button className={tab === '处理中' ? 'pill on' : 'pill'} onClick={() => setTab('处理中')}>处理中</button>
          <button className={tab === '已解决' ? 'pill on' : 'pill'} onClick={() => setTab('已解决')}>已解决</button>
        </span>
        <span className="btn-row" style={{ margin: 0 }}>
          {isAssistant && <button className={all ? 'pill on' : 'pill'} onClick={() => setAll(!all)}>{all ? '看全部' : '只看我的'}</button>}
          {canEdit && <button className="primary" onClick={() => setEdit({ status: '处理中', occurred_on: new Date().toLocaleDateString('sv'), property_id: '', content: '', result: '' })}>记一条客诉</button>}
        </span>
      </div>
      {msg && <p className="muted">{msg}</p>}
      {edit && (
        <div className="card" style={{ marginBottom: 16 }}>
          <label>客诉时间<input type="date" value={edit.occurred_on} onChange={(e) => setEdit({ ...edit, occurred_on: e.target.value })} /></label>
          <label>房源<select value={edit.property_id} onChange={(e) => setEdit({ ...edit, property_id: e.target.value })}>
            <option value="">请选择</option>{mineProps.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          <label>客诉内容<textarea rows={3} value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} /></label>
          <label>处理状态<select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}><option value="处理中">处理中</option><option value="已解决">已解决</option></select></label>
          <label>处理结果<textarea rows={3} value={edit.result} onChange={(e) => setEdit({ ...edit, result: e.target.value })} /></label>
          <div className="btn-row"><button className="primary" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button><button className="ghost" onClick={() => setEdit(null)}>取消</button></div>
        </div>
      )}
      <div className="table-wrap">
        <table className="tight" style={{ width: '100%', minWidth: 0 }}>
          <thead><tr><th>房源</th><th>客诉内容</th><th>处理结果</th><th>登记人</th><th>客诉时间</th><th>操作</th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.id}>
              <td><b>{r.property?.name ?? '—'}</b></td>
              <td className="small" style={{ whiteSpace: 'pre-line' }}>{r.content}</td>
              <td className="small" style={{ whiteSpace: 'pre-line' }}>{r.result ?? <span className="muted">还没写</span>}</td>
              <td className="small">{r.creator?.name ?? '—'}</td>
              <td className="muted small">{r.occurred_on ?? r.created_at.slice(0, 10)}</td>
              <td>{canEdit && <span className="btn-row" style={{ margin: 0 }}>
                <button className="ghost small-btn" onClick={() => setFundFor(r)}>记款项</button>
                <button className="ghost small-btn" onClick={() => setEdit({ id: r.id, status: r.status, occurred_on: r.occurred_on ?? r.created_at.slice(0, 10), property_id: String(r.property_id ?? ''), content: r.content, result: r.result ?? '' })}>编辑</button>
                <button className="ghost small-btn" onClick={() => setStatus(r, tab === '处理中' ? '已解决' : '处理中')}>{tab === '处理中' ? '已解决' : '重新打开'}</button>
                {(profile?.role === 'admin' || r.created_by === profile?.id) && (delId === r.id
                  ? <><button className="primary small-btn" style={{ background: '#b3261e', borderColor: '#b3261e' }} onClick={() => del(r.id)}>确认删除</button><button className="ghost small-btn" onClick={() => setDelId(null)}>取消</button></>
                  : <button className="ghost small-btn" style={{ color: '#b3261e', borderColor: '#e8b9b5' }} onClick={() => setDelId(r.id)}>删除</button>)}
              </span>}</td>
            </tr>))}
            {shown.length === 0 && <tr><td colSpan={6} className="muted">{tab === '处理中' ? '没有处理中的客诉。' : '还没有已解决的客诉。'}</td></tr>}
          </tbody>
        </table>
      </div>
      {fundFor && <EditModal row={null} defaultProperty={fundFor.property_id ?? undefined} props={props.map((p) => ({ id: p.id, name: p.name, assistant_id: p.assistant_id }))} isAdmin={profile?.role === 'admin'} complaint={{ id: fundFor.id, content: fundFor.content, result: fundFor.result }} onClose={() => setFundFor(null)} onSaved={() => { setFundFor(null); setMsg('已记款项，并写进了这条客诉的处理结果，状态改为已解决。'); load() }} />}
    </div>
  )
}
