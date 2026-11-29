// 全站表格：点表头可升序 / 降序（数字、金额、日期、状态/文字都支持）。纯 DOM 增强，页面代码无需改动。
// 只对“每行单元格数 = 表头列数”的普通表格生效；“操作”列、空表头不参与。
type St = { col: number; dir: 1 | -1 }
const state = new WeakMap<HTMLTableElement, St>()
const SKIP = /^(操作|选择|#)?$/

function shape(t: HTMLTableElement): { ths: HTMLTableCellElement[]; rows: HTMLTableRowElement[] } | null {
  const head = t.tHead?.rows[0]; const body = t.tBodies[0]
  if (!head || !body || t.dataset.nosort !== undefined) return null
  const ths = Array.from(head.cells)
  if (ths.some((h) => h.colSpan > 1)) return null
  const rows = Array.from(body.rows)
  if (rows.length < 2 || rows.some((r) => r.cells.length !== ths.length)) return null
  return { ths, rows }
}

const EMPTY = (s: string) => s === '' || /^[—–-]+$/.test(s)
const DATE = /^\d{2,4}[-/.]\d{1,2}([-/.]\d{1,2})?/
function num(s: string): number | null {
  if (DATE.test(s.trim())) return null // 日期按文字顺序比（yyyy-mm-dd 本身就是可排序的）
  const m = s.replace(/[,，\s]/g, '').match(/^[-−+]?[$¥￥]?[-−+]?\d+(\.\d+)?/)
  if (!m) return null
  return parseFloat(m[0].replace('−', '-').replace(/[$¥￥]/g, ''))
}

function sortTable(t: HTMLTableElement) {
  const st = state.get(t); const sh = shape(t); if (!st || !sh) return
  const body = t.tBodies[0]
  const vals = sh.rows.map((r) => (r.cells[st.col].textContent || '').trim())
  const nonEmpty = vals.filter((v) => !EMPTY(v))
  const numeric = nonEmpty.length > 0 && nonEmpty.every((v) => num(v) !== null)
  const idx = sh.rows.map((_, i) => i)
  idx.sort((a, b) => {
    const va = vals[a], vb = vals[b], ea = EMPTY(va), eb = EMPTY(vb)
    if (ea || eb) return ea && eb ? a - b : ea ? 1 : -1 // 空值永远排最后
    const c = numeric ? (num(va)! - num(vb)!) : va.localeCompare(vb, 'zh-Hans-CN', { numeric: true })
    return c ? c * st.dir : a - b
  })
  if (idx.every((v, i) => v === i)) return // 已经是这个顺序，避免触发多余的 DOM 变动
  idx.forEach((i) => body.appendChild(sh.rows[i]))
}

function decorate(t: HTMLTableElement) {
  const sh = shape(t); const st = state.get(t)
  const head = t.tHead?.rows[0]; if (!head) return
  Array.from(head.cells).forEach((h, i) => {
    const can = !!sh && !SKIP.test((h.textContent || '').trim())
    h.classList.toggle('sortable', can)
    if (can && st && st.col === i) h.dataset.sort = st.dir === 1 ? 'asc' : 'desc'; else delete h.dataset.sort
  })
}

let queued = false
function refresh() {
  if (queued) return; queued = true
  requestAnimationFrame(() => {
    queued = false
    document.querySelectorAll<HTMLTableElement>('table').forEach((t) => { sortTable(t); decorate(t) })
  })
}

export function installTableSort() {
  document.addEventListener('click', (e) => {
    const el = e.target as HTMLElement
    if (el.closest('input,button,select,a')) return
    const th = el.closest('thead th') as HTMLTableCellElement | null
    const t = th?.closest('table') as HTMLTableElement | null
    if (!th || !t || !th.classList.contains('sortable')) return
    const col = th.cellIndex; const cur = state.get(t)
    state.set(t, { col, dir: cur && cur.col === col && cur.dir === 1 ? -1 : 1 })
    sortTable(t); decorate(t)
  })
  new MutationObserver(refresh).observe(document.documentElement, { childList: true, subtree: true })
  refresh()
}
