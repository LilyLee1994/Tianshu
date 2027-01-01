import { adminClient, authenticate, sydneyToday, type Req, type Res } from './_lib.js'
import { hostawayAll, hostawayGet, hostawayToken, extraListings } from './_hostaway.js'
import { notifyGroup } from './_notify.js'

// Hostaway 每日同步。一次调用最多跑约 45 秒，做不完就把进度存进数据库，下次调用接着做：
//   阶段：订单 → 自动派清洁 → 评价 → 日历快照（每个房源未来 180 天，逐个房源）
// 定时任务一天调用几次（vercel.json），管理员也可以在总览页点“立即同步”，页面会一直调用到完成。
const BUDGET_MS = 40_000
const num = (v: unknown) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v))
const dateOnly = (v: unknown) => (v ? String(v).slice(0, 10) : null)
const addDays = (d: string, n: number) => new Date(new Date(d).getTime() + n * 86400000).toISOString().slice(0, 10)
const active = (st: string | null) => !/cancel|inquiry|declin|expire|denied/i.test(st ?? '')

// Hostaway 订单 → 订单表一行
const resvRow = (r: any, byHost: Map<number, number>) => ({
  id: Number(r.id), property_id: byHost.get(Number(r.listingMapId)) ?? null, listing_id: num(r.listingMapId),
  channel_name: channelOf(Number(r.channelId), r.channelName), status: r.status ?? null,
  guest_name: r.guestName ?? ([r.guestFirstName, r.guestLastName].filter(Boolean).join(' ') || null),
  arrival_date: dateOnly(r.arrivalDate), departure_date: dateOnly(r.departureDate), nights: num(r.nights),
  total_price: num(r.totalPrice), cleaning_fee: num(r.cleaningFee), channel_commission: num(r.channelCommissionAmount),
  currency: r.currency ?? null, reserved_at: r.reservationDate ?? null, raw: r, synced_at: new Date().toISOString(),
})

const channelOf = (cid: number, name?: unknown) =>
  cid === 2018 ? 'Airbnb' : cid === 2005 ? 'Booking.com' : name ? String(name) : cid ? `渠道${cid}` : null

type Phase = 'listings' | 'reservations' | 'cleaning' | 'reviews' | 'calendar' | 'done'
interface State { phase: Phase; calOffset: number; lookback?: number; resOffset?: number; revOffset?: number; lastFirst?: Record<string, number>; counts: Record<string, unknown>; failed: string[] }

// 自动关联：Hostaway 房源（按 ID 已关联的跳过）→ 按名字对系统里还没关联的房源，对上就填 hostaway_id，
// 并把之前没对上房源的订单、评价补上房源。不会新建房源，避免名字不一致时多出重复的房源。
// 运营阶段为「已停止」的房源：不生成清洁单、不同步日历（迁移 083 之前表里没有这个值，查不到就当没有）
async function stoppedIds(db: ReturnType<typeof adminClient>): Promise<Set<number>> {
  const { data } = await db.from('property_contracts').select('property_id').eq('base_status', '已停止')
  return new Set((data ?? []).map((x) => Number(x.property_id)))
}

async function linkListings(db: ReturnType<typeof adminClient>, t: string) {
  const listings = await hostawayAll(t, '/listings', 10)
  const { data: props } = await db.from('properties').select('id, name, hostaway_id')
  const ex = await extraListings(db)
  const known = new Set([...(props ?? []).filter((p) => p.hostaway_id).map((p) => Number(p.hostaway_id)), ...ex.map.keys(), ...ex.ignored])
  const byName = new Map((props ?? []).filter((p) => !p.hostaway_id).map((p) => [String(p.name).trim().toLowerCase(), p.id as number]))
  let linked = 0, created = 0
  const createdNames: string[] = []
  const linkedNames = new Set((props ?? []).filter((p) => p.hostaway_id).map((p) => String(p.name).trim().toLowerCase()))
  const unmatched: string[] = []
  const unmatchedItems: { id: number; name: string }[] = []   // 带 ID，首页提醒按它实时核对（配对/新建/忽略之后马上消失）
  for (const l of listings) {
    const hid = Number(l.id)
    if (!hid || known.has(hid)) continue
    const names = [l.internalListingName, l.name, l.externalListingName].map((x) => String(x ?? '').trim().toLowerCase()).filter(Boolean)
    const pid = names.map((n) => byName.get(n)).find((x) => x !== undefined)
    if (pid === undefined) {
      const nm = String(l.internalListingName ?? l.name ?? '').trim()
      const label = nm || String(hid)
      // 新上的房源自动建一条档案（不分配助理，助理在总览里认领）。这几种不自动建，只记下来让人判断：
      // 名字带 不做/old/long/backup/备用 等的、名字为空的、档案里已有同名且关联了另一个 Hostaway ID 的（多半是 Hostaway 里重复建的）、本次已经建了 30 套的
      const skip = !nm || /不做|old|long|back ?up|备用|暂时关闭|对账/i.test(nm) || linkedNames.has(nm.toLowerCase()) || created >= 30
      if (!skip) {
        const { data: ins, error: ie } = await db.from('properties').insert({ name: nm, address: String(l.address ?? l.publicAddress ?? '').trim() || null, hostaway_id: hid, hostaway_synced_at: new Date().toISOString() }).select('id').single()
        if (!ie && ins) {
          await db.from('reservations').update({ property_id: ins.id }).eq('listing_id', hid).is('property_id', null)
          await db.from('reviews').update({ property_id: ins.id }).eq('listing_id', hid).is('property_id', null)
          linkedNames.add(nm.toLowerCase()); created++; createdNames.push(nm)
          continue
        }
      }
      unmatched.push(label); unmatchedItems.push({ id: hid, name: label }); continue
    }
    const { error } = await db.from('properties').update({ hostaway_id: hid, hostaway_synced_at: new Date().toISOString() }).eq('id', pid)
    if (error) { unmatched.push(`${l.internalListingName ?? hid}（${error.message}）`); continue }
    byName.forEach((v, k) => { if (v === pid) byName.delete(k) })
    await db.from('reservations').update({ property_id: pid }).eq('listing_id', hid).is('property_id', null)
    await db.from('reviews').update({ property_id: pid }).eq('listing_id', hid).is('property_id', null)
    linked++
  }
  if (createdNames.length) await notifyGroup(db, 'assistant', `新房源 ${createdNames.length} 套，请认领`, ['Hostaway 新上的房源已自动建好档案，还没有负责助理。请打开天枢总览，是你负责的点「是我的房源」：', ...createdNames.slice(0, 15).map((n) => `> ${n}`), createdNames.length > 15 ? `……共 ${createdNames.length} 套` : ''])
  return { listingsLinked: linked, listingsCreated: created, createdListings: createdNames.slice(0, 30), unmatchedListings: unmatched.slice(0, 40), unmatchedItems: unmatchedItems.slice(0, 80), unmatchedCount: unmatched.length }
}

// 每天北京时间下午 3 点（悉尼傍晚 6 点）生成“明天退房”的清洁单：先单独拉一遍明天退房、明天和后天入住的订单
// （当天会有临时单、取消单），再生成清洁单。只拉这几十个订单，很快。管理员也可以在工单页手动触发。
async function cleaningRun(db: ReturnType<typeof adminClient>) {
  const today = sydneyToday(), tomorrow = addDays(today, 1)
  const t = await hostawayToken()
  const { data: props } = await db.from('properties').select('id, hostaway_id').not('hostaway_id', 'is', null)
  const byHost = new Map((props ?? []).map((p) => [Number(p.hostaway_id), p.id as number]))
  ;(await extraListings(db)).map.forEach((pid, hid) => { if (!byHost.has(hid)) byHost.set(hid, pid) })
  const [outs, ins] = await Promise.all([
    hostawayAll(t, `/reservations?departureStartDate=${tomorrow}&departureEndDate=${tomorrow}`, 10),
    hostawayAll(t, `/reservations?arrivalStartDate=${tomorrow}&arrivalEndDate=${addDays(tomorrow, 1)}`, 10),
  ])
  const rows = [...new Map([...outs, ...ins].map((r) => resvRow(r, byHost)).filter((r) => r.id).map((r) => [r.id, r])).values()]
  for (let i = 0; i < rows.length; i += 200) await db.from('reservations').upsert(rows.slice(i, i + 200), { onConflict: 'id' })
  const cleaning = await autoCleaning(db, today)
  return { date: tomorrow, reservationsRefreshed: rows.length, cleaning }
}

// 临时单提醒：今天入住的订单里，出现了系统之前没有的新订单（当天才订进来），
// 立刻记一条“临时单”提醒（首页待办 + 订单异常页），并发到企业微信助理群，同时补生成“明天退房”的清洁单。
// 两个入口共用：Hostaway 一有新订单就通知我们（webhook，实时）；GitHub 每 20 分钟再扫一遍兜底。
async function ingestFresh(db: ReturnType<typeof adminClient>, list: any[]) {
  const today = sydneyToday()
  const { data: props } = await db.from('properties').select('id, name, hostaway_id, assistant:profiles!assistant_id(name)').not('hostaway_id', 'is', null)
  const byHost = new Map((props ?? []).map((p) => [Number(p.hostaway_id), p.id as number]))
  ;(await extraListings(db)).map.forEach((pid, hid) => { if (!byHost.has(hid)) byHost.set(hid, pid) })
  const rows = [...new Map(list.map((r) => resvRow(r, byHost)).filter((r) => r.id).map((r) => [r.id, r])).values()]
  const ids = rows.map((r) => r.id)
  const { data: had } = ids.length ? await db.from('reservations').select('id').in('id', ids) : { data: [] as { id: number }[] }
  const known = new Set((had ?? []).map((x) => Number(x.id)))
  for (let i = 0; i < rows.length; i += 200) await db.from('reservations').upsert(rows.slice(i, i + 200), { onConflict: 'id' })
  const stopSet = await stoppedIds(db)
  const nameOf = new Map((props ?? []).map((p) => [p.id as number, { name: String(p.name), who: (Array.isArray(p.assistant) ? p.assistant[0]?.name : (p.assistant as { name?: string } | null)?.name) ?? '' }]))
  const fresh = rows.filter((r) => r.property_id && !known.has(r.id) && active(r.status) && !stopSet.has(r.property_id) && !!r.arrival_date && r.arrival_date === today && (!r.reserved_at || String(r.reserved_at).slice(0, 10) >= addDays(today, -1)))
  let notified = 0
  if (fresh.length) {
    const out = fresh.map((r) => {
      const n = nameOf.get(r.property_id as number)
      return { reservation_id: r.id, kind: '临时单', property_id: r.property_id as number, detail: `今天入住（${r.arrival_date}～${r.departure_date}，${r.nights ?? '?'} 晚，${r.channel_name ?? ''}${r.guest_name ? ` · ${r.guest_name}` : ''}），${n?.name ?? ''} 临时订进来，请确认清洁和接待安排` }
    })
    const { data: ins, error } = await db.from('order_alerts').upsert(out, { onConflict: 'reservation_id,kind', ignoreDuplicates: true }).select('reservation_id')
    if (error) return { error: error.message }
    const added = new Set((ins ?? []).map((x) => Number(x.reservation_id)))
    const lines = fresh.filter((r) => added.has(r.id)).map((r) => {
      const n = nameOf.get(r.property_id as number)
      return `> ${n?.name ?? ''}${n?.who ? `（${n.who}）` : ''}：**今天**入住，${r.arrival_date}～${r.departure_date}，${r.nights ?? '?'} 晚，${r.channel_name ?? ''}`
    })
    if (lines.length) { const r = await notifyGroup(db, 'assistant', `临时单提醒（${lines.length} 单）`, ['今天入住的新订单，请确认清洁和接待：', ...lines]); if (r.ok) notified = lines.length }
  }
  const cleaning = await autoCleaning(db, today, false)   // 清洁公司暂时不用系统：新订单同步时不再自动生成清洁单，只在页面点“生成明天的清洁单”时才生成
  return { date: today, fetched: rows.length, newLastMinute: fresh.length, notified, cleaning }
}

async function recentRun(db: ReturnType<typeof adminClient>) {
  const today = sydneyToday()
  const t = await hostawayToken()
  return ingestFresh(db, await hostawayAll(t, `/reservations?arrivalStartDate=${today}&arrivalEndDate=${today}`, 10))
}

// Hostaway 推送（webhook）：有新订单 / 订单变更就来这里。只取订单号，再回 Hostaway 取一遍最新的订单详情，不直接信推送内容。
// 校验：地址里带 ?key=HOSTAWAY_WEBHOOK_SECRET，或者 Hostaway 里填的登录密码等于它。
async function webhookRun(db: ReturnType<typeof adminClient>, req: Req) {
  const secret = process.env.HOSTAWAY_WEBHOOK_SECRET
  if (!secret) return { status: 503, body: { error: '服务器还没配置 HOSTAWAY_WEBHOOK_SECRET。' } }
  const h = req.headers.authorization
  const auth = (Array.isArray(h) ? h[0] : h) ?? ''
  const basicPass = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString().split(':').slice(1).join(':') : ''
  if (req.query?.key !== secret && basicPass !== secret) return { status: 401, body: { error: '密钥不对。' } }
  const b = (req.body ?? {}) as any
  const d = b.data ?? b.result ?? b
  const rid = Number(d?.id ?? d?.reservationId ?? b.reservationId)
  if (!rid) return { status: 200, body: { ok: true, ignored: '没有订单号' } }
  const t = await hostawayToken()
  const one = await hostawayGet(t, `/reservations/${rid}`)
  const r = one?.result ?? one
  if (!r?.id) return { status: 200, body: { ok: true, ignored: '取不到这个订单' } }
  return { status: 200, body: { ok: true, ...(await ingestFresh(db, [r])) } }
}

export default async function handler(req: Req, res: Res) {
  const db = adminClient()
  if ((req.query?.mode ?? req.body?.mode) === 'webhook') {
    try { const r = await webhookRun(db, req); return res.status(r.status).json(r.body) }
    catch (e) { return res.status(500).json({ error: (e as Error).message }) }
  }
  const h = req.headers.authorization
  const bearer = (Array.isArray(h) ? h[0] : h) ?? ''
  const isCron = !!process.env.CRON_SECRET && bearer === `Bearer ${process.env.CRON_SECRET}`
  if (!isCron) {
    const c = await authenticate(req, res, db)
    if (!c) return
    if (c.role !== 'admin') return res.status(403).json({ error: '只有管理员可以手动同步。' })
  }

  if ((req.query?.mode ?? req.body?.mode) === 'recent') {
    try { return res.status(200).json({ done: true, ...(await recentRun(db)) }) }
    catch (e) { return res.status(500).json({ error: (e as Error).message }) }
  }

  if ((req.query?.mode ?? req.body?.mode) === 'cleaning') {
    try { return res.status(200).json({ done: true, ...(await cleaningRun(db)) }) }
    catch (e) { return res.status(500).json({ error: (e as Error).message }) }
  }

  const t0 = Date.now()
  const left = () => BUDGET_MS - (Date.now() - t0)
  const today = sydneyToday()
  const kind = `hostaway_daily:${today}`

  // 找到今天的同步记录，没有就新建
  let { data: run } = await db.from('sync_runs').select('id, ok, summary').eq('kind', kind).maybeSingle()
  if (!run) {
    const init: State = { phase: 'listings', calOffset: 0, counts: {}, failed: [] }
    const ins = await db.from('sync_runs').insert({ kind, summary: init }).select('id, ok, summary').single()
    run = ins.data
  }
  if (!run) return res.status(500).json({ error: '无法创建同步记录。' })
  if (run.ok === true) {
    // 定时任务不重复跑；管理员手动点时，只把日历这一段重跑一遍
    if (isCron) return res.status(200).json({ done: true, summary: (run.summary as State).counts })
    const prev = run.summary as State
    const feeChanges = await syncGuestCleaningFee(db, today)  // 清洁费跟 Hostaway 走，手动点也顺便更新一次
    const alertsNew = await detectOrderAlerts(db, today)
    const redo: State = { ...prev, phase: 'calendar', calOffset: 0, failed: [], counts: { ...prev.counts, calendarRows: 0, cleaningFeeChanges: feeChanges, orderAlerts: alertsNew } }
    await db.from('sync_runs').update({ summary: redo, ok: null, finished_at: null }).eq('id', run.id)
    run = { ...run, ok: null, summary: redo }
  }
  const st = run.summary as State
  const save = (patch: Record<string, unknown> = {}) =>
    db.from('sync_runs').update({ summary: st, ...patch }).eq('id', run!.id)

  try {
    const t = await hostawayToken()
    // 第一步：把 Hostaway 里的房源和系统里的房源自动对上（按名字对，不新建；对不上的记下来，总览提醒管理员）
    if (st.phase === 'listings') {
      Object.assign(st.counts, await linkListings(db, t))
      st.phase = 'reservations'; await save()
    }
    const { data: props } = await db.from('properties').select('id, hostaway_id, cleaning_by').not('hostaway_id', 'is', null).order('id')
    const stopSet = await stoppedIds(db)   // 已停止的房源：不再同步日历
    const byHost = new Map((props ?? []).map((p) => [Number(p.hostaway_id), p.id as number]))
    ;(await extraListings(db)).map.forEach((pid, hid) => { if (!byHost.has(hid)) byHost.set(hid, pid) })

    // 分页拉取，每页写库后记下偏移量；时间不够就停下，下次接着拉
    const pull = async (path: string, key: 'resOffset' | 'revOffset', handle: (rows: any[]) => Promise<void>) => {
      while (left() > 10_000) {
        const off = st[key] ?? 0
        const j = await hostawayGet(t, `${path}${path.includes('?') ? '&' : '?'}limit=100&offset=${off}`)
        const rows: any[] = j.result ?? []
        // 保护：如果这一页和上一页第一条一样（Hostaway 没按偏移翻页），或已经拉了 6000 条，就当作拉完，避免永远循环
        const first = Number(rows[0]?.id) || 0
        st.lastFirst = st.lastFirst ?? {}
        if (rows.length && first && st.lastFirst[key] === first) return true
        if (rows.length) st.lastFirst[key] = first
        await handle(rows)
        st[key] = off + rows.length
        await save()
        if (rows.length < 100 || st[key]! >= 6000) return true
      }
      return false
    }

    if (st.phase === 'reservations') {
      // 平时只拉“最近 14 天以来 + 未来所有”的订单（未来订单经常新订、取消、改期，必须天天更新；过去的订单变化很少）。
      // 每周一、第一次同步、或者隔了好几天没同步完时，回溯更远（最多 90 天），补上过去订单的变动。库里已有的订单不会被删。
      if (st.lookback === undefined) {
        const { data: lastOk } = await db.from('sync_runs').select('kind').like('kind', 'hostaway_daily:%').eq('ok', true).order('kind', { ascending: false }).limit(1)
        const last = (lastOk?.[0]?.kind as string | undefined)?.replace('hostaway_daily:', '')
        const gap = last ? Math.round((new Date(today).getTime() - new Date(last).getTime()) / 86400_000) : 999
        st.lookback = new Date(today).getUTCDay() === 1 || !last ? 90 : Math.min(90, Math.max(14, gap + 3))
        st.resOffset = 0; st.lastFirst = {}   // 查询范围变了，之前记的翻页位置作废，从头开始
        await save()
      }
      st.counts.reservationsLookbackDays = st.lookback
      const finished = await pull(`/reservations?departureStartDate=${addDays(today, -st.lookback)}`, 'resOffset', async (resv) => {
        const rows = resv.map((r) => resvRow(r, byHost)).filter((r) => r.id)
        if (rows.length) await db.from('reservations').upsert(rows, { onConflict: 'id' })
      })
      st.counts.reservations = st.resOffset ?? 0
      if (finished) { st.phase = 'cleaning'; await save() }
    }

    if (st.phase === 'cleaning') {
      st.counts.autoCleaning = await autoCleaning(db, today, false)   // 每天凌晨的同步不再生成清洁单（改在早上 8 点生成），只处理已取消订单的清洁单
      st.counts.cleaningFeeChanges = await syncGuestCleaningFee(db, today)
      st.counts.orderAlerts = await detectOrderAlerts(db, today)
      st.phase = 'reviews'; await save()
    }

    if (st.phase === 'reviews') {
      // 评价历史很多（几万条），平时跳过，只在评价表几乎为空或每周一重新拉
      const { count: nRev } = await db.from('reviews').select('id', { count: 'exact', head: true })
      const monday = new Date(today).getUTCDay() === 1
      if ((nRev ?? 0) > 100 && !monday && !(st.revOffset && st.revOffset > 0)) { st.counts.reviews = `跳过（已有 ${nRev} 条，每周一刷新）`; st.phase = 'calendar'; await save() }
    }
    if (st.phase === 'reviews') {
      const finished = await pull('/reviews', 'revOffset', async (revs) => {
        // 只要「客人评房东」且有评分的；房东评客人、没评分的不要
        const rv = revs.filter((r) => !/host-to-guest|host_to_guest/i.test(String(r.type ?? '')) && num(r.rating) !== null).map((r) => {
          const cid = Number(r.channelId)
          const channel = channelOf(cid, r.channelName)
          return {
            id: Number(r.id), property_id: byHost.get(Number(r.listingMapId)) ?? null, listing_id: num(r.listingMapId),
            channel_name: channel, rating: num(r.rating), reviewed_at: r.submittedAt ?? r.insertedOn ?? null, raw: r, synced_at: new Date().toISOString(),
          }
        }).filter((r) => r.id)
        if (rv.length) await db.from('reviews').upsert(rv, { onConflict: 'id' })
      })
      st.counts.reviews = st.revOffset ?? 0
      if (finished) { st.phase = 'calendar'; await save() }
    }

    if (st.phase === 'calendar') {
      const list = (props ?? []).filter((p) => !stopSet.has(Number(p.id)))   // 已停止的房源不拉日历
      while (st.calOffset < list.length && left() > 8_000) {
        const p = list[st.calOffset]
        try {
          const j = await hostawayGet(t, `/listings/${p.hostaway_id}/calendar?startDate=${today}&endDate=${addDays(today, 180)}`)
          const days = ((j.result ?? []) as any[]).map((d) => ({
            property_id: p.id, date: dateOnly(d.date)!, snapshot_date: today,
            price: num(d.price), status: d.status ?? null, is_available: typeof d.isAvailable === 'boolean' ? d.isAvailable : d.isAvailable === 1,
            min_stay: num(d.minimumStay),
          })).filter((d) => d.date)
          const uniq = [...new Map(days.map((d) => [d.date, d])).values()]
          for (let i = 0; i < uniq.length; i += 500) {
            const { error } = await db.from('calendar_snapshots').upsert(uniq.slice(i, i + 500), { onConflict: 'property_id,date,snapshot_date' })
            if (error) throw new Error(`写入日历失败：${error.message}`)
          }
          st.counts.calendarRows = (Number(st.counts.calendarRows) || 0) + uniq.length
        } catch (e) { if (st.failed.length < 5) st.failed.push(`${p.hostaway_id}：${(e as Error).message}`) }
        st.calOffset++
        if (st.calOffset % 5 === 0) await save()
      }
      if (st.calOffset >= list.length) { st.phase = 'done'; st.counts.calendarFailed = st.failed.length ? st.failed : 0 }
      await save()
    }

    if (st.phase === 'done') {
      await save({ finished_at: new Date().toISOString(), ok: true })
      return res.status(200).json({ done: true, summary: st.counts })
    }
    return res.status(200).json({ done: false, phase: st.phase, calOffset: st.calOffset, resOffset: st.resOffset ?? 0, revOffset: st.revOffset ?? 0, total: props?.length ?? 0 })
  } catch (e) {
    const msg = (e as Error).message
    await save({ error: msg })      // 不标记结束，下次调用会从当前阶段重试
    return res.status(500).json({ error: msg })
  }
}

// 清洁费表里「向客人收取」跟着 Hostaway 走：每个房源取「最近一次下单」的订单的清洁费（订单的清洁费是下单时定的，
// 所以最近下的那单最能代表现在的标价）。和表里最新一条不同就记一条新的（今天生效）。
async function syncGuestCleaningFee(db: ReturnType<typeof adminClient>, today: string) {
  const { data: rs } = await db.from('reservations').select('property_id, cleaning_fee, status, reserved_at').not('property_id', 'is', null).gte('arrival_date', addDays(today, -60)).order('reserved_at', { ascending: false, nullsFirst: false }).limit(5000)
  const newest = new Map<number, number>()
  for (const r of rs ?? []) {
    const pid = r.property_id as number, fee = Number(r.cleaning_fee) || 0
    if (newest.has(pid) || fee <= 0 || !active(r.status)) continue
    newest.set(pid, fee)
  }
  const { data: cf } = await db.from('cleaning_fees').select('property_id, standard_fee, deep_fee, guest_fee, effective_date').order('effective_date', { ascending: false }).limit(10000)
  const cur = new Map<number, { standard_fee: number | null; deep_fee: number | null; guest_fee: number | null }>()
  for (const f of cf ?? []) if (!cur.has(f.property_id as number)) cur.set(f.property_id as number, f)
  const rows = [...newest].filter(([pid, fee]) => { const c = cur.get(pid); return !c || c.guest_fee == null || Math.abs(Number(c.guest_fee) - fee) >= 0.5 })
    .map(([pid, fee]) => ({ property_id: pid, guest_fee: fee, effective_date: today }))
  if (rows.length) { const { error } = await db.from('cleaning_fees').upsert(rows, { onConflict: 'property_id,effective_date' }); if (error) return `出错：${error.message}` }
  return rows.length
}

// 订单异常：新下的订单（近 7 天下单），清洁费比平时低 $10 以上，或每晚房费低于平时的 60%，就记一条提醒给负责人。
// 对比的是这个房源近 180 天的订单（不含这一单、不含 28 晚以上的长单），至少要有 5 单才判断。
const ALERT = { minHistory: 5, cleanLow: 10, rateLow: 0.6, longStay: 28 }
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
async function detectOrderAlerts(db: ReturnType<typeof adminClient>, today: string) {
  const { data: rs } = await db.from('reservations').select('id, property_id, channel_name, status, nights, total_price, cleaning_fee, arrival_date, reserved_at').not('property_id', 'is', null).gte('arrival_date', addDays(today, -180)).limit(10000)
  const act = (rs ?? []).filter((r) => active(r.status))
  const byProp = new Map<number, typeof act>()
  for (const r of act) (byProp.get(r.property_id as number) ?? byProp.set(r.property_id as number, []).get(r.property_id as number)!).push(r)
  const since = addDays(today, -7)
  const out: { reservation_id: number; kind: string; property_id: number; detail: string }[] = []
  for (const c of act) {
    if (!(c.reserved_at ? String(c.reserved_at).slice(0, 10) >= since : c.arrival_date >= today)) continue
    const pid = c.property_id as number
    const hist = (byProp.get(pid) ?? []).filter((h) => h.id !== c.id && (Number(h.nights) || 0) < ALERT.longStay && Number(h.total_price) > 0)
    if (hist.length < ALERT.minHistory) continue
    const fee = Number(c.cleaning_fee) || 0, total = Number(c.total_price) || 0, nights = Number(c.nights) || 0
    const label = `${c.channel_name ?? ''} 入住 ${c.arrival_date}`.trim()
    // 清洁费：不管谁做清洁都查；比这个房源平时的清洁费低 $10 以上算异常
    const usual = median(hist.map((h) => Number(h.cleaning_fee) || 0))
    if (usual > 0 && fee <= usual - ALERT.cleanLow) out.push({ reservation_id: c.id as number, kind: '清洁费', property_id: pid, detail: `${label}：清洁费 $${fee}，这个房源平时是 $${usual.toFixed(0)}，低了 $${(usual - fee).toFixed(0)}` })
    if (total <= 0) out.push({ reservation_id: c.id as number, kind: '房费', property_id: pid, detail: `${label}：订单总价是 0` })
    else if (nights >= 1 && nights < ALERT.longStay) {
      const nightly = (total - fee) / nights
      const med = median(hist.map((h) => (Number(h.total_price) - (Number(h.cleaning_fee) || 0)) / (Number(h.nights) || 1)))
      if (med > 0 && nightly < med * ALERT.rateLow) out.push({ reservation_id: c.id as number, kind: '房费', property_id: pid, detail: `${label}：每晚均价 $${nightly.toFixed(0)}，只有平时（约 $${med.toFixed(0)}）的 ${Math.round((nightly / med) * 100)}%` })
    }
  }
  if (out.length) { const { error } = await db.from('order_alerts').upsert(out, { onConflict: 'reservation_id,kind', ignoreDuplicates: true }); if (error) return `出错：${error.message}` }
  return out.length
}

// 生成清洁单：每天同步时，只生成“明天退房”的订单（提前一天派发）。当天退房的订单前一天已经生成过。
// 房东自己做清洁的房源跳过。生成的清洁单都进“待派单”，由助理在工单页手动（可一键批量）派发给清洁公司，系统不自动派、不自动发通知。
async function autoCleaning(db: ReturnType<typeof adminClient>, today: string, generate = true) {
  const { data: pr } = await db.from('properties').select('id, cleaning_by')
  const ownerCleans = new Set((pr ?? []).filter((p) => p.cleaning_by === '房东自己').map((p) => p.id as number))
  ;(await stoppedIds(db)).forEach((id) => ownerCleans.add(id))   // 已停止的房源不生成清洁单

  const cols = 'id, property_id, arrival_date, departure_date, status, guest_name'
  const { data: near } = await db.from('reservations').select(cols).not('property_id', 'is', null).gte('arrival_date', today).lte('arrival_date', addDays(today, 4))
  const arrivals = (near ?? []).filter((r) => active(r.status))
  const { data: outs } = await db.from('reservations').select(cols).not('property_id', 'is', null).eq('departure_date', addDays(today, 1))
  const { data: have } = await db.from('work_orders').select('reservation_id').eq('type', '清洁').not('reservation_id', 'is', null)
  const haveSet = new Set((have ?? []).map((h) => Number(h.reservation_id)))

  const fresh = (generate ? (outs ?? []) : []).filter((r) => active(r.status) && !haveSet.has(Number(r.id)) && !ownerCleans.has(r.property_id as number)).map((r) => {
    const dep = String(r.departure_date)
    const urgent = arrivals.some((a) => a.property_id === r.property_id && a.id !== r.id && String(a.arrival_date) >= dep && String(a.arrival_date) <= addDays(dep, 1))
    return {
      property_id: r.property_id, type: '清洁', description: `退房清洁${r.guest_name ? `（${r.guest_name}）` : ''}`,
      planned_date: dep, urgent, reservation_id: r.id, assigned_to: null, status: '待派单',
    }
  })
  if (fresh.length) await db.from('work_orders').insert(fresh)

  // 订单后来取消、清洁单还没做的，标记已取消
  const { data: pend } = await db.from('work_orders').select('id, reservation_id').eq('type', '清洁').not('reservation_id', 'is', null).in('status', ['待派单', '已派单'])
  let cancelled = 0
  if (pend?.length) {
    const { data: rs } = await db.from('reservations').select('id, status').in('id', pend.map((o) => o.reservation_id))
    const dead = new Set((rs ?? []).filter((r) => !active(r.status)).map((r) => Number(r.id)))
    const ids = pend.filter((o) => dead.has(Number(o.reservation_id))).map((o) => o.id)
    if (ids.length) { await db.from('work_orders').update({ status: '已取消' }).in('id', ids); cancelled = ids.length }
  }
  return { created: fresh.length, noCleaner: fresh.filter((o) => !o.assigned_to).length, cancelled }
}
