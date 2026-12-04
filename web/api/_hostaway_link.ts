import { adminClient, requireAdmin, type Req, type Res } from './_lib.js'
import { hostawayAll, hostawayGet, hostawayToken, extraListings, findLinks } from './_hostaway.js'

// Hostaway 房源 ↔ 房源档案 手动配对（管理员）
//   action=list：返回 Hostaway 里还没关联到任何档案的房源，和还没关联 Hostaway 的档案
//   action=create：Hostaway 里有、系统里没有的房源，直接按 Hostaway 的名字新建一条档案（助理之后在房源档案里分配）
//   action=link：把某个 Hostaway 房源关联到某个档案，并把之前没归属的订单、评价补上房源
export async function linkHandler(req: Req, res: Res) {
  try {
    const db = adminClient()
    if (!(await requireAdmin(req, res, db))) return
    const action = req.body?.action
    if (action === 'link') {
      const pid = Number(req.body?.property_id), hid = Number(req.body?.hostaway_id)
      if (!pid || !hid) { res.status(400).json({ error: '缺少房源或 Hostaway ID' }); return }
      const { data: used } = await db.from('properties').select('id, name').eq('hostaway_id', hid).neq('id', pid).limit(1)
      if (used?.length) { res.status(400).json({ error: `这个 Hostaway 房源已经关联了「${used[0].name}」` }); return }
      const { error } = await db.from('properties').update({ hostaway_id: hid, hostaway_synced_at: new Date().toISOString() }).eq('id', pid)
      if (error) { res.status(400).json({ error: error.message }); return }
      const a = await db.from('reservations').update({ property_id: pid }).eq('listing_id', hid).is('property_id', null)
      const b = await db.from('reviews').update({ property_id: pid }).eq('listing_id', hid).is('property_id', null)
      res.status(200).json({ ok: true, warn: a.error?.message || b.error?.message || null })
      return
    }
    if (action === 'addlisting') {  // 把这个 Hostaway listing 并入一套已有房源（同一套房的另一个 listing）
      const pid = Number(req.body?.property_id), hid = Number(req.body?.hostaway_id)
      if (!pid || !hid) { res.status(400).json({ error: '缺少房源或 Hostaway ID' }); return }
      const { data: used } = await db.from('properties').select('id, name').eq('hostaway_id', hid).limit(1)
      if (used?.length) { res.status(400).json({ error: `这个 Hostaway 房源已经是「${used[0].name}」的主 listing` }); return }
      let extra: Record<string, unknown> = {}
      try {   // 顺便取这个 listing 自己的 Airbnb / Booking 链接和名字，在档案里显示
        const j = await hostawayGet(await hostawayToken(), `/listings/${hid}`)
        const l = (j?.result ?? j) as Record<string, unknown>
        const lk = findLinks(l)
        extra = { airbnb_url: lk.airbnb, booking_url: lk.booking, name: String(l.name ?? l.internalListingName ?? '') || null }
      } catch { /* 取不到不影响并入，下次同步会补上 */ }
      const { error } = await db.from('property_listings').upsert({ hostaway_id: hid, property_id: pid, ...extra }, { onConflict: 'hostaway_id' })
      if (error) { res.status(400).json({ error: /schema cache|does not exist/i.test(error.message) ? `表还没生效：${error.message}（跑过迁移 079 后在 SQL Editor 再执行 notify pgrst, 'reload schema'; 刷新接口缓存）` : error.message }); return }
      const a = await db.from('reservations').update({ property_id: pid }).eq('listing_id', hid).is('property_id', null)
      const b = await db.from('reviews').update({ property_id: pid }).eq('listing_id', hid).is('property_id', null)
      res.status(200).json({ ok: true, warn: a.error?.message || b.error?.message || null })
      return
    }
    if (action === 'ignore') {  // 标记忽略：重复或已下架的 listing，同步时不再提示
      const hid = Number(req.body?.hostaway_id)
      if (!hid) { res.status(400).json({ error: '缺少 Hostaway ID' }); return }
      const { error } = await db.from('property_listings').upsert({ hostaway_id: hid, property_id: null, note: '已忽略' }, { onConflict: 'hostaway_id' })
      if (error) { res.status(400).json({ error: /schema cache|does not exist/i.test(error.message) ? `表还没生效：${error.message}（跑过迁移 079 后在 SQL Editor 再执行 notify pgrst, 'reload schema'; 刷新接口缓存）` : error.message }); return }
      res.status(200).json({ ok: true })
      return
    }
    if (action === 'create') {
      const hid = Number(req.body?.hostaway_id), name = String(req.body?.name ?? '').trim()
      if (!hid || !name) { res.status(400).json({ error: '缺少 Hostaway ID 或房源名称' }); return }
      const { data: used } = await db.from('properties').select('id, name').eq('hostaway_id', hid).limit(1)
      if (used?.length) { res.status(400).json({ error: `这个 Hostaway 房源已经关联了「${used[0].name}」` }); return }
      const { data: ins, error } = await db.from('properties').insert({ name, address: String(req.body?.address ?? '').trim() || null, hostaway_id: hid, hostaway_synced_at: new Date().toISOString() }).select('id').single()
      if (error || !ins) { res.status(400).json({ error: error?.code === '23505' ? `档案里已经有叫「${name}」的房源了` : (error?.message ?? '新建失败') }); return }
      const a = await db.from('reservations').update({ property_id: ins.id }).eq('listing_id', hid).is('property_id', null)
      const b = await db.from('reviews').update({ property_id: ins.id }).eq('listing_id', hid).is('property_id', null)
      res.status(200).json({ ok: true, warn: a.error?.message || b.error?.message || null })
      return
    }
    // action=list
    const t = await hostawayToken()
    const listings = await hostawayAll(t, '/listings', 10)
    const { data: props } = await db.from('properties').select('id, name, hostaway_id, legacy')
    const ex = await extraListings(db)
    const known = new Set([...(props ?? []).filter((p) => p.hostaway_id).map((p) => Number(p.hostaway_id)), ...ex.map.keys(), ...ex.ignored])
    const byName = new Map((props ?? []).filter((p) => p.hostaway_id).map((p) => [String(p.name).trim().toLowerCase(), { id: p.id as number, name: String(p.name), hostaway_id: Number(p.hostaway_id) }]))
    const hostaway = listings.filter((l) => l.id && !known.has(Number(l.id))).map((l) => ({
      id: Number(l.id), internal: l.internalListingName ?? '', name: l.name ?? '', external: l.externalListingName ?? '', address: l.address ?? l.publicAddress ?? '',
      // 档案里已有同名房源、并且已经关联了另一个 Hostaway ID：多半是 Hostaway 里重复建了房源
      dup: [l.internalListingName, l.name].map((x) => byName.get(String(x ?? '').trim().toLowerCase())).find(Boolean) ?? null,
    }))
    const unlinked = (props ?? []).filter((p) => !p.hostaway_id).map((p) => ({ id: p.id as number, name: String(p.name), legacy: !!p.legacy }))
    res.status(200).json({ hostaway, unlinked, total: listings.length })
  } catch (e) {
    res.status(500).json({ error: (e as Error).message })
  }
}
