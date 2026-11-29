// 天枢 = 北斗七星的第一颗（Dubhe）。logo 就是北斗：勺口四颗 + 勺柄三颗，天枢这颗用金色。
// 坐标在 64×64 的格子里，logo 小图标和登录页的大星图共用同一份。
export const STARS = {
  dubhe: [47, 19],   // 天枢
  merak: [51, 36],   // 天璇
  phecda: [35, 40],  // 天玑
  megrez: [31, 24],  // 天权
  alioth: [23, 26],  // 玉衡
  mizar: [15, 34],   // 开阳
  alkaid: [9, 46],   // 摇光
} as const
const P = STARS
export const PATH = [P.alkaid, P.mizar, P.alioth, P.megrez, P.dubhe, P.merak, P.phecda, P.megrez].map((p) => p.join(',')).join(' ')

// 四角星：天枢这颗用它，比圆点更像“闪”
const SPARK = 'M0,-1 C.13,-.34 .34,-.13 1,0 C.34,.13 .13,.34 0,1 C-.13,.34 -.34,.13 -1,0 C-.34,-.13 -.13,-.34 0,-1Z'
export function Sparkle({ x, y, r, fill = '#fff3c9' }: { x: number; y: number; r: number; fill?: string }) {
  return <path d={SPARK} transform={`translate(${x} ${y}) scale(${r})`} fill={fill} />
}

export function LogoMark({ size = 36, id = 'lm' }: { size?: number; id?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="天枢">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7b5cd6" /><stop offset="1" stopColor="#ee7fa6" /></linearGradient>
        <radialGradient id={`${id}-glow`}><stop offset="0" stopColor="#fff3c9" stopOpacity=".75" /><stop offset="1" stopColor="#fff3c9" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill={`url(#${id}-bg)`} />
      <circle cx={P.dubhe[0]} cy={P.dubhe[1]} r="12" fill={`url(#${id}-glow)`} />
      <polyline points={PATH} fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
      {([P.merak, P.phecda, P.megrez, P.alioth, P.mizar, P.alkaid] as const).map((s, i) => <circle key={i} cx={s[0]} cy={s[1]} r={i < 3 ? 2.5 : 2} fill="#fff" />)}
      <Sparkle x={P.dubhe[0]} y={P.dubhe[1]} r={8} />
    </svg>
  )
}

// 登录页左边的大星图：线条画一遍，星星依次亮起，天枢最后亮
const DUST: [number, number, number][] = [[6, 8, .8], [18, 14, .6], [27, 6, .7], [40, 9, .6], [57, 11, .8], [60, 26, .6], [58, 48, .7], [44, 54, .6], [27, 53, .8], [14, 57, .6], [5, 26, .6], [36, 31, .5], [22, 42, .5], [53, 27, .5], [42, 47, .5], [13, 17, .5]]
export function Constellation() {
  const stars = [P.alkaid, P.mizar, P.alioth, P.megrez, P.phecda, P.merak] as const
  return (
    <svg className="constellation" viewBox="0 0 64 64" aria-hidden="true">
      <defs><radialGradient id="cg"><stop offset="0" stopColor="#fff3c9" stopOpacity=".8" /><stop offset="1" stopColor="#fff3c9" stopOpacity="0" /></radialGradient></defs>
      {DUST.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r * .35} fill="#fff" opacity=".55" />)}
      <polyline className="c-line" points={PATH} pathLength={100} fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth=".3" strokeLinejoin="round" strokeLinecap="round" />
      {stars.map((s, i) => <circle key={i} className="c-star" style={{ animationDelay: `${.25 + i * .18}s` }} cx={s[0]} cy={s[1]} r={i < 4 ? .8 : .68} fill="#fff" />)}
      <circle className="c-star c-dubhe" style={{ animationDelay: '1.5s' }} cx={P.dubhe[0]} cy={P.dubhe[1]} r="4.4" fill="url(#cg)" />
      <g className="c-star" style={{ animationDelay: '1.5s' }}><Sparkle x={P.dubhe[0]} y={P.dubhe[1]} r={3.4} /></g>
      <g className="c-star" style={{ animationDelay: '1.8s' }}>
        <line x1={P.dubhe[0] + 2} y1={P.dubhe[1] - 2} x2={P.dubhe[0] + 6} y2={P.dubhe[1] - 6} stroke="#fff" strokeWidth=".25" strokeOpacity=".85" />
        <text x={P.dubhe[0] + 6.8} y={P.dubhe[1] - 5.6} fontSize="2.6" fill="#fff">天枢</text>
      </g>
    </svg>
  )
}
