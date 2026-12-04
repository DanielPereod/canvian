import { parseBody, titleFrom, type JSONContent } from './json.js';
import { docText, inlineFromMd, inlineToMd } from './markdown.js';
import { nextDue, parseRecur } from './recur.js';

export * from './recur.js';

// Las tareas no son notas: son las casillas «- [ ]» que hay dentro de las
// notas, y una casilla sangrada bajo otra es su subtarea. Aquí se leen del
// documento de cada nota y se cambian en él.
//
// Lo que no es la casilla va escrito en la propia línea, como en Obsidian:
//   - [ ] Llamar al banco #casa 📅 2026-10-02 ⏫ ✅ 2026-10-01
// «📅» es la fecha, «🛫» el día en que empieza (si dura varios días), «⏰ 10:00-11:30»
// las horas, «⏫ 🔼 🔽» la prioridad (alta, media, baja), «✅» cuándo se hizo y «#palabra» una etiqueta. «[/]» es en curso y «[!]» bloqueada.
// «🔁 every week» la repite (ver recur.ts): al hacerla, se apunta encima otra
// igual con la fecha siguiente.

export type TaskStatus = 'todo' | 'doing' | 'blocked' | 'done';
/** Lo que hace falta de una nota para leer y cambiar sus tareas. */
export type NoteRow = { id: string; kind: string; bodyJson: string | null; updatedAt: string };

export type Task = {
  /** `${nota}:${n}`: la n-ésima casilla de la nota, en orden. */
  id: string;
  noteId: string;
  n: number;
  /** El texto, sin fecha, prioridad ni etiquetas. */
  title: string;
  /** Lo mismo en Markdown (con sus negritas y [[enlaces]]), para editarlo. */
  source: string;
  status: TaskStatus;
  priority: number;
  dueAt: string | null;
  /** El día en que empieza, si dura varios (hasta `dueAt`), o null. */
  startAt: string | null;
  /** La hora a la que empieza («09:30»), el día `startAt` (o `dueAt`), o null si es de todo el día. */
  startTime: string | null;
  /** La hora a la que acaba, el día `dueAt`, o null. */
  endTime: string | null;
  doneAt: string | null;
  /** La regla de repetición, tal cual («every week»), o null. */
  repeat: string | null;
  tags: string[];
  /** La tarea de la que es subtarea (o null). */
  parentId: string | null;
  depth: number;
  kids: string[];
  /** Las notas sueltas bajo la tarea (los puntos sin casilla, ver `TaskNote`). */
  notes: TaskNote[];
  updatedAt: string;
};

/**
 * Una nota suelta: un punto sin casilla (o un párrafo sangrado) bajo una tarea.
 *   - [ ] Tarea
 *     - [ ] Subtarea
 *     - nota de prueba
 * No es una tarea (no se cuenta ni se marca); sale con la tarea en Tareas.
 */
export type TaskNote = {
  /** El texto plano, con los [[enlaces]] por su nombre. */
  text: string;
  /** Lo mismo en Markdown, para editarlo. */
  source: string;
  /** 0 bajo la tarea; 1 si cuelga de otra nota suelta, etc. */
  depth: number;
  /** Cuántas subtareas directas van escritas antes que ella (para intercalarlas). */
  at: number;
};

export type TaskChange = {
  status?: TaskStatus;
  priority?: number;
  dueAt?: string | null;
  /** El día en que empieza (si dura varios días); null lo quita. */
  startAt?: string | null;
  /** «09:30»; null la deja sin hora (y sin hora de fin). */
  startTime?: string | null;
  endTime?: string | null;
  /** «every week»; null deja de repetirla. */
  repeat?: string | null;
  tags?: string[];
  /** Texto nuevo, en Markdown (sin fecha ni prioridad). */
  source?: string;
};

// ── Lo escrito en la línea ────────────────────────────────────────────
const DATE = String.raw`(\d{4}-\d{2}-\d{2})`;
const DUE = new RegExp(String.raw`\s*📅️?\s*${DATE}`, 'gu');
const START = new RegExp(String.raw`\s*🛫️?\s*${DATE}`, 'gu');
const CLOCK = String.raw`(\d{1,2}:\d{2})`;
const TIME = new RegExp(String.raw`\s*⏰️?\s*${CLOCK}(?:\s*[-–]\s*${CLOCK})?`, 'gu');
const DONE = new RegExp(String.raw`\s*✅️?\s*${DATE}`, 'gu');
const PRIO = /\s*(🔺|⏫|🔼|🔽|⏬)️?/gu;
const TAG = /(^|\s)#([\p{L}\p{N}_-]+)/gu;
// «🔁 every week»: la regla llega hasta la siguiente marca, etiqueta o el final.
const RECUR = /\s*🔁️?\s*((?:[^📅✅⏫🔼🔽⏬🔺🛫⏳➕⏰#\n]*[^📅✅⏫🔼🔽⏬🔺🛫⏳➕⏰#\s])?)/gu;
const PRIO_OF: Record<string, number> = { '🔺': 3, '⏫': 3, '🔼': 2, '🔽': 1, '⏬': 1 };
export const PRIO_MARK = ['', '🔽', '🔼', '⏫'];

const first = (re: RegExp, text: string) => {
  re.lastIndex = 0;
  return re.exec(text);
};
// «9:5» no vale; «9:30» se escribe «09:30».
const clock = (s: string | undefined) => {
  const m = s?.match(/^(\d{1,2}):(\d{2})$/);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
};
/** «⏰ 09:30-11:00» (o solo la de empezar), o '' sin hora. */
export const timeMark = (start: string | null | undefined, end: string | null | undefined) => (start ? `⏰ ${start}${end ? `-${end}` : ''}` : '');
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
// El texto sin fecha, prioridad, etiquetas ni «hecha el».
/** Una línea sin fecha, horas, prioridad, repetición ni «hecha el» (las etiquetas se quedan): para los resúmenes. */
export const withoutMarks = (text: string) => tidy(text.replace(RECUR, '').replace(START, '').replace(DUE, '').replace(TIME, '').replace(DONE, '').replace(PRIO, ''));
const bare = (text: string) => tidy(text.replace(RECUR, '').replace(START, '').replace(DUE, '').replace(TIME, '').replace(DONE, '').replace(PRIO, '').replace(TAG, '$1'));

function tagsIn(text: string) {
  const out: string[] = [];
  for (const m of text.matchAll(TAG)) if (!out.some((t) => t.toLowerCase() === m[2].toLowerCase())) out.push(m[2]);
  return out;
}

// El texto plano de un párrafo, con los [[enlaces]] por su nombre.
const plain = (content: JSONContent[] | undefined) =>
  (content ?? []).map((c) => (c.type === 'text' ? (c.text ?? '') : c.type === 'wikilink' ? String(c.attrs?.alias || c.attrs?.target || '') : c.type === 'hardBreak' ? ' ' : '')).join('');

// Las notas sueltas de una casilla, en orden: los párrafos que hay directamente
// en ella o en los puntos (de viñeta o numerados) que cuelgan de ella. Lo que
// esté bajo una casilla (otra tarea) no cuenta. Cada una con el nodo de su
// párrafo, la lista y el punto en que está (para cambiarla o quitarla).
type NoteSpot = { para: JSONContent; depth: number; at: number; list: JSONContent | null; item: JSONContent; index: number };
function noteSpots(item: JSONContent): NoteSpot[] {
  const out: NoteSpot[] = [];
  let at = 0;
  const inItem = (node: JSONContent, depth: number, skipHead: boolean) => {
    (node.content ?? []).forEach((c, i) => {
      if (skipHead && i === 0) return;
      if (c.type === 'paragraph') {
        if (plain(c.content).trim()) out.push({ para: c, depth, at, list: null, item: node, index: i });
      } else if (c.type === 'bulletList' || c.type === 'orderedList') {
        (c.content ?? []).forEach((li, j) => {
          const head = li.content?.[0];
          if (head?.type === 'paragraph' && plain(head.content).trim()) out.push({ para: head, depth, at, list: c, item: li, index: j });
          inItem(li, depth + 1, head?.type === 'paragraph');
        });
      } else if (c.type === 'taskList') {
        if (node === item) at += c.content?.filter((k) => k.type === 'taskItem').length ?? 0;
      }
    });
  };
  inItem(item, 0, true);
  return out;
}

const notesOf = (item: JSONContent): TaskNote[] =>
  noteSpots(item).map(({ para, depth, at }) => ({ text: tidy(plain(para.content)), source: inlineToMd(para.content ?? []).trim(), depth, at }));

// ── Leer ──────────────────────────────────────────────────────────────
const cache = new Map<string, Task[]>();

/** Las tareas de una nota, en el orden en que están escritas. */
export function tasksOf(row: NoteRow): Task[] {
  if (row.kind === 'canvas' || !row.bodyJson || !row.bodyJson.includes('"taskItem"')) return [];
  const key = `${row.id}\u0000${row.updatedAt}\u0000${row.bodyJson}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const out: Task[] = [];
  const doc = parseBody(row.bodyJson);
  const walk = (node: JSONContent, parent: Task | null, depth: number) => {
    for (const child of node.content ?? []) {
      if (child.type !== 'taskItem') {
        walk(child, parent, depth);
        continue;
      }
      const para = child.content?.[0];
      const text = plain(para?.type === 'paragraph' ? para.content : []);
      const checked = !!child.attrs?.checked;
      const status: TaskStatus = checked ? 'done' : child.attrs?.status === 'doing' ? 'doing' : child.attrs?.status === 'blocked' ? 'blocked' : 'todo';
      const tags = tagsIn(text);
      const task: Task = {
        id: `${row.id}:${out.length}`,
        noteId: row.id,
        n: out.length,
        title: bare(text),
        source: bare(inlineToMd(para?.type === 'paragraph' ? para.content : [])),
        status,
        priority: PRIO_OF[first(PRIO, text)?.[1] ?? ''] ?? 0,
        dueAt: first(DUE, text)?.[1] ?? null,
        startAt: first(START, text)?.[1] ?? null,
        startTime: clock(first(TIME, text)?.[1]),
        endTime: clock(first(TIME, text)?.[2]),
        doneAt: checked ? (first(DONE, text)?.[1] ?? null) : null,
        repeat: first(RECUR, text)?.[1] || null,
        tags,
        parentId: parent?.id ?? null,
        depth,
        kids: [],
        notes: notesOf(child),
        updatedAt: row.updatedAt,
      };
      parent?.kids.push(task.id);
      out.push(task);
      walk({ content: child.content?.slice(1) }, task, depth + 1);
    }
  };
  if (doc) walk(doc, null, 0);
  if (cache.size > 4000) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}

export const allTasks = (rows: NoteRow[]) => rows.flatMap(tasksOf);

// Clave reservada en `props` (las propiedades personalizadas usan ids ULID):
// la nota se queda con sus casillas, pero no las aporta a Tareas ni al calendario.
export const NO_TASKS = 'noTasks';
export function tasksExcluded(row: { props?: string | null }) {
  try {
    return JSON.parse(row.props || '{}')?.[NO_TASKS] === true;
  } catch {
    return false;
  }
}

/** Las tareas que salen en las listas: las de las notas no excluidas. */
export const listedTasks = <R extends NoteRow & { props?: string | null }>(rows: R[]) => allTasks(rows.filter((r) => !tasksExcluded(r)));

// ── Cambiar ───────────────────────────────────────────────────────────
const clone = (doc: JSONContent): JSONContent => JSON.parse(JSON.stringify(doc)) as JSONContent;
const emptyDoc = (): JSONContent => ({ type: 'doc', content: [] });

// La n-ésima casilla del documento, con la lista que la contiene.
function locate(doc: JSONContent, n: number): { item: JSONContent; list: JSONContent; index: number } | null {
  let seen = 0;
  let found: { item: JSONContent; list: JSONContent; index: number } | null = null;
  const walk = (node: JSONContent) => {
    (node.content ?? []).forEach((child, index) => {
      if (found) return;
      if (child.type === 'taskItem' && seen++ === n) found = { item: child, list: node, index };
      else walk(child);
    });
  };
  walk(doc);
  return found;
}

// Quita de los textos del párrafo lo que case con `re` (sin tocar sus marcas).
function stripNodes(content: JSONContent[], re: RegExp): JSONContent[] {
  return content
    .map((c) => (c.type === 'text' && c.text ? { ...c, text: c.text.replace(re, '') } : c))
    .filter((c) => c.type !== 'text' || c.text);
}
// Añade texto al final del párrafo, sin marcas.
function appendText(content: JSONContent[], text: string): JSONContent[] {
  const out = [...content];
  const last = out[out.length - 1];
  if (last?.type === 'text' && !last.marks?.length) out[out.length - 1] = { ...last, text: (last.text ?? '').replace(/\s+$/, '') + text };
  else out.push({ type: 'text', text: out.length ? text : text.trimStart() });
  return out;
}

// Hoy, en la hora local: la del navegador o, en el servidor, la de su zona (TZ).
let today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export function setToday(fn: () => string) {
  today = fn;
}

// Días entre dos fechas «aaaa-mm-dd» (de b menos a), y la fecha n días después.
const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const dayDiff = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 86400000);
export const shiftDay = (iso: string, n: number) => new Date(utc(iso) + n * 86400000).toISOString().slice(0, 10);

/** Si la tarea dura varios días: desde `startAt` hasta `dueAt`. */
export const spans = (t: { startAt: string | null; dueAt: string | null }) => !!t.startAt && !!t.dueAt && t.startAt.slice(0, 10) < t.dueAt.slice(0, 10);

// «#a #b 📅 … ⏫ ✅ …»: lo que va detrás del texto al escribir una tarea entera.
function tail(t: { tags: string[]; repeat?: string | null; startAt?: string | null; dueAt?: string | null; startTime?: string | null; endTime?: string | null; priority?: number; doneAt?: string | null }) {
  return [...t.tags.map((x) => `#${x}`), t.repeat ? `🔁 ${t.repeat}` : '', t.startAt ? `🛫 ${t.startAt}` : '', t.dueAt ? `📅 ${t.dueAt}` : '', timeMark(t.startTime, t.endTime), PRIO_MARK[t.priority ?? 0], t.doneAt ? `✅ ${t.doneAt}` : ''].filter(Boolean).join(' ');
}

function paragraphOf(source: string, meta: Parameters<typeof tail>[0]): JSONContent {
  const t = tail(meta);
  let content = inlineFromMd(tidy(source));
  if (t) content = appendText(content, ` ${t}`);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

// Hecha una tarea, hechas sus subtareas (las que faltaban, con la fecha de hoy).
function finishKids(nodes: JSONContent[]) {
  for (const n of nodes) {
    if (n.type === 'taskItem' && !n.attrs?.checked) {
      const { status: _old, ...attrs } = n.attrs ?? {};
      n.attrs = { ...attrs, checked: true };
      const para = n.content?.[0];
      if (para?.type === 'paragraph') para.content = appendText(stripNodes(para.content ?? [], DONE), ` ✅ ${today()}`);
    }
    finishKids(n.content ?? []);
  }
}

// La casilla de la siguiente vez de una tarea que se repite: la misma línea,
// sin hacer y con la fecha que le toca (null si no se repite o no se entiende).
function nextItem(item: JSONContent): JSONContent | null {
  const para = item.content?.[0];
  if (para?.type !== 'paragraph') return null;
  const next = nextParagraph(para);
  if (!next) return null;
  const { status: _s, checked: _c, ...attrs } = item.attrs ?? {};
  return { type: 'taskItem', attrs: { ...attrs, checked: false }, content: [next] };
}

/** El párrafo de la siguiente vez de una tarea que se repite (sin «✅» y con la fecha nueva), o null. */
export function nextParagraph(para: JSONContent): JSONContent | null {
  const text = plain(para.content);
  const rule = parseRecur(first(RECUR, text)?.[1] ?? '');
  if (!rule) return null;
  const due = first(DUE, text)?.[1] ?? null;
  const start = first(START, text)?.[1] ?? null;
  const when = nextDue(rule, due, today());
  let content = stripNodes(clone({ content: para.content ?? [] }).content ?? [], DONE);
  // Las fechas se cambian donde estaban; si no tenía, va al final. Si dura
  // varios días, empieza los mismos días antes de la fecha nueva.
  const swap = (re: RegExp, iso: string) => {
    let put = false;
    content = content.map((c) => {
      if (put || c.type !== 'text' || !c.text) return c;
      const r = new RegExp(re.source, 'u');
      if (!r.test(c.text)) return c;
      put = true;
      return { ...c, text: c.text.replace(r, (m) => m.replace(/\d{4}-\d{2}-\d{2}/, iso)) };
    });
    return put;
  };
  if (!swap(DUE, when)) content = appendText(content, ` 📅 ${when}`);
  if (start && due) swap(START, shiftDay(start, dayDiff(due, when)));
  content = content.filter((c) => c.type !== 'text' || c.text);
  return { ...para, content };
}

/** El párrafo con «✅ hoy» al final (en vez del que tuviera). */
export function stampDone(para: JSONContent): JSONContent {
  return { ...para, content: appendText(stripNodes(para.content ?? [], DONE), ` ✅ ${today()}`) };
}

/** Si, con este cambio, la tarea se hace y se repite (y entonces sale otra). */
export const recurs = (task: Task, change: TaskChange) =>
  change.status === 'done' && task.status !== 'done' && !!parseRecur(change.repeat !== undefined ? (change.repeat ?? '') : (task.repeat ?? ''));

// Las horas tras el cambio: sin la de empezar, tampoco hay de acabar.
function times(task: Task, change: TaskChange) {
  const startTime = change.startTime !== undefined ? clock(change.startTime ?? undefined) : task.startTime;
  const endTime = change.endTime !== undefined ? clock(change.endTime ?? undefined) : task.endTime;
  return { startTime, endTime: startTime ? endTime : null };
}

function changeItem(item: JSONContent, task: Task, change: TaskChange): JSONContent | null {
  const rest = (item.content ?? []).slice(1);
  if (change.status === 'done' && task.status !== 'done') finishKids(rest);
  if (change.status) {
    const { status: _old, ...attrs } = item.attrs ?? {};
    item.attrs = { ...attrs, checked: change.status === 'done', ...(change.status === 'doing' || change.status === 'blocked' ? { status: change.status } : {}) };
  }
  const done = (change.status ?? task.status) === 'done';
  // Texto nuevo: la línea se escribe entera, con lo que ya tenía detrás.
  if (change.source !== undefined) {
    const typed = new Set(tagsIn(change.source).map((t) => t.toLowerCase()));
    const meta = {
      tags: (change.tags ?? task.tags).filter((t) => !typed.has(t.toLowerCase())),
      repeat: change.repeat !== undefined ? change.repeat : task.repeat,
      startAt: change.startAt !== undefined ? change.startAt : task.startAt,
      ...times(task, change),
      dueAt: change.dueAt !== undefined ? change.dueAt : task.dueAt,
      priority: change.priority ?? task.priority,
      doneAt: done ? (task.doneAt ?? today()) : null,
    };
    item.content = [paragraphOf(change.source, meta), ...rest];
    return recurs(task, change) ? nextItem(item) : null;
  }
  // Si no, solo se toca lo que cambia, sin mover el resto de la línea.
  const para = item.content?.[0]?.type === 'paragraph' ? item.content[0] : { type: 'paragraph' };
  let content = [...(para.content ?? [])];
  if (change.status && done !== (task.status === 'done')) {
    content = stripNodes(content, DONE);
    if (done) content = appendText(content, ` ✅ ${today()}`);
  }
  if (change.startAt !== undefined) {
    content = stripNodes(content, START);
    if (change.startAt) content = appendText(content, ` 🛫 ${change.startAt.slice(0, 10)}`);
  }
  if (change.dueAt !== undefined) {
    content = stripNodes(content, DUE);
    if (change.dueAt) content = appendText(content, ` 📅 ${change.dueAt.slice(0, 10)}`);
  }
  if (change.startTime !== undefined || change.endTime !== undefined) {
    const { startTime, endTime } = times(task, change);
    content = stripNodes(content, TIME);
    if (startTime) content = appendText(content, ` ${timeMark(startTime, endTime)}`);
  }
  if (change.repeat !== undefined) {
    content = stripNodes(content, RECUR);
    if (change.repeat?.trim()) content = appendText(content, ` 🔁 ${change.repeat.trim()}`);
  }
  if (change.priority !== undefined) {
    content = stripNodes(content, PRIO);
    if (change.priority) content = appendText(content, ` ${PRIO_MARK[change.priority]}`);
  }
  if (change.tags) {
    const want = new Set(change.tags.map((t) => t.toLowerCase()));
    const had = new Set(task.tags.map((t) => t.toLowerCase()));
    content = content
      .map((c) => {
        if (c.type !== 'text' || !c.text) return c;
        const text = c.text.replace(TAG, (m, pre: string, tag: string) => (want.has(tag.toLowerCase()) ? m : pre));
        return text === c.text ? c : { ...c, text: text.replace(/ {2,}/g, ' ') };
      })
      .filter((c) => c.type !== 'text' || c.text);
    const added = change.tags.filter((t) => !had.has(t.toLowerCase()));
    if (added.length) content = appendText(content, ` ${added.map((t) => `#${t.replace(/[^\p{L}\p{N}_-]+/gu, '-')}`).join(' ')}`);
  }
  if (content[0]?.type === 'text') content[0] = { ...content[0], text: (content[0].text ?? '').trimStart() };
  content = content.filter((c) => c.type !== 'text' || c.text);
  item.content = [content.length ? { ...para, content } : { type: 'paragraph' }, ...rest];
  return recurs(task, change) ? nextItem(item) : null;
}

/**
 * El documento con la tarea cambiada (o null si ya no está). Si se hace una
 * tarea que se repite, encima queda la siguiente vez: esa ocupa su número
 * y la hecha pasa al siguiente.
 */
export function changeTask(row: NoteRow, task: Task, change: TaskChange): JSONContent | null {
  const doc = parseBody(row.bodyJson);
  if (!doc) return null;
  const next = clone(doc);
  const at = locate(next, task.n);
  if (!at) return null;
  const again = changeItem(at.item, task, change);
  if (again) at.list.content!.splice(at.index, 0, again);
  return next;
}

// Quita la casilla (con sus subtareas); una lista que se queda vacía, también.
function cut(doc: JSONContent, n: number): JSONContent | null {
  const at = locate(doc, n);
  if (!at) return null;
  at.list.content!.splice(at.index, 1);
  const prune = (node: JSONContent) => {
    if (!node.content) return;
    node.content = node.content.filter((c) => !(c.type === 'taskList' && !c.content?.length));
    for (const c of node.content) prune(c);
    // Un punto sin su párrafo no es válido: se le devuelve uno vacío.
    if ((node.type === 'taskItem' || node.type === 'listItem') && node.content[0]?.type !== 'paragraph') node.content.unshift({ type: 'paragraph' });
  };
  prune(doc);
  return at.item;
}

/** El documento sin la tarea (ni sus subtareas). */
export function removeTask(row: NoteRow, task: Task): JSONContent | null {
  const doc = parseBody(row.bodyJson);
  if (!doc) return null;
  const next = clone(doc);
  return cut(next, task.n) ? next : null;
}

/** Saca la tarea (con sus subtareas) de su nota: el documento que queda y la casilla. */
export function takeTask(row: NoteRow, task: Task): { doc: JSONContent; item: JSONContent } | null {
  const doc = parseBody(row.bodyJson);
  if (!doc) return null;
  const next = clone(doc);
  const item = cut(next, task.n);
  return item ? { doc: next, item } : null;
}

/** Una casilla nueva a partir de lo que se escribe («Llamar #casa»). */
export function newTaskItem(source: string, meta: { startAt?: string | null; dueAt?: string | null; startTime?: string | null; endTime?: string | null; priority?: number; repeat?: string | null } = {}): JSONContent {
  return { type: 'taskItem', attrs: { checked: false }, content: [paragraphOf(source, { tags: [], ...meta })] };
}

/**
 * El documento con la casilla añadida: al final de la nota (en su última lista
 * de tareas si la nota acaba en una) o, con `under`, como última subtarea de esa.
 */
export function addTaskItem(row: NoteRow | null, item: JSONContent, under?: Task): JSONContent {
  const doc = clone(parseBody(row?.bodyJson ?? null) ?? emptyDoc());
  doc.content ??= [];
  if (under) {
    const at = locate(doc, under.n);
    if (at) {
      at.item.content ??= [{ type: 'paragraph' }];
      const last = at.item.content[at.item.content.length - 1];
      if (last.type === 'taskList') last.content = [...(last.content ?? []), item];
      else at.item.content.push({ type: 'taskList', content: [item] });
      return doc;
    }
  }
  const last = doc.content[doc.content.length - 1];
  if (last?.type === 'taskList') last.content = [...(last.content ?? []), item];
  else {
    // Un párrafo vacío al final (el que deja el editor) se sustituye por la lista.
    if (last?.type === 'paragraph' && !last.content?.length && doc.content.length > 1) doc.content.pop();
    doc.content.push({ type: 'taskList', content: [item] });
  }
  return doc;
}

// ── Notas sueltas ─────────────────────────────────────────────────────

/** El documento con una nota suelta («- texto») al final de la tarea, o null si ya no está. */
export function addTaskNote(row: NoteRow, task: Task, source: string): JSONContent | null {
  const doc = parseBody(row.bodyJson);
  const content = inlineFromMd(tidy(source));
  if (!doc || !content.length) return null;
  const next = clone(doc);
  const at = locate(next, task.n);
  if (!at) return null;
  const li: JSONContent = { type: 'listItem', content: [{ type: 'paragraph', content }] };
  at.item.content ??= [{ type: 'paragraph' }];
  const last = at.item.content[at.item.content.length - 1];
  if (at.item.content.length > 1 && last.type === 'bulletList') last.content = [...(last.content ?? []), li];
  else at.item.content.push({ type: 'bulletList', content: [li] });
  return next;
}

/**
 * El documento con la i-ésima nota suelta de la tarea cambiada o, con un texto
 * vacío, quitada (o null si ya no está). Lo que cuelgue de ella se queda.
 */
export function changeTaskNote(row: NoteRow, task: Task, i: number, source: string): JSONContent | null {
  const doc = parseBody(row.bodyJson);
  if (!doc) return null;
  const next = clone(doc);
  const at = locate(next, task.n);
  const spot = at && noteSpots(at.item)[i];
  if (!spot) return null;
  const content = inlineFromMd(tidy(source));
  if (content.length) {
    spot.para.content = content;
    return next;
  }
  // Un párrafo suelto se quita; un punto, también, salvo que lleve algo debajo.
  if (!spot.list) spot.item.content!.splice(spot.index, 1);
  else if ((spot.item.content?.length ?? 0) > 1) delete spot.para.content;
  else spot.list.content!.splice(spot.index, 1);
  const prune = (node: JSONContent) => {
    if (!node.content) return;
    node.content = node.content.filter((c) => !((c.type === 'bulletList' || c.type === 'orderedList') && !c.content?.length));
    node.content.forEach(prune);
  };
  prune(at.item);
  return next;
}

/** Lo que se guarda de una nota con este documento. */
export function contentOf(doc: JSONContent) {
  const bodyText = docText(doc);
  return { bodyJson: JSON.stringify(doc), bodyText, title: titleFrom(bodyText) };
}

/** Cuántas tareas tiene la nota y cuántas están hechas. */
export function taskCount(row: NoteRow) {
  const all = tasksOf(row);
  return { total: all.length, done: all.filter((t) => t.status === 'done').length, open: all.filter((t) => t.status !== 'done') };
}

// ── Ids de bloque de las casillas ─────────────────────────────────────
// Una casilla con id de bloque («- [ ] texto ^abc123») se puede encontrar
// aunque se añadan o quiten otras: lo usa la extensión del navegador para
// recordar qué tareas van con cada hilo de correo.

/** El id de bloque de cada tarea de la nota (en el orden de `tasksOf`), o null. */
export function taskBlockIds(row: NoteRow): (string | null)[] {
  const doc = parseBody(row.bodyJson);
  const out: (string | null)[] = [];
  const walk = (node: JSONContent) => {
    for (const child of node.content ?? []) {
      if (child.type === 'taskItem') out.push((child.attrs?.blockId as string | undefined) ?? null);
      walk(child);
    }
  };
  if (doc) walk(doc);
  return out;
}

/** El documento con el id de bloque puesto en la tarea n-ésima, o null si ya no está. */
export function withTaskBlockId(row: NoteRow, n: number, id: string): JSONContent | null {
  const doc = parseBody(row.bodyJson);
  if (!doc) return null;
  const next = clone(doc);
  const at = locate(next, n);
  if (!at) return null;
  at.item.attrs = { ...at.item.attrs, blockId: id };
  return next;
}
