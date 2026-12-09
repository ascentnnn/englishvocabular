import { useEditor, EditorContent, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Highlight from '@tiptap/extension-highlight'
import { TextStyle, Color } from '@tiptap/extension-text-style'
import { TableKit } from '@tiptap/extension-table'

const COLORS: [string, string][] = [
  ['#16233f', 'Обычный'],
  ['#d64541', 'Красный'],
  ['#2f5bd3', 'Синий'],
  ['#2e8b62', 'Зелёный'],
]

export function RichEditor({ html, onChange }: { html: string; onChange: (html: string) => void }) {
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), Highlight.configure({ multicolor: false }), TextStyle, Color, TableKit.configure({ table: { resizable: false } })],
    content: html,
    autofocus: html ? false : 'end',
    editorProps: { attributes: { class: 'prose' } },
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  })
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            b: e.isActive('bold'),
            i: e.isActive('italic'),
            u: e.isActive('underline'),
            hl: e.isActive('highlight'),
            h2: e.isActive('heading', { level: 2 }),
            h3: e.isActive('heading', { level: 3 }),
            ul: e.isActive('bulletList'),
            ol: e.isActive('orderedList'),
            q: e.isActive('blockquote'),
            table: e.isActive('table'),
          }
        : null,
  })
  if (!editor || !s) return null
  const c = () => editor.chain().focus()
  const B = ({ on, onClick, title, children }: { on?: boolean; onClick: () => void; title: string; children: React.ReactNode }) => (
    <button type="button" className={on ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={onClick} title={title} aria-label={title}>
      {children}
    </button>
  )
  return (
    <div>
      <div className="editor-bar">
        <B on={s.h2} onClick={() => c().toggleHeading({ level: 2 }).run()} title="Заголовок">
          З
        </B>
        <B on={s.h3} onClick={() => c().toggleHeading({ level: 3 }).run()} title="Подзаголовок">
          з
        </B>
        <span className="sep" />
        <B on={s.b} onClick={() => c().toggleBold().run()} title="Жирный (Ctrl+B)">
          <b>Ж</b>
        </B>
        <B on={s.i} onClick={() => c().toggleItalic().run()} title="Курсив (Ctrl+I)">
          <i>К</i>
        </B>
        <B on={s.u} onClick={() => c().toggleUnderline().run()} title="Подчёркнутый (Ctrl+U)">
          <u>Ч</u>
        </B>
        <B on={s.hl} onClick={() => c().toggleHighlight().run()} title="Выделить маркером">
          <span style={{ background: 'var(--marker)', padding: '0 3px' }}>М</span>
        </B>
        {COLORS.map(([col, name]) => (
          <B key={col} onClick={() => (col === '#16233f' ? c().unsetColor().run() : c().setColor(col).run())} title={'Цвет: ' + name}>
            <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 6, background: col }} />
          </B>
        ))}
        <span className="sep" />
        <B on={s.ul} onClick={() => c().toggleBulletList().run()} title="Список">
          •
        </B>
        <B on={s.ol} onClick={() => c().toggleOrderedList().run()} title="Нумерованный список">
          1.
        </B>
        <B on={s.q} onClick={() => c().toggleBlockquote().run()} title="Пример / заметка">
          ❝
        </B>
        <span className="sep" />
        <B onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} title="Вставить таблицу">
          ▦
        </B>
        {s.table && (
          <>
            <B onClick={() => c().addRowAfter().run()} title="Добавить строку">
              +стр
            </B>
            <B onClick={() => c().addColumnAfter().run()} title="Добавить столбец">
              +стлб
            </B>
            <B onClick={() => c().deleteRow().run()} title="Удалить строку">
              −стр
            </B>
            <B onClick={() => c().deleteColumn().run()} title="Удалить столбец">
              −стлб
            </B>
            <B onClick={() => c().deleteTable().run()} title="Удалить таблицу">
              ✕▦
            </B>
          </>
        )}
        <span className="sep" />
        <B
          onClick={() => {
            const url = prompt('Ссылка:', editor.getAttributes('link').href || 'https://')
            if (url === null) return
            url ? c().extendMarkRange('link').setLink({ href: url }).run() : c().unsetLink().run()
          }}
          title="Ссылка"
        >
          🔗
        </B>
        <B onClick={() => c().undo().run()} title="Отменить (Ctrl+Z)">
          ↶
        </B>
        <B onClick={() => c().redo().run()} title="Повторить">
          ↷
        </B>
      </div>
      <EditorContent editor={editor} />
    </div>
  )
}
