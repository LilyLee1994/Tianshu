import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { ROLE_LABEL, useAuth, type Role } from '../lib/auth'
import { LogoMark } from '../lib/Logo'
import NavIcon from '../lib/navIcons'

const ALL: Role[] = ['admin', 'assistant', 'ops', 'finance']
const NO_FIN: Role[] = ['admin', 'assistant', 'ops']
const WITH_ONB: Role[] = ['admin', 'assistant', 'ops', 'onboarding']   // 财务只看款项，其余业务页面不开放
// g = 分组：不同组之间留一道空隙
export const NAV: { to: string; label: string; roles: Role[]; icon: string; g: number }[] = [
  { to: '/', label: '总览', roles: [...ALL, 'onboarding'], icon: 'dashboard', g: 0 },
  { to: '/properties', label: '房源档案', roles: WITH_ONB, icon: 'properties', g: 1 },
  { to: '/orders', label: '清洁单', roles: NO_FIN, icon: 'orders', g: 1 },
  { to: '/repairs', label: '维修', roles: ['admin', 'assistant', 'ops', 'finance'], icon: 'repairs', g: 1 },
  { to: '/onboarding', label: '新房源上线', roles: WITH_ONB, icon: 'onboarding', g: 1 },
  { to: '/merge', label: '合并重复房源', roles: ['assistant'], icon: 'data', g: 1 },
  { to: '/complaints', label: '客诉', roles: NO_FIN, icon: 'alerts', g: 2 },
  { to: '/alerts', label: '订单异常', roles: NO_FIN, icon: 'alerts', g: 2 },
  { to: '/claims', label: '索赔', roles: NO_FIN, icon: 'claims', g: 2 },
  { to: '/reviews', label: '差评', roles: NO_FIN, icon: 'reviews', g: 2 },
  { to: '/shifts', label: '排班', roles: WITH_ONB, icon: 'shifts', g: 2 },
  { to: '/statements', label: '房东结算', roles: ALL, icon: 'statements', g: 3 },
  { to: '/company', label: '公司款项', roles: ALL, icon: 'company', g: 3 },
  { to: '/fees', label: '清洁费', roles: ['admin'], icon: 'fees', g: 3 },
  { to: '/accounts', label: '账号与分配', roles: ['admin'], icon: 'accounts', g: 4 },
  { to: '/vault', label: '账号库', roles: [...ALL, 'onboarding'], icon: 'vault', g: 4 },
  { to: '/import', label: '导入旧表', roles: ['admin'], icon: 'import', g: 4 },
  { to: '/data', label: '同步数据检查', roles: ['admin'], icon: 'data', g: 4 },
]

export default function Layout() {
  const { profile, signOut } = useAuth()
  const [pw, setPw] = useState<string | null>(null)
  const [pwMsg, setPwMsg] = useState('')
  if (!profile) return null
  const savePw = async () => {
    if ((pw ?? '').length < 8) { setPwMsg('密码至少 8 位。'); return }
    const { error } = await supabase.auth.updateUser({ password: pw! })
    if (error) { setPwMsg(`修改失败：${error.message}`); return }
    setPw(null); setPwMsg('')
    alert('密码已修改。')
  }
  return (
    <div className="shell">
      <aside>
        <div className="brand"><LogoMark size={38} id="sb" /><div><b>天枢</b><span>房源运营中台</span></div></div>
        <nav>
          {NAV.filter((n) => n.roles.includes(profile.role)).map((n, i, arr) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => (isActive ? 'on' : '') + (i > 0 && arr[i - 1].g !== n.g ? ' gap' : '')}><NavIcon name={n.icon} />{n.label}</NavLink>
          ))}
        </nav>
        <div className="me">
          <div className="me-who"><i>{profile.name.slice(0, 1)}</i><div><b>{profile.name}</b><span>{ROLE_LABEL[profile.role]}</span></div></div>
          <div className="me-btns"><button onClick={() => { setPw(''); setPwMsg('') }}>修改密码</button><button onClick={signOut}>退出登录</button></div>
        </div>
      </aside>
      <main><Outlet /></main>
      {pw !== null && (
        <div className="modal-bg" onClick={() => setPw(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>修改密码</h2>
            <label>新密码（至少 8 位）<input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            {pwMsg && <div className="err">{pwMsg}</div>}
            <div className="btn-row"><button className="primary small-btn" onClick={savePw}>保存</button><button className="ghost" onClick={() => setPw(null)}>取消</button></div>
          </div>
        </div>
      )}
    </div>
  )
}
