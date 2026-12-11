// Превращает резервную копию (JSON) в понятные человеку файлы:
// таблицы CSV для Excel, правила в HTML, тексты презентаций и оригиналы .ppt.
// Используется и сайтом (кнопка «Скачать всё»), и GitHub Actions (ежедневная копия).

const STATUS = ['Новое', 'Учу', 'Выучено']

export function safeName(s, fallback = 'без названия') {
  const n = String(s || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return n || fallback
}

function csv(rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  // BOM + «;» — чтобы русский Excel открыл файл без настроек
  return '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n')
}

function folderPath(folders, id) {
  const parts = []
  const byId = new Map(folders.map((f) => [f.id, f]))
  let cur = id ? byId.get(id) : null
  let guard = 0
  while (cur && guard++ < 50) {
    parts.unshift(safeName(cur.name))
    cur = cur.parent_id ? byId.get(cur.parent_id) : null
  }
  return parts.join('/')
}

function uniquePath(used, path) {
  if (!used.has(path)) {
    used.add(path)
    return path
  }
  const dot = path.lastIndexOf('.')
  const base = dot > 0 ? path.slice(0, dot) : path
  const ext = dot > 0 ? path.slice(dot) : ''
  for (let i = 2; ; i++) {
    const p = `${base} (${i})${ext}`
    if (!used.has(p)) {
      used.add(p)
      return p
    }
  }
}

const date = (t) => (t ? new Date(t).toISOString().slice(0, 10) : '')

/**
 * @param {object} data резервная копия {tables: {...}}
 * @param {{perUserFolder?: boolean}} opts
 * @returns {{ texts: Record<string,string>, files: {path:string, id:string}[] }}
 */
export function buildReadable(data, opts = {}) {
  const t = data.tables || {}
  const users = t.users || []
  const perUser = opts.perUserFolder ?? users.length > 1
  const texts = {}
  const files = []
  const used = new Set()
  const fileById = new Map((t.files || []).map((f) => [f.id, f]))

  for (const u of users) {
    const root = perUser ? safeName(u.login) + '/' : ''
    const mine = (name) => (t[name] || []).filter((r) => r.user_id === u.id)

    const words = mine('words').sort((a, b) => a.word.localeCompare(b.word))
    texts[uniquePath(used, root + 'Словарь.csv')] = csv([
      ['Язык', 'Слово', 'Артикль', 'Мн. число / формы', 'Перевод', 'Транскрипция (брит.)', 'Транскрипция (амер.)', 'Часть речи', 'Уровень', 'Определение', 'Пример', 'Теги', 'Заметки', 'Статус', 'Добавлено'],
      ...words.map((w) => [w.lang === 'de' ? 'немецкий' : 'английский', w.word, { m: 'der', f: 'die', n: 'das', pl: 'die' }[w.gender] || '', w.plural || '', w.translation, w.transcription_uk, w.transcription_us, w.pos, w.level, w.definition, w.example, w.tags, w.notes, STATUS[w.status] || '', date(w.created_at)]),
    ])

    const cards = mine('cards')
    for (const s of mine('sets')) {
      const list = cards.filter((c) => c.set_id === s.id).sort((a, b) => a.position - b.position)
      texts[uniquePath(used, `${root}Карточки/${safeName(s.title)}.csv`)] = csv([['Термин', 'Определение'], ...list.map((c) => [c.term, c.definition])])
      // формат, который понимает импорт Quizlet (термин <TAB> определение)
      texts[uniquePath(used, `${root}Карточки/для Quizlet/${safeName(s.title)}.txt`)] = list.map((c) => `${c.term.replace(/\t|\n/g, ' ')}\t${c.definition.replace(/\t|\n/g, ' ')}`).join('\n')
    }

    const folders = t.folders || []
    for (const r of mine('rules')) {
      const fp = folderPath(folders, r.folder_id)
      const path = `${root}Правила/${fp ? fp + '/' : ''}${safeName(r.title)}.html`
      texts[uniquePath(used, path)] =
        `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escapeHtml(r.title)}</title>` +
        `<style>body{font-family:Georgia,serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}mark{background:#ffe066}</style></head>` +
        `<body><h1>${escapeHtml(r.title)}</h1>${r.tags ? `<p><small>Теги: ${escapeHtml(r.tags)}</small></p>` : ''}${r.content_html}</body></html>`
    }

    for (const f of mine('films')) {
      const fp = folderPath(folders, f.folder_id)
      const dir = `${root}Презентации/${fp ? fp + '/' : ''}`
      const slides = typeof f.slides === 'string' ? JSON.parse(f.slides || '[]') : f.slides || []
      if (f.kind === 'link') {
        texts[uniquePath(used, `${dir}${safeName(f.title)} — ссылка.url`)] = `[InternetShortcut]\r\nURL=${f.url}\r\n`
        continue
      }
      if (slides.length) texts[uniquePath(used, `${dir}${safeName(f.title)} — текст слайдов.txt`)] = slides.map((s, i) => `Слайд ${i + 1}: ${String(s).replace(/\n/g, ' / ')}`).join('\n')
      if (f.file_id && fileById.has(f.file_id)) {
        const meta = fileById.get(f.file_id)
        files.push({ path: uniquePath(used, dir + safeName(meta.name || f.file_name || f.title + '.ppt')), id: f.file_id })
      }
    }
  }

  texts[uniquePath(used, 'ПРОЧТИ МЕНЯ.txt')] = [
    'Резервная копия сайта «Словарик».',
    `Создана: ${data.created_at || ''}`,
    '',
    'Словарь.csv — все слова (открывается в Excel / Google Таблицах).',
    'Карточки/ — наборы карточек в CSV, а в папке «для Quizlet» — файлы для импорта в Quizlet.',
    'Правила/ — правила в виде веб-страниц (открываются в любом браузере).',
    'Презентации/ — раздел «Фильмы»: презентации с текстом слайдов, PDF, документы, аудио и ссылки.',
    'data.json — полная копия для восстановления сайта (Админка → Резервные копии → Восстановить).',
  ].join('\r\n')

  return { texts, files }
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
}
