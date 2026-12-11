// Загрузка готового файла (.json) со словами и правилами в аккаунт.
// Формат: { format: 'slovarik-import', version: 1, words: [...], rules: [{ folder: 'Времена/Perfect', title, content_html, tags }] }
// Повторная загрузка того же файла безопасна: слова, которые уже есть в словаре, и правила с тем же названием в той же папке пропускаются.
import { api, type Folder, type RuleMeta, type Word } from './api'
import { lookup } from './dict'
import { emptyWord, fromLookup, saveWordsChunked } from '../pages/Dictionary'

export type ImportRule = { folder?: string; title: string; content_html: string; tags?: string }
export type ImportFile = { format: string; version?: number; title?: string; lang?: 'en' | 'de'; words?: Partial<Word>[]; rules?: ImportRule[] }
export type ImportResult = { wordsAdded: number; wordsSkipped: number; rulesAdded: number; rulesSkipped: number; foldersCreated: number }

export function parseImportFile(text: string): ImportFile {
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('Файл не читается: это не JSON')
  }
  if (!data || data.format !== 'slovarik-import') throw new Error('Это не файл для загрузки в Словарик (нет отметки format: slovarik-import)')
  if (!Array.isArray(data.words) && !Array.isArray(data.rules)) throw new Error('В файле нет ни слов, ни правил')
  return data
}

async function pool<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        await fn(items[i], i)
      }
    }),
  )
}

export async function runImport(data: ImportFile, opts: { lookup: boolean }, progress: (s: string) => void): Promise<ImportResult> {
  const res: ImportResult = { wordsAdded: 0, wordsSkipped: 0, rulesAdded: 0, rulesSkipped: 0, foldersCreated: 0 }

  // ---- слова ----
  const incoming = (data.words || []).filter((w) => w && String(w.word || '').trim())
  if (incoming.length) {
    progress('Проверяю, какие слова уже есть…')
    const have = new Set((await api<{ words: Word[] }>('/words')).words.map((w) => w.word.trim().toLowerCase()))
    const seen = new Set<string>()
    const fresh = incoming.filter((w) => {
      const k = String(w.word).trim().toLowerCase()
      if (have.has(k) || seen.has(k)) return false
      seen.add(k)
      return true
    })
    res.wordsSkipped = incoming.length - fresh.length
    const items = fresh.map((w) => ({ ...emptyWord(), ...w, word: String(w.word).trim() }))
    if (opts.lookup) {
      let done = 0
      await pool(items, 4, async (it) => {
        // словари находят отдельные слова и короткие выражения; длинные фразы не ищем
        if (it.word.split(/\s+/).length <= 3 && !it.transcription_uk && !it.transcription_us) {
          try {
            const l = await lookup(it.word.replace(/^to\s+/i, ''))
            const x = fromLookup(l)
            for (const [k, v] of Object.entries(x)) if (v && !(it as any)[k]) (it as any)[k] = v
          } catch {
            /* не нашлось — не страшно */
          }
        }
        done++
        if (done % 5 === 0 || done === items.length) progress(`Ищу транскрипцию и звук: ${done} из ${items.length}`)
      })
    }
    for (let i = 0; i < items.length; i += 150) {
      progress(`Сохраняю слова: ${Math.min(i + 150, items.length)} из ${items.length}`)
      res.wordsAdded += (await saveWordsChunked(items.slice(i, i + 150))).length
    }
  }

  // ---- правила по папкам ----
  const rules = (data.rules || []).filter((r) => r && String(r.title || '').trim())
  if (rules.length) {
    progress('Готовлю папки правил…')
    const folders = (await api<{ folders: Folder[] }>('/folders?kind=rules')).folders
    const existing = new Set((await api<{ rules: RuleMeta[] }>('/rules')).rules.map((r) => `${r.folder_id ?? 0}|${r.title.trim().toLowerCase()}`))
    const cache = new Map<string, number | null>()
    const ensure = async (path: string): Promise<number | null> => {
      const parts = path.split('/').map((s) => s.trim()).filter(Boolean)
      let parent: number | null = null
      let key = ''
      for (const name of parts) {
        key += '/' + name
        if (cache.has(key)) {
          parent = cache.get(key)!
          continue
        }
        let f = folders.find((x) => x.name.trim().toLowerCase() === name.toLowerCase() && (x.parent_id ?? null) === parent)
        if (!f) {
          f = (await api<{ folder: Folder }>('/folders', { body: { kind: 'rules', name, parent_id: parent, reuse: true, position: folders.length } })).folder
          folders.push(f)
          res.foldersCreated++
        }
        parent = f.id
        cache.set(key, parent)
      }
      return parent
    }
    let i = 0
    for (const r of rules) {
      i++
      progress(`Сохраняю правила: ${i} из ${rules.length}`)
      const folder_id = r.folder ? await ensure(r.folder) : null
      const k = `${folder_id ?? 0}|${r.title.trim().toLowerCase()}`
      if (existing.has(k)) {
        res.rulesSkipped++
        continue
      }
      await api('/rules', { body: { title: r.title.trim(), content_html: r.content_html || '', tags: r.tags || '', folder_id } })
      existing.add(k)
      res.rulesAdded++
    }
  }
  return res
}
