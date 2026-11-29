// 全站下拉框：拦截原生 <select> 的弹出，改为自绘的选项列表（值仍写回原 select，页面代码无需改动）
let menu: HTMLDivElement | null = null
let cur: HTMLSelectElement | null = null
let idx = -1

function close() {
  menu?.remove(); menu = null
  cur?.classList.remove('sel-open'); cur = null
}

function pick(sel: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  setter.call(sel, value)
  sel.dispatchEvent(new Event('input', { bubbles: true }))
  sel.dispatchEvent(new Event('change', { bubbles: true }))
}

function items() { return menu ? Array.from(menu.querySelectorAll<HTMLElement>('.sel-item:not(.dis)')) : [] }
function hilite(i: number) {
  const list = items(); if (!list.length) return
  idx = (i + list.length) % list.length
  list.forEach((el, k) => el.classList.toggle('hl', k === idx))
  list[idx].scrollIntoView({ block: 'nearest' })
}

function open(sel: HTMLSelectElement) {
  close()
  cur = sel; sel.classList.add('sel-open')
  const m = document.createElement('div'); m.className = 'sel-menu'
  Array.from(sel.options).forEach(o => {
    if (o.hidden) return
    const it = document.createElement('div')
    it.className = 'sel-item' + (o.selected ? ' on' : '') + (o.disabled ? ' dis' : '')
    it.textContent = o.text
    it.dataset.v = o.value
    if (!o.disabled) it.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); pick(sel, o.value); close(); sel.focus() })
    m.appendChild(it)
  })
  document.body.appendChild(m); menu = m
  const r = sel.getBoundingClientRect()
  m.style.minWidth = r.width + 'px'
  const h = Math.min(m.scrollHeight, 288)
  const below = window.innerHeight - r.bottom
  const up = below < h + 12 && r.top > below
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - m.offsetWidth - 8)) + 'px'
  m.style.top = (up ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px'
  m.style.maxHeight = (up ? Math.min(288, r.top - 14) : Math.min(288, below - 14)) + 'px'
  const list = items(); idx = Math.max(0, list.findIndex(el => el.classList.contains('on')))
  hilite(idx)
}

const usable = (t: EventTarget | null) => {
  const s = (t as HTMLElement | null)?.closest?.('select') as HTMLSelectElement | null
  return s && !s.multiple && !s.disabled && s.size <= 1 ? s : null
}

export function installSelectMenu() {
  document.addEventListener('mousedown', e => {
    const s = usable(e.target)
    if (s) { e.preventDefault(); s.focus(); cur === s ? close() : open(s); return }
    if (menu && !menu.contains(e.target as Node)) close()
  }, true)
  document.addEventListener('keydown', e => {
    if (menu) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return }
      if (e.key === 'ArrowDown') { e.preventDefault(); hilite(idx + 1); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); hilite(idx - 1); return }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const v = items()[idx]?.dataset.v; if (cur && v !== undefined) pick(cur, v); const s = cur; close(); s?.focus(); return }
      if (e.key === 'Tab') { close(); return }
    } else {
      const s = usable(e.target)
      if (s && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(s) }
    }
  }, true)
  window.addEventListener('resize', close)
  window.addEventListener('scroll', e => { if (menu && !menu.contains(e.target as Node)) close() }, true)
}
