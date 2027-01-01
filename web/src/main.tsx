import './lib/pending'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { installSelectMenu } from './lib/selectMenu'
import { installDatePicker } from './lib/datePicker'
import { installTableSort } from './lib/tableSort'
import { installAutoRefresh } from './lib/autoRefresh'
installSelectMenu()
installDatePicker()
installTableSort()
installAutoRefresh()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
