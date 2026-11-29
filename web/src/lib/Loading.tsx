// 全屏加载动画：一颗行星沿着倾斜的星轨绕着中间的星转。延迟 150 毫秒才出现，加载很快时不会闪一下
const SPARK = 'M0,-1 C.1,-.3 .3,-.1 1,0 C.3,.1 .1,.3 0,1 C-.1,.3 -.3,.1 -1,0 C-.3,-.1 -.1,-.3 0,-1Z'
export default function Loading({ text = '加载中' }: { text?: string }) {
  return (
    <div className="loading-screen" role="status" aria-live="polite">
      <div className="loading-box">
        <svg className="loading-planet" width="120" height="120" viewBox="0 0 96 96" aria-hidden="true">
          <defs><radialGradient id="ld-p" cx=".35" cy=".35"><stop offset="0" stopColor="#8ce3bf" /><stop offset="1" stopColor="#0a7a56" /></radialGradient></defs>
          <g transform="rotate(-24 48 48)">
            <ellipse cx="48" cy="48" rx="40" ry="15" fill="none" stroke="#9fd9bf" strokeWidth="1.2" />
            <circle r="5" fill="url(#ld-p)">
              <animateMotion dur="2.4s" repeatCount="indefinite" path="M8,48 a40,15 0 1,0 80,0 a40,15 0 1,0 -80,0" />
            </circle>
          </g>
          <path className="loading-star" d={SPARK} transform="translate(48 48) scale(7 13)" fill="#0a7a56" />
        </svg>
        <div className="loading-text">{text}<span className="loading-dots"><em>.</em><em>.</em><em>.</em></span></div>
      </div>
    </div>
  )
}
