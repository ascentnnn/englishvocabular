import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'
import './lib/prefs'

// Один основной адрес: у каждого адреса свои cookies, и вход на www или .icu не виден на englishvocabular.org.
// .icu к тому же блокируется на iPhone. Запасной *.workers.dev не трогаем.
const MAIN_HOST = 'englishvocabular.org'
const h = location.hostname
if (h === 'www.' + MAIN_HOST || h === 'englishvocabular.icu' || h === 'www.englishvocabular.icu') {
  location.replace('https://' + MAIN_HOST + location.pathname + location.search + location.hash)
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
