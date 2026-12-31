import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Loading from './lib/Loading'
import { AuthProvider, useAuth } from './lib/auth'
import Layout, { NAV } from './layout/Layout'
import Login from './pages/Login'
import Properties from './pages/Properties'
import Placeholder from './pages/Placeholder'
import Accounts from './pages/Accounts'
import Orders from './pages/Orders'
import Fees from './pages/Fees'
import Dashboard from './pages/Dashboard'
import Reviews from './pages/Reviews'
import Statements from './pages/Statements'
import Claims from './pages/Claims'
import Alerts from './pages/Alerts'
import Shifts from './pages/Shifts'
import ImportAccounts from './pages/ImportAccounts'
import Vault from './pages/Vault'
import DataCheck from './pages/DataCheck'
import MergePage from './pages/MergePage'
import Complaints from './pages/Complaints'
import WorkerApp from './pages/WorkerApp'
import Funds from './pages/Funds'
import Onboarding from './pages/Onboarding'
import Repairs from './pages/Repairs'

const PAGES: Record<string, React.ReactElement> = {
  '/': <Dashboard />, '/properties': <Properties />, '/orders': <Orders />, '/fees': <Fees />, '/accounts': <Accounts />, '/data': <DataCheck />, '/merge': <MergePage />, '/complaints': <Complaints />, '/reviews': <Reviews />, '/claims': <Claims />, '/alerts': <Alerts />, '/shifts': <Shifts />, '/import': <ImportAccounts />, '/vault': <Vault />, '/statements': <Statements />, '/company': <Funds />, '/onboarding': <Onboarding />, '/repairs': <Repairs />,
}

function Gate() {
  const { loading, profile } = useAuth()
  if (loading) return <Loading />
  if (!profile) return <Login />
  if (profile.role === 'repairman' || profile.role === 'cleaner') return <WorkerApp />
  return (
    <Routes>
      <Route element={<Layout />}>
        {NAV.filter((n) => n.roles.includes(profile.role)).map((n) => (
          <Route key={n.to} path={n.to} element={PAGES[n.to] ?? <Placeholder title={n.label} />} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return <BrowserRouter><AuthProvider><Gate /></AuthProvider></BrowserRouter>
}
