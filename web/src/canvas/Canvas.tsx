import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { TEMPLATES, fromTemplate } from './templates';
import { ulid } from 'ulidx';
import { api, whenIdle, writesSoFar, parseProps, type Lens, type NoteInput, type NoteKind, type NoteRow, type Profile, type PropertyDef, type PropertyType } from '../api';
import type { NoteContent } from './NoteSheet';
import { CommandPalette } from './CommandPalette';
import { goToAnchor } from './anchor';
import { clearDeepLink, readDeepLink } from '../deepLink';
import { onLive } from '../live';
import { NodeView, LOOSE, type MapAction } from './NodeView';
import { bounds, parentMap, rectOf, visibleRows, type Rect } from './sections';
import { Lantern, nextMode, type LensMode } from './Lantern';
import { parseLens } from './lanternMatch';
import { NoteSheet } from './NoteSheet';
import { SectionName } from './SectionName';
import { SectionPicker } from './SectionPicker';
import { docText, docToMarkdown, markdownToDoc } from './markdown';
import { parseBody, retitle } from './editor';
import { hasMedia, uploadMedia } from './media';
import { emptyBoard, parseBoard } from './board/board';
import { Inspector } from './Inspector';
import { DatabaseView } from './DatabaseView';
import { NotebooksView, type NotebooksTarget } from './NotebooksView';
import { setDbSource } from './dbquery';
import { INBOX, TasksView, rememberTasksView, type TaskWhen } from './TasksView';
import { addTaskItem, addTaskNote, changeTask, changeTaskNote, listedTasks, contentOf, newTaskItem, removeTask, takeTask, type Task, type TaskChange } from './tasks';
import { mergeTags, splitTags } from './tags';
import { actionFor, keyParts, keysBlocked, setView, useKeymap } from '../keys';
import { useSideWidth } from './Resizer';
import { Library } from './Collection';
import { BibBar, BibMenu, BibSidebar, NewMenu, type MenuAction, titleOf as bibTitle, useBibFolded, useBibLayout, useFamily, type BibView } from './Biblioteca';
import { getLang, t } from '../i18n';
import { zenPrefs } from './zenPrefs';
import { useDiaryOn } from './diaryPrefs';
import { DiaryView, entryTitle } from './DiaryView';
import { joinTitle, titleBlock } from './editor';
import type { JSONContent } from '@tiptap/react';
import { useBackStep, useDrawerSwipe, usePullDown } from './swipe';
import { setMailLinks } from './mailLinks';

// La vista de Canvian: la biblioteca. Aquí viven las notas, los enlaces y todo
// lo que se guarda; la barra lateral, la colección, los nodos y el lector solo
// dibujan y avisan.

export type Link = { id: string; source: string; target: string };

const NOTE_W = 240;
// La nota que guarda las entradas del Diario: su nombre y la marca (propiedad reservada, como «noTasks»).
const DIARY = 'Diario';
const DIARY_KEY = 'diary';
const now = () => new Date().toISOString();

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

// Un sitio dentro de una nota madre: la posición solo sirve al exportar a
// JSON Canvas, para que cada cosa quede cerca de sus hermanas.
const spotIn = (r: Rect) => ({ x: r.x + 40 + Math.random() * Math.max(0, r.w - NOTE_W - 80), y: r.y + 90 + Math.random() * Math.max(0, r.h - 160) });

// Dónde estás (la nota abierta, la vista, el centro de los nodos) se recuerda
// en este navegador y por perfil: al recargar vuelves al mismo sitio.
type Place = { note: string | null; center: string | null; tasks: boolean; diary?: boolean; db?: boolean; dbTable?: string | null; nb?: boolean };
const placeKey = (profileId: string) => `canvian.place.${profileId}`;
function readPlace(profileId: string): Partial<Place> {
  try {
    return JSON.parse(localStorage.getItem(placeKey(profileId)) ?? '{}') as Partial<Place>;
  } catch {
    return {};
  }
}

// Lo que la barra lateral abre y vive fuera del canvas.
export type Shell = {
  onProfiles: () => void;
  onSettings: () => void;
  onCommands: () => void;
  // Algo abierto por encima (paleta de comandos, ajustes…), para que atrás lo cierre.
  overlay?: boolean;
  closeOverlay?: () => void;
};

export function Canvas({ profile, shell }: { profile: Profile; shell: Shell }) {
  const [allRows, setRows] = useState<NoteRow[]>([]);
  // Las archivadas (y lo que cuelga de ellas) no se ven salvo que se pidan.
  const [showArchived, setShowArchived] = useState(false);
  const keymap = useKeymap();
  const rows = useMemo(() => (showArchived ? allRows : visibleRows(allRows)), [allRows, showArchived]);
  const [links, setLinks] = useState<Link[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState<false | 'open' | 'link' | 'card'>(false);
  // Qué hacer con la nota elegida cuando el buscador se abre desde un canvas.
  const pickCard = useRef<((id: string) => void) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [lamp, setLamp] = useState<string | null>(null);
  const [lampOpen, setLampOpen] = useState(false);
  const [mode, setMode] = useState<LensMode>('dim');
  const [lenses, setLenses] = useState<Lens[]>([]);
  const [focusId, setFocusId] = useState<string | null>(null);
  // La otra vista: las tareas (las casillas de todas las notas) en una lista.
  const [tasksOpen, setTasksOpen] = useState(false);
  // Cambia para volver a montar las tareas (y que lean la lista recordada).
  const [tasksKey, setTasksKey] = useState(0);
  // Y el Diario: un feed de entradas, lo nuevo arriba (si está en este perfil).
  const [diaryOpen, setDiaryOpen] = useState(false);
  // Las bases de datos (y la tabla que se miraba).
  const [dbOpen, setDbOpen] = useState(false);
  const [dbTable, setDbTable] = useState<string | null>(null);
  const [dbKey, setDbKey] = useState(0);
  // Los Cuadernos: aprender una materia con Claude de tutor.
  const [nbOpen, setNbOpen] = useState(false);
  const [nbTarget, setNbTarget] = useState<NotebooksTarget>(null);
  const diaryOn = useDiaryOn(profile.id);
  const [fabMenu, setFabMenu] = useState<{ x: number; y: number } | null>(null);
  const [defs, setDefs] = useState<PropertyDef[]>([]);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [bibLayout, setBibLayout, bibGallery] = useBibLayout();
  const [bibFolded, toggleBibFolded] = useBibFolded();
  const bibWidth = useSideWidth('canvian.bibWidth', 240, 180, 440);
  // Menú con clic derecho sobre una nota, y «Mover a…» desde él.
  const [bibMenu, setBibMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // En el móvil, la barra lateral abierta como cajón.
  const [drawer, setDrawer] = useState(false);
  const [movingId, setMovingId] = useState<string | null>(null);
  // Nota abierta en grande sobre la vista de tareas, sin salir de ella.
  const [peek, setPeek] = useState(false);
  // La nota abierta como colección desde la que se abrió otra en ventana: al
  // cerrar la ventana se vuelve a ella.
  const [peekBack, setPeekBack] = useState<string | null>(null);
  // Y esa nota se vuelve a ver como colección.
  const [backAsColl, setBackAsColl] = useState<string | null>(null);
  useEffect(() => {
    if (focusId !== backAsColl) setBackAsColl(null);
  }, [focusId]);
  // Modo zen: con una nota abierta, sin barra lateral ni nada más; solo el texto.
  const [zen, setZen] = useState(false);
  // Nota del centro en la vista de nodos (null: la raíz).
  const [center, setCenter] = useState<string | null>(null);

  const rowsRef = useRef(allRows);
  rowsRef.current = allRows;
  const pending = useRef(new Map<string, NoteContent>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const deleted = useRef(new Set<string>());
  // Promesas de creación: nada que dependa de una nota nueva se envía antes de que exista.
  const created = useRef(new Map<string, Promise<unknown>>());
  const ready = (...ids: string[]) => Promise.all(ids.map((id) => created.current.get(id)));

  // La linterna: qué notas quedan con luz.
  const notes = rows;
  // Las etiquetas de los chips van en el idioma de la interfaz.
  const lang = getLang();
  const lens = useMemo(() => (lamp ? parseLens(lamp, { defs, notes: rows, links }) : null), [lamp, rows, links, defs, lang]);
  const litKey = useMemo(() => (lens?.test ? notes.filter((r) => lens.test!(r)).map((r) => r.id).join(' ') : null), [lens, notes]);
  const lit = useMemo(() => (litKey === null ? null : new Set(litKey.split(' ').filter(Boolean))), [litKey]);

  const report = useCallback((err: unknown) => {
    console.error(err);
    setProblem(t('No se pudo guardar el último cambio. Revisa que el servidor sigue en marcha.'));
  }, []);

  // Avisos breves (archivar, mostrar archivadas).
  const [notice, setNoticeText] = useState<string | null>(null);
  const [noticeKey, setNoticeKey] = useState(0);
  const setNotice = useCallback((text: string) => {
    setNoticeText(text);
    setNoticeKey((k) => k + 1);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNoticeText(null), 2600);
    return () => clearTimeout(t);
  }, [notice, noticeKey]);

  useEffect(() => {
    if (!problem) return;
    const t = setTimeout(() => setProblem(null), 5000);
    return () => clearTimeout(t);
  }, [problem]);

  useEffect(() => {
    if (!loaded) return;
    const place: Place = { note: focusId, center, tasks: tasksOpen, diary: diaryOpen, db: dbOpen, dbTable, nb: nbOpen };
    try {
      localStorage.setItem(placeKey(profile.id), JSON.stringify(place));
    } catch {
      // Sin almacenamiento local, al recargar se empieza desde el principio.
    }
  }, [loaded, profile.id, focusId, center, tasksOpen, diaryOpen, dbOpen, dbTable, nbOpen]);

  const patchRow = useCallback((id: string, patch: Partial<NoteRow>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r))), []);

  // Carga del perfil: notas, enlaces, propiedades y lentes guardadas.
  useEffect(() => {
    let cancelled = false;
    Promise.all([api.canvas(profile.id), api.properties(profile.id), api.lenses(profile.id)]).then(([canvas, properties, saved]) => {
      if (cancelled) return;
      setDefs(properties);
      setLenses(saved);
      setRows(canvas.notes);
      setMailLinks(canvas.mailLinks);
      setLinks(canvas.edges.map((e) => ({ id: e.id, source: e.fromId, target: e.toId })));
      const place = readPlace(profile.id);
      const exists = (id: string | null | undefined) => !!id && canvas.notes.some((r) => r.id === id);
      // Un enlace #nota/<perfil>/<nota>[/<bloque>] (de la extensión) abre esa nota.
      const link = readDeepLink();
      if (link) clearDeepLink();
      const linked = link && link.profileId === profile.id && exists(link.noteId) ? link : null;
      if (place.center === LOOSE || exists(place.center)) setCenter(place.center!);
      if (linked) {
        if (linked.blockId) goToAnchor(linked.noteId, { section: `^${linked.blockId}` });
        setFocusId(linked.noteId);
      } else if (exists(place.note)) setFocusId(place.note!);
      else if (place.tasks) setTasksOpen(true);
      else if (place.diary) setDiaryOpen(true);
      else if (place.db) {
        setDbTable(place.dbTable ?? null);
        setDbOpen(true);
      } else if (place.nb) setNbOpen(true);
      setLoaded(true);
    }, report);
    return () => {
      cancelled = true;
    };
  }, [profile.id, report]);

  // Tiempo real: si otro dispositivo cambia algo, se vuelve a pedir el perfil.
  // Espera a que salgan las escrituras de aquí, y lo que se esté escribiendo
  // (sin guardar aún) o creando se queda como está en esta pantalla.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let again = false;
    const pull = async () => {
      if (running) return void (again = true);
      running = true;
      try {
        await whenIdle();
        const before = writesSoFar();
        const [canvas, properties, saved] = await Promise.all([api.canvas(profile.id), api.properties(profile.id), api.lenses(profile.id)]);
        if (cancelled) return;
        // Si algo se escribió mientras llegaba, puede venir viejo: otra vuelta.
        if (writesSoFar() !== before) {
          again = true;
          return;
        }
        setDefs(properties);
        setLenses(saved);
        setMailLinks(canvas.mailLinks);
        setRows((local) => {
          const mine = new Map(local.map((r) => [r.id, r]));
          const merged = canvas.notes
            .filter((r) => !deleted.current.has(r.id))
            .map((r) => {
              const draft = pending.current.get(r.id);
              return draft ? { ...r, ...draft } : r;
            });
          const there = new Set(merged.map((r) => r.id));
          for (const [id, r] of mine) if (!there.has(id) && created.current.has(id)) merged.push(r);
          return merged;
        });
        setLinks(canvas.edges.map((e) => ({ id: e.id, source: e.fromId, target: e.toId })));
      } catch {
        // Sin conexión: el siguiente aviso (o la reconexión) lo intenta de nuevo.
      } finally {
        running = false;
        if (again && !cancelled) {
          again = false;
          timer = setTimeout(pull, 400);
        }
      }
    };
    const stop = onLive((scope) => {
      if (scope !== 'canvas') return;
      clearTimeout(timer);
      // Varios cambios seguidos (escribir, arrastrar) se recogen de una vez.
      timer = setTimeout(pull, 250);
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stop();
    };
  }, [profile.id]);

  const flush = useCallback(
    (id: string) => {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      const content = pending.current.get(id);
      pending.current.delete(id);
      if (content && !deleted.current.has(id))
        ready(id)
          .then(() => api.patchNote(id, content))
          .catch(report);
    },
    [report],
  );

  // Si cambias de perfil con cambios sin guardar, se guardan al salir.
  useEffect(
    () => () => {
      for (const id of [...pending.current.keys()]) flush(id);
    },
    [flush],
  );

  const saveContent = useCallback(
    (id: string, content: NoteContent) => {
      patchRow(id, { ...content, updatedAt: now() });
      pending.current.set(id, content);
      clearTimeout(timers.current.get(id));
      timers.current.set(
        id,
        setTimeout(() => flush(id), 600),
      );
    },
    [patchRow, flush],
  );

  const removeNotes = useCallback(
    (all: string[]) => {
      const ids = all.filter((id) => !deleted.current.has(id));
      if (!ids.length) return;
      const gone = new Set(ids);
      for (const id of ids) {
        deleted.current.add(id);
        clearTimeout(timers.current.get(id));
        pending.current.delete(id);
        ready(id)
          .then(() => api.deleteNote(id))
          .catch(report);
      }
      setLinks((ls) => ls.filter((l) => !gone.has(l.source) && !gone.has(l.target)));
      // Lo que había dentro de una sección borrada pasa a su sección madre
      // (el servidor hace lo mismo).
      setRows((rs) => {
        const parentOf = new Map(rs.filter((r) => gone.has(r.id)).map((r) => [r.id, r.zoneId]));
        const up = (z: string | null): string | null => (z && gone.has(z) ? up(parentOf.get(z) ?? null) : z);
        return rs.filter((r) => !gone.has(r.id)).map((r) => (r.zoneId && gone.has(r.zoneId) ? { ...r, zoneId: up(r.zoneId) } : r));
      });
    },
    [report],
  );

  const createNote = useCallback(
    (pos: { x: number; y: number }, kind: NoteKind = 'text', extra: Partial<NoteRow> = {}) => {
      const row: NoteRow = {
        id: ulid(),
        profileId: profile.id,
        kind,
        title: null,
        bodyJson: null,
        bodyText: null,
        x: pos.x,
        y: pos.y,
        w: null,
        h: null,
        z: 0,
        zoneId: null,
        status: null,
        priority: null,
        dueAt: null,
        doneAt: null,
        props: '{}',
        updatedAt: now(),
        ...extra,
      };
      setRows((rs) => [...rs, row]);
      // Dentro de una nota que aún se está creando: primero ella.
      const request = ready(...(row.zoneId ? [row.zoneId] : []))
        .then(() => api.createNote(profile.id, { ...row, props: parseProps(row.props) }))
        .catch(report);
      created.current.set(row.id, request);
      void request.then(() => created.current.delete(row.id));
      return row;
    },
    [profile.id, report],
  );

  // Cambia campos de una nota: al momento en pantalla y después en el servidor.
  const updateNote = useCallback(
    (id: string, change: NoteInput) => {
      const { props, ...rest } = change;
      patchRow(id, { ...rest, ...(props ? { props: JSON.stringify(props) } : {}), updatedAt: now() });
      ready(id)
        .then(() => api.patchNote(id, change))
        .catch(report);
    },
    [patchRow, report],
  );

  // Cambiar el tipo de una propiedad: el servidor pasa los valores de todas las
  // notas al tipo nuevo, y aquí se recogen ya convertidos.
  const retypeProperty = useCallback(
    (def: PropertyDef, type: PropertyType) => {
      setDefs((ds) => ds.map((d) => (d.id === def.id ? { ...d, type } : d)));
      api
        .updateProperty(def.id, { type })
        .then(async (saved) => {
          setDefs((ds) => ds.map((d) => (d.id === saved.id ? saved : d)));
          const canvas = await api.canvas(profile.id);
          const fresh = new Map(canvas.notes.map((r) => [r.id, r.props]));
          setRows((rs) => rs.map((r) => (fresh.has(r.id) && fresh.get(r.id) !== r.props ? { ...r, props: fresh.get(r.id)! } : r)));
        })
        .catch((err) => {
          setDefs((ds) => ds.map((d) => (d.id === def.id ? def : d)));
          report(err);
        });
    },
    [profile.id, report],
  );

  const connect = (source: string, target: string) => {
    if (source === target || links.some((l) => (l.source === source && l.target === target) || (l.source === target && l.target === source))) return;
    const id = ulid();
    setLinks((ls) => [...ls, { id, source, target }]);
    ready(source, target)
      .then(() => api.createEdge(profile.id, { id, fromId: source, toId: target }))
      .catch(report);
  };

  const unlink = (a: string, b: string) => {
    const link = links.find((l) => (l.source === a && l.target === b) || (l.source === b && l.target === a));
    if (!link) return;
    setLinks((ls) => ls.filter((l) => l !== link));
    api.deleteEdge(link.id).catch(report);
  };

  // ── Lo que se hace desde la biblioteca y los nodos ──────────────────
  // La nota madre en la que estás (o null en la raíz).
  const currentZone = (): NoteRow | null => (center && center !== LOOSE ? (rowsRef.current.find((r) => r.id === center) ?? null) : null);

  // Hueco para algo nuevo dentro de una nota madre: junto a ella o, en la
  // raíz, a un lado de todo lo demás.
  const spotFor = (zoneId: string | null) => {
    const zone = zoneId ? rowsRef.current.find((r) => r.id === zoneId) : null;
    if (zone) return spotIn(rectOf(zone));
    const r = bounds(rows.map(rectOf));
    return { x: r.x + r.w + 120 + Math.random() * 200, y: r.y + Math.random() * Math.max(0, r.h - 100) };
  };

  const openNote = (id: string) => setFocusId(id);

  // La propiedad de etiquetas del perfil; si aún no hay ninguna, se crea «Etiquetas».
  const defsRef = useRef(defs);
  defsRef.current = defs;
  const tagsDef = (): PropertyDef => {
    const found = defsRef.current.find((d) => d.type === 'tags');
    if (found) return found;
    const def: PropertyDef = { id: ulid(), profileId: profile.id, name: 'Etiquetas', type: 'tags', options: [], position: defsRef.current.length };
    defsRef.current = [...defsRef.current, def];
    setDefs(defsRef.current);
    api.createProperty(profile.id, { id: def.id, name: def.name, type: 'tags' }).catch(report);
    return def;
  };
  // Props de una nota con estas etiquetas añadidas (y recordadas como sugerencias).
  const withTags = (props: string | null | undefined, tags: string[]) => {
    const def = tagsDef();
    const known = mergeTags(def.options, tags);
    if (known.length !== def.options.length) {
      defsRef.current = defsRef.current.map((d) => (d.id === def.id ? { ...d, options: known } : d));
      setDefs(defsRef.current);
      api.updateProperty(def.id, { options: known }).catch(report);
    }
    const all = parseProps(props);
    const had = Array.isArray(all[def.id]) ? (all[def.id] as string[]) : [];
    return { ...all, [def.id]: mergeTags(had, tags) };
  };

  const newNote = (zoneId: string | null, raw?: string) => {
    const { text, tags } = splitTags(raw ?? '');
    const row = createNote(spotFor(zoneId), 'text', { zoneId, ...(tags.length ? { props: JSON.stringify(withTags(null, tags)) } : {}) });
    if (text) {
      const bodyJson = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
      saveContent(row.id, { bodyJson, bodyText: text, title: text.slice(0, 120) });
    }
    openNote(row.id);
  };

  // Una nota hecha con una plantilla (reunión, proyecto…), arriba del todo.
  const newFromTemplate = (id: string) => {
    const tpl = TEMPLATES.find((x) => x.id === id);
    if (!tpl) return newNote(null);
    const row = createNote(spotFor(null), 'text', { zoneId: null, ...fromTemplate(tpl) });
    openNote(row.id);
  };

  // Una plantilla propia: una copia de esa nota (texto o canvas), arriba del todo.
  const newFromNote = (id: string) => {
    const src = rowsRef.current.find((r) => r.id === id);
    if (!src) return newNote(null);
    const now = { ...src, ...pending.current.get(id) };
    const row = createNote(spotFor(null), src.kind === 'canvas' ? 'canvas' : 'text', { zoneId: null, title: now.title, bodyJson: now.bodyJson, bodyText: now.bodyText });
    openNote(row.id);
  };

  // ── Tareas: las casillas de las notas ───────────────────────────────
  // La nota tal y como está ahora, con lo escrito que aún no ha salido al servidor.
  const rowNow = (id: string): NoteRow | undefined => {
    const row = rowsRef.current.find((r) => r.id === id);
    const draft = pending.current.get(id);
    return row && draft ? { ...row, ...draft } : row;
  };
  const saveDoc = (id: string, doc: Parameters<typeof contentOf>[0]) => saveContent(id, contentOf(doc));
  const changeTaskIn = (task: Task, change: TaskChange) => {
    const row = rowNow(task.noteId);
    const doc = row && changeTask(row, task, change);
    if (doc) saveDoc(row.id, doc);
  };
  const deleteTask = (task: Task) => {
    const row = rowNow(task.noteId);
    const doc = row && removeTask(row, task);
    if (doc) saveDoc(row.id, doc);
  };
  // Las notas sueltas de una tarea (los puntos sin casilla que cuelgan de ella).
  const noteOfTask = (task: Task, i: number | null, source: string) => {
    const row = rowNow(task.noteId);
    const doc = row && (i === null ? addTaskNote(row, task, source) : changeTaskNote(row, task, i, source));
    if (doc) saveDoc(row.id, doc);
  };
  // Lo que se apunta sin decir en qué nota va a «Tareas», arriba del todo (se crea si no está).
  const inbox = () => rowsRef.current.find((r) => !r.zoneId && r.kind !== 'canvas' && !r.archivedAt && r.title?.trim().toLocaleLowerCase('es') === INBOX.toLocaleLowerCase('es'));
  const addTask = (source: string, noteId: string | null, extra: TaskWhen = {}, under?: Task) => {
    if (!source.trim()) return;
    const item = newTaskItem(source, extra);
    const row = noteId ? rowNow(noteId) : inbox() && rowNow(inbox()!.id);
    if (row) return saveDoc(row.id, addTaskItem(row, item, under));
    const made = createNote(spotFor(null), 'text', { zoneId: null });
    const title = { type: 'paragraph', content: [{ type: 'text', marks: [{ type: 'bold' }], text: INBOX }] };
    saveDoc(made.id, { type: 'doc', content: [title, { type: 'taskList', content: [item] }] });
  };
  // Llevar una tarea (con sus subtareas) al final de otra nota.
  const moveTask = (task: Task, noteId: string) => {
    if (noteId === task.noteId) return;
    const from = rowNow(task.noteId);
    const to = rowNow(noteId);
    const taken = from && to && takeTask(from, task);
    if (!taken) return;
    saveDoc(from.id, taken.doc);
    saveDoc(to!.id, addTaskItem(to!, taken.item));
  };
  // Abre la nota de la tarea encima de la vista y la señala en el texto.
  const openTask = (task: Task) => {
    setPeek(true);
    openNote(task.noteId);
    setTimeout(() => {
      const li = document.querySelectorAll<HTMLElement>('.sheet-editor li[data-type="taskItem"]')[task.n];
      if (!li) return;
      li.scrollIntoView({ block: 'center' });
      li.classList.remove('is-flash');
      void li.offsetWidth;
      li.classList.add('is-flash');
    }, 280);
  };

  // La nota de hoy, titulada AAAA-MM-DD como las de Obsidian: se abre, o se crea arriba del todo.
  const openDaily = () => {
    const d = new Date();
    const title = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const found = rowsRef.current.find((r) => r.kind !== 'canvas' && !r.archivedAt && r.title?.trim() === title);
    if (found) openNote(found.id);
    else newNote(null, title);
  };

  // ── Diario ──────────────────────────────────────────────────────────
  // La nota «Diario» del perfil: la marcada como tal o, si no, la de ese nombre arriba del todo.
  const diaryNote = (): NoteRow | undefined => {
    const top = rowsRef.current.filter((r) => !r.zoneId && r.kind !== 'canvas' && !r.archivedAt);
    return top.find((r) => parseProps(r.props)[DIARY_KEY] === true) ?? top.find((r) => r.title?.trim().toLocaleLowerCase('es') === DIARY.toLocaleLowerCase('es'));
  };
  const diaryId = useMemo(() => diaryNote()?.id ?? null, [allRows]);
  // Cada entrada es una nota dentro de «Diario» (se crea con la primera), con la hora por título.
  const postDiary = (body: JSONContent, text: string) => {
    let diary = diaryNote();
    if (!diary) {
      const doc = joinTitle(titleBlock(DIARY, null), { type: 'doc', content: [] });
      diary = createNote(spotFor(null), 'text', { zoneId: null, title: DIARY, bodyJson: JSON.stringify(doc), bodyText: DIARY, props: JSON.stringify({ [DIARY_KEY]: true }) });
    }
    const title = entryTitle(new Date());
    const doc = joinTitle(titleBlock(title, null), body);
    const entry = createNote(spotFor(diary.id), 'text', { zoneId: diary.id, title, bodyJson: JSON.stringify(doc), bodyText: `${title}\n${text}`.trim() });
    // Las notas enlazadas con [[ ]] quedan unidas a la entrada, como en el resto de notas.
    const linked = new Set<string>();
    const walk = (n: JSONContent) => {
      if (n.type === 'wikilink' && typeof n.attrs?.id === 'string') linked.add(n.attrs.id);
      n.content?.forEach(walk);
    };
    walk(body);
    for (const id of linked) connect(entry.id, id);
  };
  const openDiary = () => {
    if (focused) closeFocused();
    setTasksOpen(false);
    setDbOpen(false);
    setNbOpen(false);
    setDiaryOpen(true);
  };
  const openNotebooks = (target: NotebooksTarget) => {
    if (focused) closeFocused();
    setTasksOpen(false);
    setDiaryOpen(false);
    setDbOpen(false);
    setNbTarget(target);
    setNbOpen(true);
  };
  // Si se quita del perfil en Configuración, se cierra.
  useEffect(() => {
    if (!diaryOn) setDiaryOpen(false);
  }, [diaryOn]);

  const newCanvas = (zoneId: string | null) => {
    const row = createNote(spotFor(zoneId), 'canvas', { zoneId, bodyJson: JSON.stringify(emptyBoard()) });
    openNote(row.id);
  };

  // Desde el buscador, «Padre>Hijo>Nota»: crea las madres que falten y la nota dentro.
  const newAtPath = (zoneId: string | null, sections: string[], title: string, tags: string[] = []) => {
    let parent = zoneId;
    for (const name of sections) parent = titled(parent, name).id;
    if (title) newNote(parent, [title, ...tags.map((t) => `#${t}`)].join(' '));
  };

  // Nota con solo un título, en negrita como primera línea (las madres que se crean por el camino).
  const titled = (zoneId: string | null, title: string) => {
    const row = createNote(spotFor(zoneId), 'text', { zoneId });
    const bodyJson = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', marks: [{ type: 'bold' }], text: title }] }] });
    saveContent(row.id, { bodyJson, bodyText: title, title: title.slice(0, 120) });
    return row;
  };

  // El título de una nota es su primera línea: renombrar cambia esa línea.
  const rename = (id: string, title: string) => {
    const row = rowsRef.current.find((r) => r.id === id);
    const t = title.trim();
    if (!row) return;
    if (row.kind === 'canvas') return updateNote(id, { title: t || null });
    const doc = parseBody(row.bodyJson) ?? { type: 'doc', content: [] };
    const content = [...(doc.content ?? [])];
    const first = content[0];
    const marks = first?.content?.[0]?.marks;
    const line = t ? [{ type: 'text', text: t, ...(marks ? { marks } : {}) }] : [];
    if (first && (first.type === 'paragraph' || first.type === 'heading')) content[0] = { ...first, content: line };
    else content.unshift({ type: 'paragraph', content: line });
    const rest = (row.bodyText ?? '').split('\n').slice(row.title ? 1 : 0);
    saveContent(id, { bodyJson: JSON.stringify({ ...doc, content }), bodyText: [t, ...rest].join('\n').trim(), title: t ? t.slice(0, 120) : null });
  };

  // Mover a otra sección: cambia su madre y su sitio dentro de ella.
  const moveTo = (id: string, zoneId: string | null) => {
    const row = rowsRef.current.find((r) => r.id === id);
    if (!row || row.zoneId === zoneId || id === zoneId) return;
    // Una sección no puede ir dentro de sí misma ni de sus subsecciones.
    for (let z = zoneId; z; z = rowsRef.current.find((r) => r.id === z)?.zoneId ?? null) if (z === id) return;
    updateNote(id, { zoneId, ...spotFor(zoneId) });
  };

  // Modo nodo: cierra la nota y la pone en el centro de la vista de nodos.
  const toNodes = (id: string) => {
    flush(id);
    setFocusId(null);
    setTasksOpen(false);
    setDiaryOpen(false);
    setDbOpen(false);
    setNbOpen(false);
    setCenter(id);
    setBibLayout('nodos');
  };

  // Ctrl G: una nota abierta va a los nodos; sin nota abierta, se abre la del centro.
  const toggleNodes = () => {
    if (focusId) return toNodes(focusId);
    if (center && center !== LOOSE) openNote(center);
  };

  // Lo que se pide desde la biblioteca o los nodos sobre una nota (o, para crear, dentro de `zoneId`).
  const act = (action: MapAction, noteId: string | null, zoneId: string | null) => {
    const row = noteId ? rowsRef.current.find((r) => r.id === noteId) : undefined;
    if (action === 'create') newNote(zoneId);
    else if (action === 'createCanvas') newCanvas(zoneId);
    // Nota nueva dentro de la señalada (o de donde estás).
    else if (action === 'section') newNote(row ? row.id : zoneId);
    else if (!row) return;
    else if (action === 'props') setInspectId(row.id);
    else if (action === 'delete') removeNotes([row.id]);
    else if (action === 'rename') setRenaming({ id: row.id, title: row.title ?? '' });
    else if (action === 'archive') toggleArchive(row);
    else if (action === 'move') setMovingId(row.id);
  };

  // Archivar oculta la nota con todo lo que cuelga de ella; desarchivar la devuelve.
  const toggleArchive = (row: NoteRow) => {
    const archiving = !row.archivedAt;
    if (archiving && focusId === row.id) {
      flush(row.id);
      setFocusId(null);
    }
    if (archiving && center === row.id) setCenter(row.zoneId);
    updateNote(row.id, { archivedAt: archiving ? now() : null });
    setNotice(archiving ? t('Archivada · {how} las muestra', { how: keymap.showArchived ? keyParts(keymap.showArchived).join(' ') : t('«Archivadas» en la barra') }) : t('Desarchivada'));
  };

  // La paleta y la ayuda enseñan primero lo que sirve en esta vista.
  useEffect(() => setView(focusId ? 'note' : tasksOpen ? 'tasks' : 'list'), [focusId, tasksOpen, diaryOpen]);

  // ── Teclado de la vista (el mapa tiene el suyo) ─────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keysBlocked()) return;
      // Las combinaciones con Ctrl/⌘ o Alt valen también escribiendo.
      const action = actionFor(e, ['exportCanvas', 'search', 'switcher', 'quickNote', 'daily', 'diary', 'tasks', 'lantern', 'nodes', 'archive', 'showArchived', 'sidebar', 'zen', 'wideNote', 'newNote', 'newCanvas', 'newSection', 'calendar']);
      const chord = e.metaKey || e.ctrlKey || e.altKey;
      // Con una nota abierta los atiende ella; aquí solo llegan sin nota.
      if ((action === 'zen' || action === 'wideNote') && (chord || !isTyping(e.target))) {
        e.preventDefault();
        setNotice(action === 'zen' ? t('Abre una nota para escribir en modo zen') : t('Abre una nota para verla en modo ancho'));
        return;
      }
      if (action === 'sidebar' && (chord || !isTyping(e.target))) {
        e.preventDefault();
        toggleBibFolded();
        return;
      }
      if (action === 'exportCanvas' && (chord || !isTyping(e.target))) {
        e.preventDefault();
        exportCanvas();
        return;
      }
      if (action === 'showArchived' && (chord || !isTyping(e.target))) {
        e.preventDefault();
        setShowArchived((v) => !v);
        setNotice(showArchived ? t('Archivadas ocultas') : t('Mostrando las archivadas'));
        return;
      }
      if (action === 'archive' && (chord || !isTyping(e.target))) {
        // La nota abierta o la del centro.
        const id = focusId ?? (center && center !== LOOSE ? center : null);
        const row = id ? rowsRef.current.find((r) => r.id === id) : undefined;
        if (!row) return;
        e.preventDefault();
        toggleArchive(row);
        return;
      }
      if (action === 'nodes' && (chord || !isTyping(e.target))) {
        e.preventDefault();
        toggleNodes();
        return;
      }
      // Desde cualquier sitio: la vista de tareas, en el calendario. Con las
      // tareas ya delante y sin nota encima, cambia de lista ella misma.
      if (action === 'diary' && (chord || !isTyping(e.target))) {
        e.preventDefault();
        if (!diaryOn) setNotice(t('Activa el Diario para este perfil en Configuración › General'));
        else if (diaryOpen && !focused) setDiaryOpen(false);
        else openDiary();
        return;
      }
      if (action === 'calendar' && (chord || !isTyping(e.target)) && !(tasksOpen && !focused)) {
        e.preventDefault();
        if (focused) closeFocused();
            setDiaryOpen(false);
            setDbOpen(false);
            setNbOpen(false);
        rememberTasksView('cal');
        setTasksKey((k) => k + 1);
        setTasksOpen(true);
        return;
      }
      if (action === 'search' || action === 'switcher') {
        if (!chord && isTyping(e.target)) return;
        e.preventDefault();
        setPaletteOpen((o) => (o ? false : 'open'));
        return;
      }
      // Nota rápida: junto a la abierta, o donde estés. En Tareas apunta una
      // tarea (lo atiende la vista de tareas).
      if (action === 'quickNote' && (chord || !isTyping(e.target)) && !(tasksOpen && !focused)) {
        e.preventDefault();
        // En el Diario, a escribir una entrada.
        if (diaryOpen && !focused) return void document.querySelector<HTMLElement>('.diary-input')?.focus();
        newNote(focused ? focused.zoneId : (currentZone()?.id ?? null));
        return;
      }
      if (action === 'daily' && (chord || !isTyping(e.target))) {
        e.preventDefault();
        openDaily();
        return;
      }
      // Con una nota o un canvas abierto, crear desde la paleta (o con una
      // combinación): al lado del abierto, o dentro con «Nota dentro». Las
      // teclas sueltas no, que en el texto o el tablero son para escribir.
      if (focused && (action === 'newNote' || action === 'newCanvas' || action === 'newSection') && ('canvianAction' in e || chord)) {
        e.preventDefault();
        if (action === 'newSection') newNote(focused.id);
        else if (action === 'newCanvas') newCanvas(focused.zoneId);
        else newNote(focused.zoneId);
        return;
      }
      if (e.key === 'Escape' && inspectId) {
        setInspectId(null);
        return;
      }
      if (isTyping(e.target) || paletteOpen || focusId || tasksOpen || diaryOpen || dbOpen || nbOpen) return;
      if (action === 'tasks') {
        e.preventDefault();
        setTasksOpen(true);
        return;
      }
      if (e.key === 'Tab' && lamp !== null) {
        e.preventDefault();
        setMode(nextMode(mode));
      } else if (e.key === 'Escape' && lamp !== null) clearLamp();
      else if (action === 'lantern') {
        e.preventDefault();
        setLamp((q) => q ?? '');
        setLampOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ── Lentes ─────────────────────────────────────────────────────────
  const applyLens = (l: Lens) => {
    setLamp(l.query);
    // Las lentes antiguas en columnas se ven atenuadas.
    setMode(l.mode === 'hide' ? 'hide' : 'dim');
    setLampOpen(false);
  };

  const saveLens = async () => {
    if (!lamp?.trim()) return null;
    const lensRow = { id: ulid(), name: lamp.trim(), query: lamp.trim(), mode };
    try {
      const made = await api.createLens(profile.id, lensRow);
      setLenses((ls) => [...ls.map((l) => (l.slot === made.slot ? { ...l, slot: null } : l)), made].sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99)));
      return made;
    } catch (err) {
      report(err);
      return null;
    }
  };

  const clearLamp = () => {
    setLamp(null);
    setLampOpen(false);
    setMode('dim');
  };

  // ── Importar Markdown (arrastrando archivos) y exportar a JSON Canvas ──
  const importMarkdown = async (files: File[]) => {
    const docs = await Promise.all(files.map(async (f) => ({ name: f.name.replace(/\.(md|markdown|txt)$/i, ''), ...markdownToDoc(await f.text()) })));
    // Lo importado entra en la sección en la que estás.
    const zoneId = currentZone()?.id ?? null;
    // El nombre del archivo es el título: va como primera línea, salvo que el
    // documento ya empiece con ese mismo encabezado.
    const withTitle = (d: (typeof docs)[number]) => {
      const first = d.doc.content?.[0];
      const same = first?.type === 'heading' && docText({ type: 'doc', content: [first] }).trim().toLowerCase() === d.name.trim().toLowerCase();
      if (same || !d.name.trim()) return d.doc;
      return { ...d.doc, content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: d.name.trim() }] }, ...(d.doc.content ?? [])] };
    };
    const made = docs.map((d) => {
      const doc = withTitle(d);
      return createNote(spotFor(zoneId), 'text', { zoneId, title: d.name.trim() || d.heading, bodyJson: JSON.stringify(doc), bodyText: docText(doc) });
    });
    // [[Enlaces]] entre notas: por nombre de archivo o por título, sin importar mayúsculas.
    const byName = new Map<string, string>();
    for (const r of rowsRef.current) if (r.title) byName.set(r.title.toLowerCase(), r.id);
    made.forEach((r, i) => {
      byName.set(docs[i].name.toLowerCase(), r.id);
      if (r.title) byName.set(r.title.toLowerCase(), r.id);
    });
    const seen = new Set<string>();
    made.forEach((r, i) => {
      for (const target of docs[i].links) {
        const to = byName.get(target.toLowerCase());
        const pair = [r.id, to].sort().join();
        if (to && to !== r.id && !seen.has(pair)) {
          seen.add(pair);
          connect(r.id, to);
        }
      }
    });
  };

  // Imágenes, vídeo, audio o cualquier otro archivo soltados en el mapa: una
  // nota nueva que los lleva.
  const importMedia = async (files: File[]) => {
    const content = await uploadMedia(files);
    const zoneId = currentZone()?.id ?? null;
    const bodyJson = JSON.stringify({ type: 'doc', content: [...content, { type: 'paragraph' }] });
    const row = createNote(spotFor(zoneId), 'text', { zoneId, bodyJson });
    openNote(row.id);
  };

  const onDrop = (e: React.DragEvent) => {
    setDropping(false);
    // Con una nota abierta, lo que se suelta es para su editor.
    if (focusId) return;
    const isMd = (f: File) => /\.(md|markdown|txt)$/i.test(f.name);
    const md = [...e.dataTransfer.files].filter(isMd);
    const media = [...e.dataTransfer.files].filter((f) => !isMd(f));
    if (!md.length && !media.length) return;
    e.preventDefault();
    if (md.length) void importMarkdown(md);
    if (media.length) importMedia(media).catch(report);
  };

  const exportCanvas = () => {
    const out = {
      nodes: rowsRef.current.map((r) => {
        const { x, y, w, h } = rectOf(r);
        const base = { id: r.id, x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
        const md = (r.kind === 'canvas' ? '' : docToMarkdown(parseBody(r.bodyJson))) || (r.bodyText ?? '');
        return { ...base, type: 'text', text: md };
      }),
      edges: links.map((l) => ({ id: l.id, fromNode: l.source, toNode: l.target })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${profile.name}.canvas`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const focused = focusId ? (allRows.find((r) => r.id === focusId) ?? null) : null;
  const zenOn = zen && !peek && !!focused;
  // Al cerrar la nota se sale del modo zen.
  useEffect(() => {
    if (!focusId) setZen(false);
  }, [focusId]);
  // Si se pidió en Configuración, el modo zen pone también la pantalla
  // completa; y salir de ella (Esc del navegador) sale del modo zen.
  const zenFull = useRef(false);
  useEffect(() => {
    if (zenOn && zenPrefs().fullscreen && !document.fullscreenElement && document.fullscreenEnabled) {
      zenFull.current = true;
      document.documentElement.requestFullscreen().catch(() => (zenFull.current = false));
    } else if (!zenOn && zenFull.current) {
      zenFull.current = false;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    }
  }, [zenOn]);
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement && zenFull.current) {
        zenFull.current = false;
        setZen(false);
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const focusNeighbors = useMemo(() => {
    if (!focusId) return [];
    const ids = new Set(links.flatMap((l) => (l.source === focusId ? [l.target] : l.target === focusId ? [l.source] : [])));
    return rows.filter((r) => ids.has(r.id));
  }, [focusId, links, rows]);
  // Todas las notas con su ruta («Casa › Cocina»), como madres posibles al mover.
  const sectionOptions = useMemo(() => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const parent = parentMap(rows);
    const pathOf = (r: NoteRow) => {
      const names: string[] = [];
      for (let z: NoteRow | undefined = r; z; z = byId.get(parent.get(z.id) ?? '')) names.unshift(z.title || t('Nota sin título'));
      return names.join(' › ');
    };
    const all = rows.map((z) => ({ id: z.id as string | null, path: pathOf(z) }));
    all.sort((a, b) => a.path.localeCompare(b.path, 'es'));
    return [{ id: null, path: t('Arriba del todo') }, ...all];
  }, [rows, lang]);
  const inspected = inspectId ? (allRows.find((r) => r.id === inspectId) ?? null) : null;

  // Abrir desde la barra lateral: la nota, con su colección detrás.
  const bibOpen = (id: string) => {
    setTasksOpen(false);
    setDiaryOpen(false);
    setDbOpen(false);
    setNbOpen(false);
    if (focused) flush(focused.id);
    setCenter(family.parent.get(id) ?? null);
    openNote(id);
  };

  // Una nota con todo lo que cuelga de ella (no puede moverse ahí dentro).
  const descendants = (id: string) => {
    const out = new Set([id]);
    for (const x of out) for (const k of family.kids.get(x) ?? []) out.add(k.id);
    return out;
  };

  const bibPick = (a: MenuAction, id: string) => {
    if (a === 'open') bibOpen(id);
    else if (a === 'library') {
      goLibrary(id);
      if (bibLayout === 'nodos') setBibLayout('lista');
    } else if (a === 'nodes') toNodes(id);
    else if (a === 'child') act('section', id, null);
    else if (a === 'childCanvas') act('createCanvas', null, id);
    else if (a === 'move') setMovingId(id);
    else if (a !== 'fav' && a !== 'tpl') act(a, id, null);
  };

  // En grande, en el centro, con un botón para ir a la nota de verdad.
  const wrapPeek = (sheet: ReactNode) =>
    peek && focused ? (
      <div className="note-popup-layer">
        <div className="note-popup-back" onClick={closeFocused} />
        <div className="note-popup" role="dialog" aria-label={focused.title || t('Nota')}>
          <div className="note-popup-bar">
            <button
              className="note-popup-btn"
              onClick={() => {
                flush(focused.id);
                setPeek(false);
                setPeekBack(null);
                setTasksOpen(false);
                setDiaryOpen(false);
                setDbOpen(false);
                setNbOpen(false);
              }}
              title={t('Ir a la nota')}
              aria-label={t('Ir a la nota')}
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
              </svg>
              {t('Ir a la nota')}
            </button>
            <button className="note-popup-btn" onClick={closeFocused} title={t('Cerrar (Esc)')} aria-label={t('Cerrar')}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          {sheet}
        </div>
      </div>
    ) : (
      sheet
    );

  // Una nota con fecha o propiedades (la de una barra de la línea de tiempo) no está vacía.
  const hasData = (r: NoteRow) => !!r.dueAt || Object.keys(parseProps(r.props)).length > 0;
  const closeFocused = () => {
    setPeek(false);
    const back = peek ? peekBack : null;
    setPeekBack(null);
    if (!focused) return;
    const id = focused.id;
    flush(id);
    setFocusId(back);
    setBackAsColl(back);
    // Una nota nueva que se queda vacía no se guarda.
    if ((focused.kind === 'canvas' ? !focused.title?.trim() && !parseBoard(focused.bodyJson).nodes.length && !parseBoard(focused.bodyJson).drawn : !focused.bodyText?.trim() && !hasMedia(focused.bodyJson)) && !links.some((l) => l.source === id || l.target === id) && !hasData(focused) && !family.count(id)) removeNotes([id]);
  };

  // ── Barra lateral, ruta y la colección ──────────────────────────────
  const family = useFamily(rows);
  const bibView: BibView = focused && !peek ? 'note' : tasksOpen ? 'tasks' : diaryOpen ? 'diary' : dbOpen ? 'db' : nbOpen ? 'nb' : 'library';
  const goLibrary = (id: string | null) => {
    if (focused) closeFocused();
    setTasksOpen(false);
    setDiaryOpen(false);
    setDbOpen(false);
    setNbOpen(false);
    setCenter(id);
  };
  const bibCrumbs: { id: string | null; title: string }[] =
    bibView === 'tasks'
      ? [{ id: null, title: t('Tareas') }]
      : bibView === 'diary'
        ? [{ id: null, title: t('Diario') }]
        : bibView === 'db'
          ? [{ id: null, title: t('Bases de datos') }]
          : bibView === 'nb'
            ? [{ id: null, title: t('Cuadernos') }]
            : [
            { id: null, title: t('Todas las notas') },
            ...(center === LOOSE && !focused ? [{ id: LOOSE as string | null, title: t('Sueltas') }] : []),
            ...family.pathTo(focused ? focused.id : center === LOOSE ? null : center).map((r) => ({ id: r.id as string | null, title: bibTitle(r) })),
          ];
  const bibUp =
    bibView === 'note'
      ? () => {
          const up = family.parent.get(focused!.id) ?? null;
          closeFocused();
          setCenter(up);
        }
      : bibView === 'tasks'
        ? () => setTasksOpen(false)
        : bibView === 'diary'
          ? () => setDiaryOpen(false)
          : bibView === 'db'
            ? () => setDbOpen(false)
            : bibView === 'nb'
              ? () => setNbOpen(false)
              : center !== null
            ? () => setCenter(center === LOOSE ? null : (family.parent.get(center) ?? null))
            : null;
  // Gestos del móvil: deslizar de lado abre y cierra el cajón, hacia abajo
  // desde la barra abre la paleta de comandos; atrás deshace un paso.
  useDrawerSwipe(drawer, setDrawer, loaded && !zenOn);
  usePullDown(shell.onCommands, loaded && !zenOn && !drawer && !shell.overlay);
  const closeOver = () => {
    if (shell.overlay) shell.closeOverlay?.();
    else if (drawer) setDrawer(false);
    else if (paletteOpen) setPaletteOpen(false);
    else if (fabMenu) setFabMenu(null);
    else if (bibMenu) setBibMenu(null);
    else if (inspectId) setInspectId(null);
    else if (movingId) setMovingId(null);
    else if (renaming) setRenaming(null);
    else if (lamp !== null) clearLamp();
    else return false;
    return true;
  };
  useBackStep(!!shell.overlay || drawer || !!paletteOpen || !!fabMenu || !!bibMenu || !!inspectId || !!movingId || !!renaming || lamp !== null || !!bibUp, () => {
    if (closeOver()) return true;
    if (peek && focused) closeFocused();
    else if (!bibUp) return false;
    else bibUp();
    return true;
  });
  // Los bloques ```db``` de las notas consultan este perfil; sus filas llevan a
  // la tabla y sus notas, a la nota.
  const dbHooks = useRef({ rows, openNote: (_id: string) => {}, openTable: (_id: string) => {} });
  dbHooks.current = {
    rows,
    openNote: (id) => {
      setPeek(true);
      openNote(id);
    },
    openTable: (id) => {
      if (focused) closeFocused();
      setTasksOpen(false);
      setDiaryOpen(false);
      setDbTable(id);
      setDbKey((k) => k + 1);
      setNbOpen(false);
      setDbOpen(true);
    },
  };
  useMemo(
    () =>
      setDbSource({
        run: (q) => api.dbQuery(profile.id, q),
        live: true,
        noteTitle: (id) => {
          const r = dbHooks.current.rows.find((x) => x.id === id);
          return r ? bibTitle(r) : null;
        },
        onOpenNote: (id) => dbHooks.current.openNote(id),
        onOpenTable: (id) => dbHooks.current.openTable(id),
      }),
    [profile.id],
  );
  const dbNotes = useMemo(() => (dbOpen ? rows.filter((r) => !r.archivedAt).map((r) => ({ id: r.id, title: bibTitle(r) })) : []), [dbOpen, rows]);
  const openTasksCount = useMemo(() => listedTasks(rows).filter((t) => t.status !== 'done').length, [rows]);

  return (
    <div
      className={`canvas is-bib${bibFolded ? ' is-bib-folded' : ''}${zenOn ? ' is-zen' : ''}`}
      style={{ '--bib-side-w': `${bibWidth.width}px` } as CSSProperties}
      onDragOver={(e) => {
        if (focusId || ![...e.dataTransfer.types].includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDropping(false)}
      onDrop={onDrop}
    >
      {dropping && (
        <div className="drop-hint" aria-hidden="true">
          <p className="display">
            {t('Suelta tus')} <em>{t('notas')}</em>
          </p>
          <span className="meta">{t('Archivos .md, o cualquier otro (imágenes, PDF, documentos…) en una nota nueva · entran en la nota en la que estás')}</span>
        </div>
      )}
      {loaded && (
        <>
          <BibSidebar
            profileName={profile.name}
            family={family}
            view={bibView}
            here={bibView === 'tasks' || bibView === 'diary' || bibView === 'db' || bibView === 'nb' ? undefined : focused ? focused.id : center}
            tasks={openTasksCount}
            diary={diaryOn}
            onDiary={openDiary}
            onDb={() => {
              if (focused) closeFocused();
              setTasksOpen(false);
              setDiaryOpen(false);
              setNbOpen(false);
              setDbOpen(true);
            }}
            onNotebooks={() => openNotebooks(null)}
            showArchived={showArchived}
            folded={bibFolded}
            width={bibWidth}
            drawer={drawer}
            onDrawer={setDrawer}
            onFold={toggleBibFolded}
            onProfiles={shell.onProfiles}
            onCommands={shell.onCommands}
            onSearch={() => setPaletteOpen('open')}
            onLantern={() => {
              if (focused) closeFocused();
              setTasksOpen(false);
              setDiaryOpen(false);
              setDbOpen(false);
              setNbOpen(false);
                        setLamp((q) => q ?? '');
              setLampOpen(true);
            }}
            onSettings={shell.onSettings}
            onLibrary={goLibrary}
            onOpen={bibOpen}
            onMove={moveTo}
            onMenu={(id, x, y) => setBibMenu({ id, x, y })}
            onTasks={() => {
              if (focused) closeFocused();
                        setDiaryOpen(false);
                        setDbOpen(false);
                        setNbOpen(false);
              setTasksOpen(true);
            }}
            onArchived={() => setShowArchived((v) => !v)}
            onNewNote={(kind) => {
              if (kind === 'daily') return openDaily();
              if (focused) closeFocused();
              setTasksOpen(false);
                        setDiaryOpen(false);
                        setDbOpen(false);
                        setNbOpen(false);
              setCenter(null);
              if (kind === 'canvas') newCanvas(null);
              else if (kind.startsWith('tpl:')) newFromTemplate(kind.slice(4));
              else if (kind.startsWith('mine:')) newFromNote(kind.slice(5));
              else newNote(null);
            }}
          />
          <BibBar
            crumbs={bibCrumbs}
            view={bibView}
            layout={bibLayout}
            onCrumb={(id) => {
              if (bibView === 'tasks' || bibView === 'diary' || bibView === 'db' || bibView === 'nb') return;
              if (bibView === 'note' && id) bibOpen(id);
              else goLibrary(id);
            }}
            onUp={bibUp}
            onSearch={() => setPaletteOpen('open')}
            onLayout={setBibLayout}
            folded={bibFolded}
            onFold={toggleBibFolded}
            onDrawer={() => setDrawer(true)}
            rename={
              bibView === 'note' && focused
                ? {
                    id: focused.id,
                    value: focused.title ?? '',
                    placeholder: focused.kind === 'canvas' ? t('Canvas sin título') : t('Sin título'),
                    onRename: (title) => updateNote(focused.id, focused.kind === 'canvas' ? { title: title || null } : retitle(focused, title)),
                  }
                : null
            }
          />
          {/* Sin teclado no hay N: un botón para la nota nueva (solo en el móvil). */}
          {bibView === 'library' && (
            <button
              className="bib-fab"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                // Encima del botón; el menú se recoloca solo para no salirse.
                setFabMenu({ x: r.right, y: r.top - 84 });
              }}
              aria-label={t('Crear')}
              title={t('Crear')}
              aria-haspopup="menu"
            >
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          )}
          {fabMenu && (
            <NewMenu
              x={fabMenu.x}
              y={fabMenu.y}
              onClose={() => setFabMenu(null)}
              onPick={(kind) => act(kind === 'canvas' ? 'createCanvas' : 'create', null, center && center !== LOOSE ? center : null)}
            />
          )}
        </>
      )}
      {/* Con una pantalla entera encima (tareas, Diario, bases de datos o una nota),
          la biblioteca o el grafo de debajo se esconden: si no, al pasar de una
          pantalla a otra se verían un instante mientras la nueva aparece. */}
      <div className={`home-layer${tasksOpen || diaryOpen || dbOpen || nbOpen || bibView === 'note' ? ' is-covered' : ''}`}>
      {loaded && bibLayout !== 'nodos' && (
        <Library
          rows={rows}
          family={family}
          links={links}
          center={center}
          profileId={profile.id}
          defs={defs}
          gallery={bibGallery}
          paused={!!focusId || !!paletteOpen || !!renaming || tasksOpen || diaryOpen || dbOpen || nbOpen || !!inspectId}
          lit={lit}
          hide={mode === 'hide'}
          onCenter={setCenter}
          onOpen={(id) => openNote(id)}
          onPeek={(id) => {
            setPeek(true);
            openNote(id);
          }}
          onAction={act}
          onMenu={(id, x, y) => setBibMenu({ id, x, y })}
          onPatch={updateNote}
          onDefsChange={setDefs}
          onRetype={retypeProperty}
          onError={report}
        />
      )}
      {loaded && bibLayout === 'nodos' && (
        <NodeView
          rows={rows}
          links={links}
          center={center}
          paused={!!focusId || !!paletteOpen || !!renaming || tasksOpen || diaryOpen || dbOpen || nbOpen}
          onCenter={setCenter}
          onOpen={(id) => openNote(id)}
          onAction={act}
          onMove={moveTo}
          lit={lit}
          hide={mode === 'hide'}
        />
      )}
      </div>
      {bibMenu && family.byId.get(bibMenu.id) && (
        <BibMenu row={family.byId.get(bibMenu.id)!} kids={family.count(bibMenu.id)} x={bibMenu.x} y={bibMenu.y} onPick={(a) => bibPick(a, bibMenu.id)} onClose={() => setBibMenu(null)} />
      )}
      {movingId && (
        <SectionPicker
          options={sectionOptions}
          current={family.parent.get(movingId) ?? null}
          exclude={descendants(movingId)}
          onPick={(zoneId) => {
            moveTo(movingId, zoneId);
            setMovingId(null);
          }}
          onClose={() => setMovingId(null)}
        />
      )}
      {renaming && (
        <SectionName
          initial={renaming.title}
          onDone={(title) => {
            const row = rowsRef.current.find((r) => r.id === renaming.id);
            // Una nota nueva sin nombre no se queda.
            if (!title.trim() && row && !row.title) removeNotes([row.id]);
            else if (title.trim() !== (row?.title ?? '')) rename(renaming.id, title);
            setRenaming(null);
          }}
        />
      )}
      {paletteOpen && (
        <CommandPalette
          profileId={profile.id}
          placeholder={paletteOpen === 'link' ? t('Enlazar con…') : paletteOpen === 'card' ? t('Añadir al canvas…') : undefined}
          exclude={paletteOpen === 'open' ? undefined : focused?.id}
          rows={rows}
          onCreatePath={
            paletteOpen === 'open'
              ? (zoneId, sections, title) => {
                  setPaletteOpen(false);
                  newAtPath(zoneId, sections, title);
                }
              : undefined
          }
          onPick={(id, found) => {
            setPaletteOpen(false);
            if (paletteOpen === 'card') pickCard.current?.(id);
            else if (paletteOpen === 'link' && focused) connect(focused.id, id);
            else {
              // Lo buscado estaba en el texto: la nota se abre por ahí.
              if (found) goToAnchor(id, { text: found });
              openNote(id);
            }
          }}
          onCreate={(text) => {
            setPaletteOpen(false);
            if (paletteOpen === 'card' && focused) {
              const row = createNote(spotFor(focused.zoneId), 'text', { zoneId: focused.zoneId });
              const bodyJson = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
              saveContent(row.id, { bodyJson, bodyText: text, title: text.slice(0, 120) });
              pickCard.current?.(row.id);
            } else if (paletteOpen === 'link' && focused) {
              // Enlazar con una nota que aún no existe: se crea junto a esta.
              const row = createNote(spotFor(focused.zoneId), 'text', { zoneId: focused.zoneId });
              const bodyJson = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
              saveContent(row.id, { bodyJson, bodyText: text, title: text.slice(0, 120) });
              connect(focused.id, row.id);
            } else newNote(currentZone()?.id ?? null, text);
          }}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {tasksOpen && (
        <TasksView
          key={tasksKey}
          rows={rows}
          paused={!!focusId || !!inspectId || !!paletteOpen}
          onOpen={openTask}
          onChange={changeTaskIn}
          onAdd={addTask}
          onNote={noteOfTask}
          sections={sectionOptions}
          onMoveTask={moveTask}
          onDelete={deleteTask}
          onClose={() => setTasksOpen(false)}
        />
      )}
      {diaryOpen && (
        <DiaryView
          rows={rows}
          diaryId={diaryId}
          paused={!!focusId || !!inspectId || !!paletteOpen || !!shell.overlay}
          onPost={postDiary}
          onOpen={(id) => {
            setPeek(true);
            openNote(id);
          }}
          onCreateLinked={(title) => {
            // Un [[enlace]] a una nota que aún no existe: se crea arriba del todo.
            const bodyJson = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }] });
            return createNote(spotFor(null), 'text', { zoneId: null, title: title.slice(0, 120), bodyJson, bodyText: title }).id;
          }}
          onError={report}
          onClose={() => setDiaryOpen(false)}
        />
      )}
      {dbOpen && (
        <DatabaseView
          key={dbKey}
          profileId={profile.id}
          notes={dbNotes}
          initial={dbTable}
          onTable={setDbTable}
          onOpenNote={(id) => {
            setPeek(true);
            openNote(id);
          }}
          onError={report}
          onClose={() => setDbOpen(false)}
        />
      )}
      {nbOpen && (
        <NotebooksView
          profileId={profile.id}
          target={nbTarget}
          onOpenNote={(id) => {
            setPeek(true);
            openNote(id);
          }}
          onSettings={shell.onSettings}
          onError={report}
          onClose={() => setNbOpen(false)}
        />
      )}
      {focused && wrapPeek(
        <NoteSheet
          note={focused}
          neighbors={focusNeighbors}
          defs={defs}
          onNotice={setNotice}
          onNavigate={(id) => {
            flush(focused.id);
            setFocusId(id);
          }}
          onSave={saveContent}
          onError={report}
          sections={sectionOptions}
          onMove={(zoneId) => moveTo(focused.id, zoneId)}
          onProps={(id) => setInspectId(id)}
          onChange={updateNote}
          onDefsChange={setDefs}
          profileId={profile.id}
          rows={rows}
          onRename={(title) => updateNote(focused.id, { title: title || null })}
          onPickNote={(then) => {
            pickCard.current = then;
            setPaletteOpen('card');
          }}
          onNodes={() => toNodes(focused.id)}
          onArchive={() => toggleArchive(focused)}
          onLink={() => setPaletteOpen('link')}
          onConnect={(id) => connect(focused.id, id)}
          onCreateLinked={(title) => {
            // Un [[enlace]] a una nota que aún no existe: se crea junto a esta.
            const bodyJson = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }] });
            return createNote(spotFor(focused.zoneId), 'text', { zoneId: focused.zoneId, title: title.slice(0, 120), bodyJson, bodyText: title }).id;
          }}
          onUnlink={(id) => unlink(focused.id, id)}
          shownAsCollection={backAsColl}
          collection={(onAsNote) => (
            <Library
              rows={rows}
              family={family}
              links={links}
              center={focused.id}
              profileId={profile.id}
              defs={defs}
              gallery={bibGallery}
              paused={!!paletteOpen || !!renaming || !!inspectId || !!bibMenu || !!movingId}
              lit={lit}
              hide={mode === 'hide'}
              onCenter={(id) => {
                flush(focused.id);
                if (id && id !== LOOSE) setFocusId(id);
                else closeFocused();
              }}
              onOpen={(id) => {
                flush(focused.id);
                setFocusId(id);
              }}
              // En ventana, encima de la misma colección (detrás queda en la biblioteca
              // con sus mismas vistas) y, al cerrarla, de vuelta a esta nota.
              onPeek={(id) => {
                flush(focused.id);
                setPeekBack(focused.id);
                setCenter(focused.id);
                setPeek(true);
                setFocusId(id);
              }}
              onAction={act}
              onMenu={(id, x, y) => setBibMenu({ id, x, y })}
              onPatch={updateNote}
              onDefsChange={setDefs}
              onRetype={retypeProperty}
              onError={report}
              onAsNote={onAsNote}
            />
          )}
          zen={zenOn}
          onZen={(on) => {
            // Desde la vista previa, primero se va a la nota de verdad.
            if (on && peek) {
              flush(focused.id);
              setPeek(false);
              setPeekBack(null);
              setTasksOpen(false);
              setDiaryOpen(false);
              setDbOpen(false);
              setNbOpen(false);
            }
            setZen(on);
          }}
          onDelete={(id) => {
            flush(id);
            setFocusId(null);
            removeNotes([id]);
          }}
          onClose={closeFocused}
        />
      )}
      {inspectId && (
        <Inspector
          note={inspected}
          defs={defs}
          onChange={updateNote}
          onDefsChange={setDefs}
          profileId={profile.id}
          onError={report}
          onClose={() => setInspectId(null)}
        />
      )}
      {lamp !== null && (
        <Lantern
          open={lampOpen}
          query={lamp}
          count={lit?.size ?? 0}
          tokens={lens?.tokens ?? []}
          mode={mode}
          lenses={lenses}
          onOpen={() => setLampOpen(true)}
          onFold={() => setLampOpen(false)}
          onChange={setLamp}
          onMode={setMode}
          onSave={saveLens}
          onApply={applyLens}
          onDelete={(l) => {
            setLenses((ls) => ls.filter((x) => x.id !== l.id));
            api.deleteLens(l.id).catch(report);
          }}
          onClear={clearLamp}
        />
      )}
      {notice && (
        <div key={notice + noticeKey} className="surface-3 toast" role="status">
          {notice}
        </div>
      )}
      {problem && (
        <div className="surface-3 toast toast-danger" role="status">
          {problem}
        </div>
      )}
    </div>
  );
}
