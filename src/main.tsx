import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './i18n'
import './index.css'
import App from './App.tsx'
import { DisplayScaleProvider } from './theme/DisplayScaleProvider'
import { ThemeProvider } from './theme/ThemeProvider'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <DisplayScaleProvider>
        <App />
      </DisplayScaleProvider>
    </ThemeProvider>
  </StrictMode>,
)
