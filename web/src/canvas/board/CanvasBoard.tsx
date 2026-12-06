import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Handle,
  MarkerType,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  applyEdgeChanges,
  applyNodeChanges,
  getBezierPath,
  useInternalNode,
  useReactFlow,
  useStoreApi,
  ViewportPortal,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type InternalNode,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { ulid } from 'ulidx';
import type { NoteRow } from '../../api';
import { fileExt, fileSize, openFile, uploadMedia } from '../media';
import { BASE_LAYER, boardIds, shownDrawings, boardText, groupAround, inside, layersOf, mergeBoards, parseBoard, type Board, type BoardNode, type Grid, type Layer, type Trace } from './board';
import { cleanDrawings, constrain, drawPaint, drawingBox, fontSize, insideLasso, isDrawColor, recognize, splitPen, strokeDiameter, tidy, transform, translate, type Affine, type DrawColor, type DrawSize, type Drawing, type ShapeKind, type Tool } from './draw';
import { DrawBar, DrawLayer, type Typing } from './Draw';
import { StrokeSync, draftSender } from './strokes';
import { StrokeCanvas, type LiveInk } from './StrokeCanvas';
import { StrokeIndex, colorReader, inkBox, paintInk } from './paint';
import { LassoBox, LayersPanel, RULER_HALF, RULER_SNAP, RulerGuide, TraceBoxes, TraceLayer, TracePanel, type Ruler } from './SketchLayers';
import { SKETCH_COLORS, SKETCH_ICON, SketchTop, SketchTray, SketchWheel, loadSketch, saveSketch, slotStyle, type SketchPrefs } from './Sketch';
import { onLive } from '../../live';
import { BoardNav } from './BoardNav';
import { BoardMenu, cardTint, type BoardMenuItem } from './BoardMenu';
import { NavIcon } from '../Biblioteca';
import { notePreviewHtml } from '../NotePeek';
import { bodyToHtml, parseBody, splitTitle } from '../editor';
import { markdownToDoc } from '../markdown';
import { splitWiki } from '../obsidian';
import { goToAnchor } from '../anchor';
import { t, tn } from '../../i18n';
import './board.css';

const PEN_KEY = 'canvian.penOnly';
// En pantallas táctiles se ofrece «solo lápiz» aunque aún no se haya usado uno.
const TOUCH_SCREEN = typeof window !== 'undefined' && !!window.matchMedia?.('(any-pointer: coarse)').matches;

// El lienzo de una nota de tipo canvas: tarjetas de texto, notas enlazadas,
// archivos (imágenes, PDF, documentos…) y grupos que se colocan libremente y se unen con flechas, como un
// canvas de Obsidian, y encima se puede dibujar a mano (ver draw.ts). Guarda en
// formato JSON Canvas.

type Data = {
  text?: string;
  label?: string;
  noteId?: string;
  file?: string;
  // Nombre original de un archivo que no es imagen, vídeo ni audio.
  name?: string;
  // Color de JSON Canvas: «1» a «6» o #rrggbb (ver BoardMenu.tsx).
  color?: string;
  editing?: boolean;
};

type Ctx = {
  rows: Map<string, NoteRow>;
  onOpenNote: (id: string) => void;
  setData: (id: string, data: Partial<Data>) => void;
  // Clic dentro del texto de una tarjeta: enlaces y casillas.
  onBodyClick: (e: ReactMouseEvent<HTMLElement>, cardId?: string) => void;
  // Solo para mirar (una nota pública): nada se escribe ni se mueve.
  readOnly?: boolean;
};

// Las tarjetas se leen como el resto de notas: su texto es Markdown.
const mdHtml = (md: string) => bodyToHtml(JSON.stringify(markdownToDoc(md, false).doc));

// Marca o desmarca la casilla número `n` («- [ ]») de un texto en Markdown.
function toggleTask(md: string, n: number): string {
  let i = -1;
  return md.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([^\]])(\])/gm, (m, a: string, c: string, b: string) => (++i === n ? a + (c === ' ' ? 'x' : ' ') + b : m));
}

// La clase y el tinte de una tarjeta con color.
const tinted = (color: string | undefined) => {
  const c = cardTint(color);
  return c ? { cls: ' has-color', style: { '--card-c': c } as CSSProperties } : { cls: '', style: undefined };
};

const SIZE = { text: { w: 260, h: 120 }, note: { w: 280, h: 140 }, file: { w: 320, h: 220 }, group: { w: 560, h: 380 } };
// Un PDF o un documento no se ve dentro: basta con su ficha.
const DOC_SIZE = { w: 280, h: 72 };

// ── Tarjetas ─────────────────────────────────────────────────────────

const handles = (
  <>
    {[Position.Top, Position.Right, Position.Bottom, Position.Left].map((p) => (
      <Handle key={p} id={p} type="source" position={p} className="board-handle" />
    ))}
  </>
);

function TextCard({ id, data, selected, ctx }: NodeProps<Node<Data>> & { ctx: Ctx }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const editing = !!data.editing;
  const html = useMemo(() => (data.text?.trim() ? mdHtml(data.text) : ''), [data.text]);
  const tint = tinted(data.color);
  useEffect(() => {
    if (editing) {
      const el = ref.current!;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing]);
  return (
    <div className={`board-card board-text${selected ? ' is-selected' : ''}${tint.cls}`} style={tint.style} onDoubleClick={() => !ctx.readOnly && ctx.setData(id, { editing: true })}>
      <NodeResizer isVisible={selected} minWidth={120} minHeight={48} lineClassName="board-resize-line" handleClassName="board-resize-handle" />
      {handles}
      {editing ? (
        <textarea
          ref={ref}
          className="board-textarea nodrag nowheel"
          defaultValue={data.text ?? ''}
          placeholder={t('Escribe…')}
          onBlur={(e) => ctx.setData(id, { text: e.target.value, editing: false })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.currentTarget.blur();
            }
          }}
        />
      ) : html ? (
        <div className="board-text-body prose" onClick={(e) => ctx.onBodyClick(e, id)} dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <div className="board-text-body">
          {!ctx.readOnly && <span className="faint">{t('Doble clic para escribir')}</span>}
        </div>
      )}
    </div>
  );
}

function NoteCard({ data, selected, ctx }: NodeProps<Node<Data>> & { ctx: Ctx }) {
  const row = data.noteId ? ctx.rows.get(data.noteId) : undefined;
  // Una nota de texto se ve como en su hoja (sin el título, que va arriba);
  // un canvas, con lo escrito en sus tarjetas.
  const isText = !!row && row.kind !== 'canvas';
  const html = useMemo(() => (isText ? notePreviewHtml(row!) : ''), [isText, row?.bodyJson]); // eslint-disable-line react-hooks/exhaustive-deps
  const body = isText ? '' : row?.bodyText?.split('\n').join(' ').trim();
  const tint = tinted(data.color);
  return (
    <div
      className={`board-card board-note${selected ? ' is-selected' : ''}${row ? '' : ' is-missing'}${tint.cls}`}
      style={tint.style}
      onDoubleClick={() => row && ctx.onOpenNote(row.id)}
    >
      <NodeResizer isVisible={selected} minWidth={160} minHeight={60} lineClassName="board-resize-line" handleClassName="board-resize-handle" />
      {handles}
      <span className="board-note-kind meta">{row?.kind === 'canvas' ? t('Canvas') : t('Nota')}</span>
      <strong className="board-note-title">{row ? row.title || t('Nota sin título') : ctx.readOnly ? t('Nota no compartida') : t('Nota borrada')}</strong>
      {html ? (
        <div className="board-note-body prose" onClick={(e) => ctx.onBodyClick(e)} dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        body && <p className="board-note-body is-plain">{body}</p>
      )}
      {row && <span className="board-note-open meta">{ctx.readOnly ? t('Toca para abrir') : t('Doble clic para abrir')}</span>}
    </div>
  );
}

function FileCard({ id, data, selected, width, height }: NodeProps<Node<Data>>) {
  const src = data.file ?? '';
  const flow = useReactFlow();
  // La tarjeta toma la forma de la imagen: se queda con su ancho y ajusta el alto
  // (también en las que se pegaron antes con el tamaño por defecto).
  const fit = (img: HTMLImageElement) => {
    const { naturalWidth: nw, naturalHeight: nh } = img;
    if (!nw || !nh) return;
    flow.updateNode(id, (n) => {
      const w = n.width ?? n.measured?.width ?? width ?? 0;
      const h = n.height ?? n.measured?.height ?? height ?? 0;
      const want = Math.round((w * nh) / nw);
      return w && Math.abs(want - h) > 1 ? { height: want } : {};
    });
  };
  const tint = tinted(data.color);
  const kind = /\.(mp4|webm|mov)$/i.test(src)
    ? 'video'
    : /\.(mp3|ogg|wav|weba|m4a|aac|flac)$/i.test(src)
      ? 'audio'
      : /\.(png|jpe?g|gif|webp|avif)$/i.test(src)
        ? 'image'
        : 'doc';
  if (kind === 'doc') {
    const name = data.name || src.split('/').pop() || t('Archivo');
    return (
      <div className={`board-card board-doc${selected ? ' is-selected' : ''}${tint.cls}`} style={tint.style} onDoubleClick={() => openFile(src, name)} title={t('Doble clic para abrir')}>
        <NodeResizer isVisible={selected} minWidth={160} minHeight={56} lineClassName="board-resize-line" handleClassName="board-resize-handle" />
        {handles}
        <span className="note-file-ext">{fileExt(name)}</span>
        <span className="board-doc-name">{name}</span>
      </div>
    );
  }
  return (
    <div className={`board-card board-file${selected ? ' is-selected' : ''}${tint.cls}`} style={tint.style}>
      <NodeResizer isVisible={selected} minWidth={80} minHeight={48} keepAspectRatio={kind === 'image'} lineClassName="board-resize-line" handleClassName="board-resize-handle" />
      {handles}
      {kind === 'image' ? (
        <img src={src} alt="" draggable={false} onLoad={(e) => fit(e.currentTarget)} />
      ) : kind === 'video' ? (
        <video src={src} controls preload="metadata" className="nodrag" />
      ) : (
        <audio src={src} controls preload="metadata" className="nodrag" />
      )}
    </div>
  );
}

function GroupCard({ id, data, selected, ctx }: NodeProps<Node<Data>> & { ctx: Ctx }) {
  const tint = tinted(data.color);
  return (
    <div className={`board-group${selected ? ' is-selected' : ''}${tint.cls}`} style={tint.style}>
      <NodeResizer isVisible={selected} minWidth={160} minHeight={100} lineClassName="board-resize-line" handleClassName="board-resize-handle" />
      <input
        className="board-group-label nodrag"
        value={data.label ?? ''}
        readOnly={ctx.readOnly}
        tabIndex={ctx.readOnly ? -1 : undefined}
        placeholder={t('Grupo')}
        onChange={(e) => ctx.setData(id, { label: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Enter') {
            e.stopPropagation();
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

// ── Flechas: salen del borde más cercano de cada tarjeta ─────────────

function box(n: InternalNode) {
  const { x, y } = n.internals.positionAbsolute;
  const w = n.measured.width ?? 0;
  const h = n.measured.height ?? 0;
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

function borderPoint(from: InternalNode, to: InternalNode) {
  const a = box(from);
  const b = box(to);
  const w2 = a.w / 2;
  const h2 = a.h / 2;
  const xx1 = (b.cx - a.cx) / (2 * w2) - (b.cy - a.cy) / (2 * h2);
  const yy1 = (b.cx - a.cx) / (2 * w2) + (b.cy - a.cy) / (2 * h2);
  const k = 1 / (Math.abs(xx1) + Math.abs(yy1) || 1);
  const x = w2 * (k * xx1 + k * yy1) + a.cx;
  const y = h2 * (-k * xx1 + k * yy1) + a.cy;
  const side = x <= a.x + 1 ? Position.Left : x >= a.x + a.w - 1 ? Position.Right : y <= a.y + 1 ? Position.Top : Position.Bottom;
  return { x, y, side };
}

function FloatingArrow({ id, source, target, markerEnd, selected }: EdgeProps) {
  const s = useInternalNode(source);
  const t = useInternalNode(target);
  if (!s || !t) return null;
  const a = borderPoint(s, t);
  const b = borderPoint(t, s);
  const [path] = getBezierPath({ sourceX: a.x, sourceY: a.y, sourcePosition: a.side, targetX: b.x, targetY: b.y, targetPosition: b.side });
  return (
    <>
      <path id={id} className={`board-edge${selected ? ' is-selected' : ''}`} d={path} markerEnd={markerEnd} />
      <path className="react-flow__edge-interaction" d={path} fill="none" strokeOpacity={0} strokeWidth={18} />
    </>
  );
}

// ── Conversión con el formato guardado ───────────────────────────────

const toFlow = (b: Board) => {
  const nodes: Node<Data>[] = b.nodes.map((n) => ({
    id: n.id,
    type: n.type,
    position: { x: n.x, y: n.y },
    width: n.width,
    height: n.height,
    // Los grupos, detrás de todo.
    zIndex: n.type === 'group' ? -1 : 0,
    data: {
      ...(n.type === 'text' ? { text: n.text } : n.type === 'note' ? { noteId: n.noteId } : n.type === 'file' ? { file: n.file, name: n.name } : { label: n.label }),
      ...(n.color ? { color: n.color } : {}),
    },
  }));
  const edges: Edge[] = b.edges.map((e) => ({ id: e.id, source: e.fromNode, target: e.toNode, type: 'arrow', markerEnd: e.toEnd === 'none' ? undefined : ARROW }));
  return { nodes, edges };
};

// El fondo del lienzo: puntos (lo de siempre), cuadrícula o liso.
const BoardGrid = ({ grid }: { grid?: Grid }) =>
  grid === 'lines' ? (
    <Background variant={BackgroundVariant.Lines} gap={28} lineWidth={0.5} className="board-lines" />
  ) : grid !== 'none' ? (
    <Background variant={BackgroundVariant.Dots} gap={28} size={1.2} className="board-dots" />
  ) : null;

// Lo del lienzo que no son tarjetas ni dibujos: las capas, el fondo y los calcos.
type Meta = { layers?: Layer[]; grid?: Grid; traces?: Trace[] };
const metaOf = (b: Board): Meta => ({ ...(b.layers ? { layers: b.layers } : {}), ...(b.grid ? { grid: b.grid } : {}), ...(b.traces ? { traces: b.traces } : {}) });

const fromFlow = (nodes: Node<Data>[], edges: Edge[], drawings: Drawing[], meta: Meta = {}): Board => ({
  type: 'canvas',
  nodes: nodes.map((n): BoardNode => {
    const base = {
      id: n.id,
      x: Math.round(n.position.x),
      y: Math.round(n.position.y),
      width: Math.round(n.width ?? n.measured?.width ?? 200),
      height: Math.round(n.height ?? n.measured?.height ?? 100),
      ...(n.data.color ? { color: n.data.color } : {}),
    };
    if (n.type === 'note') return { ...base, type: 'note', noteId: n.data.noteId! };
    if (n.type === 'file') return { ...base, type: 'file', file: n.data.file!, ...(n.data.name ? { name: n.data.name } : {}) };
    if (n.type === 'group') return { ...base, type: 'group', label: n.data.label ?? '' };
    return { ...base, type: 'text', text: n.data.text ?? '' };
  }),
  edges: edges.map((e) => ({ id: e.id, fromNode: e.source, toNode: e.target, ...(e.markerEnd ? {} : { toEnd: 'none' as const }) })),
  ...(drawings.length ? { drawings } : {}),
  ...(meta.layers?.length ? { layers: meta.layers } : {}),
  ...(meta.grid ? { grid: meta.grid } : {}),
  ...(meta.traces?.length ? { traces: meta.traces } : {}),
});

// Un paso de deshacer: las tarjetas y flechas en JSON y los dibujos tal cual
// (cada dibujo es un objeto que no se cambia: uno cambiado es otro objeto).
type Snap = { cards: string; drawings: Drawing[] };
const sameList = (a: Drawing[], b: Drawing[]) => a === b || (a.length === b.length && a.every((d, i) => d === b[i]));
const sameSnap = (a: Snap, b: Snap) => a.cards === b.cards && sameList(a.drawings, b.drawings);

// El cuerpo guardado tal y como lo escribiría este lienzo, para comparar.
// Los dibujos no van en el cuerpo (ver strokes.ts): solo si hay alguno.
const normalJson = (bodyJson: string | null) => {
  const b = parseBoard(bodyJson);
  const f = toFlow(b);
  return savedJson(fromFlow(f.nodes, f.edges, [], metaOf(b)), !!b.drawn);
};
const savedJson = (b: Board, drawn: boolean) => JSON.stringify({ ...b, ...(drawn ? { drawn: true } : {}) });

// Color y grosor con los que se dibuja, recordados en este navegador.
const STYLE_KEY = 'canvian:draw';
function loadStyle(): { color: DrawColor; size: DrawSize } {
  try {
    const v = JSON.parse(localStorage.getItem(STYLE_KEY) ?? 'null');
    if (v && isDrawColor(v.color) && [1, 2, 3].includes(v.size)) return v;
  } catch {
    // Sin almacenamiento local se empieza con tinta y trazo medio.
  }
  return { color: 'ink', size: 2 };
}

const isTyping = (el: EventTarget | null) => {
  const n = el as HTMLElement | null;
  return !!n && (n.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName));
};

const ARROW = { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--board-edge)' };

// ── Orden: lo que va después en la lista se pinta encima ────────────

type Order = 'front' | 'forward' | 'backward' | 'back';

// Al frente o al fondo, del todo; adelante o atrás, un paso: justo encima (o
// debajo) de lo siguiente que se le cruza, que es lo que se nota al mirar.
function reorder<T extends { id: string }>(list: T[], ids: Set<string>, how: Order, near: (a: T, b: T) => boolean = () => true): T[] {
  if (how === 'front') return [...list.filter((x) => !ids.has(x.id)), ...list.filter((x) => ids.has(x.id))];
  if (how === 'back') return [...list.filter((x) => ids.has(x.id)), ...list.filter((x) => !ids.has(x.id))];
  const out = list.slice();
  if (how === 'forward') {
    for (let i = out.length - 1; i >= 0; i--) {
      const x = out[i];
      if (!ids.has(x.id)) continue;
      const j = out.findIndex((y, k) => k > i && !ids.has(y.id) && near(x, y));
      if (j < 0) continue;
      out.splice(i, 1);
      out.splice(j, 0, x);
    }
  } else {
    for (let i = 0; i < out.length; i++) {
      const x = out[i];
      if (!ids.has(x.id)) continue;
      let j = -1;
      for (let k = i - 1; k >= 0 && j < 0; k--) if (!ids.has(out[k].id) && near(x, out[k])) j = k;
      if (j < 0) continue;
      out.splice(i, 1);
      out.splice(j, 0, x);
    }
  }
  return out;
}

const rectOf = (n: Node) => ({ x: n.position.x, y: n.position.y, w: n.width ?? n.measured?.width ?? 0, h: n.height ?? n.measured?.height ?? 0 });
// Dos tarjetas se tapan si se cruzan y están en la misma capa (los grupos van siempre detrás).
const overlaps = (a: Node, b: Node) => {
  if ((a.type === 'group') !== (b.type === 'group')) return false;
  const r = rectOf(a);
  const o = rectOf(b);
  return r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h;
};

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? '⌘' : 'Ctrl';

type Menu = { x: number; y: number } & ({ kind: 'pane'; at: { x: number; y: number } } | { kind: 'nodes'; ids: string[] } | { kind: 'edge'; id: string } | { kind: 'shape'; id: string });

// ── El lienzo ────────────────────────────────────────────────────────

type Props = {
  note: NoteRow;
  rows: NoteRow[];
  onSave: (content: { bodyJson: string; bodyText: string }) => void;
  onOpenNote: (id: string) => void;
  onPickNote: (then: (id: string) => void) => void;
  onError: (e: unknown) => void;
};

function Inner({ note, rows, onSave, onOpenNote, onPickNote, onError }: Props) {
  const initialBoard = useMemo(() => parseBoard(note.bodyJson), [note.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const initial = useMemo(() => toFlow(initialBoard), [initialBoard]);
  const [nodes, setNodes] = useState<Node<Data>[]>(initial.nodes);
  const [edges, setEdges] = useState<Edge[]>(initial.edges);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  // Las capas y el fondo (se guardan con las tarjetas).
  const [meta, setMeta] = useState<Meta>(() => metaOf(initialBoard));
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const flow = useReactFlow();
  const store = useStoreApi();
  const host = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  // Guardar al rato de dejar de tocar; lo que se está escribiendo no cuenta.
  const first = useRef(true);
  const lastDrawn = useRef<Drawing[]>([]);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  // Al cerrar la hoja se guarda lo que quedara pendiente.
  const pending = useRef<(() => void) | null>(null);
  const flush = () => {
    pending.current?.();
    pending.current = null;
  };
  useEffect(() => flush, []);
  // Las tarjetas y flechas, en el JSON que se guarda; los dibujos van aparte,
  // trazo a trazo (ver strokes.ts), y para deshacer se guardan tal cual (sin
  // pasarlos a texto: con miles de trazos serían megas en cada paso).
  const cardsJson = JSON.stringify(fromFlow(nodes, edges, [], meta));
  const snapNow: Snap = { cards: cardsJson, drawings };
  const bodyText = boardText({ ...fromFlow(nodes, edges, []), drawings: drawings.filter((d) => d.kind === 'text') }, byId);
  const lastText = useRef(note.bodyText ?? '');
  // Lo último que se sabe que hay guardado: lo que se guardó desde aquí o lo
  // que llegó de otro dispositivo.
  const synced = useRef(normalJson(note.bodyJson));
  // Lo último que llegó de fuera, y todo lo que se sabe que ha estado guardado
  // (para unir lo que llegue: ver mergeBoards).
  const base = useRef(synced.current);
  const known = useRef(new Set(boardIds(initialBoard)));
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const json = snapNow;
    const board = JSON.parse(cardsJson) as Board;
    // Lo que había dibujado acaba de llegar del servidor: es el punto de partida.
    if (loadedNow.current) {
      loadedNow.current = false;
      hist.current = { stack: [json], at: 0 };
      lastDrawn.current = drawings;
      setHistTick((n) => n + 1);
    }
    // Cada trazo es un paso de deshacer al momento; lo demás (arrastrar
    // tarjetas, escribir) cuenta al dejar de tocar.
    if (!sameList(drawings, lastDrawn.current) && gesture.current?.kind !== 'move' && gesture.current?.kind !== 'cut' && gesture.current?.kind !== 'xform') record(json);
    lastDrawn.current = drawings;
    const save = savedJson(board, drawings.length > 0);
    const text = bodyText;
    // Lo que acaba de llegar de fuera ya está guardado: no se devuelve.
    if (save === synced.current && text === lastText.current) {
      pending.current = null;
      record(json);
      return;
    }
    pending.current = () => {
      record(json);
      synced.current = save;
      lastText.current = text;
      for (const id of boardIds(board)) known.current.add(id);
      onSaveRef.current({ bodyJson: save, bodyText: text });
    };
    const t = setTimeout(flush, 450);
    return () => clearTimeout(t);
    // Solo el contenido: posiciones, tamaños, textos, flechas y dibujos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardsJson, drawings]);

  // ── En vivo: lo cambiado en otro dispositivo (o pestaña) aparece aquí ──
  // Llega como una nota nueva desde arriba y se une con lo de aquí cosa a cosa
  // (ver mergeBoards). Si se está arrastrando o cambiando de tamaño algo,
  // espera a que se suelte.
  const [remote, setRemote] = useState<string | null>(null);
  useEffect(() => {
    const json = normalJson(note.bodyJson);
    if (json !== synced.current) setRemote(json);
  }, [note.bodyJson]);
  const busy = nodes.some((n) => n.dragging || n.resizing);
  useEffect(() => {
    if (!remote || busy) return;
    setRemote(null);
    const localNodes = flow.getNodes() as Node<Data>[];
    const localEdges = flow.getEdges();
    const local = fromFlow(localNodes, localEdges, [], metaRef.current);
    const theirs = { ...parseBoard(remote), drawings: undefined };
    const merged = mergeBoards(parseBoard(base.current), local, theirs, known.current);
    base.current = synced.current = remote;
    for (const id of boardIds(theirs)) known.current.add(id);
    if (JSON.stringify(merged) === JSON.stringify(local)) return;
    const m = metaOf(merged);
    if (JSON.stringify(m) !== JSON.stringify(metaRef.current)) setMeta(m);
    // Lo que no ha cambiado se queda tal cual (con su selección y lo que se
    // esté escribiendo en ello).
    const before = new Map(local.nodes.map((n) => [n.id, JSON.stringify(n)]));
    const now = new Map(merged.nodes.map((n) => [n.id, JSON.stringify(n)]));
    const old = new Map(localNodes.map((n) => [n.id, n]));
    const oldEdges = new Map(localEdges.map((e) => [e.id, e]));
    const f = toFlow(merged);
    setNodes(
      f.nodes.map((n) => {
        const o = old.get(n.id);
        if (!o) return n;
        if (before.get(n.id) === now.get(n.id)) return o;
        return { ...n, selected: o.selected, data: { ...n.data, editing: o.data.editing } };
      }),
    );
    setEdges(
      f.edges.map((e) => {
        const o = oldEdges.get(e.id);
        return o && o.source === e.source && o.target === e.target && !o.markerEnd === !e.markerEnd ? o : { ...e, selected: o?.selected };
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote, busy]);

  // ── Los dibujos: trazo a trazo con el servidor (ver strokes.ts) ──
  const strokes = useMemo(() => new StrokeSync(note.id, onError), [note.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [loaded, setLoaded] = useState(false);
  const loadedNow = useRef(false);
  useEffect(() => {
    let gone = false;
    strokes.load().then(
      (got) => {
        if (gone) return;
        const ids = new Set(got.map((d) => d.id));
        loadedNow.current = got.length > 0 && !drawingsRef.current.length;
        setDrawings((ds) => [...got, ...ds.filter((d) => !ids.has(d.id))]);
        setLoaded(true);
      },
      (e) => {
        if (gone) return;
        // Sin poder leerlos no se guarda nada encima: el próximo aviso lo reintenta.
        onError(e);
      },
    );
    return () => {
      gone = true;
      void strokes.flush();
    };
  }, [strokes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (loaded) strokes.changed(drawings);
  }, [drawings, loaded, strokes]);
  // Al irse de la pestaña (el móvil puede cerrarla sin avisar), se manda lo pendiente.
  useEffect(() => {
    const away = () => document.visibilityState === 'hidden' && void strokes.flush();
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, [strokes]);

  // Lo que otros dibujan ahora mismo, antes de soltar (se va al guardarse).
  const [ghosts, setGhosts] = useState<Map<string, { d: Drawing; at: number }>>(new Map());
  const ghostList = useMemo(() => (ghosts.size ? [...ghosts.values()].map((g) => g.d) : undefined), [ghosts]);
  const pullStrokes = useCallback(async () => {
    if (!loaded) {
      // La primera lectura falló: se vuelve a intentar entera.
      const got = await strokes.load().catch(() => null);
      if (!got) return;
      const ids = new Set(got.map((d) => d.id));
      loadedNow.current = got.length > 0 && !drawingsRef.current.length;
      setDrawings((ds) => [...got, ...ds.filter((d) => !ids.has(d.id))]);
      setLoaded(true);
      return;
    }
    const next = await strokes.pull(() => drawingsRef.current);
    if (!next) return;
    setDrawings(next);
    const ids = new Set(next.map((d) => d.id));
    setGhosts((g) => ([...g.keys()].some((id) => ids.has(id)) ? new Map([...g].filter(([id]) => !ids.has(id))) : g));
  }, [loaded, strokes]);
  useEffect(
    () =>
      onLive((scope, e) => {
        if (scope === 'canvas' || (scope === 'strokes' && e?.noteId === note.id)) void pullStrokes();
        if (scope === 'draft' && e?.noteId === note.id) {
          const s = e.stroke as { id?: unknown; d?: unknown } | undefined;
          if (!s || typeof s.id !== 'string') return;
          const [d] = s.d ? cleanDrawings([s.d]) : [];
          const id = s.id;
          if (drawingsRef.current.some((x) => x.id === id)) return;
          setGhosts((g) => {
            const out = new Map(g);
            if (d && d.id === id) out.set(id, { d, at: Date.now() });
            else out.delete(id);
            return out;
          });
        }
      }),
    [note.id, pullStrokes],
  );
  // Un trazo a medias del que no se vuelve a saber (se cortó la conexión) se va solo.
  useEffect(() => {
    if (!ghosts.size) return;
    const t = setInterval(() => {
      setGhosts((g) => {
        const now = Date.now();
        const keep = [...g].filter(([, v]) => now - v.at < 5000);
        return keep.length === g.size ? g : new Map(keep);
      });
    }, 1000);
    return () => clearInterval(t);
  }, [ghosts.size]);

  // ── Deshacer y rehacer: cada estado guardado del lienzo es un paso ──
  const hist = useRef<{ stack: Snap[]; at: number }>({ stack: [{ cards: JSON.stringify(fromFlow(initial.nodes, initial.edges, [], metaOf(initialBoard))), drawings: [] }], at: 0 });
  const [, setHistTick] = useState(0);
  function record(json: Snap) {
    const h = hist.current;
    if (sameSnap(h.stack[h.at], json)) return;
    h.stack = h.stack.slice(Math.max(0, h.at - 199), h.at + 1);
    h.stack.push(json);
    h.at = h.stack.length - 1;
    setHistTick((n) => n + 1);
  }
  const restore = (snap: Snap) => {
    const b = parseBoard(snap.cards);
    const f = toFlow(b);
    setMeta(metaOf(b));
    setLasso(new Set());
    setNodes(f.nodes);
    setEdges(f.edges);
    setDrawings(snap.drawings);
    setSel(null);
    setMany(new Set());
    setHistTick((n) => n + 1);
  };
  const current = (): Snap => ({ cards: JSON.stringify(fromFlow(flow.getNodes() as Node<Data>[], flow.getEdges(), [], metaRef.current)), drawings: drawingsRef.current });
  const undo = () => {
    commitTyping();
    record(current());
    const h = hist.current;
    if (h.at > 0) restore(h.stack[--h.at]);
  };
  const redo = () => {
    const h = hist.current;
    if (!sameSnap(h.stack[h.at], current())) return;
    if (h.at < h.stack.length - 1) restore(h.stack[++h.at]);
  };

  const setData = useCallback((id: string, data: Partial<Data>) => {
    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...data } } : n)));
  }, []);

  // Enlaces y casillas dentro del texto de las tarjetas.
  const onBodyClick = (e: ReactMouseEvent<HTMLElement>, cardId?: string) => {
    const el = e.target as HTMLElement;
    const wiki = el.closest<HTMLElement>('a[data-wikilink]');
    if (wiki) {
      e.preventDefault();
      const { note, section } = splitWiki(wiki.dataset.target ?? '');
      const name = note.toLowerCase();
      const id = wiki.dataset.id || [...byId.values()].find((r) => (r.title ?? '').trim().toLowerCase() === name)?.id;
      if (id && section) goToAnchor(id, { section });
      if (id) onOpenNote(id);
      return;
    }
    const a = el.closest<HTMLAnchorElement>('a[href]');
    if (a) {
      e.preventDefault();
      window.open(a.href, '_blank', 'noopener');
      return;
    }
    if (el instanceof HTMLInputElement && el.type === 'checkbox') {
      // Las casillas de una nota enlazada se marcan en su hoja; las de una tarjeta, aquí.
      if (!cardId) return e.preventDefault();
      const n = [...e.currentTarget.querySelectorAll('input[type=checkbox]')].indexOf(el);
      const text = (flow.getNode(cardId)?.data as Data | undefined)?.text;
      if (n >= 0 && text != null) setData(cardId, { text: toggleTask(text, n) });
    }
  };

  // ── Lo que hace el menú del clic derecho (y sus teclas) ─────────────
  const [menu, setMenu] = useState<Menu | null>(null);
  const selectedIds = () => new Set(flow.getNodes().filter((n) => n.selected).map((n) => n.id));
  const selectAll = () => {
    setSel(null);
    setNodes((ns) => ns.map((n) => (n.selected ? n : { ...n, selected: true })));
    setMany(new Set(drawingsRef.current.map((d) => d.id)));
  };
  // Sin tarjetas elegidas, lo que se ordena o duplica es el dibujo elegido.
  const order = (ids: Set<string>, how: Order) => {
    if (ids.size) setNodes((ns) => reorder(ns, ids, how, overlaps));
    else if (sel) setDrawings((ds) => reorder(ds, new Set([sel]), how));
  };
  const duplicate = (ids: Set<string>) => {
    const extra = manyRef.current;
    if (extra.size) {
      const copies = drawingsRef.current.filter((d) => extra.has(d.id)).map((d) => ({ ...translate(d, 32, 32), id: ulid() }));
      setDrawings((ds) => [...ds, ...copies]);
      setMany(new Set(copies.map((d) => d.id)));
      if (!ids.size) setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)));
    }
    if (!ids.size) {
      if (extra.size) return;
      const d = sel && drawingsRef.current.find((x) => x.id === sel);
      if (!d) return;
      const copy = { ...translate(d, 24, 24), id: ulid() };
      setDrawings((ds) => [...ds, copy]);
      setSel(copy.id);
      return;
    }
    const twin = new Map<string, string>();
    const copies = (flow.getNodes() as Node<Data>[])
      .filter((n) => ids.has(n.id))
      .map((n): Node<Data> => {
        const id = ulid();
        twin.set(n.id, id);
        const { x, y, w, h } = rectOf(n);
        return { id, type: n.type, position: { x: x + 32, y: y + 32 }, width: w, height: h, zIndex: n.zIndex, selected: true, data: { ...n.data, editing: false } };
      });
    // Las flechas entre lo duplicado se duplican con ello.
    const arrows = flow
      .getEdges()
      .filter((e) => twin.has(e.source) && twin.has(e.target))
      .map((e) => ({ ...e, id: ulid(), source: twin.get(e.source)!, target: twin.get(e.target)!, selected: false }));
    setNodes((ns) => [...ns.map((n) => (n.selected ? { ...n, selected: false } : n)), ...copies]);
    if (arrows.length) setEdges((es) => [...es, ...arrows]);
  };
  const paint = (ids: Set<string>, color: string | null) =>
    setNodes((ns) => ns.map((n) => (ids.has(n.id) ? { ...n, data: { ...n.data, color: color ?? undefined } } : n)));
  const removeMany = () => {
    const gone = manyRef.current;
    if (!gone.size) return;
    setDrawings((ds) => ds.filter((d) => !gone.has(d.id)));
    setMany(new Set());
  };
  const remove = (ids: Set<string>) => {
    removeMany();
    void flow.deleteElements({ nodes: [...ids].map((id) => ({ id })) });
  };

  // ── Grupos: un recuadro con nombre; lo que cae dentro se mueve con él ──
  const group = (ids: Set<string>) => {
    const picked = flow.getNodes().filter((n) => ids.has(n.id));
    const extra = drawingsRef.current.filter((d) => manyRef.current.has(d.id));
    if (!picked.length && !extra.length) return;
    const r = groupAround([...picked.map(rectOf), ...extra.map(drawingBox)]);
    setMany(new Set());
    const g: Node<Data> = { id: ulid(), type: 'group', position: { x: r.x, y: r.y }, width: r.w, height: r.h, zIndex: -1, selected: true, data: { label: '' } };
    // Va el primero de la lista: detrás de los grupos que ya hubiera dentro.
    setNodes((ns) => [g, ...ns.map((n) => (n.selected ? { ...n, selected: false } : n))]);
  };
  // Quita los grupos elegidos y deja elegido lo que tenían dentro.
  const ungroup = (ids: Set<string>) => {
    const all = flow.getNodes();
    const groups = all.filter((n) => ids.has(n.id) && n.type === 'group');
    if (!groups.length) return;
    const gone = new Set(groups.map((g) => g.id));
    const freed = new Set(all.filter((n) => !gone.has(n.id) && groups.some((g) => inside(rectOf(n), rectOf(g)))).map((n) => n.id));
    setNodes((ns) => ns.filter((n) => !gone.has(n.id)).map((n) => (freed.has(n.id) !== !!n.selected ? { ...n, selected: freed.has(n.id) } : n)));
    setEdges((es) => es.filter((e) => !gone.has(e.source) && !gone.has(e.target)));
  };
  // Al arrastrar un grupo, lo que tiene dentro (tarjetas, otros grupos y
  // dibujos) va con él, como en Obsidian.
  const carry = useRef<{ lead: string; from: { x: number; y: number }; nodes: Map<string, { x: number; y: number }>; drawings: Map<string, Drawing> } | null>(null);
  const startCarry = (lead: Node, dragged: Node[]) => {
    carry.current = null;
    const groups = dragged.filter((n) => n.type === 'group');
    const extra = manyRef.current;
    if (!groups.length && !extra.size) return;
    const moving = new Set(dragged.map((n) => n.id));
    const boxes = groups.map(rectOf);
    const within = (r: { x: number; y: number; w: number; h: number }) => boxes.some((g) => inside(r, g));
    const nodes = new Map(
      flow
        .getNodes()
        .filter((n) => !moving.has(n.id) && within(rectOf(n)))
        .map((n) => [n.id, { ...n.position }]),
    );
    const drawings = new Map(drawingsRef.current.filter((d) => extra.has(d.id) || within(drawingBox(d))).map((d) => [d.id, d]));
    if (nodes.size || drawings.size) carry.current = { lead: lead.id, from: { ...lead.position }, nodes, drawings };
  };
  const moveCarry = (lead: Node) => {
    const c = carry.current;
    if (!c || c.lead !== lead.id) return;
    const dx = lead.position.x - c.from.x;
    const dy = lead.position.y - c.from.y;
    if (c.nodes.size)
      setNodes((ns) =>
        ns.map((n) => {
          const p = c.nodes.get(n.id);
          return p ? { ...n, position: { x: p.x + dx, y: p.y + dy } } : n;
        }),
      );
    if (c.drawings.size) setDrawings((ds) => ds.map((d) => (c.drawings.has(d.id) ? tidy(translate(c.drawings.get(d.id)!, dx, dy)) : d)));
  };

  // ── Dibujo ─────────────────────────────────────────────────────────
  const [tool, setTool] = useState<Tool>('select');
  // Solo lápiz, como en GoodNotes: con él puesto, al dibujar el dedo mueve el
  // lienzo y la mano apoyada no pinta. Se enciende solo la primera vez que se
  // usa un lápiz y se recuerda en este dispositivo.
  const [penOnly, setPenOnlyState] = useState(() => {
    try {
      return localStorage.getItem(PEN_KEY) === '1';
    } catch {
      return false;
    }
  });
  const penOnlyRef = useRef(penOnly);
  penOnlyRef.current = penOnly;
  const [penSeen, setPenSeen] = useState(() => {
    try {
      return localStorage.getItem(PEN_KEY) !== null;
    } catch {
      return false;
    }
  });
  const setPenOnly = (on: boolean) => {
    setPenOnlyState(on);
    setPenSeen(true);
    try {
      localStorage.setItem(PEN_KEY, on ? '1' : '0');
    } catch {
      /* solo para esta vez */
    }
  };
  const [style, setStyleState] = useState(loadStyle);
  // El modo dibujo (ver Sketch.tsx): las tarjetas quietas y atenuadas (o
  // escondidas) y los pinceles de la bandeja.
  const [sketch, setSketch] = useState(false);
  const [hideCards, setHideCards] = useState(false);
  const [sketchPrefs, setSketchPrefsState] = useState(loadSketch);
  const sketchPrefsRef = useRef(sketchPrefs);
  sketchPrefsRef.current = sketchPrefs;
  const setSketchPrefs = (next: SketchPrefs) => {
    sketchPrefsRef.current = next;
    setSketchPrefsState(next);
    saveSketch(next);
  };
  const [draft, setDraft] = useState<Drawing | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  // Dibujos elegidos junto con otras cosas (con el recuadro, Mayúsculas y clic
  // o Ctrl A): se mueven, duplican, agrupan y borran con las tarjetas elegidas.
  const [many, setManyState] = useState<Set<string>>(new Set());
  const manyRef = useRef(many);
  const setMany = (next: Set<string>) => {
    if (!next.size && !manyRef.current.size) return;
    manyRef.current = next;
    setManyState(next);
  };
  const [erasing, setErasing] = useState<Set<string>>(new Set());
  const [typing, setTypingState] = useState<Typing | null>(null);
  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;
  // Los trazos van pintados en <canvas> (StrokeCanvas): su índice para pintar
  // solo lo que se ve y saber qué hay bajo el dedo, y el trazo en curso.
  const inkIndex = useMemo(() => new StrokeIndex(), []);
  useMemo(() => inkIndex.update(drawings), [inkIndex, drawings]);
  // Las capas del modo dibujo (sin ninguna creada, una sola) y en la que se dibuja.
  const layers = useMemo(() => layersOf(meta), [meta]);
  const layersKey = JSON.stringify(layers);
  useMemo(() => inkIndex.setLayers(layers), [inkIndex, layers]);
  const [activePick, setActiveLayer] = useState<string | null>(null);
  const activeLayer = activePick && layers.some((l) => l.id === activePick) ? activePick : layers[layers.length - 1].id;
  const [layersOpen, setLayersOpenState] = useState(false);
  // Calco: imágenes debajo del dibujo (solo se ven en el modo dibujo).
  const [traceOpen, setTraceOpenState] = useState(false);
  const setLayersOpen = (v: boolean | ((o: boolean) => boolean)) => {
    setLayersOpenState(v);
    setTraceOpenState(false);
  };
  const setTraceOpen = (v: boolean | ((o: boolean) => boolean)) => {
    setTraceOpenState(v);
    setLayersOpenState(false);
  };
  const traces = meta.traces ?? [];
  // La regla (solo en este dispositivo, no se guarda).
  const [ruler, setRuler] = useState<Ruler | null>(null);
  const rulerRef = useRef(ruler);
  rulerRef.current = ruler;
  const toggleRuler = () => {
    if (ruler) return setRuler(null);
    const r = host.current!.getBoundingClientRect();
    const c = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    setRuler({ cx: c.x, cy: c.y, angle: 0, len: Math.min(900, r.width * 0.7) / flow.getZoom() });
  };
  /** El borde de la regla junto al que empieza un trazo (su distancia al centro, con signo), o null. */
  const rulerEdgeAt = (p: { x: number; y: number }) => {
    const rl = rulerRef.current;
    if (!rl) return null;
    const z = flow.getZoom();
    const [ux, uy] = [Math.cos(rl.angle), Math.sin(rl.angle)];
    const along = (p.x - rl.cx) * ux + (p.y - rl.cy) * uy;
    const across = -(p.x - rl.cx) * uy + (p.y - rl.cy) * ux;
    if (Math.abs(along) > rl.len / 2 + 40 / z) return null;
    const edge = (Math.sign(across) || 1) * (RULER_HALF / z);
    return Math.abs(across - edge) * z <= RULER_SNAP ? edge : null;
  };
  /** Un punto llevado al borde de la regla. */
  const onRuler = (x: number, y: number, edge: number): [number, number] => {
    const rl = rulerRef.current!;
    const [ux, uy] = [Math.cos(rl.angle), Math.sin(rl.angle)];
    const along = (x - rl.cx) * ux + (y - rl.cy) * uy;
    return [rl.cx - uy * edge + ux * along, rl.cy + ux * edge + uy * along];
  };
  const setTraces = (next: Trace[]) => setMeta((m) => ({ ...m, traces: next.length ? next : undefined }));
  const [traceBusy, setTraceBusy] = useState(false);
  const addTrace = (file: File) => {
    setTraceBusy(true);
    uploadMedia([file])
      .then(([m]) => {
        const src = String(m.attrs.src);
        const img = new Image();
        img.onload = () => {
          // Centrada en lo que se ve, ocupando como mucho dos tercios.
          const r = host.current!.getBoundingClientRect();
          const z = flow.getZoom();
          const k = Math.min(1, ((r.width * 0.66) / z) / img.naturalWidth, ((r.height * 0.66) / z) / img.naturalHeight);
          const w = Math.round(img.naturalWidth * k);
          const h = Math.round(img.naturalHeight * k);
          const c = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
          setMeta((mm) => ({ ...mm, traces: [...(mm.traces ?? []), { id: ulid(), src, x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), w, h, opacity: 0.5 }] }));
          setTraceBusy(false);
        };
        img.onerror = () => {
          setTraceBusy(false);
          onError(new Error(t('No se ha podido abrir la imagen')));
        };
        img.src = src;
      })
      .catch((e) => {
        setTraceBusy(false);
        onError(e);
      });
  };
  const layerTag = (): { layer?: string } => (sketch && activeLayer !== BASE_LAYER ? { layer: activeLayer } : {});
  const setLayers = (next: Layer[]) => setMeta((m) => ({ ...m, layers: next }));
  const addLayer = () => {
    let n = layers.length + 1;
    while (layers.some((l) => l.name === `${t('Capa')} ${n}`)) n++;
    const id = ulid();
    setLayers([...layers, { id, name: `${t('Capa')} ${n}` }]);
    setActiveLayer(id);
  };
  // Borrar una capa se lleva lo que tiene (se puede deshacer).
  const deleteLayer = (id: string) => {
    if (layers.length < 2) return;
    const gone = new Set(drawingsRef.current.filter((d) => inkIndex.layerOf(d) === id).map((d) => d.id));
    if (gone.size) setDrawings((ds) => ds.filter((d) => !gone.has(d.id)));
    setLayers(layers.filter((l) => l.id !== id));
    setLasso(new Set());
  };
  const layerCounts = useMemo(() => {
    const m = new Map<string, number>();
    if (layersOpen) for (const d of drawings) m.set(inkIndex.layerOf(d), (m.get(inkIndex.layerOf(d)) ?? 0) + 1);
    return m;
  }, [drawings, layersOpen, layersKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Los textos de las capas escondidas tampoco se ven.
  const shownDrawings = useMemo(() => (layers.some((l) => l.hidden) ? drawings.filter((d) => inkIndex.shows(d)) : drawings), [drawings, layersKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // El cuentagotas: el color del trazo de encima pasa al pincel en uso. Con
  // el botón del panel, el siguiente toque; con el dedo, una pulsación larga.
  const [picking, setPicking] = useState(false);
  const [dropped, setDropped] = useState<{ x: number; y: number; color: string } | null>(null);
  const pickColorAt = (clientX: number, clientY: number) => {
    const p = flow.screenToFlowPosition({ x: clientX, y: clientY });
    let id: string | null = inkIndex.at(p.x, p.y, 10 / flow.getZoom())[0] ?? null;
    if (!id) for (const el of document.elementsFromPoint(clientX, clientY)) id ??= (el as HTMLElement).dataset?.drawId ?? null;
    const d = id ? drawingsRef.current.find((x) => x.id === id) : undefined;
    setPicking(false);
    if (!d) return false;
    const prefs = sketchPrefsRef.current;
    setSketchPrefs({
      ...prefs,
      slots: prefs.slots.map((x, i) => (i === prefs.active ? { ...x, color: d.color } : x)),
      recent: d.color.startsWith('#') && !SKETCH_COLORS.includes(d.color) ? [d.color, ...prefs.recent.filter((c) => c !== d.color)].slice(0, 6) : prefs.recent,
    });
    const r = host.current!.getBoundingClientRect();
    setDropped({ x: clientX - r.left, y: clientY - r.top, color: d.color });
    if (tool !== 'pen') pickTool('pen');
    return true;
  };
  useEffect(() => {
    if (!dropped) return;
    const t = setTimeout(() => setDropped(null), 900);
    return () => clearTimeout(t);
  }, [dropped]);
  const longPress = useRef<{ pointer: number; x: number; y: number; timer: number } | null>(null);
  const stopLongPress = () => {
    if (longPress.current) clearTimeout(longPress.current.timer);
    longPress.current = null;
  };

  // El lazo: lo elegido y su recuadro (en el lienzo).
  const [lasso, setLassoState] = useState<Set<string>>(new Set());
  const lassoRef = useRef(lasso);
  const setLasso = (next: Set<string>) => {
    if (!next.size && !lassoRef.current.size) return;
    lassoRef.current = next;
    setLassoState(next);
  };
  const [lassoBusy, setLassoBusy] = useState(false);
  const lassoPath = useRef<SVGPathElement>(null);
  const lassoList = useMemo(() => (lasso.size ? drawings.filter((d) => lasso.has(d.id)) : []), [drawings, lasso]);
  const lassoBox = useMemo(() => {
    if (!lassoList.length) return null;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const d of lassoList) {
      const x = d.kind === 'text' ? (({ x, y, w, h }) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h }))(drawingBox(d)) : inkBox(d);
      b.minX = Math.min(b.minX, x.minX);
      b.minY = Math.min(b.minY, x.minY);
      b.maxX = Math.max(b.maxX, x.maxX);
      b.maxY = Math.max(b.maxY, x.maxY);
    }
    return b;
  }, [lassoList]);
  const lassoLayer = lassoList.length && lassoList.every((d) => inkIndex.layerOf(d) === inkIndex.layerOf(lassoList[0])) ? inkIndex.layerOf(lassoList[0]) : null;
  const lassoEdit = (f: (d: Drawing) => Drawing) => setDrawings((ds) => ds.map((d) => (lassoRef.current.has(d.id) ? f(d) : d)));
  const lassoDuplicate = () => {
    const copies = drawingsRef.current.filter((d) => lassoRef.current.has(d.id)).map((d) => tidy(translate({ ...d, id: ulid() }, 24, 24)));
    setDrawings((ds) => [...ds, ...copies]);
    setLasso(new Set(copies.map((d) => d.id)));
  };
  const lassoDelete = () => {
    const gone = lassoRef.current;
    setDrawings((ds) => ds.filter((d) => !gone.has(d.id)));
    setLasso(new Set());
  };

  // Enderezar: con el lápiz quieto un momento al final del trazo, lo dibujado
  // se vuelve una línea, un rectángulo o una elipse limpios.
  const hold = useRef<{ x: number; y: number; timer: number } | null>(null);
  const stopHold = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
  };
  const armHold = (x: number, y: number) => {
    stopHold();
    hold.current = { x, y, timer: window.setTimeout(straighten, 500) };
  };
  function straighten() {
    hold.current = null;
    const g = gesture.current;
    const d = draftRef.current;
    if (!g || g.kind !== 'draw' || g.snapped || !d || d.kind !== 'pen') return;
    const r = recognize(d.pts);
    if (!r) return;
    const w = strokeDiameter(d) * (d.brush === 'marker' || d.brush === 'highlighter' ? 1 : 0.7);
    const shape: Drawing = {
      id: d.id,
      kind: r.kind,
      x1: r.x1,
      y1: r.y1,
      x2: r.x2,
      y2: r.y2,
      seed: 1,
      clean: 1,
      w: Math.max(0.5, Math.round(w * 10) / 10),
      ...(d.op !== undefined && d.op < 1 ? { op: d.op } : {}),
      color: d.color,
      size: d.size,
      ...(d.layer ? { layer: d.layer } : {}),
    };
    g.snapped = r.kind === 'line' ? 'line' : 'closed';
    draftRef.current = shape;
    liveInk.current?.draw(shape);
    drafts.update(shape);
  }

  /** Lo dibujado (lo que se ve) como imagen PNG. */
  const exportPng = () => {
    const list = inkIndex.visible(drawingsRef.current);
    if (!list.length || !host.current) return;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const ctx0 = document.createElement('canvas').getContext('2d')!;
    for (const d of list) {
      let x = inkBox(d);
      if (d.kind === 'text') {
        const fs = fontSize(d.size);
        ctx0.font = `${fs}px ${getComputedStyle(host.current).fontFamily}`;
        const lines = d.text.split('\n');
        x = { minX: d.x, minY: d.y, maxX: d.x + Math.max(...lines.map((l) => ctx0.measureText(l).width)), maxY: d.y + lines.length * fs * 1.25 };
      }
      b.minX = Math.min(b.minX, x.minX);
      b.minY = Math.min(b.minY, x.minY);
      b.maxX = Math.max(b.maxX, x.maxX);
      b.maxY = Math.max(b.maxY, x.maxY);
    }
    const pad = 32;
    const w = b.maxX - b.minX + pad * 2;
    const h = b.maxY - b.minY + pad * 2;
    const scale = Math.min(2, 8000 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * scale);
    canvas.height = Math.ceil(h * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // El fondo del tema, para que la tinta se vea como en pantalla.
    let bg = 'transparent';
    for (let el: HTMLElement | null = host.current; el && (bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)'); el = el.parentElement) bg = getComputedStyle(el).backgroundColor;
    if (bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') bg = getComputedStyle(document.body).backgroundColor;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, (pad - b.minX) * scale, (pad - b.minY) * scale);
    const colors = colorReader(host.current);
    const font = getComputedStyle(host.current).fontFamily;
    // Capa a capa, con los textos en su sitio.
    let run: Drawing[] = [];
    const flushRun = () => {
      paintInk(ctx, run, colors.of, scale, undefined, inkIndex.alphaOf);
      run = [];
    };
    for (const d of list) {
      if (d.kind !== 'text') {
        run.push(d);
        continue;
      }
      flushRun();
      const fs = fontSize(d.size);
      ctx.globalAlpha = inkIndex.alphaOf(d);
      ctx.fillStyle = colors.of(d);
      ctx.font = `${fs}px ${font}`;
      ctx.textBaseline = 'top';
      d.text.split('\n').forEach((line, i) => ctx.fillText(line, d.x, d.y + i * fs * 1.25));
      ctx.globalAlpha = 1;
    }
    flushRun();
    colors.dispose();
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${(note.title ?? '').trim().replace(/[\\/:*?"<>|]+/g, '-') || t('Dibujo')}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    }, 'image/png');
  };
  const liveInk = useRef<LiveInk>(null);
  /** El trazo (no texto) que hay bajo un punto de la pantalla, el de encima. */
  const inkAt = (e: { clientX: number; clientY: number }) => {
    const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    return inkIndex.at(p.x, p.y, 8 / flow.getZoom())[0] ?? null;
  };
  const boxOf = (id: string) => {
    const d = drawingsRef.current.find((x) => x.id === id);
    if (!d) return null;
    const b = inkBox(d);
    return { x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY };
  };
  const typingRef = useRef<Typing | null>(null);
  const gesture = useRef<{
    pointer: number;
    kind: 'draw' | 'erase' | 'cut' | 'move' | 'lasso' | 'xform' | 'trace' | 'ruler';
    // El trazo se ha enderezado (ver straighten): una línea sigue al lápiz; lo cerrado, no.
    snapped?: 'line' | 'closed';
    // El lazo que se va dibujando (x, y, x, y…) y, al mover lo elegido, cómo.
    poly?: number[];
    xf?: { h: 'move' | 'scale' | 'rotate'; box: { minX: number; minY: number; maxX: number; maxY: number } };
    // Al mover o escalar una imagen de calco: cuál y cómo estaba.
    tr?: { h: 'move' | 'scale'; orig: Trace };
    // La regla que se mueve o gira, o el borde al que se pega el trazo.
    rl?: { h: string; orig: Ruler };
    edge?: number;
    start: { x: number; y: number };
    client: { x: number; y: number };
    orig?: Drawing;
    // Al mover varios a la vez: los dibujos y las tarjetas, como estaban.
    all?: Map<string, Drawing>;
    nodes?: Map<string, { x: number; y: number }>;
  } | null>(null);
  const draftRef = useRef<Drawing | null>(null);
  // El trazo a medias, a los demás dispositivos mientras se dibuja.
  const drafts = useMemo(() => draftSender(note.id), [note.id]);
  const sentDraft = useRef<string | null>(null);
  useEffect(() => {
    if (draft) {
      if (draft.kind === 'text') return;
      sentDraft.current = draft.id;
      drafts.update(draft);
      liveInk.current?.draw(draft);
      return;
    }
    const id = sentDraft.current;
    if (!id) return;
    sentDraft.current = null;
    if (drawingsRef.current.some((d) => d.id === id)) drafts.done();
    else drafts.drop(id);
  }, [draft, drafts]);
  const erasingRef = useRef<Set<string>>(new Set());
  // Dedos (o punteros) apoyados ahora, para mover y acercar con dos.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ vp: { x: number; y: number; zoom: number }; mid: { x: number; y: number }; dist: number } | null>(null);
  // Arrastrar con el botón central del ratón mueve el lienzo.
  const pan = useRef<{ pointer: number; vp: { x: number; y: number; zoom: number }; x: number; y: number } | null>(null);
  // Con la flecha o el recuadro se eligen y mueven tarjetas; lo demás dibuja.
  const drawing = tool !== 'select' && tool !== 'box';

  const setStyle = (next: Partial<{ color: DrawColor; size: DrawSize }>) => {
    const s = { ...style, ...next };
    setStyleState(s);
    try {
      localStorage.setItem(STYLE_KEY, JSON.stringify(s));
    } catch {
      // Se recordará solo mientras esté abierto.
    }
    // Con una forma elegida, el color y el grosor van a ella.
    if (sel) setDrawings((ds) => ds.map((d) => (d.id === sel ? { ...d, ...next } : d)));
  };

  const setTyping = (v: Typing | null) => {
    typingRef.current = v;
    setTypingState(v);
  };
  function commitTyping() {
    const cur = typingRef.current;
    if (!cur) return;
    setTyping(null);
    const text = cur.text.replace(/\s+$/, '');
    setDrawings((ds) => {
      const rest = ds.filter((d) => d.id !== cur.id);
      if (!text.trim()) return rest;
      const at = ds.findIndex((d) => d.id === cur.id);
      const old = ds[at];
      const d: Drawing = tidy({ id: cur.id, kind: 'text', x: cur.x, y: cur.y, text, color: cur.color, size: cur.size, ...(old ? (old.layer ? { layer: old.layer } : {}) : layerTag()) });
      return at < 0 ? [...rest, d] : ds.map((x) => (x.id === cur.id ? d : x));
    });
  }
  const editText = (d: Drawing) => {
    if (d.kind !== 'text') return;
    commitTyping();
    setSel(null);
    setTyping({ id: d.id, x: d.x, y: d.y, text: d.text, color: d.color, size: d.size });
  };

  const deselectNodes = () => {
    setMany(new Set());
    setNodes((ns) => (ns.some((n) => n.selected) ? ns.map((n) => (n.selected ? { ...n, selected: false } : n)) : ns));
  };
  const pickTool = (next: Tool) => {
    commitTyping();
    setSel(null);
    setTool(next);
    setLasso(new Set());
    if (next !== 'select' && next !== 'box') deselectNodes();
  };

  const toggleSketch = (on = !sketch) => {
    commitTyping();
    setSel(null);
    setMany(new Set());
    deselectNodes();
    setSketch(on);
    setTool(on ? 'pen' : 'select');
    setLasso(new Set());
    setLayersOpen(false);
    setPicking(false);
    setRuler(null);
    if (!on) setHideCards(false);
  };

  // La goma que corta: quita de los trazos lo que pasa bajo ella (las formas, enteras).
  const cutAt = (x: number, y: number) => {
    const p = flow.screenToFlowPosition({ x, y });
    const r = 9 / flow.getZoom();
    const ids = new Set(inkIndex.at(p.x, p.y, r));
    if (!ids.size) return;
    setDrawings((ds) => {
      let changed = false;
      const out: Drawing[] = [];
      for (const d of ds) {
        if (!ids.has(d.id)) {
          out.push(d);
          continue;
        }
        if (d.kind !== 'pen') {
          changed = true;
          continue;
        }
        const pieces = splitPen(d, p.x, p.y, r + strokeDiameter(d) / 2, ulid);
        if (!pieces) out.push(d);
        else {
          changed = true;
          out.push(...pieces);
        }
      }
      return changed ? out : ds;
    });
  };

  // Toques con varios dedos a la vez, sin moverlos: dos deshacen, tres rehacen.
  const taps = useRef<{ at: number; max: number; moved: boolean; down: Map<number, { x: number; y: number }> } | null>(null);
  const tapDown = (e: ReactPointerEvent) => {
    if (e.pointerType !== 'touch') return;
    if (!taps.current?.down.size) taps.current = { at: Date.now(), max: 0, moved: false, down: new Map() };
    taps.current.down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    taps.current.max = Math.max(taps.current.max, taps.current.down.size);
  };
  const tapMove = (e: ReactPointerEvent) => {
    const at = taps.current?.down.get(e.pointerId);
    if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 14) taps.current!.moved = true;
  };
  const tapUp = (e: ReactPointerEvent) => {
    const tp = taps.current;
    if (!tp?.down.delete(e.pointerId) || tp.down.size) return;
    taps.current = null;
    if (tp.moved || Date.now() - tp.at > 350 || tp.max < 2) return;
    if (tp.max === 2) undo();
    else redo();
  };

  const toFlowPoint = (e: { clientX: number; clientY: number }) => flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });

  // La goma borra lo que toca: se marca al pasar y se quita al soltar.
  const eraseAt = (x: number, y: number) => {
    const p = flow.screenToFlowPosition({ x, y });
    const ids = inkIndex.at(p.x, p.y, 6 / flow.getZoom());
    // Los textos siguen siendo SVG.
    for (const el of document.elementsFromPoint(x, y)) {
      const id = (el as HTMLElement).dataset?.drawId;
      if (id) ids.push(id);
    }
    const fresh = ids.filter((id) => !erasingRef.current.has(id));
    if (!fresh.length) return;
    erasingRef.current = new Set([...erasingRef.current, ...fresh]);
    setErasing(erasingRef.current);
  };

  const cancelGesture = () => {
    gesture.current = null;
    draftRef.current = null;
    setDraft(null);
    erasingRef.current = new Set();
    setErasing(erasingRef.current);
  };

  // Con el recuadro, un dedo dibuja el recuadro: React Flow no deja que lo
  // mueva (con el dedo, sus botones permitidos no cuentan y movería el lienzo).
  // Aquí se llevan el botón central y los dos dedos, que mueven y acercan.
  const onBoxDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('.draw-ui, .board-tools, .board-nav')) return;
    if (e.pointerType === 'mouse') {
      if (e.button !== 1) return;
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      pan.current = { pointer: e.pointerId, vp: flow.getViewport(), x: e.clientX, y: e.clientY };
      return;
    }
    if (e.pointerType !== 'touch') return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size < 2) return;
    // El segundo dedo: se deja el recuadro empezado y se mueve el lienzo.
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    boxFrom.current = null;
    if (store.getState().userSelectionRect) {
      store.setState({ userSelectionRect: null, userSelectionActive: false });
      store.getState().resetSelectedElements();
    }
    const [a, b] = [...pointers.current.values()];
    pinch.current = { vp: flow.getViewport(), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };

  const onDrawDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Lo que se abre fuera del lienzo (el selector de color, los menús) va en
    // un portal: React le pasa sus toques, pero no son del lienzo.
    if (!e.currentTarget.contains(e.target as HTMLElement)) return;
    if (drawing && !(e.target as HTMLElement).closest('.draw-ui, .sketch-ui')) tapDown(e);
    // Con la flecha o el recuadro, tocar un trazo lo elige y lo arrastra (los
    // trazos van pintados en el <canvas>, que no recibe toques).
    if (!drawing && !pointers.current.size && !(e.pointerType === 'mouse' && e.button !== 0) && (e.target as HTMLElement).closest('.react-flow__renderer')) {
      const hit = inkAt(e);
      if (hit) {
        // Lo de debajo (el fondo o una tarjeta) no se mueve: React Flow mira
        // estas clases al empezar a arrastrar (con el ratón, el dedo o el lápiz).
        const under = e.target as HTMLElement;
        under.classList.add('nopan', 'nodrag');
        const free = () => {
          under.classList.remove('nopan', 'nodrag');
          window.removeEventListener('pointerup', free, true);
          window.removeEventListener('pointercancel', free, true);
        };
        window.addEventListener('pointerup', free, true);
        window.addEventListener('pointercancel', free, true);
        return onShapeDown(e, hit);
      }
    }
    if (tool === 'box') return onBoxDown(e);
    if (!drawing) return;
    const target = e.target as HTMLElement;
    // La regla: arrastrarla la mueve; sus extremos, la giran.
    const rulerH = sketch && ruler && !pointers.current.size ? target.closest<HTMLElement>('[data-h^="ruler"]')?.dataset.h : undefined;
    if (rulerH && ruler && !(e.pointerType === 'mouse' && e.button !== 0)) {
      e.stopPropagation();
      e.preventDefault();
      host.current!.setPointerCapture(e.pointerId);
      gesture.current = { pointer: e.pointerId, kind: 'ruler', start: toFlowPoint(e), client: { x: e.clientX, y: e.clientY }, rl: { h: rulerH, orig: ruler } };
      return;
    }
    // Una imagen de calco sin fijar: arrastrarla la mueve; su esquina, la escala.
    const traceEl = sketch && !pointers.current.size ? target.closest<HTMLElement>('.trace-box') : null;
    const traceOrig = traceEl && traces.find((x) => x.id === traceEl.dataset.trace);
    if (traceEl && traceOrig && !(e.pointerType === 'mouse' && e.button !== 0)) {
      e.stopPropagation();
      e.preventDefault();
      host.current!.setPointerCapture(e.pointerId);
      if (e.pointerType !== 'pen') pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      gesture.current = {
        pointer: e.pointerId,
        kind: 'trace',
        start: toFlowPoint(e),
        client: { x: e.clientX, y: e.clientY },
        tr: { h: (target.closest<HTMLElement>('[data-h]')?.dataset.h as 'move' | 'scale') ?? 'move', orig: traceOrig },
      };
      return;
    }
    // Lo elegido con el lazo: arrastrarlo lo mueve; sus asas, lo escalan o giran.
    const handle = tool === 'lasso' && lassoBox && !pointers.current.size ? (target.closest<HTMLElement>('.lasso-box, .lasso-h')?.dataset.h as 'move' | 'scale' | 'rotate' | undefined) : undefined;
    if (handle && !(e.pointerType === 'mouse' && e.button !== 0)) {
      e.stopPropagation();
      e.preventDefault();
      host.current!.setPointerCapture(e.pointerId);
      if (e.pointerType !== 'pen') pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      gesture.current = {
        pointer: e.pointerId,
        kind: 'xform',
        start: toFlowPoint(e),
        client: { x: e.clientX, y: e.clientY },
        all: new Map(drawingsRef.current.filter((d) => lassoRef.current.has(d.id)).map((d) => [d.id, d])),
        xf: { h: handle, box: lassoBox! },
      };
      setLassoBusy(true);
      return;
    }
    if (target.closest('.draw-ui, .sketch-ui, .board-tools, .board-nav, .draw-textarea')) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse' && e.button === 1) {
      pan.current = { pointer: e.pointerId, vp: flow.getViewport(), x: e.clientX, y: e.clientY };
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Con Espacio apretado, el ratón mueve el lienzo (como en las apps de dibujo).
    if (e.pointerType === 'mouse' && spaceDown.current) {
      pan.current = { pointer: e.pointerId, vp: flow.getViewport(), x: e.clientX, y: e.clientY };
      return;
    }
    if (picking) {
      pickColorAt(e.clientX, e.clientY);
      return;
    }
    // El primer lápiz que se ve enciende «solo lápiz» (se puede apagar en la barra).
    if (e.pointerType === 'pen' && !penSeen) setPenOnly(true);
    const penMode = penOnlyRef.current || (e.pointerType === 'pen' && !penSeen);
    if (penMode && e.pointerType === 'touch') {
      // Mientras el lápiz dibuja, la mano apoyada no hace nada.
      if (gesture.current) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size > 1) {
        pan.current = null;
        const [a, b] = [...pointers.current.values()];
        pinch.current = { vp: flow.getViewport(), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
      } else pan.current = { pointer: e.pointerId, vp: flow.getViewport(), x: e.clientX, y: e.clientY };
      // Un dedo quieto un rato: cuentagotas.
      stopLongPress();
      if (sketch && pointers.current.size === 1) {
        const id = e.pointerId;
        const [x, y] = [e.clientX, e.clientY];
        longPress.current = {
          pointer: id,
          x,
          y,
          timer: window.setTimeout(() => {
            longPress.current = null;
            if (pointers.current.size !== 1 || !pointers.current.has(id)) return;
            if (pickColorAt(x, y)) {
              const vp = pan.current?.vp;
              if (vp) flow.setViewport(vp);
              pan.current = null;
              pointers.current.delete(id);
            }
          }, 550),
        };
      }
      return;
    }
    // Con solo lápiz, el lápiz no cuenta como «dedo»: un toque de la mano no corta el trazo.
    if (!(penMode && e.pointerType === 'pen')) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // Dos dedos: se mueve y se acerca el lienzo, no se dibuja. Lo empezado con
    // el primero se descarta.
    if (pointers.current.size > 1) {
      cancelGesture();
      if (typingRef.current && !typingRef.current.text) setTyping(null);
      const [a, b] = [...pointers.current.values()];
      pinch.current = { vp: flow.getViewport(), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
      return;
    }
    if (pinch.current) return;
    const p = toFlowPoint(e);
    const base = { pointer: e.pointerId, start: p, client: { x: e.clientX, y: e.clientY } };
    if (tool === 'text') {
      const hit = document.elementsFromPoint(e.clientX, e.clientY).map((el) => (el as HTMLElement).dataset?.drawId).find(Boolean);
      const old = hit && drawingsRef.current.find((d) => d.id === hit && d.kind === 'text');
      if (old) return editText(old);
      commitTyping();
      const fs = fontSize(style.size);
      setTyping({ id: ulid(), x: p.x, y: p.y - fs * 0.6, text: '', ...style });
      return;
    }
    // El botón lateral del S Pen (o la punta de borrar de otros lápices): goma
    // mientras se mantiene, la que corta en el modo dibujo.
    const penButton = e.pointerType === 'pen' && (e.button === 2 || e.button === 5 || (e.buttons & 2) !== 0 || (e.buttons & 32) !== 0);
    if (tool === 'cut' || (penButton && sketch)) {
      gesture.current = { ...base, kind: 'cut' };
      cutAt(e.clientX, e.clientY);
      return;
    }
    if (tool === 'eraser' || penButton) {
      gesture.current = { ...base, kind: 'erase' };
      eraseAt(e.clientX, e.clientY);
      return;
    }
    if (tool === 'lasso') {
      setLasso(new Set());
      gesture.current = { ...base, kind: 'lasso', poly: [p.x, p.y] };
      return;
    }
    // En una capa bloqueada no se dibuja; en una escondida, se vuelve a ver.
    if (sketch) {
      const l = layers.find((x) => x.id === activeLayer);
      if (l?.locked) return;
      if (l?.hidden) setLayers(layers.map((x) => (x.id === l.id ? { ...x, hidden: undefined } : x)));
    }
    commitTyping();
    // Junto a un borde de la regla, el trazo se pega a él.
    const edge = sketch && tool === 'pen' ? rulerEdgeAt(p) : null;
    if (edge !== null) [p.x, p.y] = onRuler(p.x, p.y, edge);
    gesture.current = { ...base, kind: 'draw', ...(edge !== null ? { edge } : {}) };
    const d: Drawing =
      tool === 'pen'
        ? { id: ulid(), kind: 'pen', pts: [p.x, p.y, e.pointerType === 'pen' ? e.pressure : 0.5], ...(e.pointerType === 'pen' ? { pr: 1 as const } : {}), ...(sketch ? { ...slotStyle(sketchPrefs.slots[sketchPrefs.active]), ...layerTag() } : style) }
        : { id: ulid(), kind: tool as ShapeKind, x1: p.x, y1: p.y, x2: p.x, y2: p.y, seed: Math.floor(Math.random() * 2 ** 31), ...style, ...layerTag() };
    draftRef.current = d;
    setDraft(d);
    if (sketch && d.kind === 'pen' && edge === null) armHold(e.clientX, e.clientY);
  };

  // Elegir y arrastrar un dibujo con la flecha de seleccionar.
  const onShapeDown = (e: ReactPointerEvent, id: string) => {
    if (drawing || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const orig = drawingsRef.current.find((d) => d.id === id);
    if (!orig) return;
    e.stopPropagation();
    // Mayúsculas (o Ctrl/⌘) y clic: se suma o se quita de lo elegido.
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const next = new Set(manyRef.current);
      if (sel && sel !== id) next.add(sel);
      if (next.has(id) || sel === id) next.delete(id);
      else next.add(id);
      setSel(null);
      setMany(next);
      return;
    }
    // Uno de varios elegidos: se arrastra todo lo elegido.
    if (manyRef.current.has(id)) {
      host.current!.setPointerCapture(e.pointerId);
      const set = manyRef.current;
      gesture.current = {
        pointer: e.pointerId,
        kind: 'move',
        start: toFlowPoint(e),
        client: { x: e.clientX, y: e.clientY },
        orig,
        all: new Map(drawingsRef.current.filter((d) => set.has(d.id)).map((d) => [d.id, d])),
        nodes: new Map(flow.getNodes().filter((n) => n.selected).map((n) => [n.id, { ...n.position }])),
      };
      return;
    }
    setSel(id);
    deselectNodes();
    host.current!.setPointerCapture(e.pointerId);
    gesture.current = { pointer: e.pointerId, kind: 'move', start: toFlowPoint(e), client: { x: e.clientX, y: e.clientY }, orig };
  };

  const onDrawMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Encima de un trazo, con la flecha, el cursor dice que se puede mover.
    if (!drawing && e.pointerType === 'mouse' && !e.buttons && !gesture.current) {
      const over = (e.target as HTMLElement).closest('.react-flow__pane') && inkAt(e);
      if (!!over !== (host.current!.dataset.hoverInk !== undefined)) {
        if (over) host.current!.dataset.hoverInk = '';
        else delete host.current!.dataset.hoverInk;
      }
    }
    tapMove(e);
    const lp = longPress.current;
    if (lp && (lp.pointer !== e.pointerId || Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10)) stopLongPress();
    if (pan.current?.pointer === e.pointerId) {
      const { vp, x, y } = pan.current;
      flow.setViewport({ x: vp.x + e.clientX - x, y: vp.y + e.clientY - y, zoom: vp.zoom });
      return;
    }
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pz = pinch.current;
    if (pz) {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const r = host.current!.getBoundingClientRect();
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const zoom = Math.min(3, Math.max(0.1, (pz.vp.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pz.dist));
      // El punto del lienzo que había bajo los dedos sigue bajo ellos.
      const fx = (pz.mid.x - r.left - pz.vp.x) / pz.vp.zoom;
      const fy = (pz.mid.y - r.top - pz.vp.y) / pz.vp.zoom;
      flow.setViewport({ x: mid.x - r.left - fx * zoom, y: mid.y - r.top - fy * zoom, zoom });
      return;
    }
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    if (g.kind === 'lasso') {
      const p = toFlowPoint(e);
      const poly = g.poly!;
      if (Math.hypot(p.x - poly[poly.length - 2], p.y - poly[poly.length - 1]) * flow.getZoom() < 3) return;
      poly.push(p.x, p.y);
      lassoPath.current?.setAttribute('d', `M${poly.map((v) => v.toFixed(1)).join(' ')}Z`);
      return;
    }
    if (g.kind === 'ruler') {
      const p = toFlowPoint(e);
      const o = g.rl!.orig;
      if (g.rl!.h === 'ruler-move') setRuler({ ...o, cx: o.cx + p.x - g.start.x, cy: o.cy + p.y - g.start.y });
      else {
        // Girar alrededor del centro; cerca de un múltiplo de 15° se queda en él.
        let a = Math.atan2(p.y - o.cy, p.x - o.cx) + (g.rl!.h === 'ruler-rotate-a' ? Math.PI : 0);
        const step = Math.PI / 12;
        const near = Math.round(a / step) * step;
        if (e.shiftKey || Math.abs(a - near) < (2.5 * Math.PI) / 180) a = near;
        setRuler({ ...o, angle: a });
      }
      return;
    }
    if (g.kind === 'trace') {
      const p = toFlowPoint(e);
      const o = g.tr!.orig;
      const next =
        g.tr!.h === 'move'
          ? { ...o, x: Math.round(o.x + p.x - g.start.x), y: Math.round(o.y + p.y - g.start.y) }
          : (() => {
              const k = Math.max(0.05, (p.x - o.x + (p.y - o.y)) / (o.w + o.h));
              return { ...o, w: Math.round(o.w * k), h: Math.round(o.h * k) };
            })();
      setMeta((m) => ({ ...m, traces: (m.traces ?? []).map((x) => (x.id === o.id ? next : x)) }));
      return;
    }
    if (g.kind === 'xform') {
      const p = toFlowPoint(e);
      const { h, box } = g.xf!;
      let m: Affine;
      if (h === 'move') m = { a: 1, b: 0, c: 0, d: 1, e: p.x - g.start.x, f: p.y - g.start.y };
      else if (h === 'scale') {
        // Desde la esquina de enfrente, sin deformar.
        const span = box.maxX - box.minX + (box.maxY - box.minY) || 1;
        const k = Math.max(0.05, (p.x - box.minX + (p.y - box.minY)) / span);
        m = { a: k, b: 0, c: 0, d: k, e: box.minX * (1 - k), f: box.minY * (1 - k) };
      } else {
        const cx = (box.minX + box.maxX) / 2;
        const cy = (box.minY + box.maxY) / 2;
        let ang = Math.atan2(p.y - cy, p.x - cx) - Math.atan2(g.start.y - cy, g.start.x - cx);
        if (e.shiftKey) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
        const [cos, sin] = [Math.cos(ang), Math.sin(ang)];
        m = { a: cos, b: sin, c: -sin, d: cos, e: cx - cos * cx + sin * cy, f: cy - sin * cx - cos * cy };
      }
      setDrawings((ds) => ds.map((d) => (g.all!.has(d.id) ? tidy(transform(g.all!.get(d.id)!, m)) : d)));
      return;
    }
    if (g.kind === 'move' && g.all) {
      const p = toFlowPoint(e);
      const dx = p.x - g.start.x;
      const dy = p.y - g.start.y;
      setDrawings((ds) => ds.map((d) => (g.all!.has(d.id) ? tidy(translate(g.all!.get(d.id)!, dx, dy)) : d)));
      if (g.nodes?.size)
        setNodes((ns) =>
          ns.map((n) => {
            const o = g.nodes!.get(n.id);
            return o ? { ...n, position: { x: o.x + dx, y: o.y + dy } } : n;
          }),
        );
      return;
    }
    if (g.kind === 'move') {
      const p = toFlowPoint(e);
      const moved = translate(g.orig!, p.x - g.start.x, p.y - g.start.y);
      setDrawings((ds) => ds.map((d) => (d.id === moved.id ? moved : d)));
      return;
    }
    if (g.kind === 'erase' || g.kind === 'cut') {
      // Entre dos movimientos rápidos, se repasa el camino a saltitos.
      const { x, y } = g.client;
      const steps = Math.ceil(Math.hypot(e.clientX - x, e.clientY - y) / 6);
      for (let i = 1; i <= steps; i++) (g.kind === 'cut' ? cutAt : eraseAt)(x + ((e.clientX - x) * i) / steps, y + ((e.clientY - y) * i) / steps);
      g.client = { x: e.clientX, y: e.clientY };
      return;
    }
    const d = draftRef.current;
    if (!d) return;
    let next: Drawing;
    if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 5) armHold(e.clientX, e.clientY);
    if (g.snapped === 'closed') return;
    if (d.kind === 'pen') {
      const zoom = flow.getZoom();
      const pts = d.pts.slice();
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const ev of events.length ? events : [e.nativeEvent]) {
        const p = toFlowPoint(ev);
        if (g.edge !== undefined) [p.x, p.y] = onRuler(p.x, p.y, g.edge);
        if (Math.hypot(p.x - pts[pts.length - 3], p.y - pts[pts.length - 2]) < 1.2 / zoom) continue;
        pts.push(p.x, p.y, d.pr ? ev.pressure : 0.5);
      }
      next = { ...d, pts };
      // Lo que el navegador adivina que viene: se pinta por delante de la
      // punta para que no se note el retraso, pero no se guarda.
      const ahead = e.nativeEvent.getPredictedEvents?.() ?? [];
      draftRef.current = next;
      if (ahead.length) {
        const extra = ahead.flatMap((ev) => {
          const p = toFlowPoint(ev);
          if (g.edge !== undefined) [p.x, p.y] = onRuler(p.x, p.y, g.edge);
          return [p.x, p.y, d.pr ? ev.pressure || pts[pts.length - 1] : 0.5];
        });
        liveInk.current?.draw({ ...next, pts: pts.concat(extra) });
      } else liveInk.current?.draw(next);
      drafts.update(next);
      return;
    } else if (d.kind !== 'text') {
      const p = toFlowPoint(e);
      next = { ...d, x2: p.x, y2: p.y, ...(e.shiftKey ? constrain(d.kind, d.x1, d.y1, p.x, p.y) : {}) };
    } else return;
    // Sin pasar por React: el trazo en curso se pinta a mano en su lienzo.
    draftRef.current = next;
    liveInk.current?.draw(next);
    drafts.update(next);
  };

  const onDrawUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    tapUp(e);
    if (longPress.current?.pointer === e.pointerId) stopLongPress();
    if (pan.current?.pointer === e.pointerId) pan.current = null;
    pointers.current.delete(e.pointerId);
    // Hasta levantar todos los dedos no se vuelve a dibujar.
    if (pinch.current && !pointers.current.size) pinch.current = null;
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    gesture.current = null;
    stopHold();
    if (g.kind === 'lasso') {
      lassoPath.current?.setAttribute('d', '');
      const poly = g.poly!;
      if (poly.length < 6 || e.type === 'pointercancel') return;
      const xs = poly.filter((_, i) => i % 2 === 0);
      const ys = poly.filter((_, i) => i % 2 === 1);
      const near = inkIndex.within({ minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) });
      setLasso(new Set(near.filter((d) => inkIndex.touchable(d) && insideLasso(d, poly)).map((d) => d.id)));
      return;
    }
    if (g.kind === 'xform') {
      setLassoBusy(false);
      return;
    }
    if (g.kind === 'trace' || g.kind === 'ruler') return;
    if (g.kind === 'erase') {
      const gone = erasingRef.current;
      if (gone.size) setDrawings((ds) => ds.filter((d) => !gone.has(d.id)));
      erasingRef.current = new Set();
      setErasing(erasingRef.current);
      return;
    }
    if (g.kind === 'move' || g.kind === 'cut') return;
    const d = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (!d || e.type === 'pointercancel') return;
    // Un toque sin arrastrar no deja una forma de tamaño cero (un punto con el lápiz, sí).
    if (d.kind !== 'pen' && d.kind !== 'text' && Math.hypot(d.x2 - d.x1, d.y2 - d.y1) * flow.getZoom() < 4) return;
    setDrawings((ds) => [...ds, tidy(d)]);
  };

  // Teclas del lienzo: deshacer, rehacer, Esc y borrar lo dibujado.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || document.querySelector('.inspector, .overlay')) return;
      const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
      const picked = selectedIds();
      if (lassoRef.current.size && (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace')) e.key === 'Escape' ? setLasso(new Set()) : lassoDelete();
      else if (mod && !e.shiftKey && e.code === 'KeyD' && lassoRef.current.size) lassoDuplicate();
      else if (!mod && !e.altKey && !e.shiftKey && e.code === 'KeyD') toggleSketch();
      // Las teclas de las apps de dibujo: B pincel, E goma, L lazo, I cuentagotas, [ ] grosor.
      else if (sketch && !mod && !e.altKey && e.code === 'KeyB') pickTool('pen');
      else if (sketch && !mod && !e.altKey && e.code === 'KeyE') pickTool(e.shiftKey ? 'cut' : 'eraser');
      else if (sketch && !mod && !e.altKey && e.code === 'KeyL') pickTool('lasso');
      else if (sketch && !mod && !e.altKey && e.code === 'KeyR') toggleRuler();
      else if (sketch && !mod && !e.altKey && e.code === 'KeyI') {
        if (!drawing) pickTool('pen');
        setPicking((v) => !v);
      }
      else if (sketch && !mod && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        const prefs = sketchPrefsRef.current;
        const slot = prefs.slots[prefs.active];
        const w = Math.round(Math.min(60, Math.max(0.5, slot.w * (e.code === 'BracketRight' ? 1.25 : 0.8))) * 10) / 10;
        setSketchPrefs({ ...prefs, slots: prefs.slots.map((x, i) => (i === prefs.active ? { ...x, w } : x)) });
      }
      else if (sketch && picking && e.key === 'Escape') setPicking(false);
      else if (e.key === 'Escape' && sketch && !sel && !typingRef.current) toggleSketch(false);
      else if (mod && e.code === 'KeyZ') e.shiftKey ? redo() : undo();
      else if (mod && !e.shiftKey && e.code === 'KeyY') redo();
      else if (mod && !e.shiftKey && e.code === 'KeyD' && (picked.size || sel || manyRef.current.size)) duplicate(picked);
      else if (mod && !e.shiftKey && e.code === 'KeyA') selectAll();
      else if (mod && !e.shiftKey && e.code === 'KeyG' && (picked.size || manyRef.current.size)) group(picked);
      else if (mod && e.shiftKey && e.code === 'KeyG' && picked.size) ungroup(picked);
      else if (mod && (e.code === 'BracketRight' || e.code === 'BracketLeft') && (picked.size || sel))
        order(picked, e.code === 'BracketRight' ? (e.shiftKey ? 'front' : 'forward') : e.shiftKey ? 'back' : 'backward');
      else if (e.key === 'Escape' && (picked.size || manyRef.current.size) && !sel) deselectNodes();
      // Las tarjetas las borra React Flow; los dibujos elegidos con ellas, esto.
      else if ((e.key === 'Delete' || e.key === 'Backspace') && manyRef.current.size) {
        removeMany();
        return;
      }
      else if (e.key === 'Escape' && (sel || tool !== 'select')) sel ? setSel(null) : pickTool('select');
      else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        setDrawings((ds) => ds.filter((d) => d.id !== sel));
        setSel(null);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // Espacio apretado: arrastrar con el ratón mueve el lienzo.
  const spaceDown = useRef(false);
  useEffect(() => {
    if (!sketch) return;
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target)) return;
      e.preventDefault();
      if (!spaceDown.current) host.current?.setAttribute('data-space', '');
      spaceDown.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      spaceDown.current = false;
      host.current?.removeAttribute('data-space');
    };
    const blur = () => up({ code: 'Space' } as KeyboardEvent);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      blur();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [sketch]);

  const ctx: Ctx = { rows: byId, onOpenNote, setData, onBodyClick };
  const picked = nodes.filter((n) => n.selected);
  const boxFrom = useRef<{ x: number; y: number } | null>(null);
  // Cuántas cosas hay elegidas: tarjetas y dibujos.
  const count = picked.length + drawings.filter((d) => many.has(d.id)).length;
  const pickedIds = new Set(picked.map((n) => n.id));
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const nodeTypes = useMemo(
    () => ({
      text: (p: NodeProps<Node<Data>>) => <TextCard {...p} ctx={ctxRef.current} />,
      note: (p: NodeProps<Node<Data>>) => <NoteCard {...p} ctx={ctxRef.current} />,
      file: FileCard,
      group: (p: NodeProps<Node<Data>>) => <GroupCard {...p} ctx={ctxRef.current} />,
    }),
    [],
  );
  const edgeTypes = useMemo(() => ({ arrow: FloatingArrow }), []);

  // Centro de lo que se ve, para lo que se añade desde la barra.
  const center = () => {
    const r = host.current!.getBoundingClientRect();
    return flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  };

  const add = (type: keyof typeof SIZE, at: { x: number; y: number }, data: Data = {}, size = SIZE[type]) => {
    const { w, h } = size;
    // Lo que cae encima de otra tarjeta se corre un poco en diagonal.
    const busy = (x: number, y: number) => flow.getNodes().some((o) => o.type !== 'group' && Math.abs(o.position.x - (x - w / 2)) < 24 && Math.abs(o.position.y - (y - h / 2)) < 24);
    at = { ...at };
    for (let i = 0; i < 20 && type !== 'group' && busy(at.x, at.y); i++) at = { x: at.x + 32, y: at.y + 32 };
    const n: Node<Data> = { id: ulid(), type, position: { x: at.x - w / 2, y: at.y - h / 2 }, width: w, height: h, zIndex: type === 'group' ? -1 : 0, selected: true, data };
    setNodes((ns) => [...ns.map((x) => ({ ...x, selected: false })), n]);
    return n.id;
  };

  const addMedia = (files: File[], at: { x: number; y: number }) =>
    uploadMedia(files)
      .then((made) =>
        made.forEach((m, i) => {
          // Las fichas, una debajo de otra; lo que se ve, en diagonal.
          if (m.type === 'file') add('file', { x: at.x, y: at.y + i * (DOC_SIZE.h + 16) }, { file: String(m.attrs.src), name: files[i].name }, DOC_SIZE);
          else add('file', { x: at.x + i * 40, y: at.y + i * 40 }, { file: String(m.attrs.src) });
        }),
      )
      .catch(onError);

  // Pegar archivos (imágenes, PDF, documentos…) en el lienzo.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) {
        e.preventDefault();
        void addMedia(files, center());
      } else {
        const text = e.clipboardData?.getData('text/plain')?.trim();
        if (text) {
          e.preventDefault();
          add('text', center(), { text });
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const orderItems = (ids: Set<string>): BoardMenuItem[] => [
    { icon: 'layers', label: t('Traer al frente'), key: `${MOD} ⇧ ]`, run: () => order(ids, 'front') },
    { label: t('Traer adelante'), key: `${MOD} ]`, run: () => order(ids, 'forward') },
    { label: t('Enviar atrás'), key: `${MOD} [`, run: () => order(ids, 'backward') },
    { label: t('Enviar al fondo'), key: `${MOD} ⇧ [`, run: () => order(ids, 'back') },
  ];
  const menuItems = (m: Menu): BoardMenuItem[] => {
    if (m.kind === 'pane')
      return [
        { icon: 'card', label: t('Tarjeta aquí'), run: () => add('text', m.at, { editing: true }) },
        { icon: 'page', label: t('Nota aquí…'), run: () => onPickNote((id) => add('note', m.at, { noteId: id })) },
        { icon: 'group', label: t('Grupo aquí'), run: () => add('group', m.at, { label: '' }) },
        null,
        { icon: 'select', label: t('Seleccionar todo'), key: `${MOD} A`, run: selectAll },
        { icon: 'fit', label: t('Encuadrar'), run: () => flow.fitView({ padding: 0.25, maxZoom: 1, duration: 500 }) },
      ];
    if (m.kind === 'edge') {
      const e = edges.find((x) => x.id === m.id);
      if (!e) return [];
      return [
        { label: t('Invertir dirección'), run: () => setEdges((es) => es.map((x) => (x.id === m.id ? { ...x, source: x.target, target: x.source } : x))) },
        { label: e.markerEnd ? t('Quitar la punta') : t('Poner la punta'), run: () => setEdges((es) => es.map((x) => (x.id === m.id ? { ...x, markerEnd: x.markerEnd ? undefined : ARROW } : x))) },
        null,
        { icon: 'trash', label: t('Borrar'), key: t('Supr'), danger: true, run: () => void flow.deleteElements({ edges: [{ id: m.id }] }) },
      ];
    }
    if (m.kind === 'shape') {
      const none = new Set<string>();
      return [
        { icon: 'copy', label: t('Duplicar'), key: `${MOD} D`, run: () => duplicate(none) },
        null,
        ...orderItems(none),
        null,
        {
          icon: 'trash',
          label: t('Borrar'),
          key: t('Supr'),
          danger: true,
          run: () => {
            setDrawings((ds) => ds.filter((d) => d.id !== m.id));
            setSel(null);
          },
        },
      ];
    }
    const ids = new Set(m.ids);
    const one = m.ids.length === 1 ? nodes.find((n) => n.id === m.ids[0]) : undefined;
    const doc = one?.type === 'file' && !/\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|mp3|ogg|wav|weba|m4a|aac|flac)$/i.test(one.data.file ?? '');
    return [
      one?.type === 'text' ? { icon: 'rename', label: t('Editar'), run: () => setData(one.id, { editing: true }) } : null,
      one?.type === 'note' && one.data.noteId && byId.has(one.data.noteId) ? { icon: 'open', label: t('Abrir nota'), run: () => onOpenNote(one.data.noteId!) } : null,
      one && doc ? { icon: 'open', label: t('Abrir archivo'), run: () => openFile(one.data.file!, one.data.name || one.data.file!.split('/').pop() || '') } : null,
      { icon: 'copy', label: t('Duplicar'), key: `${MOD} D`, run: () => duplicate(ids) },
      { icon: 'group', label: t('Agrupar'), key: `${MOD} G`, run: () => group(ids) },
      nodes.some((n) => ids.has(n.id) && n.type === 'group') ? { label: t('Desagrupar'), key: `${MOD} ⇧ G`, run: () => ungroup(ids) } : null,
      null,
      ...orderItems(ids),
      null,
      { icon: 'trash', label: t('Borrar'), key: t('Supr'), danger: true, run: () => remove(ids) },
    ];
  };
  const menuColor = (m: Menu) => {
    if (m.kind !== 'nodes') return undefined;
    const ids = new Set(m.ids);
    const picked = nodes.filter((n) => ids.has(n.id));
    const value = picked.every((n) => n.data.color === picked[0]?.data.color) ? (picked[0]?.data.color ?? null) : null;
    return { value, onPick: (c: string | null) => paint(ids, c) };
  };

  return (
    <div
      ref={host}
      className={`board${drawing ? ' is-drawing' : ''}${sketch ? ' is-sketch' : ''}${sketch && hideCards ? ' is-cards-hidden' : ''}${picking ? ' is-picking' : ''}`}
      data-tool={tool}
      // La hoja deja el Esc al lienzo mientras haya herramienta, dibujo o tarjetas elegidas.
      data-esc={tool !== 'select' || sel || count ? '' : undefined}
      onPointerDownCapture={onDrawDown}
      onPointerMove={onDrawMove}
      onPointerUp={onDrawUp}
      onPointerCancel={onDrawUp}
      // Clic derecho en un dibujo: su menú (las tarjetas, flechas y el vacío
      // los lleva React Flow).
      onContextMenuCapture={(e) => {
        // En el modo dibujo, el botón del lápiz o una pulsación larga no abren menús.
        if (sketch) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const id = (e.target as Element).closest?.('[data-draw-id]')?.getAttribute('data-draw-id') ?? ((e.target as Element).closest?.('.react-flow__renderer') ? inkAt(e) : null);
        if (!id || drawing) return;
        e.preventDefault();
        e.stopPropagation();
        commitTyping();
        // Sobre uno de varios elegidos, el menú es para todo lo elegido.
        if (manyRef.current.has(id)) {
          setMenu({ kind: 'nodes', ids: nodes.filter((x) => x.selected).map((x) => x.id), x: e.clientX, y: e.clientY });
          return;
        }
        deselectNodes();
        setSel(id);
        setMenu({ kind: 'shape', id, x: e.clientX, y: e.clientY });
      }}
      onDragOver={(e) => {
        if ([...e.dataTransfer.types].includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        const files = [...e.dataTransfer.files];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void addMedia(files, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={(c: NodeChange<Node<Data>>[]) => setNodes((ns) => applyNodeChanges(c, ns))}
        onEdgesChange={(c: EdgeChange[]) => setEdges((es) => applyEdgeChanges(c, es))}
        onConnect={(c: Connection) =>
          c.source !== c.target &&
          setEdges((es) => (es.some((e) => e.source === c.source && e.target === c.target) ? es : [...es, { id: ulid(), source: c.source, target: c.target, type: 'arrow', markerEnd: ARROW }]))
        }
        onPaneClick={(e) => {
          setSel(null);
          setMany(new Set());
          // Doble clic en el vacío: tarjeta nueva, ya escribiendo.
          if (e.detail === 2 && !sketch) add('text', flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }), { editing: true });
        }}
        onNodeClick={(e) => {
          setSel(null);
          if (!e.shiftKey && !e.ctrlKey && !e.metaKey) setMany(new Set());
        }}
        // El recuadro elige también los dibujos que abarca enteros.
        onSelectionStart={(e) => {
          boxFrom.current = toFlowPoint(e);
          setSel(null);
        }}
        onSelectionEnd={(e) => {
          const a = boxFrom.current;
          boxFrom.current = null;
          if (!a) return;
          const b = toFlowPoint(e);
          const r = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
          if (r.w * flow.getZoom() < 4 && r.h * flow.getZoom() < 4) return;
          setMany(new Set(drawingsRef.current.filter((d) => inside(drawingBox(d), r)).map((d) => d.id)));
        }}
        onNodeDragStart={(_, n, dragged) => startCarry(n, dragged)}
        onNodeDrag={(_, n) => moveCarry(n)}
        onNodeDragStop={(_, n) => {
          moveCarry(n);
          carry.current = null;
        }}
        // Lo elegido con el recuadro se arrastra por su marco.
        onSelectionDragStart={(_, ns) => ns[0] && startCarry(ns[0], ns)}
        onSelectionDrag={(_, ns) => ns[0] && moveCarry(ns[0])}
        onSelectionDragStop={(_, ns) => {
          if (ns[0]) moveCarry(ns[0]);
          carry.current = null;
        }}
        onNodeContextMenu={(e, n) => {
          e.preventDefault();
          setSel(null);
          // Sobre algo no elegido, el menú es solo para eso.
          const ids = n.selected ? nodes.filter((x) => x.selected).map((x) => x.id) : [n.id];
          if (!n.selected) setMany(new Set());
          if (!n.selected) setNodes((ns) => ns.map((x) => (x.selected === (x.id === n.id) ? x : { ...x, selected: x.id === n.id })));
          setMenu({ kind: 'nodes', ids, x: e.clientX, y: e.clientY });
        }}
        onSelectionContextMenu={(e, ns) => {
          e.preventDefault();
          setMenu({ kind: 'nodes', ids: ns.map((n) => n.id), x: e.clientX, y: e.clientY });
        }}
        onEdgeContextMenu={(e, edge) => {
          e.preventDefault();
          setEdges((es) => es.map((x) => (x.selected === (x.id === edge.id) ? x : { ...x, selected: x.id === edge.id })));
          setMenu({ kind: 'edge', id: edge.id, x: e.clientX, y: e.clientY });
        }}
        onPaneContextMenu={(e) => {
          e.preventDefault();
          setSel(null);
          setMenu({ kind: 'pane', at: flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }), x: e.clientX, y: e.clientY });
        }}
        // El orden de la lista manda: lo elegido no salta encima de lo demás.
        elevateNodesOnSelect={false}
        elevateEdgesOnSelect={false}
        // Dibujando, las tarjetas se quedan quietas y un dedo solo dibuja; el
        // lienzo se mueve con la rueda, con dos dedos o con el botón central
        // (eso lo lleva la capa de dibujo, no React Flow).
        nodesDraggable={!drawing && !sketch}
        nodesConnectable={!drawing && !sketch}
        elementsSelectable={!drawing && !sketch}
        // Con el recuadro, arrastrar en el vacío elige (también con el dedo); el
        // lienzo se mueve con la rueda, con dos dedos o con el botón central, y
        // eso lo lleva la capa de dibujo.
        panOnDrag={drawing || tool === 'box' ? false : true}
        selectionOnDrag={tool === 'box'}
        selectionMode={SelectionMode.Full}
        // Mayúsculas (o Ctrl/⌘) y clic suma o quita una tarjeta de lo elegido;
        // Mayúsculas y arrastrar en el vacío hace el recuadro.
        multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
        connectionMode={ConnectionMode.Loose}
        defaultEdgeOptions={{ type: 'arrow', markerEnd: ARROW }}
        connectionLineStyle={{ stroke: 'var(--board-edge)', strokeWidth: 1.5 }}
        zoomOnDoubleClick={false}
        deleteKeyCode={['Delete', 'Backspace']}
        minZoom={0.1}
        maxZoom={3}
        fitView={nodes.length > 0}
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
      >
        <BoardGrid grid={meta.grid} />
        <BoardNav hasNodes={nodes.length > 0} />
        {sketch && traces.length > 0 && <TraceLayer traces={traces} />}
        <StrokeCanvas ref={liveInk} index={inkIndex} drawings={drawings} erasing={erasing} drafting={!!draft} ghosts={ghostList} layersKey={layersKey} />
        <ViewportPortal>
          <svg className="lasso-path" aria-hidden>
            <path ref={lassoPath} vectorEffect="non-scaling-stroke" />
          </svg>
          <DrawLayer
            drawings={shownDrawings}
            draft={null}
            inked
            boxOf={boxOf}
            selected={sel}
            many={many}
            erasing={erasing}
            typing={typing}
            onShapeDown={onShapeDown}
            onTextEdit={editText}
            onTyping={(text) => typingRef.current && setTyping({ ...typingRef.current, text })}
            onTypingDone={commitTyping}
          />
        </ViewportPortal>
      </ReactFlow>
      {sketch ? (
        <div className="sketch-ui">
          <SketchTop
            hideCards={hideCards}
            onHideCards={setHideCards}
            penOnly={penOnly}
            onPenOnly={penSeen || TOUCH_SCREEN ? setPenOnly : undefined}
            layersOpen={layersOpen}
            onLayers={() => setLayersOpen((o) => !o)}
            traceOpen={traceOpen}
            onTrace={() => setTraceOpen((o) => !o)}
            ruler={!!ruler}
            onRuler={toggleRuler}
            grid={meta.grid ?? 'dots'}
            onGrid={(g) => setMeta((m) => ({ ...m, grid: g === 'dots' ? undefined : g }))}
            onExport={drawings.length ? exportPng : undefined}
            onExit={() => toggleSketch(false)}
          />
          {traceOpen && <TracePanel traces={traces} busy={traceBusy} onAdd={addTrace} onChange={setTraces} onClose={() => setTraceOpen(false)} />}
          {traceOpen && <TraceBoxes traces={traces} />}
          {ruler && <RulerGuide ruler={ruler} />}
          {layersOpen && (
            <LayersPanel
              layers={layers}
              active={activeLayer}
              counts={layerCounts}
              onActive={setActiveLayer}
              onChange={setLayers}
              onAdd={addLayer}
              onDelete={deleteLayer}
              onClose={() => setLayersOpen(false)}
            />
          )}
          {tool === 'lasso' && lassoBox && (
            <LassoBox
              box={lassoBox}
              count={lassoList.length}
              layers={layers}
              layer={lassoLayer}
              busy={lassoBusy}
              onDuplicate={lassoDuplicate}
              onDelete={lassoDelete}
              onColor={(color) => lassoEdit((d) => ({ ...d, color }))}
              onLayer={(id) =>
                lassoEdit((d) => {
                  const { layer: _, ...rest } = d;
                  return (id === BASE_LAYER ? rest : { ...rest, layer: id }) as Drawing;
                })
              }
            />
          )}
          <SketchTray
            prefs={sketchPrefs}
            tool={tool}
            onSlot={(i) => {
              setSketchPrefs({ ...sketchPrefsRef.current, active: i });
              pickTool('pen');
            }}
            onTool={pickTool}
          />
          <SketchWheel
            prefs={sketchPrefs}
            canUndo={hist.current.at > 0 || !sameSnap(hist.current.stack[hist.current.at], snapNow)}
            canRedo={hist.current.at < hist.current.stack.length - 1 && sameSnap(hist.current.stack[hist.current.at], snapNow)}
            onUndo={undo}
            onRedo={redo}
            // Con lo último guardado (no con lo de este render): elegir otro color
            // cambia el pincel y apunta el color en los recientes, uno tras otro.
            onSlotChange={(slot) => {
              const prefs = sketchPrefsRef.current;
              setSketchPrefs({ ...prefs, slots: prefs.slots.map((x, i) => (i === prefs.active ? slot : x)) });
              if (tool !== 'pen') pickTool('pen');
            }}
            onCorner={(corner) => setSketchPrefs({ ...sketchPrefsRef.current, corner })}
            onRecent={(c) => {
              const prefs = sketchPrefsRef.current;
              setSketchPrefs({ ...prefs, recent: [c, ...prefs.recent.filter((x) => x !== c)].slice(0, 6) });
            }}
            picking={picking}
            onPick={() => {
              if (!drawing) pickTool('pen');
              setPicking((v) => !v);
            }}
          />
          {dropped && <span className={`sketch-picked ${drawPaint(dropped.color as DrawColor).cls}`} style={{ ...drawPaint(dropped.color as DrawColor).style, left: dropped.x, top: dropped.y }} />}
        </div>
      ) : (
      <DrawBar
        onSketch={() => toggleSketch(true)}
        tool={tool}
        color={sel ? (drawings.find((d) => d.id === sel)?.color ?? style.color) : style.color}
        size={sel ? (drawings.find((d) => d.id === sel)?.size ?? style.size) : style.size}
        showStyle={(drawing && tool !== 'eraser') || !!sel}
        canUndo={hist.current.at > 0 || !sameSnap(hist.current.stack[hist.current.at], snapNow)}
        canRedo={hist.current.at < hist.current.stack.length - 1 && sameSnap(hist.current.stack[hist.current.at], snapNow)}
        onTool={pickTool}
        onColor={(color) => setStyle({ color })}
        onSize={(size) => setStyle({ size })}
        onUndo={undo}
        onRedo={redo}
        penOnly={penOnly}
        onPenOnly={penSeen || TOUCH_SCREEN ? setPenOnly : undefined}
      />
      )}
      {!nodes.length && !drawings.length && !drawing && (
        <p className="board-empty">
          {t('Doble clic para una')} <em>{t('tarjeta')}</em>{t(', o pega o suelta un archivo')}
        </p>
      )}
      {sketch ? null : count > 1 || picked.some((n) => n.type === 'group') ? (
        <nav className="board-tools surface-2" aria-label={t('Lo elegido')}>
          <span className="board-tools-count meta">{tn(count, '{n} elegido', '{n} elegidos')}</span>
          <span className="board-tools-sep" />
          {picked.some((n) => n.type === 'group') && <button onClick={() => ungroup(pickedIds)}>{t('Desagrupar')}</button>}
          {count > 1 && <button onClick={() => group(pickedIds)}>{t('Agrupar')}</button>}
          <button onClick={() => duplicate(pickedIds)}>{t('Duplicar')}</button>
          <button onClick={() => remove(pickedIds)}>{t('Borrar')}</button>
          <span className="board-tools-sep" />
          <button onClick={deselectNodes} aria-label={t('Soltar la selección')} title={t('Soltar la selección')}>
            ✕
          </button>
        </nav>
      ) : (
        <nav className="board-tools surface-2" aria-label={t('Añadir al lienzo')}>
          <button onClick={() => add('text', center(), { editing: true })}>
            <NavIcon name="card" />
            {t('Tarjeta')}
          </button>
          <button onClick={() => onPickNote((id) => add('note', center(), { noteId: id }))}>
            <NavIcon name="page" />
            {t('Nota')}
          </button>
          <button onClick={() => add('group', center(), { label: '' })}>
            <NavIcon name="group" />
            {t('Grupo')}
          </button>
          <label className="board-tools-file">
            <NavIcon name="attach" />
            {t('Archivo')}
            <input
              type="file"
              multiple
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                if (files.length) void addMedia(files, center());
              }}
            />
          </label>
          <span className="board-tools-sep" />
          <button onClick={() => flow.fitView({ padding: 0.25, maxZoom: 1, duration: 500 })}>
            <NavIcon name="fit" />
            {t('Encuadrar')}
          </button>
        </nav>
      )}
      {menu && <BoardMenu x={menu.x} y={menu.y} items={menuItems(menu)} color={menuColor(menu)} onClose={() => setMenu(null)} />}
    </div>
  );
}

export function CanvasBoard(props: Props) {
  return (
    <ReactFlowProvider>
      <Inner key={props.note.id} {...props} />
    </ReactFlowProvider>
  );
}

// ── Solo para mirar (las notas públicas) ─────────────────────────────
// El mismo lienzo, con sus tarjetas, flechas y dibujos, pero sin escribir,
// mover ni guardar nada: solo se desplaza y se acerca. `rows` son las notas
// que se pueden ver; las tarjetas de otras notas salen como no compartidas.

type ViewProps = { bodyJson: string | null; rows: NoteRow[]; onOpenNote: (id: string) => void };

function ViewInner({ bodyJson, rows, onOpenNote }: ViewProps) {
  const board = useMemo(() => parseBoard(bodyJson), [bodyJson]);
  // En el estado, para que React Flow apunte lo que mide cada tarjeta (sin eso no pinta las flechas).
  const [nodes, setNodes] = useState<Node<Data>[]>(() => toFlow(board).nodes);
  const edges = useMemo(() => toFlow(board).edges, [board]);
  useEffect(() => setNodes(toFlow(board).nodes), [board]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const flow = useReactFlow();
  const none = useMemo(() => new Set<string>(), []);
  const onBodyClick = (e: ReactMouseEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    const wiki = el.closest<HTMLElement>('a[data-wikilink]');
    if (wiki) {
      e.preventDefault();
      const name = splitWiki(wiki.dataset.target ?? '').note.trim().toLowerCase();
      const id = (wiki.dataset.id && byId.has(wiki.dataset.id) ? wiki.dataset.id : null) || [...byId.values()].find((r) => (r.title ?? '').trim().toLowerCase() === name)?.id;
      if (id) onOpenNote(id);
      return;
    }
    const a = el.closest<HTMLAnchorElement>('a[href]');
    if (a) {
      e.preventDefault();
      window.open(a.href, '_blank', 'noopener,noreferrer');
      return;
    }
    if (el instanceof HTMLInputElement && el.type === 'checkbox') e.preventDefault();
  };
  const ctx: Ctx = { rows: byId, onOpenNote, setData: () => {}, onBodyClick, readOnly: true };
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const nodeTypes = useMemo(
    () => ({
      text: (p: NodeProps<Node<Data>>) => <TextCard {...p} ctx={ctxRef.current} />,
      note: (p: NodeProps<Node<Data>>) => <NoteCard {...p} ctx={ctxRef.current} />,
      file: FileCard,
      group: (p: NodeProps<Node<Data>>) => <GroupCard {...p} ctx={ctxRef.current} />,
    }),
    [],
  );
  const edgeTypes = useMemo(() => ({ arrow: FloatingArrow }), []);
  const empty = !nodes.length && !(board.drawings ?? []).length;
  return (
    <div className="board is-view">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={(c: NodeChange<Node<Data>>[]) => setNodes((ns) => applyNodeChanges(c, ns))}
        nodesDraggable={false}
        nodesConnectable={false}
        // Las tarjetas solo tienen asas de salida: las flechas van de una a otra como en el editor.
        connectionMode={ConnectionMode.Loose}
        elementsSelectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        // Un clic (o un toque) en una tarjeta de nota la abre, si se comparte.
        onNodeClick={(_, n) => n.type === 'note' && n.data.noteId && byId.has(n.data.noteId) && onOpenNote(n.data.noteId)}
        panOnDrag
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        minZoom={0.1}
        maxZoom={3}
        fitView={!empty}
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
      >
        <BoardGrid grid={board.grid} />
        <BoardNav hasNodes={nodes.length > 0} />
        <ViewportPortal>
          <DrawLayer drawings={shownDrawings(board)} draft={null} selected={null} erasing={none} typing={null} onShapeDown={() => {}} onTextEdit={() => {}} onTyping={() => {}} onTypingDone={() => {}} still />
        </ViewportPortal>
      </ReactFlow>
      {empty && <p className="board-empty">{t('Este canvas está vacío')}</p>}
      {!empty && (
        <nav className="board-tools surface-2" aria-label={t('Lienzo')}>
          <button onClick={() => flow.fitView({ padding: 0.15, maxZoom: 1, duration: 500 })}>
            <NavIcon name="fit" />
            {t('Encuadrar')}
          </button>
        </nav>
      )}
    </div>
  );
}

export function BoardView(props: ViewProps) {
  return (
    <ReactFlowProvider>
      <ViewInner {...props} />
    </ReactFlowProvider>
  );
}
