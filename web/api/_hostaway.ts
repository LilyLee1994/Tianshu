const API = 'https://api.hostaway.com/v1'

export async function hostawayToken(): Promise<string> {
  const id = process.env.HOSTAWAY_ACCOUNT_ID, key = process.env.HOSTAWAY_API_KEY
  if (!id || !key) throw new Error('服务器还没配置 HOSTAWAY_ACCOUNT_ID 和 HOSTAWAY_API_KEY')
  const r = await fetch(`${API}/accessTokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: key, scope: 'general' }),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.access_token) throw new Error(`Hostaway 登录失败（${r.status}），请检查 Account ID 和 API Key`)
  return j.access_token as string
}

// Hostaway 限速约 15 次 / 10 秒，这里保守地每次间隔 ~700ms，遇到 429 等一下再试
let last = 0
export async function hostawayGet(t: string, path: string, retries = 3): Promise<any> {
  const wait = 700 - (Date.now() - last)
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  last = Date.now()
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 12000)
  let r: Response
  try { r = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${t}` }, signal: ctl.signal }) }
  catch { throw new Error(`Hostaway ${path.split('?')[0]} 超时`) }
  finally { clearTimeout(timer) }
  if (r.status === 429 && retries > 0) { await new Promise((x) => setTimeout(x, 5000)); return hostawayGet(t, path, retries - 1) }
  if (!r.ok) throw new Error(`Hostaway ${path.split('?')[0]} 失败（${r.status}）`)
  return r.json()
}

export async function hostawayAll(t: string, path: string, maxPages = 30): Promise<any[]> {
  const out: any[] = []
  for (let page = 0; page < maxPages; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const j = await hostawayGet(t, `${path}${sep}limit=100&offset=${page * 100}`)
    const rows: any[] = j.result ?? []
    out.push(...rows)
    if (rows.length < 100) break
  }
  return out
}

// 一套房有多个 Hostaway listing：额外的 listing 记在 property_listings 表（property_id 为空 = 已忽略）。
// 返回 hostaway_id → property_id（只含已归属的）；ignored 是被标记为忽略的 listing。
export async function extraListings(db: any): Promise<{ map: Map<number, number>; ignored: Set<number> }> {
  const map = new Map<number, number>(); const ignored = new Set<number>()
  const { data, error } = await db.from('property_listings').select('hostaway_id, property_id')
  if (error) return { map, ignored } // 表还没建（迁移 079 没跑）就当没有，不影响原有同步
  for (const r of data ?? []) { if (r.property_id) map.set(Number(r.hostaway_id), Number(r.property_id)); else ignored.add(Number(r.hostaway_id)) }
  return { map, ignored }
}

// 在房源数据里找 Airbnb / Booking 链接（字段名不固定，所以把所有文字字段扫一遍）
export function findLinks(l: Record<string, unknown>) {
  let airbnb: string | null = null, booking: string | null = null
  const walk = (v: unknown, depth: number) => {
    if (depth > 4 || v === null || v === undefined) return
    if (typeof v === 'string') {
      const m = v.match(/https?:\/\/[^\s"']+/)
      const u = m?.[0]
      if (!u) return
      if (!airbnb && /airbnb\.[a-z.]+\/rooms\/\d+/i.test(u)) airbnb = u.split('?')[0]
      if (!booking && /booking\.com\/hotel\//i.test(u)) booking = u.split('?')[0]
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1))
    else if (typeof v === 'object') Object.values(v as object).forEach((x) => walk(x, depth + 1))
  }
  walk(l, 0)
  if (!airbnb) {
    for (const [k, v] of Object.entries(l)) {
      if (/airbnb/i.test(k) && /id$/i.test(k) && /^\d{6,}$/.test(String(v ?? ''))) { airbnb = `https://www.airbnb.com/rooms/${v}`; break }
    }
  }
  return { airbnb, booking }
}

