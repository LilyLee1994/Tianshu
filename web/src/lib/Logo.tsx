// 天枢的 logo：「枢」是转轴，天枢是北斗的第一颗、指路的那颗星。
// 图形 = 一颗竖向拉长的四角星（星）+ 一圈细环和四个刻点（轴、罗盘），简洁、稳，像一枚徽章。
const SPARK = 'M0,-1 C.1,-.3 .3,-.1 1,0 C.3,.1 .1,.3 0,1 C-.1,.3 -.3,.1 -1,0 C-.3,-.1 -.1,-.3 0,-1Z'

// 小图标：翠绿渐变圆角方块 + 白色线稿
export function LogoMark({ size = 36, id = 'lm' }: { size?: number; id?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="天枢">
      <defs><linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#22b98a" /><stop offset="1" stopColor="#077a57" /></linearGradient></defs>
      <rect width="64" height="64" rx="18" fill={`url(#${id}-bg)`} />
      <circle cx="32" cy="32" r="21" fill="none" stroke="#fff" strokeOpacity=".8" strokeWidth="1.3" />
      <path d={SPARK} transform="translate(32 32) scale(10.5 19)" fill="#fff" />
      <circle cx="32" cy="9" r="1.9" fill="#fff" /><circle cx="32" cy="55" r="1.9" fill="#fff" />
      <circle cx="9.5" cy="32" r="1.5" fill="#fff" /><circle cx="54.5" cy="32" r="1.5" fill="#fff" />
    </svg>
  )
}

// 登录页的大图：同一个图形放大，加上轨道和零星的小星
const TWINKLE: [number, number, number][] = [[14, 20, 2.2], [84, 16, 1.6], [90, 62, 2.4], [10, 74, 1.5], [70, 90, 1.8], [24, 92, 1.2]]
export function Constellation() {
  return (
    <svg className="constellation" viewBox="0 0 100 100" aria-hidden="true">
      <g fill="none" stroke="#1f9c73" strokeLinecap="round">
        <circle className="c-line" cx="50" cy="50" r="36" pathLength={100} strokeOpacity=".28" strokeWidth=".35" />
        <circle className="c-line" cx="50" cy="50" r="25" pathLength={100} strokeOpacity=".4" strokeWidth=".35" style={{ animationDelay: '.3s' }} />
        <ellipse className="c-line" cx="50" cy="50" rx="45" ry="13" pathLength={100} transform="rotate(-28 50 50)" strokeOpacity=".5" strokeWidth=".35" style={{ animationDelay: '.6s' }} />
      </g>
      <g className="c-star" style={{ animationDelay: '1s' }}>
        <path d={SPARK} transform="translate(50 50) scale(8 15)" fill="#0a7a56" />
        <circle cx="50" cy="14" r="1.1" fill="#0a7a56" /><circle cx="50" cy="86" r="1.1" fill="#0a7a56" />
        <circle cx="14" cy="50" r=".9" fill="#0a7a56" /><circle cx="86" cy="50" r=".9" fill="#0a7a56" />
        <circle cx="86.6" cy="29.6" r="2.1" fill="#34b68a" />
      </g>
      {TWINKLE.map(([x, y, r], i) => <path key={i} className="c-star" style={{ animationDelay: `${1.2 + i * .12}s` }} d={SPARK} transform={`translate(${x} ${y}) scale(${r})`} fill="#34b68a" />)}
    </svg>
  )
}
