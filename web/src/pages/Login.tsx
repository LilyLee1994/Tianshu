import { useState, type FormEvent } from 'react'
import { useAuth } from '../lib/auth'
import { Constellation, LogoMark } from '../lib/Logo'

export default function Login() {
  const { signIn } = useAuth()
  const [account, setAccount] = useState('')
  const [pwd, setPwd] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr((await signIn(account, pwd)) ?? '')
    setBusy(false)
  }

  return (
    <div className="login-wrap">
      <section className="login-sky">
        <div className="login-brand"><LogoMark size={40} id="lg" /><div><b>天枢</b><span>房源运营平台</span></div></div>
        <Constellation />
      </section>
      <section className="login-pane">
        <form className="login-form" onSubmit={submit}>
          <h1>登录</h1>
          <p className="muted">用管理员给你的账号和密码。</p>
          <label>账号<input value={account} onChange={(e) => setAccount(e.target.value)} autoFocus autoComplete="username" /></label>
          <label>密码<input type="password" value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="current-password" /></label>
          {err && <div className="err">{err}</div>}
          <button className="primary" disabled={busy}>{busy ? '登录中…' : '登录'}</button>
          <p className="muted small">忘记密码请联系管理员重置。</p>
        </form>
      </section>
    </div>
  )
}
