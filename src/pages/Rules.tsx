import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import DOMPurify from 'dompurify'
import { api, fmtDate, type Folder, type Rule, type RuleMeta } from '../lib/api'
import { FolderTree, descendants, folderPathName } from '../components/FolderTree'
import { Empty, Icon, useAsync, useToast } from '../components/ui'
import { wrapEnglishInHtml } from '../components/hover'
import { langAdj } from '../lib/lang'
import { RichEditor } from '../components/RichEditor'

export function RulesPage() {
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const toast = useToast()
  const folders = useAsync(() => api<{ folders: Folder[] }>('/folders?kind=rules'), [])
  const rules = useAsync(() => api<{ rules: RuleMeta[] }>('/rules'), [])
  const selParam = params.get('folder')
  const sel = selParam === null ? null : Number(selParam)
  const [sort, setSort] = useState(() => localStorage.getItem('rules-sort') || 'updated')
  const [q, setQ] = useState('')
  const [tag, setTag] = useState('')
  useEffect(() => localStorage.setItem('rules-sort', sort), [sort])

  const fl = folders.data?.folders || []
  const all = rules.data?.rules || []
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const r of all) c[r.folder_id ?? 'none'] = (c[r.folder_id ?? 'none'] || 0) + 1
    return c
  }, [all])
  const tags = useMemo(() => Array.from(new Set(all.flatMap((r) => r.tags.split(',').map((t) => t.trim()).filter(Boolean)))).sort(), [all])

  const list = useMemo(() => {
    const ids = sel && sel > 0 ? descendants(fl, sel) : null
    const nq = q.toLowerCase().replace(/ё/g, 'е')
    return all
      .filter((r) => (sel === null ? true : sel === 0 ? !r.folder_id : ids!.has(r.folder_id || -1)))
      .filter((r) => !tag || r.tags.split(',').map((t) => t.trim()).includes(tag))
      .filter((r) => !nq || (r.title + ' ' + r.preview).toLowerCase().includes(nq))
      .sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title, 'ru') : sort === 'created' ? b.created_at - a.created_at : b.updated_at - a.updated_at))
  }, [all, fl, sel, q, tag, sort])

  const create = async () => {
    const r = await api<{ rule: Rule }>('/rules', { body: { title: 'Новое правило', folder_id: sel && sel > 0 ? sel : null, content_html: '' } })
    nav(`/rules/${r.rule.id}?edit=1`)
  }
  const move = async (id: number, folder: number | null) => {
    await api('/rules/' + id, { method: 'PATCH', body: { folder_id: folder } })
    rules.reload()
    toast('Перемещено')
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Правила</h1>
        <span className="muted">{sel && sel > 0 ? folderPathName(fl, sel) : ''}</span>
        <span className="grow" />
        <button className="btn primary" onClick={create}>
          <Icon name="plus" /> Новое правило
        </button>
      </div>
      <div className="two-col">
        <FolderTree
          kind="rules"
          folders={fl}
          counts={counts}
          total={all.length}
          sel={sel}
          onSelect={(id) => setParams(id === null ? {} : { folder: String(id) })}
          onChanged={() => (folders.reload(), rules.reload())}
          onDropItem={move}
        />
        <div>
          <div className="row" style={{ marginBottom: 10 }}>
            <input className="input sm" style={{ flex: 1, minWidth: 180 }} placeholder="Фильтр по правилам…" value={q} onChange={(e) => setQ(e.target.value)} />
            {tags.length > 0 && (
              <select className="select sm" value={tag} onChange={(e) => setTag(e.target.value)}>
                <option value="">Все темы</option>
                {tags.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            )}
            <select className="select sm" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="updated">Недавно изменённые</option>
              <option value="created">Недавно созданные</option>
              <option value="title">По названию</option>
            </select>
          </div>
          <div className="panel">
            {rules.loading ? (
              <div className="empty">Загрузка…</div>
            ) : list.length === 0 ? (
              <Empty title={all.length ? 'Здесь пусто' : 'Правил пока нет'} text="Записывайте правила с таблицами, примерами и выделением. Раскладывайте их по папкам и темам." action={<button className="btn primary" onClick={create}>Записать правило</button>} />
            ) : (
              <div className="doc-list">
                {list.map((r) => (
                  <Link key={r.id} to={'/rules/' + r.id} className="doc-item" draggable onDragStart={(e) => e.dataTransfer.setData('text/item', String(r.id))}>
                    <span className="doc-badge"><Icon name="rule" /></span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <h4>{r.title}</h4>
                      <p>{r.preview.replace(r.title.toLowerCase(), '').replace(/^[\s•]+/, '')}</p>
                      <div className="row small muted" style={{ marginTop: 4, gap: 6 }}>
                        {r.folder_id && sel === null && <span>{folderPathName(fl, r.folder_id)}</span>}
                        {r.tags
                          .split(',')
                          .map((t) => t.trim())
                          .filter(Boolean)
                          .map((t) => (
                            <span key={t} className="chip">
                              {t}
                            </span>
                          ))}
                        <span>{fmtDate(r.updated_at)}</span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function RuleEditPage() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const toast = useToast()
  const editing = params.get('edit') === '1'
  const folders = useAsync(() => api<{ folders: Folder[] }>('/folders?kind=rules'), [])
  const [rule, setRule] = useState<Rule | null>(null)
  const [status, setStatus] = useState<'saved' | 'dirty' | 'saving'>('saved')
  const latest = useRef<Rule | null>(null)
  const viewRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api<{ rule: Rule }>('/rules/' + id)
      .then((r) => ((latest.current = r.rule), setRule(r.rule)))
      .catch((e) => toast(e.message, true))
  }, [id, toast])

  const save = async () => {
    const r = latest.current
    if (!r) return
    setStatus('saving')
    try {
      await api('/rules/' + r.id, { method: 'PUT', body: r })
      setStatus((s) => (latest.current === r ? 'saved' : s === 'saving' ? 'dirty' : s))
    } catch (e: any) {
      setStatus('dirty')
      toast('Не сохранилось: ' + e.message, true)
    }
  }

  // автосохранение
  useEffect(() => {
    if (status !== 'dirty') return
    const t = setTimeout(save, 1200)
    return () => clearTimeout(t)
  }, [status, rule]) // eslint-disable-line

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'ы')) {
        e.preventDefault()
        save()
      }
    }
    const before = (e: BeforeUnloadEvent) => {
      if (status !== 'saved') e.preventDefault()
    }
    window.addEventListener('keydown', h)
    window.addEventListener('beforeunload', before)
    return () => (window.removeEventListener('keydown', h), window.removeEventListener('beforeunload', before))
  })

  useEffect(() => {
    if (!editing && viewRef.current) wrapEnglishInHtml(viewRef.current)
  }, [editing, rule?.content_html])

  if (!rule) return <div className="page muted">Загрузка…</div>
  const upd = (p: Partial<Rule>) => {
    const next = { ...rule, ...p }
    latest.current = next
    setRule(next)
    setStatus('dirty')
  }
  const del = async () => {
    if (!confirm(`Удалить правило «${rule.title}»?`)) return
    await api('/rules/' + rule.id, { method: 'DELETE' })
    nav('/rules')
  }
  const fl = folders.data?.folders || []

  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <div className="row" style={{ marginBottom: 14 }}>
        <Link to={rule.folder_id ? '/rules?folder=' + rule.folder_id : '/rules'} className="btn ghost sm">
          <Icon name="left" /> {rule.folder_id ? folderPathName(fl, rule.folder_id) : 'Все правила'}
        </Link>
        <span className="spacer" />
        <span className="muted small">{status === 'saved' ? 'Сохранено' : status === 'saving' ? 'Сохраняю…' : 'Есть изменения'}</span>
        {editing ? (
          <button className="btn primary" onClick={async () => (await save(), setParams({}))}>
            <Icon name="check" /> Готово
          </button>
        ) : (
          <button className="btn" onClick={() => setParams({ edit: '1' })}>
            <Icon name="edit" /> Редактировать
          </button>
        )}
        <button className="btn ghost danger icon" onClick={del} aria-label="Удалить">
          <Icon name="trash" />
        </button>
      </div>
      <div className="panel">
        {editing ? (
          <>
            <input className="title-input" value={rule.title} onChange={(e) => upd({ title: e.target.value })} placeholder="Название правила" />
            <div className="row" style={{ padding: '6px 28px 14px' }}>
              <select className="select sm" value={rule.folder_id ?? ''} onChange={(e) => upd({ folder_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Без папки</option>
                {fl.map((f) => (
                  <option key={f.id} value={f.id}>
                    {folderPathName(fl, f.id)}
                  </option>
                ))}
              </select>
              <input className="input sm" style={{ flex: 1 }} placeholder="Темы через запятую: времена, Present Perfect" value={rule.tags} onChange={(e) => upd({ tags: e.target.value })} />
            </div>
            <RichEditor html={rule.content_html} onChange={(h) => upd({ content_html: h })} />
          </>
        ) : (
          <>
            <h1 className="title-input" style={{ margin: 0 }}>{rule.title}</h1>
            {rule.tags && (
              <div className="row" style={{ padding: '4px 28px 0', gap: 6 }}>
                {rule.tags
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .map((t) => (
                    <span key={t} className="chip">
                      {t}
                    </span>
                  ))}
              </div>
            )}
            {rule.content_html.replace(/<[^>]+>/g, '').trim() ? (
              <div ref={viewRef} key={rule.content_html} className="prose" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(rule.content_html) }} />
            ) : (
              <Empty title="Правило пустое" action={<button className="btn primary" onClick={() => setParams({ edit: '1' })}>Начать писать</button>} />
            )}
          </>
        )}
      </div>
      {!editing && <p className="muted small">Наведите на любое {langAdj() === 'немецкий' ? 'немецкое' : 'английское'} слово в тексте, чтобы услышать произношение и увидеть перевод.</p>}
    </div>
  )
}
