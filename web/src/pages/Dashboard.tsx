import { useEffect, useState , useLayoutEffect, useRef } from 'react'
import { cleanDesc } from '../lib/ui'
import Loading from '../lib/Loading'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { supabase as _s } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import DutyCard from './DutyCard'
import { startSync, useSync } from '../lib/syncStore'
import { statusOf } from './Properties'
const daysTo = (d: string | null) => (d ? Math.round((new Date(d).getTime() - Date.now()) / 86400000) : null)
import { badOne } from './Reviews'
import { openMonth, OPEN_DAY } from './Shifts'
import { coveredAssistantIds } from '../lib/cover'
import { useTasks, TaskNote, AddTask, taskLevel } from './TaskList'

type Lv = 'red' | 'orange' | 'yellow' | 'blue'
interface Todo { tag: string; text: string; to: string; cls: string; lv: Lv; key?: string; ack?: { rid: number; kind: string }; claim?: number; mergeTo?: { id: number; name: string } }
const LV: { k: Lv; label: string; hint: string }[] = [
  { k: 'red', label: '紧急', hint: '差评、订单异常、待派单、合同 7 天内到期、优先级高的待办' },
  { k: 'orange', label: '尽快', hint: '索赔待提交、确认费用、通知房东、明天入住但清洁没完成、特殊折扣待平账、合同 30 天内到期、已过期的待办' },
  { k: 'yellow', label: '留意', hint: '确认完成、合同信息没填完、排班变更申请、合同 60 天内到期、优先级中的待办' },
  { k: 'blue', label: '日常', hint: '排班填写提醒、优先级低的待办' },
]

export default function Dashboard() {
  const nav = useNavigate()
  const { profile } = useAuth()
  const [run, setRun] = useState<{ started_at: string; ok: boolean | null; error: string | null; summary: Record<string, unknown> | null } | null>(null)
  const sync = useSync()
  const loadRun = () => _s.from('sync_runs').select('started_at, ok, error, summary').order('started_at', { ascending: false }).limit(1).then(({ data }) => setRun(data?.[0] ?? null))
  useEffect(() => { loadRun() }, [])
  const syncNow = () => startSync(loadRun)
  const [todos, setTodos] = useState<Todo[]>([])
  // 管理员等非助理角色：待办卡片上标出负责这套房的助理（按房源名匹配，取最长匹配）
  const [snoozeErr, setSnoozeErr] = useState('')
  const [leaving, setLeaving] = useState<Set<string>>(new Set())
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())   // 展开的“同类待办”分组
  // 卡片被移走后，剩下的卡片平滑滑到新位置（FLIP）
  const pos = useRef(new Map<string, DOMRect>())
  useLayoutEffect(() => {
    const els = document.querySelectorAll<HTMLElement>('.notes > [data-k]')
    const next = new Map<string, DOMRect>()
    els.forEach((el) => {
      const k = el.dataset.k!; const r = el.getBoundingClientRect(); next.set(k, r)
      const o = pos.current.get(k)
      if (o && (Math.abs(o.left - r.left) > 1 || Math.abs(o.top - r.top) > 1)) {
        el.style.transition = 'none'; el.style.transform = `translate(${o.left - r.left}px, ${o.top - r.top}px)`
        requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = 'transform .35s cubic-bezier(.2,.8,.2,1)'; el.style.transform = '' }))
      }
    })
    pos.current = next
  }, [todos])
  const snooze = async (t: Todo) => {
    if (!t.key) return
    const key = t.key
    const d = new Date(Date.now() + 15 * 86400_000)
    const until = d.toISOString().slice(0, 10)
    setSnoozeErr(''); setLeaving((x) => new Set(x).add(key))           // 先淡出，不等网络
    const save = supabase.from('todo_snoozes').upsert({ key, until, note: t.text.slice(0, 120) }, { onConflict: 'key' })
    const [{ error }] = await Promise.all([save, new Promise((r) => setTimeout(r, 300))])
    if (error) {
      setLeaving((x) => { const n = new Set(x); n.delete(key); return n })
      setSnoozeErr(/schema cache|does not exist/i.test(error.message) ? `表还没生效：${error.message}（跑过迁移后在 SQL Editor 再执行 notify pgrst, 'reload schema'; 刷新接口缓存）` : `保存失败：${error.message}`)
      return
    }
    // 本地直接移除，不重新加载整个首页
    setTodos((cur) => cur.filter((x) => x.key !== key))
    setLeaving((x) => { const n = new Set(x); n.delete(key); return n })
  }
  // 临时单：助理看过、确认了，点一下标记已处理，卡片淡出消失
  const confirmAlert = async (t: Todo) => {
    if (!t.ack || !t.key) return
    const key = t.key
    setSnoozeErr(''); setLeaving((x) => new Set(x).add(key))
    const save = supabase.from('order_alerts').update({ status: '已处理', handled_by: profile?.id ?? null, handled_at: new Date().toISOString() }).eq('reservation_id', t.ack.rid).eq('kind', t.ack.kind)
    const [{ error }] = await Promise.all([save, new Promise((r) => setTimeout(r, 300))])
    if (error) { setLeaving((x) => { const n = new Set(x); n.delete(key); return n }); setSnoozeErr(error.message); return }
    setTodos((cur) => cur.filter((x) => x.key !== key))
    setLeaving((x) => { const n = new Set(x); n.delete(key); return n })
  }
  // 认领没有负责助理的房源
  const claimProp = async (t: Todo) => {
    if (!t.claim || !t.key) return
    const key = t.key
    setSnoozeErr(''); setLeaving((x) => new Set(x).add(key))
    const [{ data, error }] = await Promise.all([supabase.rpc('claim_property', { p_property: t.claim }), new Promise((r) => setTimeout(r, 300))])
    if (error) { setLeaving((x) => { const n = new Set(x); n.delete(key); return n }); setSnoozeErr(/schema cache|does not exist/i.test(error.message) ? `函数还没生效：${error.message}` : error.message); return }
    if (data === false) setSnoozeErr('这套房已经有人认领了。')
    setTodos((cur) => cur.filter((x) => x.key !== key))
    setLeaving((x) => { const n = new Set(x); n.delete(key); return n })
  }
  // 认领并合并到自己已有的房源（新 listing 并入原来那套）
  const [mergeSure, setMergeSure] = useState('')
  const claimMerge = async (t: Todo) => {
    if (!t.claim || !t.key || !t.mergeTo) return
    const key = t.key
    setSnoozeErr(''); setMergeSure(''); setLeaving((x) => new Set(x).add(key))
    const c = await supabase.rpc('claim_property', { p_property: t.claim })
    const m = c.error ? null : await supabase.rpc('merge_properties', { p_target: t.mergeTo.id, p_source: t.claim })
    const error = c.error ?? m?.error
    if (error) { setLeaving((x) => { const n = new Set(x); n.delete(key); return n }); setSnoozeErr(error.message); return }
    setTodos((cur) => cur.filter((x) => x.key !== key))
    setLeaving((x) => { const n = new Set(x); n.delete(key); return n })
  }
  // “Hostaway 房源没对上”：同步记录里是同步那一刻的结果，这里再按现在的关联情况实时核对一遍
  const [unmatched, setUnmatched] = useState<string[] | null>(null)
  useEffect(() => {
    if (profile?.role !== 'admin') return
    const c = (run?.summary as { counts?: { unmatchedItems?: { id: number; name: string }[]; unmatchedListings?: string[]; unmatchedCount?: number } } | null)?.counts
    if (!c || !Number(c.unmatchedCount)) { setUnmatched([]); return }
    Promise.all([
      supabase.from('properties').select('name, hostaway_id').limit(3000),
      supabase.from('property_listings').select('hostaway_id'),
    ]).then(([p, pl]) => {
      const ids = new Set<number>([...(p.data ?? []).filter((x) => x.hostaway_id).map((x) => Number(x.hostaway_id)), ...(pl.error ? [] : (pl.data ?? [])).map((x) => Number(x.hostaway_id))])
      const names = new Set((p.data ?? []).map((x) => String(x.name).trim().toLowerCase()))
      const items = c.unmatchedItems ?? (c.unmatchedListings ?? []).map((n) => ({ id: 0, name: n }))
      const left = items.filter((x) => (x.id ? !ids.has(x.id) : !names.has(x.name.trim().toLowerCase()))).map((x) => x.name)
      const extra = Math.max(0, Number(c.unmatchedCount) - items.length)   // 记录里只存了前几十套，超出的按原数量算
      setUnmatched([...left, ...Array(extra).fill('')])
    })
  }, [run, profile?.role])
  const [owners, setOwners] = useState<{ name: string; who: string }[]>([])
  useEffect(() => {
    if (!profile || profile.role === 'assistant') return
    supabase.from('properties').select('name, assistant:profiles!assistant_id(name)').not('assistant_id', 'is', null).limit(2000).then(({ data }) => {
      const rows = (data ?? []) as unknown as { name: string; assistant: { name: string } | { name: string }[] | null }[]
      setOwners(rows.map((r) => ({ name: r.name, who: (Array.isArray(r.assistant) ? r.assistant[0]?.name : r.assistant?.name) ?? '' })).filter((r) => r.name && r.who).sort((a, b) => b.name.length - a.name.length))
    })
  }, [profile?.id, profile?.role])
  const whoOf = (text: string) => owners.find((o) => text.includes(o.name))?.who
  const { tasks, people, err: taskErr, setErr: setTaskErr, load: loadTasks } = useTasks()
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // 下面这些查询互相不依赖，一开始就一起发出去，不要等前面的查完再查
    const go = <T,>(q: PromiseLike<T>) => Promise.resolve(q)
    const sydT = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' })
    const tmrD = new Date(`${sydT}T00:00:00Z`); tmrD.setUTCDate(tmrD.getUTCDate() + 1)
    const tomorrowD = tmrD.toISOString().slice(0, 10)
    const pre = {
      sd: profile?.role === 'admin' || profile?.role === 'finance' ? go(supabase.from('ledger').select('id, amount, guest_name, occurred_date, property:properties(name)').eq('owner_effect', '特殊折扣').is('order_adjusted_at', null).order('occurred_date').limit(100)) : null,
      rc: go(supabase.from('ledger').select('id, amount, guest_name, occurred_date, property:properties(name, assistant_id)').eq('recover_status', '待追回').order('occurred_date').limit(100)),
      cw: go(supabase.from('work_orders').select('id, property_id, planned_date, status, urgent, property:properties(name, assistant_id)').eq('type', '清洁').not('status', 'in', '(已完成,已取消)')),
      rs: go(supabase.from('reservations').select('property_id').eq('arrival_date', tomorrowD).not('property_id', 'is', null)
        .not('status', 'in', '(cancelled,declined,expired,inquiry,inquiryPreapproved,inquiryDenied,inquiryTimedout,inquiryNotPossible,ownerStay)')),
      sn: go(supabase.from('todo_snoozes').select('key, until, note')),
      un: go(supabase.from('properties').select('id, name, property_contracts(base_status)').is('assistant_id', null).limit(500)),
      asg: go(supabase.from('properties').select('id, name, assistant_id, assistant:profiles!assistant_id(name)').not('assistant_id', 'is', null).limit(2000)),
      restTmr: go(supabase.from('shifts').select('user_id').eq('date', tomorrowD).eq('kind', '休息')),
      team: go(supabase.from('profiles').select('id, name, partner_id, backup_id').in('role', ['assistant', 'onboarding']).eq('active', true)),
      // 房源不可订检查：房源、停用名单、同步记录同时查；日历在数据库里按房源汇总，只回传一行一个房源
      cal: (async () => {
        const [okRun, hpRes, stRes] = await Promise.all([
          go(supabase.from('sync_runs').select('kind').like('kind', 'hostaway_daily:%').eq('ok', true).order('kind', { ascending: false }).limit(1)),
          go(supabase.from('properties').select('id, name, assistant_id').not('hostaway_id', 'is', null).limit(2000)),
          go(supabase.from('property_contracts').select('property_id').eq('base_status', '已停止')),
        ])
        // 只用“已经同步完整”的那一天的日历：同步到一半时，当天的日历只有前面一部分房源，用它会把后面的房源全误报成没数据
        let snap = (okRun.data?.[0]?.kind as string | undefined)?.replace('hostaway_daily:', '')
        if (!snap) {
          const { data: lastSnap } = await supabase.from('calendar_snapshots').select('snapshot_date').order('snapshot_date', { ascending: false }).limit(1)
          snap = lastSnap?.[0]?.snapshot_date as string | undefined
        }
        if (!snap) return null
        const end = new Date(new Date(sydT).getTime() + 29 * 86400_000).toISOString().slice(0, 10)
        const by = new Map<number, { blocked: number; days: number }>()
        const rpc = await supabase.rpc('calendar_availability', { p_snap: snap, p_from: sydT, p_to: end })
        if (!rpc.error) {
          for (const x of (rpc.data ?? []) as { property_id: number; days: number; blocked: number }[]) by.set(Number(x.property_id), { days: Number(x.days), blocked: Number(x.blocked) })
        } else {   // 还没执行迁移 091 时，退回原来的分页读取
          for (let from = 0; from < 30000; from += 1000) {
            const { data: part } = await supabase.from('calendar_snapshots').select('property_id, status, is_available')
              .eq('snapshot_date', snap).gte('date', sydT).lte('date', end).order('property_id').order('date').range(from, from + 999)
            for (const c of (part ?? []) as { property_id: number; status: string | null; is_available: boolean | null }[]) {
              const e = by.get(c.property_id) ?? { blocked: 0, days: 0 }
              e.days++
              if (!c.is_available && c.status !== 'reserved') e.blocked++
              by.set(c.property_id, e)
            }
            if ((part?.length ?? 0) < 1000) break
          }
        }
        return { snap, todaySyd: sydT, by, hp: (hpRes.data ?? []) as { id: number; name: string; assistant_id: string | null }[], stopped: new Set((stRes.data ?? []).map((x: { property_id: number }) => x.property_id)) }
      })(),
    }
    Promise.all([
      supabase.from('work_orders').select('id, status, type, description, property:properties(name, assistant_id)').not('status', 'in', '(已完成,已取消)'),
      supabase.from('properties').select('id, name, assistant_id, hostaway_id, property_contracts(*)').eq('legacy', false),
      supabase.from('reviews').select('id, channel_name, rating, reviewed_at, property:properties(name, assistant_id)').not('rating', 'is', null).gte('reviewed_at', new Date(Date.now() - 14 * 86400_000).toISOString()).order('reviewed_at', { ascending: false }).limit(500),
      supabase.from('review_actions').select('review_id, status').limit(5000),
      supabase.from('claims').select('id, content, status, platform, property:properties(name, assistant_id)').in('status', ['待提交', '联系客人中', '已提交平台', '平台处理中']).limit(100),
      (profile?.role === 'assistant' || profile?.role === 'onboarding') ? supabase.from('shift_months').select('status').eq('user_id', profile.id).eq('month', `${openMonth()}-01`).maybeSingle() : Promise.resolve({ data: null }),
      supabase.from('order_alerts').select('reservation_id, kind, detail, property:properties(name, assistant_id)').eq('status', '待处理').limit(200),
      profile?.role === 'admin' ? supabase.from('shift_requests').select('month, reason, user:profiles!shift_requests_user_id_fkey(name)').eq('status', '待审批').limit(50) : Promise.resolve({ data: [] }),
          profile?.role === 'assistant' ? coveredAssistantIds(profile.id) : Promise.resolve(new Set<string>()),
      supabase.from('work_orders').select('id, damage_report, property:properties(name, assistant_id)').not('damage_report', 'is', null).eq('damage_handled', false).neq('status', '已取消'),
      supabase.from('onboarding_steps').select('property_id, seq, name, owner, status, property:properties(name, assistant_id)').order('seq').limit(3000),
    ]).then(async ([o, p, rv, ra, cl, sm, oa, sr, cov, dm, ob]) => {
      const mine = (aid: string | null | undefined) => profile?.role !== 'assistant' || (!!aid && cov.has(aid))
      const tagOf = (aid: string | null | undefined) => (profile?.role === 'assistant' && aid && aid !== profile.id ? '（代班）' : '')
      const t: Todo[] = []
      if ((profile?.role === 'assistant' || profile?.role === 'onboarding') && (sm.data as { status?: string } | null)?.status !== '已提交') {
        const om = openMonth(), isNext = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' }).slice(0, 7) !== om
        t.push({ tag: '排班', text: isNext ? `${om} 的排班已开放（每月 ${OPEN_DAY} 号开放），请选好 4 天休息、4 天居家办公并提交` : `${om} 的排班还没提交，请选好 4 天休息、4 天居家办公并提交`, to: '/shifts', cls: 'amber', lv: 'blue' })
      }
      for (const r of (sr.data ?? []) as unknown as { month: string; reason: string | null; user: { name: string } | null }[]) t.push({ tag: '排班', text: `${r.user?.name ?? '助理'} 申请变更 ${r.month.slice(0, 7)} 的排班：${r.reason || '（没写原因）'}`, to: '/shifts', cls: 'blue', lv: 'yellow' })
      for (const a of (oa.data ?? []) as unknown as { reservation_id: number; kind: string; detail: string; property: { name: string; assistant_id: string | null } | null }[]) if (mine(a.property?.assistant_id)) t.push({ tag: a.kind === '临时单' ? '临时单' : '订单异常', text: `${tagOf(a.property?.assistant_id)}${a.property?.name} · ${a.kind}：${a.detail}`, to: `/alerts?id=${a.reservation_id}`, cls: 'purple', lv: 'red', ...(a.kind === '临时单' ? { key: `ack:${a.reservation_id}:${a.kind}`, ack: { rid: a.reservation_id, kind: a.kind } } : {}) })
      // 清洁上报损坏：没点“已处理”之前一直提醒负责这套房的助理
      let dmRows = dm.data
      if (dm.error) { const r = await supabase.from('work_orders').select('id, damage_report, property:properties(name, assistant_id)').not('damage_report', 'is', null).neq('status', '已取消'); dmRows = r.data }  // 还没运行 048 时，不过滤“已处理”
      for (const x of (dmRows ?? []) as unknown as { id: number; damage_report: string; property: { name: string; assistant_id: string | null } | null }[]) {
        if (mine(x.property?.assistant_id ?? null)) t.push({ tag: '清洁上报损坏', text: `${tagOf(x.property?.assistant_id ?? null)}${x.property?.name} · ${x.damage_report}`, to: `/orders?id=${x.id}`, cls: 'amber', lv: 'red' })
      }
      // 房源不可订检查：用每天同步下来的 Hostaway 日历，看未来 30 天。停用类房源（名字带 不做/old/long/backup/备用 等）不检查
      try {
        const c0 = await pre.cal
        if (c0) {
          const { snap, todaySyd, by, hp, stopped } = c0
          const stale = Math.round((new Date(todaySyd).getTime() - new Date(snap).getTime()) / 86400_000)
          if (profile?.role === 'admin' && stale >= 2) t.push({ tag: '日历同步', text: `Hostaway 日历已经 ${stale} 天没更新了，可订检查暂时不准。`, to: '/data', cls: 'red', lv: 'red' })
          const stop = /不做|old|long|back ?up|备用|暂时关闭|对账/i
          for (const h of hp) {
            if (stop.test(h.name) || stopped.has(h.id) || !mine(h.assistant_id)) continue
            const e = by.get(h.id)
            if (!e || e.days < 20) { t.push({ tag: '房源不可订', text: `${tagOf(h.assistant_id)}${h.name} · Hostaway 里没有未来 30 天的日历数据，房源可能已下架或没同步上`, to: `/properties?id=${h.id}`, cls: 'amber', lv: 'yellow', key: `unavail:${h.id}:nodata` }); continue }
            if (e.blocked >= 25) t.push({ tag: '房源不可订', text: `${tagOf(h.assistant_id)}${h.name} · 未来 30 天有 ${e.blocked} 天被关闭，不可订（不是已订出）`, to: `/properties?id=${h.id}`, cls: 'amber', lv: 'red', key: `unavail:${h.id}:closed` })
          }
        }
      } catch { /* 检查失败不影响其他待办 */ }
      // 新房源上线流程：
      // 1) 管理员：每套还没走完的房源一张便签，写明进度和下一步
      // 2) 每一步指定了对接人的，对接人自己的待办里有一张（状态跟着这一步走，完成后自动消失）
      type ObRow = { property_id: number; name: string; owner: string | null; status: string; property: { name: string; assistant_id: string | null } | null }
      const obRows = (ob.data ?? []) as unknown as ObRow[]
      const obBy = new Map<number, { name: string; aid: string | null; st: { name: string; status: string }[] }>()
      for (const x of obRows) {
        const e = obBy.get(x.property_id) ?? { name: x.property?.name ?? '', aid: x.property?.assistant_id ?? null, st: [] }
        e.st.push({ name: x.name, status: x.status }); obBy.set(x.property_id, e)
      }
      if (profile?.role === 'admin') {
        for (const [pid, e] of obBy.entries()) {
          const left = e.st.filter((s) => s.status !== '已完成')
          if (left.length) t.push({ tag: '上线流程', text: `${e.name} 上线进度 ${e.st.length - left.length}/${e.st.length}，下一步：${left[0].name}`, to: `/onboarding?property=${pid}`, cls: 'blue', lv: 'yellow' })
        }
      }
      const myName = (profile?.name ?? '').trim().toLowerCase()
      const stepNotes: { pid: number; isLaunch: boolean; todo: Todo }[] = []
      const launchMine = new Set<number>()   // 我是「上线」这一步的对接人的房源
      if (myName) {
        for (const x of obRows) {
          if (x.status === '已完成') continue
          const who = (x.owner ?? '').split(/[、,，/；;]+/).map((n) => n.trim().toLowerCase())
          if (!who.includes(myName)) continue
          if (x.name === '上线') launchMine.add(x.property_id)
          const hint = /guidebook/i.test(x.name) ? '，请填 Guidebook 链接' : /stra/i.test(x.name) ? '，请填 STRA 编号' : /房源档案|个体表/.test(x.name) ? '，请完善房源档案' : ''
          stepNotes.push({ pid: x.property_id, isLaunch: x.name === '上线', todo: { tag: `上线 · ${x.status}`, text: `${x.property?.name} · ${x.name}${hint}`, to: `/onboarding?property=${x.property_id}`, cls: 'blue', lv: x.status === '进行中' ? 'yellow' : 'orange' } })
        }
      }
      let pending = 0, doing = 0
      for (const x of (o.data ?? []) as unknown as { id: number; status: string; type: string; description: string; property: { name: string; assistant_id: string | null } }[]) {
        if (!mine(x.property?.assistant_id)) continue
        const label = `${x.property?.name} · ${x.type} · ${cleanDesc(x.description)}`
        if (x.status === '待派单') { pending++; t.push({ tag: '待派单', text: label, to: `${x.type === '维修' ? '/repairs' : '/orders'}?id=${x.id}`, cls: 'amber', lv: 'red' }) }
        else if (x.status === '待确认费用') { pending++; t.push({ tag: '确认费用', text: label, to: `${x.type === '维修' ? '/repairs' : '/orders'}?id=${x.id}`, cls: 'purple', lv: 'orange' }) }
        else if (x.status === '待通知房东') t.push({ tag: '通知房东', text: label, to: `${x.type === '维修' ? '/repairs' : '/orders'}?id=${x.id}`, cls: 'amber', lv: 'orange' })
        else if (x.status === '房东已完成') t.push({ tag: '确认', text: `${label}，房东说已完成，请确认`, to: `${x.type === '维修' ? '/repairs' : '/orders'}?id=${x.id}`, cls: 'purple', lv: 'yellow' })
        else doing++
      }
      // 特殊折扣还没在订单里平账 → 财务 / 管理员处理
      if (profile?.role === 'admin' || profile?.role === 'finance') {
        const sd = (await pre.sd)!
        for (const x of (sd.data ?? []) as unknown as { id: number; amount: number; guest_name: string | null; occurred_date: string; property: { name: string } | null }[])
          t.push({ tag: '特殊折扣待平账', text: `${x.property?.name ?? ''}${x.guest_name ? ` · ${x.guest_name}` : ''} · $${Math.abs(Number(x.amount)).toFixed(2).replace(/\.00$/, '')}（${x.occurred_date.slice(5)}），请到 Hostaway 订单里平账，平完后在公司款项点“标记已平账”`, to: '/company', cls: 'purple', lv: 'orange' })
      }
      // 公司先垫付、还没向客人追回的款项
      {
        const rc = await pre.rc
        for (const x of (rc.data ?? []) as unknown as { id: number; amount: number; guest_name: string | null; occurred_date: string; property: { name: string; assistant_id: string | null } | null }[]) {
          if (!mine(x.property?.assistant_id)) continue
          t.push({ tag: '待追回', text: `${tagOf(x.property?.assistant_id)}${x.property?.name ?? ''}${x.guest_name ? ` · ${x.guest_name}` : ''} · 公司垫付 $${Math.abs(Number(x.amount)).toFixed(2).replace(/\.00$/, '')}（${x.occurred_date.slice(5)}），请向客人追回，收到后在公司款项点“标记已追回”`, to: '/company', cls: 'amber', lv: 'yellow' })
        }
      }
      // 明天有客人入住，今天（或更早）的清洁单还没完成 → 助理联系清洁公司
      {
        const sydToday = sydT
        const [cw, rs] = await Promise.all([pre.cw, pre.rs])
        const arrive = new Set((rs.data ?? []).map((r) => r.property_id as number))
        for (const x of (cw.data ?? []) as unknown as { id: number; property_id: number; planned_date: string | null; status: string; urgent: boolean; property: { name: string; assistant_id: string | null } }[]) {
          if (!mine(x.property?.assistant_id)) continue
          const due = !x.planned_date || x.planned_date <= sydToday
          if (due && (x.urgent || arrive.has(x.property_id)))
            t.push({ tag: '清洁未完成', text: `${tagOf(x.property?.assistant_id)}${x.property?.name} · 明天有客人入住，${x.planned_date && x.planned_date < sydToday ? `${x.planned_date.slice(5)} 的` : '今天的'}清洁还没完成（${x.status}），请联系清洁公司`, to: `/orders?id=${x.id}`, cls: 'amber', lv: 'orange' })
        }
      }
      let incomplete = 0
      const readySet = new Set<number>()   // 已经出了「可上线」便签的房源
      for (const r of (p.data ?? []) as unknown as { id: number; name: string; assistant_id: string | null; hostaway_id: number | null; property_contracts: never }[]) {
        const c = r.property_contracts as { end_date: string | null; base_status?: string } | null
        const isMine = mine(r.assistant_id)
        if (isMine && statusOf(c as never) === '待登记合同') { incomplete++; t.push({ tag: '合同', text: r.hostaway_id || c?.base_status === '运营中' ? `${r.name} 已在 Hostaway 上线，水电燃气和合同到期日还没补全，请回来补充` : `${r.name} 水电燃气信息还没填完整，填完才能上线`, to: `/properties?id=${r.id}`, cls: 'amber', lv: 'yellow' }) }
        // 资料填齐、运营阶段还是“筹备中”：可以上线了，提醒负责的助理去上线
        if (statusOf(c as never) === '可上线' && (mine(r.assistant_id) || launchMine.has(r.id))) { readySet.add(r.id); t.push({ tag: '可上线', text: `${tagOf(r.assistant_id)}${r.name} 资料已填齐，可以上线了；上线后把运营阶段改为“运营中”`, to: `/properties?id=${r.id}`, cls: 'blue', lv: 'orange' }) }
        const d = daysTo(c?.end_date ?? null)
        if (isMine && d !== null && d >= 0 && d <= 60 && statusOf(c as never) !== '已停止') t.push({ tag: '到期', text: `${r.name} 合同 ${d} 天后到期`, to: `/properties?id=${r.id}`, cls: 'amber', lv: d <= 7 ? 'red' : d <= 30 ? 'orange' : 'yellow' })
      }
      // 「可上线」便签和「上线」步骤便签是同一件事，合并成一张：有「可上线」就不再出「上线」那张
      for (const n of stepNotes) if (!(n.isLaunch && readySet.has(n.pid))) t.push(n.todo)
      const done = new Set((ra.data ?? []).filter((a: { status: string }) => a.status !== '待处理').map((a: { review_id: number }) => a.review_id))
      for (const r of (rv.data ?? []) as unknown as { id: number; channel_name: string | null; rating: number; reviewed_at: string; property: { name: string; assistant_id: string | null } }[]) {
        if (!mine(r.property?.assistant_id)) continue
        if (badOne(r.channel_name, Number(r.rating)) && !done.has(r.id)) t.push({ tag: '差评', text: `${tagOf(r.property?.assistant_id)}${r.property?.name} · ${r.channel_name} ${r.channel_name === 'Airbnb' ? Number(r.rating) / 2 + ' 星' : r.rating + ' 分'} · ${r.reviewed_at.slice(0, 10)}`, to: `/reviews?id=${r.id}`, cls: 'purple', lv: 'red' })
      }
      for (const c of (cl.data ?? []) as unknown as { id: number; content: string; status: string; platform: string; property: { name: string; assistant_id: string | null } }[]) if (mine(c.property?.assistant_id)) {
        const hint = c.status === '待提交' ? '还没联系客人' : c.status === '联系客人中' ? '联系客人中，等结果' : c.status === '已提交平台' ? `已提交 ${c.platform}，等回复` : `${c.platform} 处理中，等结果`
        t.push({ tag: '索赔', text: `${tagOf(c.property?.assistant_id)}${c.property?.name} · ${c.content}，${hint}`, to: `/claims?id=${c.id}`, cls: 'amber', lv: c.status === '已提交平台' || c.status === '平台处理中' ? 'yellow' : 'orange' })
      }
      // 还没有负责助理的房源（Hostaway 新上的）：所有助理都能看到，谁负责谁点“是我的房源”认领
      if (profile?.role === 'assistant' || profile?.role === 'admin') {
        const [un, asg] = await Promise.all([pre.un, pre.asg])
        const assigned = ((asg.error ? [] : (asg.data ?? [])) as unknown as { id: number; name: string; assistant_id: string; assistant: { name: string } | { name: string }[] | null }[])
          .map((r) => ({ id: r.id, aid: r.assistant_id, name: String(r.name), who: (Array.isArray(r.assistant) ? r.assistant[0]?.name : r.assistant?.name) ?? '' })).filter((r) => r.name && r.who).sort((a, b) => b.name.length - a.name.length)
        for (const x of (un.error ? [] : (un.data ?? [])) as unknown as { id: number; name: string; property_contracts: { base_status: string } | { base_status: string }[] | null }[]) {
          const bs = Array.isArray(x.property_contracts) ? x.property_contracts[0]?.base_status : x.property_contracts?.base_status
          if (bs === '已停止' || /不做|old|long|back ?up|备用|暂时关闭|对账/i.test(x.name)) continue
          // 名字以某套已分配房源的名字开头（比如 Redfern 302 NEW）：多半是那套房在 Hostaway 新上的 listing；是我的房子就给“认领并合并”按钮
          const like = assigned.find((a) => x.name.toLowerCase().startsWith(a.name.toLowerCase()) && x.name.length > a.name.length)
          const mineLike = like && like.aid === profile.id ? like : null
          t.push({ tag: '未分配', text: profile.role === 'assistant' ? `${x.name} 是你负责的房子吗？` : `${x.name} 还没有分配负责助理。`, to: `/properties?id=${x.id}`, cls: 'amber', lv: 'orange', key: `claim:${x.id}`, ...(profile.role === 'assistant' ? { claim: x.id, ...(mineLike ? { mergeTo: { id: mineLike.id, name: mineLike.name } } : {}) } : {}) })
        }
      }
      // 交接提醒：明天有人休息，提前一天提醒“休息的人”留交接备注，也提醒“代班的人”提前和她交接
      if (profile?.role === 'assistant' || profile?.role === 'onboarding') {
        const [rt, tm] = await Promise.all([pre.restTmr, pre.team])
        const restSet = new Set((rt.data ?? []).map((x) => x.user_id as string))
        const team = (tm.data ?? []) as { id: string; name: string; partner_id: string | null; backup_id: string | null }[]
        const nameOf = new Map(team.map((m) => [m.id, m.name]))
        const coverOf = (m: { partner_id: string | null; backup_id: string | null }) => (m.partner_id && !restSet.has(m.partner_id) ? m.partner_id : m.backup_id && !restSet.has(m.backup_id) ? m.backup_id : null)
        for (const m of team) {
          if (!restSet.has(m.id)) continue
          const who = coverOf(m)
          if (m.id === profile.id) {
            t.push({ tag: '交接', text: who ? `你明天休息，由 ${nameOf.get(who)} 代班。请今天在房源档案的「交接备注」里留好话，并和 ${nameOf.get(who)} 当面交接。` : '你明天休息，但搭档和备选都没人能代班，你的房源会转给管理员。请先联系管理员，并在房源档案的「交接备注」里留好话。', to: '/properties', cls: 'amber', lv: 'orange' })
          } else if (who === profile.id) {
            t.push({ tag: '交接', text: `${m.name} 明天休息，由你代班。请今天和 ${m.name} 确认交接，看一下她房源档案里的「交接备注」。`, to: '/properties', cls: 'amber', lv: 'orange' })
          }
        }
      }
      const rank: Record<Lv, number> = { red: 0, orange: 1, yellow: 2, blue: 3 }
      t.sort((a, b) => rank[a.lv] - rank[b.lv])
      // 已被“暂不提醒”的待办：没到期的先不显示
      const snRes = await pre.sn
      const todayS = new Date().toISOString().slice(0, 10)
      const snRows = (snRes.error ? [] : (snRes.data ?? [])) as { key: string; until: string; note: string | null }[]
      const hidden = new Set(snRows.filter((x) => x.until >= todayS).map((x) => x.key))
      for (let i = t.length - 1; i >= 0; i--) if (t[i].key && hidden.has(t[i].key!)) t.splice(i, 1)
      setTodos(profile?.role === 'finance' ? t.filter((x) => x.tag === '特殊折扣待平账') : profile?.role === 'onboarding' ? t.filter((x) => ['上线流程', '可上线', '合同', '到期', '排班', '交接'].includes(x.tag)) : t); void [pending, doing, incomplete]; setLoading(false)
    })
  }, [])

  if (loading) return <Loading />
  const card = (t: Todo, i: number) => (
            <div key={`s${t.lv}${i}`} data-k={t.key ?? `${t.tag}|${t.text}`} role="button" tabIndex={0} className={`note ${t.lv}${t.key && leaving.has(t.key) ? ' leaving' : ''}`} onClick={() => nav(t.to)} onKeyDown={(e) => { if (e.key === 'Enter') nav(t.to) }}>
              <span className="note-tag">{t.tag}</span>
              <span className="note-text">{t.text}</span>
              {whoOf(t.text) && <span className="note-who">负责助理：{whoOf(t.text)}</span>}
              {t.claim && <span className="note-snooze" onClick={(e) => e.stopPropagation()}><button title="确认这套房由你负责，认领后它的待办、订单异常、差评都会出现在你的总览里" onClick={() => claimProp(t)}>是我的房源</button>{t.mergeTo && (mergeSure === t.key ? <><button style={{ background: '#b3261e', borderColor: '#b3261e', color: '#fff' }} title="合并后这条新档案会被删除，订单和评价并入原房源，不能撤销" onClick={() => claimMerge(t)}>确认合并（不能撤销）</button><button onClick={() => setMergeSure('')}>取消</button></> : <button onClick={() => setMergeSure(t.key ?? '')}>{`认领并合并到「${t.mergeTo.name}」`}</button>)}{snoozeErr && <span className="small" style={{ color: '#b3261e' }}>{snoozeErr}</span>}</span>}
              {t.ack && <span className="note-snooze" onClick={(e) => e.stopPropagation()}><button title="已经看过并安排好了，这条提醒就不再显示" onClick={() => confirmAlert(t)}>已确认</button>{snoozeErr && <span className="small" style={{ color: '#b3261e' }}>{snoozeErr}</span>}</span>}
              {t.key && !t.ack && !t.claim && !t.key.startsWith('claim:') && <span className="note-snooze" onClick={(e) => e.stopPropagation()}><button title="这套房确认就是这样（比如房东自住），15 天内不再出现这条提醒，到期后自动恢复检查" onClick={() => snooze(t)}>已确认，15 天内不再提醒</button>{snoozeErr && <span className="small" style={{ color: '#b3261e' }}>{snoozeErr}</span>}</span>}
            </div>
  )

  return (
    <div>
      <h1>总览</h1>
      <div className="top-row">
      {profile?.role && ['admin', 'assistant', 'ops', 'onboarding'].includes(profile.role) && <DutyCard />}
      </div>
      {profile?.role === 'admin' && (
        <div className="card" style={{ marginBottom: 24 }}>
          <div className="title-row"><h3 style={{ margin: 0 }}>Hostaway 每日数据同步</h3><button className="ghost" disabled={sync.running} onClick={syncNow}>{sync.running ? '同步中…' : '立即同步一次'}</button></div>
          <p className="muted small" style={{ margin: 0 }}>{run ? `上次：${new Date(run.started_at).toLocaleString('zh-CN')} · ${run.ok === null ? '进行中或中断' : run.ok ? '成功' : `失败：${run.error}`}` : '还没有同步记录。每天悉尼凌晨自动跑一次。'}</p>
          {sync.msg && <p className="small" style={{ margin: '8px 0 0' }}>{sync.msg}</p>}
        </div>
      )}
      <div className="title-row"><h2 style={{ margin: 0 }}>待处理</h2>
        <span className="lv-legend">{LV.map((l) => <span key={l.k} className={`lv-dot ${l.k}`} title={l.hint}>{l.label} {todos.filter((t) => t.lv === l.k).length + tasks.filter((t) => taskLevel(t) === l.k).length}</span>)}</span>
      </div>
      <div style={{ margin: '10px 0 0' }}><AddTask people={people} onAdded={loadTasks} onErr={setTaskErr} /></div>
      {taskErr && <p className="error">{taskErr}</p>}
      <div className="notes">
        {[...LV.map((l) => l.k)].flatMap((k) => [
          ...(() => {
            const cur = todos.filter((t) => t.lv === k)
            const cnt = new Map<string, number>()
            cur.forEach((t) => cnt.set(t.tag, (cnt.get(t.tag) ?? 0) + 1))
            const seen = new Set<string>()
            const out: React.ReactNode[] = []
            cur.forEach((t, i) => {
              const gk = `${k}|${t.tag}`
              const big = (cnt.get(t.tag) ?? 0) >= 3   // 同一类 3 条以上就折叠成一张
              const toggle = () => setOpenGroups((o) => { const n = new Set(o); if (n.has(gk)) n.delete(gk); else n.add(gk); return n })
              if (big && !seen.has(gk)) {
                seen.add(gk)
                out.push(
                  <div key={`g${gk}`} role="button" tabIndex={0} className={`note ${t.lv}${openGroups.has(gk) ? ' stack-open' : ' stack'}`} onClick={toggle} onKeyDown={(e) => { if (e.key === 'Enter') toggle() }}>
                    <span className="note-tag">{t.tag}</span>
                    <span className="note-text">共 {cnt.get(t.tag)} 条{openGroups.has(gk) ? '，点击收起' : '，点击展开查看'}</span>
                  </div>
                )
              }
              if (big && !openGroups.has(gk)) return
              out.push(card(t, i))
            })
            return out
          })(),
          ...tasks.filter((t) => taskLevel(t) === k).sort((a, b) => a.due_at.localeCompare(b.due_at)).map((t) => <TaskNote key={`t${t.id}`} t={t} onChanged={loadTasks} onErr={setTaskErr} />),
        ])}
        {profile?.role === 'admin' && unmatched && unmatched.length > 0 && (
          <button className="note orange" onClick={() => nav('/data')}>
            <span className="note-tag">Hostaway 房源没对上</span>
            <span className="note-text">Hostaway 里有 {unmatched.length} 套房在系统里找不到：{unmatched.filter(Boolean).slice(0, 6).join('、')}{unmatched.length > 6 ? ' 等' : ''}。点这里到“同步数据检查”里配对、新建或忽略。</span>
          </button>
        )}
        {!todos.length && !tasks.length && <p className="muted">暂时没有要处理的。</p>}
      </div>
    </div>
  )
}
