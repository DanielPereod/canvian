import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { getStroke } from 'perfect-freehand';
import { ColorPick } from '../ColorPick';
import { t } from '../../i18n';
import { BRUSH_FEEL, BRUSHES, drawPaint, nearestSize, type Brush, type DrawColor, type Tool } from './draw';
import type { Grid } from './board';
import { EXPORT_ICON, GRID_ICON, GRID_NAME, LASSO_ICON, LAYERS_ICON, RULER_ICON, TRACE_ICON } from './SketchLayers';

// El modo dibujo: el canvas se vuelve un cuaderno de bocetos. Las tarjetas se
// quedan atenuadas y quietas, y la barra de siempre deja sitio a:
// - la bandeja: pinceles guardados (cada uno con su color, grosor y opacidad),
//   la goma, la goma que corta, elegir y texto;
// - la rueda: deshacer, rehacer y, en el centro, el pincel en uso (al tocarlo
//   se abre su estilo). Se arrastra a cualquier esquina;
// - arriba, esconder las tarjetas, solo lápiz y salir.

export type Slot = { brush: Brush; color: DrawColor; w: number; op: number };

// Colores fijos (no cambian con el tema), salvo la tinta, que sí.
export const SKETCH_COLORS: DrawColor[] = ['ink', '#5b5b5b', '#a3a3a3', '#ffffff', '#d63c3c', '#f08a24', '#f5c400', '#3fa34d', '#1f9e9a', '#2f6fd6', '#7a4fd6', '#d6418f'];

const DEFAULT_SLOTS: Slot[] = [
  { brush: 'pen', color: 'ink', w: 3, op: 1 },
  { brush: 'pencil', color: '#5b5b5b', w: 2, op: 0.9 },
  { brush: 'marker', color: '#d63c3c', w: 8, op: 1 },
  { brush: 'highlighter', color: '#f5c400', w: 22, op: 0.35 },
  { brush: 'nib', color: 'ink', w: 10, op: 1 },
];

const KEY = 'canvian:sketch';
export type SketchPrefs = { slots: Slot[]; active: number; corner: Corner; recent: string[] };
type Corner = 'br' | 'bl' | 'tr' | 'tl';

const okSlot = (s: unknown): s is Slot => {
  const x = s as Slot;
  return !!x && BRUSHES.includes(x.brush) && typeof x.color === 'string' && typeof x.w === 'number' && x.w > 0 && x.w <= 200 && typeof x.op === 'number' && x.op > 0 && x.op <= 1;
};

export function loadSketch(): SketchPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (v && Array.isArray(v.slots) && v.slots.length === DEFAULT_SLOTS.length && v.slots.every(okSlot))
      return {
        slots: v.slots,
        active: Number.isInteger(v.active) && v.active >= 0 && v.active < v.slots.length ? v.active : 0,
        corner: ['br', 'bl', 'tr', 'tl'].includes(v.corner) ? v.corner : 'br',
        recent: Array.isArray(v.recent) ? v.recent.filter((c: unknown) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 6) : [],
      };
  } catch {
    // Sin almacenamiento local: los de siempre.
  }
  return { slots: DEFAULT_SLOTS, active: 0, corner: 'br', recent: [] };
}
export function saveSketch(p: SketchPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* solo para esta vez */
  }
}

/** El estilo de un trazo nuevo con un pincel de la bandeja. */
export const slotStyle = (s: Slot) => ({ brush: s.brush, color: s.color, w: s.w, op: s.op, size: nearestSize(s.w) });

// ── Iconos ───────────────────────────────────────────────────────────

const icon = (children: ReactNode, size = 18) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const BRUSH_ICON: Record<Brush, ReactNode> = {
  pen: <path d="M4.5 19.5l1-4.2L16 4.8l3.2 3.2L8.7 18.5zM14 6.8l3.2 3.2" />,
  nib: (
    <>
      <path d="M5 19l2.2-6.6L15.5 4.1l4.4 4.4-8.3 8.3z" />
      <path d="M5 19l4.6-4.6M11 11.5a1.2 1.2 0 1 0 1.7 1.7" />
    </>
  ),
  pencil: (
    <>
      <path d="M5 19l1.2-4.6L16.5 4.1a1.6 1.6 0 0 1 2.3 0l1.1 1.1a1.6 1.6 0 0 1 0 2.3L9.6 17.8z" />
      <path d="M6.2 14.4l3.4 3.4M5 19l2-.5" />
    </>
  ),
  marker: (
    <>
      <path d="M8 16l-3 4h5l1.5-2" />
      <path d="M8 16l2.5 2.5L20 9a2 2 0 0 0 0-2.8l-.7-.7a2 2 0 0 0-2.8 0z" />
    </>
  ),
  highlighter: (
    <>
      <path d="M9 15l-4 5h6l1-2" />
      <path d="M9 15l3 3 8-8-3-3z" />
      <path d="M15 5l4 4" />
    </>
  ),
};
const BRUSH_NAME: Record<Brush, string> = { pen: 'Bolígrafo', nib: 'Pluma', pencil: 'Lápiz', marker: 'Rotulador', highlighter: 'Resaltador' };

const ERASER = icon(<path d="M9 19.5h10M6 15.5l8.6-8.6a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L11 18.5H9z" />);
const CUT = icon(
  <>
    <path d="M9 19.5h10M6 15.5l8.6-8.6a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L11 18.5H9z" />
    <path d="M10.5 11l3.5 3.5" strokeDasharray="1.5 2" />
  </>,
);
const SELECT = icon(<path d="M6.5 4 18 10.2l-5.3 1.7-2.3 5.4z" />);
const TEXT = icon(<path d="M6 6.5h12M12 6.5V19" />);
const UNDO = icon(<path d="M9 13.5 4.5 9 9 4.5M4.5 9h9.5a5.5 5.5 0 0 1 0 11H11" />);
const REDO = icon(<path d="M15 13.5 19.5 9 15 4.5M19.5 9H10a5.5 5.5 0 0 0 0 11h3" />);

// Una muestra del trazo de un pincel, con su forma de verdad.
function Sample({ slot, width = 120, height = 36 }: { slot: Slot; width?: number; height?: number }) {
  const d = useMemo(() => {
    const pts: number[][] = [];
    for (let i = 0; i <= 24; i++) {
      const x = 10 + ((width - 20) * i) / 24;
      pts.push([x, height / 2 + Math.sin((i / 24) * Math.PI * 2) * (height / 2 - 4 - Math.min(slot.w, height / 2) / 2), 0.3 + 0.6 * Math.sin((i / 24) * Math.PI)]);
    }
    const o = getStroke(pts, { size: Math.min(slot.w, height - 6), ...BRUSH_FEEL[slot.brush], simulatePressure: false, last: true });
    return o.length ? 'M' + o.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L') + 'Z' : '';
  }, [slot.brush, slot.w, width, height]);
  const paint = drawPaint(slot.color);
  return (
    <svg className={`sketch-sample ${paint.cls}`} style={paint.style} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <path d={d} fill="var(--draw-c)" opacity={slot.op} />
    </svg>
  );
}

const Dot = ({ slot }: { slot: Slot }) => {
  const paint = drawPaint(slot.color);
  const size = Math.max(5, Math.min(13, 4 + Math.sqrt(slot.w) * 2.2));
  return <span className={`sketch-dot ${paint.cls}`} style={{ ...paint.style, width: size, height: size, opacity: Math.max(0.35, slot.op) }} />;
};

// ── Bandeja ──────────────────────────────────────────────────────────

type TrayProps = {
  prefs: SketchPrefs;
  tool: Tool;
  onSlot: (i: number) => void;
  onTool: (t: Tool) => void;
};

export function SketchTray({ prefs, tool, onSlot, onTool }: TrayProps) {
  return (
    <nav className="sketch-tray surface-2" aria-label={t('Pinceles')}>
      {prefs.slots.map((s, i) => {
        const on = tool === 'pen' && prefs.active === i;
        return (
          <button
            key={i}
            className={`sketch-slot${on ? ' is-on' : ''}`}
            title={`${t(BRUSH_NAME[s.brush])} · ${Math.round(s.w * 10) / 10} px`}
            aria-label={t(BRUSH_NAME[s.brush])}
            aria-pressed={on}
            onClick={() => onSlot(i)}
          >
            {icon(BRUSH_ICON[s.brush], 16)}
            <Dot slot={s} />
          </button>
        );
      })}
      <span className="draw-rail-sep" />
      <button className={tool === 'eraser' ? 'is-on' : ''} title={t('Goma: borra trazos enteros')} aria-label={t('Goma')} aria-pressed={tool === 'eraser'} onClick={() => onTool('eraser')}>
        {ERASER}
      </button>
      <button className={tool === 'cut' ? 'is-on' : ''} title={t('Goma que corta: borra solo por donde pasa')} aria-label={t('Goma que corta')} aria-pressed={tool === 'cut'} onClick={() => onTool('cut')}>
        {CUT}
      </button>
      <button className={tool === 'lasso' ? 'is-on' : ''} title={t('Lazo: rodea trazos para moverlos, girarlos o cambiarles el tamaño')} aria-label={t('Lazo')} aria-pressed={tool === 'lasso'} onClick={() => onTool('lasso')}>
        {LASSO_ICON}
      </button>
      <button className={tool === 'select' ? 'is-on' : ''} title={t('Elegir y mover')} aria-label={t('Elegir')} aria-pressed={tool === 'select'} onClick={() => onTool('select')}>
        {SELECT}
      </button>
      <button className={tool === 'text' ? 'is-on' : ''} title={t('Texto')} aria-label={t('Texto')} aria-pressed={tool === 'text'} onClick={() => onTool('text')}>
        {TEXT}
      </button>
    </nav>
  );
}

// ── Rueda ────────────────────────────────────────────────────────────

type WheelProps = {
  prefs: SketchPrefs;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSlotChange: (s: Slot) => void;
  onCorner: (c: Corner) => void;
  onRecent: (c: string) => void;
  picking: boolean;
  onPick: () => void;
};

export function SketchWheel({ prefs, canUndo, canRedo, onUndo, onRedo, onSlotChange, onCorner, onRecent, picking, onPick }: WheelProps) {
  const [open, setOpen] = useState(false);
  const slot = prefs.slots[prefs.active];
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null);

  // Arrastrar la rueda (por su borde) la lleva a la esquina más cercana.
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest('button, .sketch-panel')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.hypot(dx, dy) > 4) d.moved = true;
    if (d.moved) setOffset({ x: dx, y: dy });
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    setOffset(null);
    if (!d?.moved) return;
    const host = ref.current?.closest('.board')?.getBoundingClientRect();
    if (!host) return;
    const right = e.clientX > host.left + host.width / 2;
    const bottom = e.clientY > host.top + host.height / 2;
    onCorner(`${bottom ? 'b' : 't'}${right ? 'r' : 'l'}` as Corner);
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node) || (e.target as HTMLElement).closest?.('.color-pop')) return;
      setOpen(false);
      // Tocar fuera solo cierra el panel: no deja un punto en el lienzo.
      if (!(e.target as HTMLElement).closest?.('.sketch-ui')) {
        e.stopPropagation();
        e.preventDefault();
      }
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);

  return (
    <div
      ref={ref}
      className={`sketch-wheel is-${prefs.corner}${offset ? ' is-dragging' : ''}`}
      style={offset ? { translate: `${offset.x}px ${offset.y}px` } : undefined}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {open && (
        <SketchPanel
          slot={slot}
          recent={prefs.recent}
          onChange={onSlotChange}
          onRecent={onRecent}
          picking={picking}
          onPick={() => {
            onPick();
            setOpen(false);
          }}
        />
      )}
      <div className="sketch-ring surface-2" title={t('Arrastra el borde para llevarla a otra esquina')}>
        <button className="sketch-ring-undo" title={`${t('Deshacer')} (Ctrl Z)`} aria-label={t('Deshacer')} disabled={!canUndo} onClick={onUndo}>
          {UNDO}
        </button>
        <button className={`sketch-ring-core${open ? ' is-on' : ''}`} title={t('Pincel, color, grosor y opacidad')} aria-label={t('Estilo del pincel')} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {icon(BRUSH_ICON[slot.brush], 15)}
          <Dot slot={slot} />
        </button>
        <button className="sketch-ring-redo" title={`${t('Rehacer')} (Ctrl ⇧ Z)`} aria-label={t('Rehacer')} disabled={!canRedo} onClick={onRedo}>
          {REDO}
        </button>
      </div>
    </div>
  );
}

// Grosor en una barra que va más fina abajo: de 0,5 a 60 px.
const W_MIN = 0.5;
const W_MAX = 60;
const toSlider = (w: number) => Math.round((Math.log(w / W_MIN) / Math.log(W_MAX / W_MIN)) * 1000);
const fromSlider = (v: number) => Math.round(W_MIN * Math.pow(W_MAX / W_MIN, v / 1000) * 10) / 10;

type PanelProps = { slot: Slot; recent: string[]; onChange: (s: Slot) => void; onRecent: (c: string) => void; picking: boolean; onPick: () => void };

const DROPPER = icon(
  <>
    <path d="M14.5 5.5l4 4M16.6 3.4a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8l-2.3 2.3-4-4z" />
    <path d="M13.5 8.5 5.6 16.4 5 19l2.6-.6 7.9-7.9" />
  </>,
);

function SketchPanel({ slot, recent, onChange, onRecent, picking, onPick }: PanelProps) {
  const set = (patch: Partial<Slot>) => onChange({ ...slot, ...patch });
  const colors = [...SKETCH_COLORS, ...recent.filter((c) => !SKETCH_COLORS.includes(c as DrawColor))] as DrawColor[];
  return (
    <div className="sketch-panel surface-2" role="dialog" aria-label={t('Estilo del pincel')}>
      <Sample slot={slot} width={220} height={44} />
      <div className="sketch-brushes" role="radiogroup" aria-label={t('Pincel')}>
        {BRUSHES.map((b) => (
          <button
            key={b}
            role="radio"
            aria-checked={slot.brush === b}
            className={slot.brush === b ? 'is-on' : ''}
            title={t(BRUSH_NAME[b])}
            onClick={() =>
              set({
                brush: b,
                ...(b === 'highlighter' && slot.brush !== 'highlighter' ? { op: 0.35, w: Math.max(slot.w, 14) } : {}),
                ...(slot.brush === 'highlighter' && b !== 'highlighter' ? { op: 1 } : {}),
                // La pluma necesita cuerpo para que se note la presión.
                ...(b === 'nib' && slot.brush !== 'nib' ? { w: Math.max(slot.w, 10) } : {}),
              })
            }
          >
            {icon(BRUSH_ICON[b])}
            <span>{t(BRUSH_NAME[b])}</span>
          </button>
        ))}
      </div>
      <label className="sketch-range">
        <span>{t('Grosor')}</span>
        <input type="range" min={0} max={1000} value={toSlider(slot.w)} onChange={(e) => set({ w: fromSlider(Number(e.target.value)) })} />
        <output>{slot.w} px</output>
      </label>
      <label className="sketch-range">
        <span>{t('Opacidad')}</span>
        <input type="range" min={5} max={100} value={Math.round(slot.op * 100)} onChange={(e) => set({ op: Number(e.target.value) / 100 })} />
        <output>{Math.round(slot.op * 100)} %</output>
      </label>
      <div className="sketch-colors" role="radiogroup" aria-label={t('Color')}>
        {colors.map((c) => {
          const paint = drawPaint(c);
          return (
            <button
              key={c}
              role="radio"
              aria-checked={slot.color === c}
              className={`draw-swatch ${paint.cls}${slot.color === c ? ' is-on' : ''}`}
              style={paint.style}
              title={c === 'ink' ? t('Tinta (cambia con el tema)') : c}
              onClick={() => set({ color: c })}
            >
              <span />
            </button>
          );
        })}
        <ColorPick
          className="draw-swatch"
          side="left"
          value={slot.color.startsWith('#') && !colors.includes(slot.color) ? slot.color : null}
          onPick={(c) => {
            if (!c) return;
            set({ color: c as DrawColor });
            onRecent(c);
          }}
        />
        <button className={`sketch-dropper${picking ? ' is-on' : ''}`} title={t('Cuentagotas: toca un trazo para usar su color (I, o mantén el dedo)')} aria-label={t('Cuentagotas')} aria-pressed={picking} onClick={onPick}>
          {DROPPER}
        </button>
      </div>
    </div>
  );
}

// ── Arriba: tarjetas, solo lápiz y salir ─────────────────────────────

type TopProps = {
  hideCards: boolean;
  onHideCards: (on: boolean) => void;
  penOnly?: boolean;
  onPenOnly?: (on: boolean) => void;
  layersOpen: boolean;
  onLayers: () => void;
  grid: Grid;
  onGrid: (g: Grid) => void;
  onExport?: () => void;
  traceOpen: boolean;
  onTrace: () => void;
  ruler: boolean;
  onRuler: () => void;
  onExit: () => void;
};

const NEXT_GRID: Record<Grid, Grid> = { dots: 'lines', lines: 'none', none: 'dots' };

export function SketchTop({ hideCards, onHideCards, penOnly, onPenOnly, layersOpen, onLayers, grid, onGrid, onExport, traceOpen, onTrace, ruler, onRuler, onExit }: TopProps) {
  return (
    <div className="sketch-top surface-2">
      <button className={`sketch-layers-btn${layersOpen ? ' is-on' : ''}`} aria-expanded={layersOpen} title={t('Capas')} aria-label={t('Capas')} onClick={onLayers}>
        {LAYERS_ICON}
      </button>
      <button className={ruler ? 'is-on' : ''} aria-pressed={ruler} title={`${t('Regla: el trazo que empieza junto a un borde lo sigue recto')} (R)`} aria-label={t('Regla')} onClick={onRuler}>
        {RULER_ICON}
      </button>
      <button className={`sketch-trace-btn${traceOpen ? ' is-on' : ''}`} aria-expanded={traceOpen} title={t('Calco: una imagen debajo del dibujo')} aria-label={t('Calco')} onClick={onTrace}>
        {TRACE_ICON}
      </button>
      <button title={`${t(GRID_NAME[grid])} · ${t('toca para cambiar')}`} aria-label={t(GRID_NAME[grid])} onClick={() => onGrid(NEXT_GRID[grid])}>
        {GRID_ICON[grid]}
      </button>
      {onExport && (
        <button title={t('Guardar el dibujo como imagen (PNG)')} aria-label={t('Exportar a PNG')} onClick={onExport}>
          {EXPORT_ICON}
        </button>
      )}
      <span className="sketch-top-sep" />
      <button className={hideCards ? 'is-on' : ''} aria-pressed={hideCards} title={hideCards ? t('Enseñar las tarjetas') : t('Esconder las tarjetas')} onClick={() => onHideCards(!hideCards)}>
        {icon(
          <>
            <rect x="4" y="5" width="11" height="8" rx="1.5" />
            <rect x="9" y="11" width="11" height="8" rx="1.5" />
            {hideCards && <path d="M3.5 3.5l17 17" />}
          </>,
        )}
      </button>
      {onPenOnly && (
        <button className={penOnly ? 'is-on' : ''} aria-pressed={!!penOnly} title={penOnly ? t('Solo lápiz: el dedo mueve el lienzo') : t('Dibujar también con el dedo')} onClick={() => onPenOnly(!penOnly)}>
          {icon(
            <>
              <path d="M8 12.5V6.2a1.3 1.3 0 0 1 2.6 0V11M10.6 10.5V4.8a1.3 1.3 0 0 1 2.6 0v5.7M13.2 10.5V6a1.3 1.3 0 0 1 2.6 0v6M15.8 11.5V9a1.3 1.3 0 0 1 2.6 0v5a6 6 0 0 1-6 6h-.6a6 6 0 0 1-4.6-2.2L4.8 15a1.4 1.4 0 0 1 2-1.9L8 14.3" />
              {penOnly && <path d="M3.5 3.5l17 17" />}
            </>,
          )}
        </button>
      )}
      <span className="sketch-top-sep" />
      <button className="sketch-exit" title={`${t('Salir del modo dibujo')} (D)`} onClick={onExit}>
        {t('Hecho')}
      </button>
    </div>
  );
}

/** El botón para entrar en el modo dibujo. */
export const SKETCH_ICON = icon(
  <>
    <path d="M14.5 4.5l5 5L10 19H5v-5z" />
    <path d="M12.5 6.5l5 5" />
    <path d="M4 21h16" />
  </>,
);
