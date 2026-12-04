import { Extension, InputRule, Mark, Node, markInputRule, markPasteRule, mergeAttributes } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { nextParagraph, stampDone } from './tasks';

// El Markdown de Obsidian que no trae el editor de serie: [[enlaces]] entre
// notas, ==resaltado==, casillas de tareas y [texto](url) al escribir.

export type WikiAttrs = { id: string | null; target: string; alias: string | null };

import { splitWiki } from '../../../server/src/doc/json';
export { splitWiki };

// Sin alias: «Nota › Sección»; un enlace a un bloque (#^abc123) enseña solo la nota.
export const wikiLabel = (a: { target: string; alias: string | null }) => {
  if (a.alias) return a.alias;
  const { note, section } = splitWiki(a.target);
  return !section ? a.target : section.startsWith('^') ? note : `${note} › ${section}`;
};

// [[Nota]]: un enlace a otra nota. Guarda el id de la nota (si se sabe) y el
// texto tal cual se escribió, para poder encontrarla por título si no.
export const WikiLink = Node.create({
  name: 'wikilink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    id: { default: null, parseHTML: (el) => el.getAttribute('data-id'), renderHTML: (a) => (a.id ? { 'data-id': a.id } : {}) },
    target: { default: '', parseHTML: (el) => el.getAttribute('data-target') ?? el.textContent ?? '', renderHTML: (a) => ({ 'data-target': a.target }) },
    alias: { default: null, parseHTML: (el) => el.getAttribute('data-alias'), renderHTML: (a) => (a.alias ? { 'data-alias': a.alias } : {}) },
  }),
  parseHTML: () => [{ tag: 'a[data-wikilink]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'a',
    mergeAttributes(HTMLAttributes, { 'data-wikilink': '', class: `wikilink${node.attrs.id ? '' : ' is-unresolved'}${splitWiki(String(node.attrs.target)).section?.startsWith('^') ? ' is-anchor' : ''}`, role: 'link' }),
    wikiLabel(node.attrs as WikiAttrs),
  ],
  renderText: ({ node }) => wikiLabel(node.attrs as WikiAttrs),
  addInputRules() {
    // Escribir «[[Nota]]» entero (sin elegir en el buscador) también lo convierte.
    const type = this.type;
    return [
      new InputRule({
        find: /\[\[([^[\]\n]+)\]\]$/,
        handler: ({ state, range, match }) => {
          const { note, section, alias } = splitWiki(match[1]);
          if (!note) return null;
          state.tr.replaceWith(range.from, range.to, type.create({ id: null, target: section ? `${note}#${section}` : note, alias }));
        },
      }),
    ];
  },
});

// ==resaltado==
export const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: ({ HTMLAttributes }) => ['mark', HTMLAttributes, 0],
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(==(?!\s)([^=]+)(?<!\s)==)$/, type: this.type })];
  },
  addPasteRules() {
    return [markPasteRule({ find: /(?:^|\s)(==(?!\s)([^=]+)(?<!\s)==)/g, type: this.type })];
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-h': () => this.editor.commands.toggleMark(this.name) };
  },
});

// Casillas: «- [ ] » al escribir, como en Obsidian. El «- » ya hace una lista,
// así que «[ ] » al principio de un punto la convierte en lista de tareas.
// Cada casilla es una tarea (las sangradas, subtareas): además de hecha puede
// estar en curso («[/]») o bloqueada («[!]»).
const BOX: Record<string, { checked: boolean; status: string | null }> = {
  ' ': { checked: false, status: null },
  x: { checked: true, status: null },
  '/': { checked: false, status: 'doing' },
  '!': { checked: false, status: 'blocked' },
};
const TaskInput = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      status: {
        default: null,
        keepOnSplit: false,
        parseHTML: (el) => el.getAttribute('data-status'),
        renderHTML: (a) => (a.status ? { 'data-status': a.status } : {}),
      },
    };
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^\s*\[([ xX/!])?\]\s$/,
        handler: ({ state, range, match, chain }) => {
          const $from = state.doc.resolve(range.from);
          const inList = $from.depth >= 2 && $from.node(-1).type.name === 'listItem';
          chain()
            .deleteRange(range)
            .command(({ commands }) => (inList ? commands.toggleList('taskList', 'taskItem') : commands.toggleTaskList()))
            .updateAttributes('taskItem', BOX[(match[1] ?? ' ').toLowerCase()])
            .run();
        },
      }),
      // «- » al principio de una casilla la vuelve un punto sin casilla: una nota
      // suelta bajo la tarea de encima, que no cuenta como tarea. Las casillas de
      // antes y de después siguen en su lista.
      new InputRule({
        find: /^\s*[-*+]\s$/,
        handler: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          const d = $from.depth;
          if (d < 3 || $from.index(d - 1) !== 0 || $from.node(d - 1).type.name !== 'taskItem') return null;
          const { schema, tr } = state;
          const bullet = schema.nodes.bulletList;
          const li = schema.nodes.listItem;
          if (!bullet || !li) return null;
          const item = $from.node(d - 1);
          const list = $from.node(d - 2);
          const i = $from.index(d - 2);
          tr.delete(range.from, range.to);
          const para = tr.doc.resolve(tr.mapping.map(range.from)).parent;
          const asLi = li.create(null, [para, ...(item.content.content.slice(1))]);
          const before = list.content.content.slice(0, i);
          const after = list.content.content.slice(i + 1);
          const parts = [
            ...(before.length ? [list.type.create(list.attrs, before)] : []),
            bullet.create(null, asLi),
            ...(after.length ? [list.type.create(list.attrs, after)] : []),
          ];
          const start = $from.before(d - 2);
          tr.replaceWith(start, start + list.nodeSize - (range.to - range.from), parts);
          // El cursor, al principio del punto nuevo.
          const at = start + (before.length ? parts[0].nodeSize : 0) + 3;
          tr.setSelection(TextSelection.create(tr.doc, at));
        },
      }),
    ];
  },
  addProseMirrorPlugins() {
    // Una casilla que se marca deja de estar en curso o bloqueada.
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((tr) => tr.docChanged)) return null;
          const tr = state.tr;
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'taskItem' && node.attrs.checked && node.attrs.status) tr.setNodeMarkup(pos, undefined, { ...node.attrs, status: null });
          });
          return tr.docChanged ? tr.setMeta('addToHistory', false) : null;
        },
      }),
      // Una casilla que se repite («🔁 every week»), al marcarla, se queda con
      // su «✅ hoy» y encima aparece la siguiente vez, con la fecha que le toca.
      // Solo cuenta lo que se marca aquí (no lo que se pega ya marcado).
      new Plugin({
        appendTransaction: (trs, old, state) => {
          if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta('uiEvent') === 'paste')) return null;
          const open: { pos: number; text: string }[] = [];
          old.doc.descendants((node, pos) => {
            if (node.type.name === 'taskItem' && !node.attrs.checked && node.textContent.includes('🔁')) open.push({ pos, text: node.firstChild?.textContent ?? '' });
          });
          if (!open.length) return null;
          // La misma casilla, con el mismo texto, ahora marcada.
          const hits: number[] = [];
          for (const { pos, text } of open) {
            const at = trs.reduce((p, tr) => tr.mapping.map(p, -1), pos);
            const node = state.doc.nodeAt(at);
            if (node?.type.name === 'taskItem' && node.attrs.checked && node.firstChild?.textContent === text) hits.push(at);
          }
          if (!hits.length) return null;
          const tr = state.tr;
          const { schema } = state;
          // De abajo arriba, para que las posiciones de las de arriba sigan valiendo.
          for (const pos of hits.sort((a, b) => b - a)) {
            const item = state.doc.nodeAt(pos)!;
            const para = item.firstChild;
            if (para?.type.name !== 'paragraph') continue;
            const next = nextParagraph(para.toJSON());
            if (!next) continue;
            tr.replaceWith(pos + 1, pos + 1 + para.nodeSize, schema.nodeFromJSON(stampDone(para.toJSON())));
            const { checked: _c, status: _s, ...attrs } = item.attrs;
            tr.insert(pos, schema.nodes.taskItem.create({ ...attrs, checked: false, status: null }, schema.nodeFromJSON(next)));
          }
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});

export const tasks = [TaskList, TaskInput.configure({ nested: true })];

const hrefOf = (url: string) => (/^[a-z][\w+.-]*:/i.test(url) ? url : `https://${url}`);

// [texto](url) en Markdown, escrito a mano o dejado por Ctrl K: se vuelve un
// enlace al cerrar el paréntesis o en cuanto el cursor sale de él. Así se
// puede escribir el texto y luego la dirección, como en Obsidian.
const MD_LINK = /(?<![!\[])\[([^[\]\n￼]+)\]\(([^()\s￼]+)\)/g;
const WIKI_TEXT = /(?<!!)\[\[([^[\]\n￼]+)\]\]/g;
const mdLinkKey = new PluginKey('markdownLinks');

function linkify(state: EditorState, around: number[]): Transaction | null {
  const link = state.schema.marks.link;
  if (!link) return null;
  const wiki = state.schema.nodes.wikilink;
  const tr = state.tr;
  const seen = new Set<number>();
  for (const at of around) {
    if (at < 0 || at > state.doc.content.size) continue;
    const $at = state.doc.resolve(at);
    const block = $at.parent;
    if (!block.isTextblock || block.type.spec.code) continue;
    const start = $at.start();
    if (seen.has(start)) continue;
    seen.add(start);
    const text = block.textBetween(0, block.content.size, undefined, '￼');
    // Los [texto](url) y, si se volvieron a escribir desde el menú, los [[enlaces]].
    const found = [...text.matchAll(MD_LINK), ...(wiki ? text.matchAll(WIKI_TEXT) : [])].sort((x, y) => x.index! - y.index!);
    let last = -1;
    for (const m of found) {
      const from = start + m.index!;
      const to = from + m[0].length;
      if (from < last) continue;
      // Mientras se escribe dentro, se deja como está.
      const cursor = state.selection.from;
      if (state.selection.empty && cursor > from && cursor < to) continue;
      let plain = true;
      state.doc.nodesBetween(from, to, (n) => {
        if (n.isText && n.marks.some((mk) => mk.type.spec.code)) plain = false;
      });
      if (!plain) continue;
      last = to;
      const a = tr.mapping.map(from);
      const b = tr.mapping.map(to);
      if (m[0].startsWith('[[')) {
        const { note, section, alias } = splitWiki(m[1]);
        if (note) tr.replaceWith(a, b, wiki!.create({ id: null, target: section ? `${note}#${section}` : note, alias }));
        continue;
      }
      tr.replaceWith(a, b, state.schema.text(m[1], [...state.doc.resolve(from + 1).marks().filter((mk) => mk.type !== link), link.create({ href: hrefOf(m[2]) })]));
    }
  }
  return tr.steps.length ? tr.removeStoredMark(link) : null;
}

export const MarkdownLinkInput = Extension.create({
  name: 'markdownLinkInput',
  addInputRules() {
    return [
      new InputRule({
        find: /(?<![![])\[([^[\]\n]+)\]\((\S+)\)$/,
        handler: ({ state, range, match }) => {
          const link = state.schema.marks.link;
          if (!link) return null;
          state.tr.replaceWith(range.from, range.to, state.schema.text(match[1], [link.create({ href: hrefOf(match[2]) })])).removeStoredMark(link);
        },
      }),
    ];
  },
  // Intro con el cursor dentro de «[texto](url)» no lo parte: primero lo
  // cierra como enlace y luego salta de línea detrás.
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.parent.type.spec.code) return false;
        const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, '￼');
        for (const m of text.matchAll(MD_LINK)) {
          const end = m.index! + m[0].length;
          if ($from.parentOffset > m.index! && $from.parentOffset < end) {
            view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, $from.start() + end)));
            break;
          }
        }
        return false;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: mdLinkKey,
        appendTransaction: (trs, old, state) => {
          if (!trs.some((tr) => tr.selectionSet || tr.docChanged) || trs.some((tr) => tr.getMeta(mdLinkKey))) return null;
          // Donde estaba el cursor (ya puede haber salido) y donde está.
          const prev = trs.reduce((pos, tr) => tr.mapping.map(pos), old.selection.from);
          const tr = linkify(state, [prev, state.selection.from]);
          return tr && tr.setMeta(mdLinkKey, true).setMeta('addToHistory', true);
        },
      }),
    ];
  },
});

// ── El buscador de [[ ─────────────────────────────────────────────────
// Mientras el cursor está justo detrás de «[[algo», avisa con lo escrito y
// dónde está, para que la hoja muestre la lista de notas. Esc lo cierra hasta
// que se escribe otro «[[».

export type WikiQuery = { from: number; to: number; query: string; left: number; top: number; bottom: number };

type WikiState = { dismissed: number | null };
export const wikiSuggestKey = new PluginKey<WikiState>('wikiSuggest');

function findQuery(state: EditorState): { from: number; to: number; query: string } | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $pos = selection.$from;
  if ($pos.parent.type.spec.code) return null;
  const before = $pos.parent.textBetween(Math.max(0, $pos.parentOffset - 200), $pos.parentOffset, undefined, '￼');
  const m = /\[\[([^[\]\n￼]*)$/.exec(before);
  if (!m) return null;
  return { from: $pos.pos - m[0].length, to: $pos.pos, query: m[1] };
}

export type WikiSuggestOptions = {
  onChange: (q: WikiQuery | null) => void;
  // Flechas, Enter y Tab mientras la lista está abierta. true si los usó.
  onKey: (e: KeyboardEvent) => boolean;
};

export const WikiSuggest = Extension.create<WikiSuggestOptions>({
  name: 'wikiSuggest',
  // Antes que Enter y Tab del editor (partir párrafo, sangrar listas).
  priority: 1000,
  addOptions: () => ({ onChange: () => {}, onKey: () => false }),
  addProseMirrorPlugins() {
    const options = this.options;
    const active = (state: EditorState) => {
      const hit = findQuery(state);
      return hit && hit.from !== wikiSuggestKey.getState(state)?.dismissed ? hit : null;
    };
    let last = '';
    return [
      new Plugin<WikiState>({
        key: wikiSuggestKey,
        state: {
          init: () => ({ dismissed: null }),
          apply: (tr, v) => {
            const meta = tr.getMeta(wikiSuggestKey) as WikiState | undefined;
            if (meta) return meta;
            return v.dismissed === null || !tr.docChanged ? v : { dismissed: tr.mapping.map(v.dismissed) };
          },
        },
        view: () => ({
          update: (view) => {
            const hit = active(view.state);
            const key = hit ? `${hit.from}:${hit.query}` : '';
            if (key === last) return;
            last = key;
            if (!hit) return options.onChange(null);
            const at = view.coordsAtPos(hit.from);
            options.onChange({ ...hit, left: at.left, top: at.top, bottom: at.bottom });
          },
          destroy: () => {
            if (last) options.onChange(null);
          },
        }),
        props: {
          handleKeyDown: (view, event) => {
            const hit = active(view.state);
            if (!hit) return false;
            if (event.key === 'Escape') {
              view.dispatch(view.state.tr.setMeta(wikiSuggestKey, { dismissed: hit.from }));
              return true;
            }
            return options.onKey(event);
          },
        },
      }),
    ];
  },
});

// Los [[enlaces]] de un documento, en orden.
export function wikiLinksIn(doc: PMNode): { node: PMNode; pos: number }[] {
  const out: { node: PMNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    // Una nota incrustada (![[Nota]]) también la enlaza.
    if (node.type.name === 'wikilink' || node.type.name === 'noteEmbed') out.push({ node, pos });
  });
  return out;
}
