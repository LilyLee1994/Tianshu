// 页面放着不动一段时间，就自动刷新一次，拿到最新数据（也会顺便用上新发布的版本）。
// 为了不丢用户正在填的内容，只有同时满足这些条件才刷新：
//   1. 连续 IDLE_MS 没有任何鼠标、键盘、触摸、滚动操作；
//   2. 这个页面自从打开以后，没有在任何输入框里填过、选过内容（包括搜索框和筛选）；
//   3. 没有弹窗开着；
//   满足条件时，放在别的标签页里也会刷新；从别的标签页切回来时也会马上检查一次。
const IDLE_MS = 5 * 60 * 1000
const CHECK_MS = 30 * 1000

export function installAutoRefresh() {
  let last = Date.now()
  let dirty = false
  const touch = () => { last = Date.now() }
  for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll']) window.addEventListener(e, touch, { passive: true, capture: true })
  for (const e of ['input', 'change']) window.addEventListener(e, () => { dirty = true }, true)
  const check = () => {
    if (dirty) return
    if (Date.now() - last < IDLE_MS) return
    if (document.querySelector('.modal-bg')) return
    window.location.reload()
  }
  window.setInterval(check, CHECK_MS)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check() })
}
