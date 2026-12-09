import { useState } from 'react'
import { api, type Folder } from '../lib/api'
import { Icon, useToast } from './ui'

/** Дерево папок. sel = null — «Все», 0 — «Без папки», иначе id папки. */
export function FolderTree({
  kind,
  folders,
  counts,
  total,
  sel,
  onSelect,
  onChanged,
  onDropItem,
}: {
  kind: 'rules' | 'films'
  folders: Folder[]
  counts: Record<string, number>
  total: number
  sel: number | null
  onSelect: (id: number | null) => void
  onChanged: () => void
  onDropItem: (itemId: number, folderId: number | null) => void
}) {
  const toast = useToast()
  const [over, setOver] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set(JSON.parse(localStorage.getItem('fold-' + kind) || '[]')))

  const toggle = (id: number) => {
    const n = new Set(collapsed)
    n.has(id) ? n.delete(id) : n.add(id)
    setCollapsed(n)
    localStorage.setItem('fold-' + kind, JSON.stringify([...n]))
  }

  const create = async (parent: number | null) => {
    const name = prompt(parent ? 'Название вложенной папки:' : 'Название папки:')
    if (!name?.trim()) return
    try {
      const r = await api<{ folder: Folder }>('/folders', { body: { kind, name, parent_id: parent } })
      onChanged()
      onSelect(r.folder.id)
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  const rename = async (f: Folder) => {
    const name = prompt('Новое название папки:', f.name)
    if (!name?.trim() || name === f.name) return
    await api('/folders/' + f.id, { method: 'PUT', body: { name, parent_id: f.parent_id } })
    onChanged()
  }
  const remove = async (f: Folder) => {
    if (!confirm(`Удалить папку «${f.name}»? Её содержимое переместится на уровень выше, ничего не удалится.`)) return
    await api('/folders/' + f.id, { method: 'DELETE' })
    if (sel === f.id) onSelect(null)
    onChanged()
  }
  const moveFolder = async (dragId: number, target: number | null) => {
    if (dragId === target) return
    // нельзя переносить папку внутрь её же потомка
    let cur = target
    while (cur) {
      if (cur === dragId) return toast('Нельзя вложить папку в саму себя', true)
      cur = folders.find((f) => f.id === cur)?.parent_id ?? null
    }
    const f = folders.find((x) => x.id === dragId)!
    await api('/folders/' + dragId, { method: 'PUT', body: { name: f.name, parent_id: target } })
    onChanged()
  }

  const dropProps = (key: string, target: number | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('text/item') || e.dataTransfer.types.includes('text/folder')) {
        e.preventDefault()
        setOver(key)
      }
    },
    onDragLeave: () => setOver(null),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      setOver(null)
      const item = e.dataTransfer.getData('text/item')
      const folder = e.dataTransfer.getData('text/folder')
      if (item) onDropItem(Number(item), target)
      else if (folder) moveFolder(Number(folder), target)
    },
  })

  const render = (parent: number | null, depth: number): React.ReactNode =>
    folders
      .filter((f) => (f.parent_id ?? null) === parent)
      .map((f) => {
        const hasKids = folders.some((x) => x.parent_id === f.id)
        return (
          <div key={f.id}>
            <div
              className={'tree-item' + (sel === f.id ? ' on' : '') + (over === 'f' + f.id ? ' drop' : '')}
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => onSelect(f.id)}
              draggable
              onDragStart={(e) => e.dataTransfer.setData('text/folder', String(f.id))}
              {...dropProps('f' + f.id, f.id)}
            >
              <span
                onClick={(e) => {
                  if (hasKids) {
                    e.stopPropagation()
                    toggle(f.id)
                  }
                }}
                style={{ display: 'inline-flex', width: 12, color: 'var(--ink-3)', fontSize: 10 }}
              >
                {hasKids ? (collapsed.has(f.id) ? '▸' : '▾') : ''}
              </span>
              <Icon name="folder" />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
              <span className="cnt">{counts[f.id] || ''}</span>
              <span className="tools">
                <button onClick={(e) => (e.stopPropagation(), create(f.id))} title="Вложенная папка" aria-label="Вложенная папка">
                  <Icon name="plus" />
                </button>
                <button onClick={(e) => (e.stopPropagation(), rename(f))} title="Переименовать" aria-label="Переименовать">
                  <Icon name="edit" />
                </button>
                <button onClick={(e) => (e.stopPropagation(), remove(f))} title="Удалить папку" aria-label="Удалить папку">
                  <Icon name="trash" />
                </button>
              </span>
            </div>
            {!collapsed.has(f.id) && render(f.id, depth + 1)}
          </div>
        )
      })

  return (
    <div className="panel tree">
      <div className={'tree-item' + (sel === null ? ' on' : '')} onClick={() => onSelect(null)}>
        <span style={{ width: 12 }} />
        <Icon name="grid" /> Все
        <span className="cnt">{total}</span>
      </div>
      <div className={'tree-item' + (sel === 0 ? ' on' : '') + (over === 'root' ? ' drop' : '')} onClick={() => onSelect(0)} {...dropProps('root', null)}>
        <span style={{ width: 12 }} />
        <Icon name="folder" /> Без папки
        <span className="cnt">{counts['none'] || ''}</span>
      </div>
      {render(null, 0)}
      <button className="btn sm ghost" style={{ marginTop: 8, width: '100%', justifyContent: 'flex-start' }} onClick={() => create(sel && sel > 0 ? sel : null)}>
        <Icon name="folderPlus" /> {sel && sel > 0 ? 'Вложенная папка' : 'Новая папка'}
      </button>
      <p className="muted small" style={{ margin: '8px 8px 0' }}>
        Перетаскивайте элементы и папки мышкой, чтобы разложить их.
      </p>
    </div>
  )
}

/** id папки и всех вложенных */
export function descendants(folders: Folder[], id: number): Set<number> {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const f of folders) if (f.parent_id && out.has(f.parent_id) && !out.has(f.id)) (out.add(f.id), (grew = true))
  }
  return out
}

export function folderPathName(folders: Folder[], id: number | null): string {
  const parts: string[] = []
  let cur = id
  let g = 0
  while (cur && g++ < 50) {
    const f = folders.find((x) => x.id === cur)
    if (!f) break
    parts.unshift(f.name)
    cur = f.parent_id
  }
  return parts.join(' / ')
}
