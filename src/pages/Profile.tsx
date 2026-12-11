import { useState } from 'react'
import { api } from '../lib/api'
import { downloadZip } from '../lib/backup'
import { Icon, useToast , PasswordInput } from '../components/ui'
import { useMe } from '../App'
import { getPrefs, setPrefs, type Prefs } from '../lib/prefs'
import { speak } from '../lib/dict'
import { parseImportFile, runImport, type ImportFile } from '../lib/importer'
import { plural } from '../lib/api'
import { getLang, setLang, LANGS } from '../lib/lang'

export function ProfilePage() {
  const { me } = useMe()
  const toast = useToast()
  const [oldPassword, setOld] = useState('')
  const [newPassword, setNew] = useState('')
  const [progress, setProgress] = useState('')
  const [prefs, setP] = useState<Prefs>(getPrefs())
  const upd = (patch: Partial<Prefs>) => setP(setPrefs(patch))
  const change = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api('/auth/password', { body: { oldPassword, newPassword } })
      setOld('')
      setNew('')
      toast('Пароль изменён')
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  const zip = async () => {
    try {
      await downloadZip('me', setProgress)
      toast('Архив скачан')
    } catch (e: any) {
      setProgress('')
      toast(e.message, true)
    }
  }
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <div className="page-head">
        <h1>Профиль и настройки</h1>
      </div>
      <section className="block panel pad settings">
        <h2>Оформление</h2>
        <div className="set-row">
          <div>
            <b>Тема</b>
            <p className="muted small">Светлая, тёмная или как на устройстве.</p>
          </div>
          <div className="seg" role="group" aria-label="Тема">
            {(['light', 'dark', 'auto'] as const).map((t) => (
              <button key={t} className={prefs.theme === t ? 'on' : ''} aria-pressed={prefs.theme === t} onClick={() => upd({ theme: t })}>
                {t === 'light' ? 'Светлая' : t === 'dark' ? 'Тёмная' : 'Как в системе'}
              </button>
            ))}
          </div>
        </div>
        <div className="set-row">
          <div>
            <b>Цвет кнопок</b>
            <p className="muted small">Главные кнопки, выделение и свечение.</p>
          </div>
          <div className="swatches" role="group" aria-label="Цвет кнопок">
            {([
              ['blue', 'Синий'],
              ['green', 'Зелёный'],
              ['orange', 'Оранжевый'],
              ['violet', 'Фиолетовый'],
              ['pink', 'Розовый'],
            ] as const).map(([k, label]) => (
              <button key={k} className={'swatch sw-' + k + (prefs.accent === k ? ' on' : '')} aria-pressed={prefs.accent === k} aria-label={label} title={label} onClick={() => upd({ accent: k })} />
            ))}
          </div>
        </div>
      </section>
      <section className="block panel pad settings">
        <h2>Язык</h2>
        <div className="set-row">
          <div>
            <b>Открывать по умолчанию</b>
            <p className="muted small">С этого словаря сайт открывается на этом устройстве. Переключиться можно в любой момент кнопками EN / DE в меню.</p>
          </div>
          <div className="seg" role="group" aria-label="Язык по умолчанию">
            {(['en', 'de'] as const).map((v) => (
              <button key={v} className={prefs.defaultLang === v ? 'on' : ''} aria-pressed={prefs.defaultLang === v} onClick={() => upd({ defaultLang: v })}>
                {v === 'en' ? 'Английский' : 'Немецкий'}
              </button>
            ))}
          </div>
        </div>
      </section>
      <section className="block panel pad settings">
        <h2>Английское произношение</h2>
        <div className="set-row">
          <div>
            <b>Вариант по умолчанию</b>
            <p className="muted small">Так звучат слова при нажатии на значок звука. В подсказке над словом можно включить и другой вариант.</p>
          </div>
          <div className="seg" role="group" aria-label="Произношение">
            {(['uk', 'us'] as const).map((v) => (
              <button key={v} className={prefs.voice === v ? 'on' : ''} aria-pressed={prefs.voice === v} onClick={() => (upd({ voice: v }), speak('water', undefined, v === 'uk' ? 'uk' : 'us'))}>
                {v === 'uk' ? 'Британский' : 'Американский'}
              </button>
            ))}
          </div>
        </div>
      </section>
      <section className="block panel pad">
        <h2>Мои данные одним архивом</h2>
        <p className="muted">
          В архиве всё, что вы добавили: словарь в таблице Excel, наборы карточек (и файлы для импорта в Quizlet), правила как веб-страницы и оригиналы презентаций. Его можно открыть без сайта.
        </p>
        <div className="row">
          <button className="btn primary" onClick={zip} disabled={!!progress}>
            <Icon name="download" /> Скачать всё моё (ZIP)
          </button>
          {progress && <span className="muted small">{progress}</span>}
        </div>
      </section>
      <ImportBlock />
      <section className="block panel pad">
        <h2>Сменить пароль</h2>
        <form className="stack" onSubmit={change} style={{ maxWidth: 360 }}>
          <div className="muted small">Логин: {me.user.login}</div>
          <label className="field">
            Текущий пароль
            <PasswordInput value={oldPassword} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" />
          </label>
          <label className="field">
            Новый пароль
            <PasswordInput value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" />
          </label>
          <div>
            <button className="btn primary" disabled={!oldPassword || !newPassword}>
              Сохранить пароль
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

function ImportBlock() {
  const toast = useToast()
  const [data, setData] = useState<ImportFile | null>(null)
  const [name, setName] = useState('')
  const [auto, setAuto] = useState(true)
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState('')
  const pick = async (f: File | undefined) => {
    setResult('')
    setData(null)
    if (!f) return
    try {
      setData(parseImportFile(await f.text()))
      setName(f.name)
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  const go = async () => {
    if (!data) return
    try {
      // Файл знает свой язык (lang: 'de'): слова попадут в нужный словарь, даже если сейчас открыт другой
      const target = data.lang === 'de' || data.lang === 'en' ? data.lang : null
      if (target && target !== getLang()) sessionStorage.setItem('cur-lang', target)
      const r = await runImport(data, { lookup: auto }, setProgress)
      if (target) setLang(target)
      const parts = [
        `Слов добавлено: ${r.wordsAdded}` + (r.wordsSkipped ? ` (уже были: ${r.wordsSkipped})` : ''),
        `Правил добавлено: ${r.rulesAdded}` + (r.rulesSkipped ? ` (уже были: ${r.rulesSkipped})` : ''),
        r.foldersCreated ? `Новых папок: ${r.foldersCreated}` : '',
      ].filter(Boolean)
      setResult(parts.join('. ') + '.')
      toast('Загрузка завершена')
      setData(null)
    } catch (e: any) {
      toast(e.message + '. Можно загрузить файл ещё раз: то, что уже сохранилось, не задвоится.', true)
    }
    setProgress('')
  }
  const nw = data?.words?.length || 0
  const nr = data?.rules?.length || 0
  return (
    <section className="block panel pad">
      <h2>Загрузить слова и правила из файла</h2>
      <p className="muted">
        Готовый файл .json (например, перенесённый старый словарь). Слова попадут в словарь, правила разложатся по папкам. Слова, которые уже есть, и такие же правила второй раз не добавятся.
      </p>
      <div className="stack">
        <input type="file" accept=".json,application/json" onChange={(e) => pick(e.target.files?.[0])} disabled={!!progress} />
        {data && (
          <div className="muted small">
            {data.title || name}: {plural(nw, 'слово', 'слова', 'слов')}, {plural(nr, 'правило', 'правила', 'правил')}
            {data.lang && <> · в {LANGS.find((l) => l.code === data.lang)?.adj} словарь</>}
          </div>
        )}
        <label className="row small">
          <input type="checkbox" className="cbx" checked={auto} onChange={(e) => setAuto(e.target.checked)} disabled={!!progress} /> Подтянуть транскрипцию, звук, определение и уровень (дольше: несколько минут на тысячу слов)
        </label>
        <div className="row">
          <button className="btn primary" onClick={go} disabled={!data || !!progress}>
            <Icon name="upload" /> Загрузить
          </button>
          {progress && <span className="muted small">{progress} — не закрывайте страницу</span>}
        </div>
        {result && <div className="small">{result}</div>}
      </div>
    </section>
  )
}
