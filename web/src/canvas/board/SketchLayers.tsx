import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '@xyflow/react';
import { t } from '../../i18n';
import { drawPaint, type DrawColor } from './draw';
import type { Grid, Layer, Trace } from './board';
import { SKETCH_COLORS } from './Sketch';

// Las capas, el lazo, el fondo y exportar del modo dibujo.

const icon = (children: ReactNode, size = 16) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
export const LAYERS_ICON = icon(
  <>
    <path d="M12 4 3.5 8.5 12 13l8.5-4.5z" />
    <path d="M3.5 12.5 12 17l8.5-4.5M3.5 16.5 12 21l8.5-4.5" />
  </>,
  18,
);
const EYE = icon(
  <>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
  </>,
);
const EYE_OFF = icon(
  <>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" opacity=".45" />
    <path d="M4 4l16 16" />
  </>,
);
const LOCK = icon(
  <>
    <rect x="5.5" y="10.5" width="13" height="9" rx="1.6" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
  </>,
);
const UNLOCK = icon(
  <>
    <rect x="5.5" y="10.5" width="13" height="9" rx="1.6" opacity=".45" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.8-1.2" opacity=".45" />
  </>,
);
const UP = icon(<path d="M7 14l5-5 5 5" />);
const DOWN = icon(<path d="M7 10l5 5 5-5" />);
const TRASH = icon(<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />);
const PLUS = icon(<path d="M12 5v14M5 12h14" />);
export const LASSO_ICON = icon(
  <>
    <path d="M7.5 15.5C4.5 14.3 3 12.5 3 10.5 3 6.9 7 4 12 4s9 2.9 9 6.5S17 17 12 17c-1 0-2-.1-2.8-.3" strokeDasharray="2.6 2.2" />
    <path d="M8 14.5c-1.3.8-1.5 2.4-.4 3.3 1 .8 2.4.4 2.7-.8" />
  </>,
  18,
);
export const GRID_ICON: Record<Grid, ReactNode> = {
  dots: icon(
    <>
      {[6, 12, 18].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r=".9" fill="currentColor" stroke="none" />))}
    </>,
    18,
  ),
  lines: icon(<path d="M4 8.5h16M4 15.5h16M8.5 4v16M15.5 4v16" />, 18),
  none: icon(<rect x="4.5" y="4.5" width="15" height="15" rx="2" />, 18),
};
export const GRID_NAME: Record<Grid, string> = { dots: 'Fondo de puntos', lines: 'Fondo cuadriculado', none: 'Fondo liso' };
export const EXPORT_ICON = icon(
  <>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
    <path d="M4.5 16v3.5h15V16" />
  </>,
  18,
);

// ── Capas ────────────────────────────────────────────────────────────

type LayersProps = {
  layers: Layer[];
  active: string;
  counts: Map<string, number>;
  onActive: (id: string) => void;
  onChange: (layers: Layer[]) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
  onClose: () => void;
};

export function LayersPanel({ layers, active, counts, onActive, onChange, onAdd, onDelete, onClose }: LayersProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const set = (id: string, patch: Partial<Layer>) =>
    onChange(
      layers.map((l) => {
        if (l.id !== id) return l;
        const next = { ...l, ...patch };
        if (!next.hidden) delete next.hidden;
        if (!next.locked) delete next.locked;
        if (next.opacity === undefined || next.opacity >= 1) delete next.opacity;
        return next;
      }),
    );
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= layers.length) return;
    const next = layers.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (ref.current?.contains(el) || el.closest?.('.sketch-layers-btn')) return;
      onClose();
      if (!el.closest?.('.sketch-ui')) {
        e.stopPropagation();
        e.preventDefault();
      }
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [onClose]);
  const cur = layers.find((l) => l.id === active);
  return (
    <div ref={ref} className="sketch-layers surface-2" role="dialog" aria-label={t('Capas')}>
      <header>
        <strong>{t('Capas')}</strong>
        <button title={t('Nueva capa')} aria-label={t('Nueva capa')} onClick={onAdd}>
          {PLUS}
        </button>
      </header>
      <ol>
        {layers
          .map((l, i) => ({ l, i }))
          .reverse()
          .map(({ l, i }) => (
            <li key={l.id} className={`${l.id === active ? 'is-on' : ''}${l.hidden ? ' is-hidden' : ''}`} onClick={() => onActive(l.id)}>
              <button className="sketch-layer-eye" title={l.hidden ? t('Enseñar') : t('Esconder')} aria-pressed={!l.hidden} onClick={(e) => (e.stopPropagation(), set(l.id, { hidden: !l.hidden }))}>
                {l.hidden ? EYE_OFF : EYE}
              </button>
              {renaming === l.id ? (
                <input
                  autoFocus
                  defaultValue={l.name}
                  maxLength={80}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    set(l.id, { name: e.target.value.trim() || l.name });
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <span className="sketch-layer-name" title={t('Doble toque para cambiar el nombre')} onDoubleClick={() => setRenaming(l.id)}>
                  {l.name}
                  <small>{counts.get(l.id) ?? 0}</small>
                </span>
              )}
              <button className="sketch-layer-lock" title={l.locked ? t('Desbloquear') : t('Bloquear')} aria-pressed={!!l.locked} onClick={(e) => (e.stopPropagation(), set(l.id, { locked: !l.locked }))}>
                {l.locked ? LOCK : UNLOCK}
              </button>
            </li>
          ))}
      </ol>
      {cur && (
        <footer>
          <label className="sketch-range">
            <span>{t('Opacidad')}</span>
            <input type="range" min={5} max={100} value={Math.round((cur.opacity ?? 1) * 100)} onChange={(e) => set(cur.id, { opacity: Number(e.target.value) / 100 })} />
            <output>{Math.round((cur.opacity ?? 1) * 100)} %</output>
          </label>
          <div className="sketch-layer-actions">
            <button title={t('Subir')} aria-label={t('Subir')} disabled={layers[layers.length - 1].id === cur.id} onClick={() => move(layers.indexOf(cur), 1)}>
              {UP}
            </button>
            <button title={t('Bajar')} aria-label={t('Bajar')} disabled={layers[0].id === cur.id} onClick={() => move(layers.indexOf(cur), -1)}>
              {DOWN}
            </button>
            <button onClick={() => setRenaming(cur.id)}>{t('Renombrar')}</button>
            <button className="is-danger" title={t('Borrar la capa y lo que tiene')} aria-label={t('Borrar capa')} disabled={layers.length < 2} onClick={() => onDelete(cur.id)}>
              {TRASH}
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}

// ── Lo elegido con el lazo: mover, escalar, girar y sus acciones ─────

export type LassoHandle = 'move' | 'scale' | 'rotate';
type LassoProps = {
  box: { minX: number; minY: number; maxX: number; maxY: number };
  count: number;
  layers: Layer[];
  layer: string | null;
  busy: boolean;
  onDuplicate: () => void;
  onDelete: () => void;
  onColor: (c: DrawColor) => void;
  onLayer: (id: string) => void;
};

export function LassoBox({ box, count, layers, layer, busy, onDuplicate, onDelete, onColor, onLayer }: LassoProps) {
  const [tx, ty, zoom] = useStore((s) => s.transform);
  const [colors, setColors] = useState(false);
  const x = box.minX * zoom + tx;
  const y = box.minY * zoom + ty;
  const w = (box.maxX - box.minX) * zoom;
  const h = (box.maxY - box.minY) * zoom;
  return (
    <>
      <div className="lasso-box" data-h="move" style={{ left: x - 6, top: y - 6, width: w + 12, height: h + 12 }}>
        <span className="lasso-h is-scale" data-h="scale" title={t('Cambiar el tamaño')} />
        <span className="lasso-h is-rotate" data-h="rotate" title={t('Girar (con Mayúsculas, de 15 en 15°)')} />
      </div>
      {!busy && (
        // Debajo de lo elegido (encima, el asa de girar); si no cabe, arriba.
        <div className="lasso-bar surface-2" style={{ left: x + w / 2, top: y + h + 70 < window.innerHeight - 120 ? y + h + 18 : Math.max(56, y - 100) }}>
          <span className="lasso-count">{count}</span>
          <button onClick={onDuplicate}>{t('Duplicar')}</button>
          <span className="lasso-colors">
            <button className={colors ? 'is-on' : ''} onClick={() => setColors((c) => !c)}>
              {t('Color')}
            </button>
            {colors && (
              <span className="lasso-swatches surface-2">
                {SKETCH_COLORS.map((c) => {
                  const p = drawPaint(c);
                  return (
                    <button key={c} className={`draw-swatch ${p.cls}`} style={p.style} title={c === 'ink' ? t('Tinta') : c} onClick={() => (onColor(c), setColors(false))}>
                      <span />
                    </button>
                  );
                })}
              </span>
            )}
          </span>
          {layers.length > 1 && (
            <select value={layer ?? ''} title={t('Pasar a otra capa')} onChange={(e) => e.target.value && onLayer(e.target.value)}>
              {layer === null && <option value="">{t('Varias capas')}</option>}
              {layers
                .slice()
                .reverse()
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </select>
          )}
          <button className="is-danger" onClick={onDelete}>
            {t('Borrar')}
          </button>
        </div>
      )}
    </>
  );
}

// ── Calco: imágenes debajo del dibujo ────────────────────────────────

export const TRACE_ICON = icon(
  <>
    <rect x="3.5" y="5" width="17" height="14" rx="2" />
    <path d="M3.5 16l5-5 4 4 2.5-2.5 5.5 5.5" />
    <circle cx="15.5" cy="9.5" r="1.6" />
  </>,
  18,
);
const PIN = icon(<path d="M9 4h6M10 4v6l-3 4h10l-3-4V4M12 14v6" />);

/** Las imágenes para calcar, debajo de las tarjetas y del dibujo (no se tocan). */
export function TraceLayer({ traces }: { traces: Trace[] }) {
  const [tx, ty, zoom] = useStore((s) => s.transform);
  return (
    <div className="draw-traces" aria-hidden>
      {traces.map((tr) => (
        <img
          key={tr.id}
          src={tr.src}
          alt=""
          draggable={false}
          style={{ left: tr.x * zoom + tx, top: tr.y * zoom + ty, width: tr.w * zoom, height: tr.h * zoom, opacity: tr.opacity ?? 0.5 }}
        />
      ))}
    </div>
  );
}

/** Las asas de los calcos sin fijar: arrastrar mueve, la esquina cambia el tamaño. */
export function TraceBoxes({ traces }: { traces: Trace[] }) {
  const [tx, ty, zoom] = useStore((s) => s.transform);
  return (
    <>
      {traces
        .filter((tr) => !tr.locked)
        .map((tr) => (
          <div
            key={tr.id}
            className="trace-box"
            data-trace={tr.id}
            data-h="move"
            title={t('Arrastra para mover; fíjala en el panel de calco')}
            style={{ left: tr.x * zoom + tx, top: tr.y * zoom + ty, width: tr.w * zoom, height: tr.h * zoom }}
          >
            <span className="lasso-h is-scale" data-h="scale" title={t('Cambiar el tamaño')} />
          </div>
        ))}
    </>
  );
}

type TraceProps = {
  traces: Trace[];
  busy: boolean;
  onAdd: (file: File) => void;
  onChange: (traces: Trace[]) => void;
  onClose: () => void;
};

export function TracePanel({ traces, busy, onAdd, onChange, onClose }: TraceProps) {
  const ref = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const set = (id: string, patch: Partial<Trace>) =>
    onChange(
      traces.map((tr) => {
        if (tr.id !== id) return tr;
        const next = { ...tr, ...patch };
        if (!next.locked) delete next.locked;
        return next;
      }),
    );
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (ref.current?.contains(el) || el.closest?.('.sketch-trace-btn, .trace-box')) return;
      onClose();
      if (!el.closest?.('.sketch-ui')) {
        e.stopPropagation();
        e.preventDefault();
      }
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [onClose]);
  return (
    <div ref={ref} className="sketch-layers sketch-traces surface-2" role="dialog" aria-label={t('Calco')}>
      <header>
        <strong>{t('Calco')}</strong>
        <button title={t('Añadir una imagen para calcar')} aria-label={t('Añadir imagen')} disabled={busy} onClick={() => file.current?.click()}>
          {PLUS}
        </button>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) onAdd(f);
          }}
        />
      </header>
      {!traces.length && <p className="sketch-traces-empty">{busy ? t('Subiendo…') : t('Pon una imagen debajo del dibujo para calcarla. Solo se ve en el modo dibujo.')}</p>}
      <ol>
        {traces
          .slice()
          .reverse()
          .map((tr) => (
            <li key={tr.id} className="sketch-trace">
              <img src={tr.src} alt="" />
              <input type="range" min={5} max={100} title={t('Opacidad')} aria-label={t('Opacidad')} value={Math.round((tr.opacity ?? 0.5) * 100)} onChange={(e) => set(tr.id, { opacity: Number(e.target.value) / 100 })} />
              <button className={tr.locked ? 'is-on' : ''} title={tr.locked ? t('Soltar para moverla') : t('Fijar (ya no se mueve)')} aria-pressed={!!tr.locked} onClick={() => set(tr.id, { locked: !tr.locked })}>
                {tr.locked ? PIN : UNLOCK}
              </button>
              <button className="is-danger" title={t('Quitar la imagen')} aria-label={t('Quitar')} onClick={() => onChange(traces.filter((x) => x.id !== tr.id))}>
                {TRASH}
              </button>
            </li>
          ))}
      </ol>
    </div>
  );
}

// ── Regla: el lápiz que empieza junto a un borde lo sigue recto ──────

export type Ruler = { cx: number; cy: number; angle: number; len: number };
/** Medio ancho de la regla, en px de pantalla. */
export const RULER_HALF = 30;
/** A cuánto del borde (en px de pantalla) el trazo se pega a él. */
export const RULER_SNAP = 26;

export const RULER_ICON = icon(
  <>
    <path d="M3.5 15.5 15.5 3.5l5 5-12 12z" />
    <path d="M7 12l2 2M9.5 9.5l1.5 1.5M12 7l2 2M14.5 4.5l1.5 1.5" />
  </>,
  18,
);

/** La regla, encima del lienzo: el cuerpo la mueve y los extremos la giran. */
export function RulerGuide({ ruler }: { ruler: Ruler }) {
  const [tx, ty, zoom] = useStore((s) => s.transform);
  const x = ruler.cx * zoom + tx;
  const y = ruler.cy * zoom + ty;
  const w = ruler.len * zoom;
  const deg = ((((ruler.angle * 180) / Math.PI) % 180) + 180) % 180;
  // Rayitas cada 10 px del lienzo (cada 50, más largas), si caben.
  const step = zoom * 10 >= 6 ? 10 : zoom * 50 >= 6 ? 50 : 250;
  const ticks: number[] = [];
  for (let v = 0; v <= ruler.len; v += step) ticks.push(v);
  return (
    <div className="ruler" data-h="ruler-move" style={{ left: x, top: y, width: w, height: RULER_HALF * 2, translate: `${-w / 2}px ${-RULER_HALF}px`, rotate: `${ruler.angle}rad` }}>
      <svg width={w} height={RULER_HALF * 2} aria-hidden>
        {ticks.map((v) => {
          const big = v % (step * 5) === 0;
          return <line key={v} x1={v * zoom} x2={v * zoom} y1={0} y2={big ? 12 : 6} />;
        })}
        {ticks.map((v) => {
          const big = v % (step * 5) === 0;
          return <line key={`b${v}`} x1={v * zoom} x2={v * zoom} y1={RULER_HALF * 2} y2={RULER_HALF * 2 - (big ? 12 : 6)} />;
        })}
      </svg>
      <span className="ruler-angle" style={{ rotate: `${-ruler.angle}rad` }}>
        {Math.round(deg * 10) / 10}°
      </span>
      <span className="ruler-end is-a" data-h="ruler-rotate-a" title={t('Girar (se queda en 0°, 15°, 30°, 45°…)')} />
      <span className="ruler-end is-b" data-h="ruler-rotate-b" title={t('Girar (se queda en 0°, 15°, 30°, 45°…)')} />
    </div>
  );
}
