import { adminClient, requireAdmin, type Req, type Res } from './_lib.js'
import { hostawayAll, hostawayToken } from './_hostaway.js'

// Hostaway 房源 ↔ 房源档案 手动配对（管理员）
//   action=list：返回 Hostaway 里还没关联到任何档案的房源，和还没关联 Hostaway 的档案
//   action=link：把某个 Hostaway 房源关联到某个档案，并把之前没归属的订单、评价补上房源
export default async function handler(req: Req, res: Res) {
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
    const t = await hostawayToken()
    const listings = await hostawayAll(t, '/listings', 10)
    const { data: props } = await db.from('properties').select('id, name, hostaway_id, legacy')
    const known = new Set((props ?? []).filter((p) => p.hostaway_id).map((p) => Number(p.hostaway_id)))
    const hostaway = listings.filter((l) => l.id && !known.has(Number(l.id))).map((l) => ({
      id: Number(l.id), internal: l.internalListingName ?? '', name: l.name ?? '', external: l.externalListingName ?? '',
    }))
    const unlinked = (props ?? []).filter((p) => !p.hostaway_id).map((p) => ({ id: p.id as number, name: String(p.name), legacy: !!p.legacy }))
    res.status(200).json({ hostaway, unlinked, total: listings.length })
  } catch (e) {
    res.status(500).json({ error: (e as Error).message })
  }
}
