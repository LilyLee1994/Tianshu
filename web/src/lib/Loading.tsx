// 全屏加载动画：中间是天枢 logo（中间的四角星忽明忽暗），外面一圈倾斜的椭圆轨道，一颗纯色小球绕着轨道转。
// 延迟 150 毫秒才出现，加载很快时不会闪一下
const SPARK = 'M0,-1 C.1,-.3 .3,-.1 1,0 C.3,.1 .1,.3 0,1 C-.1,.3 -.3,.1 -1,0 C-.3,-.1 -.1,-.3 0,-1Z'
export default function Loading({ text = '加载中' }: { text?: string }) {
  return (
    <div className="loading-screen" role="status" aria-live="polite">
      <div className="loading-box">
        <svg className="loading-planet" width="128" height="128" viewBox="0 0 128 128" aria-hidden="true">
          <defs><linearGradient id="ld-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#22b98a" /><stop offset="1" stopColor="#077a57" /></linearGradient></defs>
          <g transform="rotate(-24 64 64)">
            <ellipse cx="64" cy="64" rx="59" ry="23" fill="none" stroke="#9fd9bf" strokeWidth="1.3" />
            <circle r="5" fill="#0a7a56">
              <animateMotion dur="2.2s" repeatCount="indefinite" path="M5,64 a59,23 0 1,0 118,0 a59,23 0 1,0 -118,0" />
            </circle>
          </g>
          <g transform="translate(32 32) scale(1)">
            <rect width="64" height="64" rx="18" fill="url(#ld-bg)" />
            <circle cx="32" cy="32" r="21" fill="none" stroke="#fff" strokeOpacity=".8" strokeWidth="1.3" />
            <path className="loading-star" d={SPARK} transform="translate(32 32) scale(10.5 19)" fill="#fff" />
            <circle cx="32" cy="9" r="1.9" fill="#fff" /><circle cx="32" cy="55" r="1.9" fill="#fff" />
            <circle cx="9.5" cy="32" r="1.5" fill="#fff" /><circle cx="54.5" cy="32" r="1.5" fill="#fff" />
          </g>
        </svg>
        <div className="loading-text">{text}<span className="loading-dots"><em>.</em><em>.</em><em>.</em></span></div>
      </div>
    </div>
  )
}
