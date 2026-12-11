import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, fmtDate } from '../lib/api'
import { downloadJson, downloadZip, restoreFrom } from '../lib/backup'
import { copyText, Icon, Modal, useAsync, useToast } from '../components/ui'
import { useMe } from '../App'

type U = { id: number; login: string; name: string; is_admin: number; approved: number; created_at: number; last_login: number | null; has_view: number; words: number; sets: number; rules: number; films: number }

function genPassword() {
  const w = ['cat', 'sun', 'tea', 'book', 'star', 'moon', 'lake', 'tree', 'fox', 'owl']
  return w[Math.floor(Math.random() * w.length)] + '-' + Math.floor(1000 + Math.random() * 9000)
}

export function AdminPage() {
  const { me } = useMe()
  const toast = useToast()
  const users = useAsync(() => api<{ users: U[] }>('/admin/users'), [])
  const backups = useAsync(() => api<{ backups: any[]; configured: boolean }>('/admin/backups'), [])
  const [shown, setShown] = useState<Record<number, string>>({})
  // «Войти в аккаунт»: сайт открывается как у этого человека, с полным доступом. Вернуться — кнопкой в жёлтой полосе сверху.
  const actAs = (u: U) => {
    document.cookie = `vs_act=${u.id}; path=/; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`
    sessionStorage.setItem('act-name', u.name || u.login)
    location.href = '/'
  }
  const ban = async (u: U, banned: boolean) => {
    if (banned && !confirm(`Заблокировать ${u.login}? Пользователь сразу выйдет и не сможет войти, пока вы не разблокируете. Его данные сохранятся.`)) return
    try {
      await api(`/admin/users/${u.id}/ban`, { body: { banned } })
      toast(banned ? `Заблокирован: ${u.login}` : `Разблокирован: ${u.login}`)
      users.reload()
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<U | null>(null)
  const [progress, setProgress] = useState('')
  const [restoreOpen, setRestoreOpen] = useState(false)

  const show = async (u: U) => {
    if (shown[u.id]) return setShown(({ [u.id]: _, ...rest }) => rest)
    try {
      const r = await api<{ password: string }>(`/admin/users/${u.id}/password`)
      setShown((s) => ({ ...s, [u.id]: r.password }))
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  const reset = async (u: U) => {
    const pw = prompt(`Новый пароль для «${u.login}» (можно оставить предложенный):`, genPassword())
    if (!pw) return
    try {
      await api(`/admin/users/${u.id}/password`, { body: { password: pw } })
      setShown((s) => ({ ...s, [u.id]: pw }))
      await copyText(`Логин: ${u.login}\nПароль: ${pw}`)
      toast('Пароль изменён и скопирован. Отправьте его родственнику.')
      users.reload()
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  const [deleting, setDeleting] = useState<U | null>(null)
  const [delBusy, setDelBusy] = useState(false)
  const remove = (u: U) => setDeleting(u)
  const doRemove = async () => {
    if (!deleting) return
    setDelBusy(true)
    try {
      await api('/admin/users/' + deleting.id, { method: 'DELETE' })
      toast(`Профиль «${deleting.login}» удалён`)
      setDeleting(null)
      users.reload()
    } catch (e: any) {
      toast(e.message, true)
    } finally {
      setDelBusy(false)
    }
  }
  const backupNow = async () => {
    try {
      setProgress('Делаю копию…')
      await api('/admin/backups', { body: {} })
      backups.reload()
      toast('Резервная копия сохранена')
    } catch (e: any) {
      toast(e.message, true)
    } finally {
      setProgress('')
    }
  }
  const fullZip = async () => {
    try {
      await downloadZip('full', setProgress)
      toast('Полная копия скачана')
    } catch (e: any) {
      setProgress('')
      toast(e.message, true)
    }
  }

  return (
    <div className="page" style={{ maxWidth: 1240 }}>
      {deleting && (
        <Modal
          title="Удалить профиль?"
          onClose={() => !delBusy && setDeleting(null)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setDeleting(null)} disabled={delBusy}>
                Не удалять
              </button>
              <button className="btn danger-solid" onClick={doRemove} disabled={delBusy}>
                <Icon name="trash" /> {delBusy ? 'Удаляю…' : `Удалить «${deleting.login}»`}
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0 }}>
            Удалятся профиль <b>{deleting.name || deleting.login}</b> и все его данные: {deleting.words} слов, {deleting.sets} наборов, {deleting.rules} правил, {deleting.films} файлов.
          </p>
          <p className="muted small" style={{ marginBottom: 0 }}>
            Вернуть можно только из резервной копии (ниже на этой странице).
          </p>
        </Modal>
      )}
      <div className="page-head">
        <h1>Админка</h1>
        <span className="grow" />
        <Link className="btn ghost" to="/profile">
          <Icon name="user" /> Мой профиль
        </Link>
      </div>

      <section className="block">
        <div className="row" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Семья</h2>
          <span className="spacer" />
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Icon name="plus" /> Добавить человека
          </button>
        </div>
        {!me.passwordView && (
          <div className="note" style={{ marginBottom: 10 }}>
            Показ паролей выключен: на сервере не задан секрет PASSWORD_VIEW_KEY (см. DEPLOY.md). Сбрасывать пароли можно и без него.
          </div>
        )}
        <div className="panel" style={{ overflowX: 'auto' }}>
          <table className="plain">
            <thead>
              <tr>
                <th>Логин</th>
                <th>Имя</th>
                <th>Пароль</th>
                <th>Данные</th>
                <th>Последний вход</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(users.data?.users || []).map((u) => (
                <tr key={u.id}>
                  <td>
                    <b>{u.login}</b> {u.is_admin ? <span className="chip">админ</span> : null}
                    {!u.approved && <span className="chip bad">заблокирован</span>}
                  </td>
                  <td>{u.name}</td>
                  <td>
                    <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                      {shown[u.id] ? <span className="pw-shown">{shown[u.id]}</span> : <span className="muted">••••••</span>}
                      {me.passwordView && (
                        <button className="btn ghost icon" onClick={() => show(u)} title={shown[u.id] ? 'Скрыть' : 'Показать пароль'} aria-label="Показать пароль">
                          <Icon name="eye" />
                        </button>
                      )}
                      <button className="btn sm" onClick={() => reset(u)}>
                        Сбросить
                      </button>
                    </div>
                  </td>
                  <td className="muted small admin-data">
                    <div>{u.words} слов</div>
                    <div>{u.rules} правил, {u.films} файлов</div>
                  </td>
                  <td className="muted small">{u.last_login ? fmtDate(u.last_login) : 'ещё не входил'}</td>
                  <td><div className="admin-acts">
                    {u.id !== me.user.id && (
                      <button className="btn sm accent" onClick={() => actAs(u)} title="Открыть сайт от имени этого человека: его слова, карточки, правила и файлы">
                        <Icon name="user" /> Войти в аккаунт
                      </button>
                    )}
                    {u.id !== me.user.id && !u.is_admin && (
                      <button className={'btn sm' + (u.approved ? ' ghost danger' : ' primary')} onClick={() => ban(u, !!u.approved)}>
                        {u.approved ? 'Заблокировать' : 'Разблокировать'}
                      </button>
                    )}
                    <button className="btn ghost icon" onClick={() => setEditing(u)} aria-label="Изменить">
                      <Icon name="edit" />
                    </button>
                    {u.id !== me.user.id && (
                      <button className="btn sm ghost danger" onClick={() => remove(u)}>
                        <Icon name="trash" /> Удалить профиль
                      </button>
                    )}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="block">
        <h2>Резервные копии</h2>
        <div className="panel pad stack">
          <div className="note">
            <b>Как устроена защита данных.</b> Всё хранится в четырёх независимых местах:
            <br />1. Основная база Cloudflare D1, плюс встроенная «машина времени» D1: можно откатить базу на любую минуту за последние 7 дней.
            <br />2. Каждую ночь (06:00 по Москве) сайт сам сохраняет полную копию в отдельную базу — последние 30 копий видны ниже.
            <br />3. Каждую ночь GitHub забирает копию данных и все файлы презентаций в ваш приватный репозиторий (если настроено по DEPLOY.md).
            <br />4. Кнопка «Скачать полную копию» — ZIP на ваш компьютер: таблицы Excel, правила как веб-страницы, оригиналы презентаций по папкам каждого человека. Это можно просто переслать родным, даже если сайт не работает.
          </div>
          <div className="row">
            <button className="btn primary" onClick={fullZip} disabled={!!progress}>
              <Icon name="download" /> Скачать полную копию (ZIP)
            </button>
            <button className="btn" onClick={backupNow} disabled={!!progress || !backups.data?.configured}>
              <Icon name="check" /> Сделать копию сейчас
            </button>
            <button className="btn danger" onClick={() => setRestoreOpen(true)}>
              <Icon name="upload" /> Восстановить из копии…
            </button>
            {progress && <span className="muted small">{progress}</span>}
          </div>
          {backups.data && !backups.data.configured && <div className="err small">База для резервных копий не подключена (BACKUP_DB в wrangler.jsonc).</div>}
          {(backups.data?.backups.length || 0) > 0 && (
            <table className="plain">
              <thead>
                <tr>
                  <th>Когда</th>
                  <th>Тип</th>
                  <th>Размер</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {backups.data!.backups.map((b) => (
                  <tr key={b.id}>
                    <td>{new Date(b.created_at).toLocaleString('ru-RU')}</td>
                    <td>{b.kind === 'auto' ? 'автоматически' : 'вручную'}</td>
                    <td className="muted">{(b.size / 1024).toFixed(0)} КБ</td>
                    <td>
                      <button className="btn sm" onClick={() => downloadJson('/admin/backups/' + b.id, `backup-${b.id}.json`).catch((e) => toast(e.message, true))}>
                        <Icon name="download" /> JSON
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {creating && <CreateUser onClose={() => setCreating(false)} onDone={() => (setCreating(false), users.reload())} />}
      {editing && <EditUser u={editing} onClose={() => setEditing(null)} onDone={() => (setEditing(null), users.reload())} />}
      {restoreOpen && <Restore onClose={() => setRestoreOpen(false)} />}
    </div>
  )
}

function CreateUser({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [login, setLogin] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState(genPassword)
  const [admin, setAdmin] = useState(false)
  const save = async () => {
    try {
      await api('/admin/users', { body: { login, name, password, is_admin: admin } })
      await copyText(`Сайт: ${location.origin}\nЛогин: ${login}\nПароль: ${password}`)
      toast('Готово. Данные для входа скопированы — отправьте их родственнику.')
      onDone()
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  return (
    <Modal
      title="Добавить человека"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" onClick={save} disabled={!login || !password}>
            Создать
          </button>
        </>
      }
    >
      <div className="stack">
        <label className="field">
          Имя
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Мама" autoFocus />
        </label>
        <label className="field">
          Логин
          <input className="input" value={login} onChange={(e) => setLogin(e.target.value)} placeholder="mama" />
        </label>
        <label className="field">
          Пароль
          <input className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="row small">
          <input type="checkbox" className="cbx" checked={admin} onChange={(e) => setAdmin(e.target.checked)} /> Тоже администратор (видит пароли и копии)
        </label>
      </div>
    </Modal>
  )
}

function EditUser({ u, onClose, onDone }: { u: U; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [login, setLogin] = useState(u.login)
  const [name, setName] = useState(u.name)
  const [admin, setAdmin] = useState(!!u.is_admin)
  const save = async () => {
    try {
      await api('/admin/users/' + u.id, { method: 'PATCH', body: { login, name, is_admin: admin } })
      onDone()
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  return (
    <Modal
      title={'Изменить: ' + u.login}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" onClick={save}>
            Сохранить
          </button>
        </>
      }
    >
      <div className="stack">
        <label className="field">
          Имя
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          Логин
          <input className="input" value={login} onChange={(e) => setLogin(e.target.value)} />
        </label>
        <label className="row small">
          <input type="checkbox" className="cbx" checked={admin} onChange={(e) => setAdmin(e.target.checked)} /> Администратор
        </label>
      </div>
    </Modal>
  )
}

function Restore({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [confirmText, setConfirm] = useState('')
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const inp = useRef<HTMLInputElement>(null)
  const go = async () => {
    if (!file) return
    try {
      const r = await restoreFrom(file, setProgress)
      setResult(r.notFound.length ? `Данные восстановлены. Не нашлось файлов презентаций: ${r.notFound.length} (их нет в этой копии). Возьмите ZIP, где они есть, и повторите.` : 'Всё восстановлено.')
    } catch (e: any) {
      setProgress('')
      setResult('Ошибка: ' + e.message)
    }
  }
  return (
    <Modal
      title="Восстановить из копии"
      onClose={onClose}
      footer={
        result ? (
          <button className="btn primary" onClick={() => location.reload()}>
            Перезагрузить сайт
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Отмена
            </button>
            <button className="btn primary" style={{ background: 'var(--red)', borderColor: 'var(--red)' }} disabled={!file || confirmText !== 'ВОССТАНОВИТЬ' || !!progress} onClick={go}>
              Заменить все данные
            </button>
          </>
        )
      }
    >
      {result ? (
        <p>{result}</p>
      ) : (
        <div className="stack">
          <div className="note">
            Все текущие данные сайта (у всех пользователей) заменятся данными из копии. Подходит ZIP «Полная копия» или JSON из списка копий / из GitHub. Перед этим на всякий случай скачайте текущую полную копию.
          </div>
          <input ref={inp} type="file" accept=".zip,.json" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          <label className="field">
            Чтобы подтвердить, введите слово ВОССТАНОВИТЬ
            <input className="input" value={confirmText} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          {progress && <b>{progress}</b>}
        </div>
      )}
    </Modal>
  )
}
