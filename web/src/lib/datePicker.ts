// 全站日期选择：拦截原生 date / month 输入框的弹出，改为自绘日历（值写回原 input，页面代码无需改动）
let pop: HTMLDivElement | null = null
let cur: HTMLInputElement | null = null
let vy = 0, vm = 0 // 当前翻到的年、月(0-11)

const p2 = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, m: number, d: number) => `${y}-${p2(m + 1)}-${p2(d)}`
const todayStr = () => { const t = new Date(); return ymd(t.getFullYear(), t.getMonth(), t.getDate()) }

function close() { pop?.remove(); pop = null; cur?.classList.remove('sel-open'); cur = null }

function pick(inp: HTMLInputElement, v: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inp, v)
  inp.dispatchEvent(new Event('input', { bubbles: true }))
  inp.dispatchEvent(new Event('change', { bubbles: true }))
  close(); inp.focus()
}

function render() {
  if (!pop || !cur) return
  const inp = cur, isMonth = inp.type === 'month'
  const val = inp.value, min = inp.min, max = inp.max
  const ok = (s: string) => (!min || s >= min.slice(0, s.length)) && (!max || s <= max.slice(0, s.length))
  let h = `<div class="dp-head"><button type="button" data-nopending data-a="prev">‹</button><span class="dp-title">${vy}年${isMonth ? '' : (vm + 1) + '月'}</span><button type="button" data-nopending data-a="next">›</button></div>`
  if (isMonth) {
    h += '<div class="dp-months">'
    for (let m = 0; m < 12; m++) {
      const s = `${vy}-${p2(m + 1)}`
      h += `<button type="button" data-nopending class="dp-m${s === val ? ' on' : ''}${s === todayStr().slice(0, 7) ? ' today' : ''}" data-v="${s}"${ok(s) ? '' : ' disabled'}>${m + 1}月</button>`
    }
    h += '</div>'
  } else {
    h += '<div class="dp-grid">' + ['日', '一', '二', '三', '四', '五', '六'].map(w => `<i>${w}</i>`).join('')
    const first = new Date(vy, vm, 1).getDay(), days = new Date(vy, vm + 1, 0).getDate(), td = todayStr()
    for (let i = 0; i < first; i++) h += '<span></span>'
    for (let d = 1; d <= days; d++) {
      const s = ymd(vy, vm, d)
      h += `<button type="button" data-nopending class="dp-d${s === val ? ' on' : ''}${s === td ? ' today' : ''}" data-v="${s}"${ok(s) ? '' : ' disabled'}>${d}</button>`
    }
    h += '</div>'
  }
  h += `<div class="dp-foot">${inp.required ? '<span></span>' : '<button type="button" data-nopending data-a="clear">清除</button>'}<button type="button" data-nopending data-a="today">${isMonth ? '本月' : '今天'}</button></div>`
  pop.innerHTML = h
}

function open(inp: HTMLInputElement) {
  close()
  cur = inp; inp.classList.add('sel-open')
  const base = inp.value ? new Date(inp.type === 'month' ? inp.value + '-01' : inp.value + 'T00:00') : new Date()
  const b = isNaN(base.getTime()) ? new Date() : base
  vy = b.getFullYear(); vm = b.getMonth()
  const el = document.createElement('div'); el.className = 'dp-pop'
  el.addEventListener('mousedown', e => {
    e.preventDefault(); e.stopPropagation()
    const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null
    if (!t || t.disabled || !cur) return
    const a = t.dataset.a
    if (t.dataset.v) { pick(cur, t.dataset.v); return }
    if (a === 'clear') { pick(cur, ''); return }
    if (a === 'today') { const n = todayStr(); pick(cur, cur.type === 'month' ? n.slice(0, 7) : n); return }
    const step = a === 'next' ? 1 : -1
    if (cur.type === 'month') vy += step
    else { vm += step; if (vm < 0) { vm = 11; vy-- } else if (vm > 11) { vm = 0; vy++ } }
    render()
  })
  document.body.appendChild(el); pop = el
  render()
  const r = inp.getBoundingClientRect()
  const w = el.offsetWidth, h = el.offsetHeight
  const up = window.innerHeight - r.bottom < h + 12 && r.top > window.innerHeight - r.bottom
  el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px'
  el.style.top = Math.max(8, up ? r.top - h - 6 : r.bottom + 6) + 'px'
}

const usable = (t: EventTarget | null) => {
  const i = (t as HTMLElement | null)?.closest?.('input') as HTMLInputElement | null
  return i && (i.type === 'date' || i.type === 'month') && !i.disabled && !i.readOnly ? i : null
}

export function installDatePicker() {
  document.addEventListener('mousedown', e => {
    const i = usable(e.target)
    if (i) { e.preventDefault(); i.focus(); cur === i ? close() : open(i); return }
    if (pop && !pop.contains(e.target as Node)) close()
  }, true)
  document.addEventListener('keydown', e => {
    if (!pop) return
    if (e.key === 'Escape' || e.key === 'Tab') close()
  }, true)
  window.addEventListener('resize', close)
  window.addEventListener('scroll', e => { if (pop && !pop.contains(e.target as Node)) close() }, true)
}
