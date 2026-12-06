import { getStroke } from 'perfect-freehand';
import rough from 'roughjs';

// Lo dibujado a mano encima de un lienzo, al estilo de Excalidraw: trazos
// libres, líneas, flechas, rectángulos, elipses y textos sueltos. Se guarda en
// el mismo JSON Canvas de la nota, en `drawings`, con coordenadas del lienzo,
// así que se mueve y se acerca con él.

export const DRAW_COLORS = ['ink', 'accent', 'red', 'orange', 'green', 'blue'] as const;
// Uno de los de la paleta (siguen al tema) o uno propio, #rrggbb.
export type DrawColor = (typeof DRAW_COLORS)[number] | `#${string}`;
export const isDrawColor = (c: unknown): c is DrawColor =>
  typeof c === 'string' && ((DRAW_COLORS as readonly string[]).includes(c) || /^#[0-9a-f]{6}$/i.test(c));
// La clase y el estilo con los que se pinta un color.
export const drawPaint = (c: DrawColor) =>
  c.startsWith('#') ? { cls: 'draw-c-own', style: { '--draw-c': c } as Record<string, string> } : { cls: `draw-c-${c}`, style: undefined };
export type DrawSize = 1 | 2 | 3;
export const DRAW_SIZES: DrawSize[] = [1, 2, 3];

type Style = { color: DrawColor; size: DrawSize };
export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse';

// Los pinceles del modo dibujo (sin `brush`, el bolígrafo de siempre).
export const BRUSHES = ['pen', 'pencil', 'marker', 'highlighter'] as const;
export type Brush = (typeof BRUSHES)[number];

export type Drawing =
  // pts: x, y y presión, de tres en tres. `pr`: la presión es la del lápiz.
  // Del modo dibujo: `brush`, `w` (grosor libre, en px del lienzo; manda sobre
  // `size`) y `op` (opacidad, de 0,05 a 1).
  | ({ id: string; kind: 'pen'; pts: number[]; pr?: 1; brush?: Brush; w?: number; op?: number } & Style)
  | ({ id: string; kind: ShapeKind; x1: number; y1: number; x2: number; y2: number; seed: number } & Style)
  | ({ id: string; kind: 'text'; x: number; y: number; text: string } & Style);

// `box`: arrastrar en el vacío hace un recuadro que elige lo que abarca.
// `cut`: la goma que corta (borra solo por donde pasa; ver splitPen).
export type Tool = 'select' | 'box' | 'pen' | ShapeKind | 'text' | 'eraser' | 'cut';

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

// Lo que llega del servidor se revisa: lo que no se entiende se descarta.
export function cleanDrawings(v: unknown): Drawing[] {
  if (!Array.isArray(v)) return [];
  return v.filter((d): d is Drawing => {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string') return false;
    if (!isDrawColor(d.color) || !DRAW_SIZES.includes(d.size)) return false;
    if (d.kind === 'pen')
      return (
        Array.isArray(d.pts) &&
        d.pts.length >= 3 &&
        d.pts.every(num) &&
        (d.brush === undefined || BRUSHES.includes(d.brush)) &&
        (d.w === undefined || (num(d.w) && d.w > 0 && d.w <= 200)) &&
        (d.op === undefined || (num(d.op) && d.op > 0 && d.op <= 1))
      );
    if (d.kind === 'text') return num(d.x) && num(d.y) && typeof d.text === 'string';
    return ['line', 'arrow', 'rect', 'ellipse'].includes(d.kind) && [d.x1, d.y1, d.x2, d.y2, d.seed].every(num);
  });
}

// Grosor de cada tamaño: trazo de las formas, diámetro del lápiz y letra.
export const strokeWidth = (s: DrawSize) => [0, 1.6, 3, 5.5][s];
export const penWidth = (s: DrawSize) => [0, 4, 8, 15][s];
/** El grosor de un trazo libre: el suyo, si lo eligió en el modo dibujo. */
export const strokeDiameter = (d: { size: DrawSize; w?: number }) => d.w ?? penWidth(d.size);
/** El tamaño fijo más cercano a un grosor libre (para quien no entienda `w`). */
export const nearestSize = (w: number): DrawSize => (w < 6 ? 1 : w < 11.5 ? 2 : 3);
/** La opacidad con la que se pinta un trazo. */
export const inkOpacity = (d: Drawing) => (d.kind === 'pen' ? (d.op ?? (d.brush === 'highlighter' ? 0.35 : 1)) : 1);
export const fontSize = (s: DrawSize) => [0, 18, 26, 40][s];

const r1 = (n: number) => Math.round(n * 10) / 10;

// Al guardar, sin decimales de más: el lienzo entero va en un solo campo.
export function tidy(d: Drawing): Drawing {
  if (d.kind === 'pen') return { ...d, pts: d.pts.map((n, i) => (i % 3 === 2 ? Math.round(n * 100) / 100 : r1(n))) };
  if (d.kind === 'text') return { ...d, x: r1(d.x), y: r1(d.y) };
  return { ...d, x1: r1(d.x1), y1: r1(d.y1), x2: r1(d.x2), y2: r1(d.y2) };
}

export function translate(d: Drawing, dx: number, dy: number): Drawing {
  if (d.kind === 'pen') return { ...d, pts: d.pts.map((n, i) => (i % 3 === 0 ? n + dx : i % 3 === 1 ? n + dy : n)) };
  if (d.kind === 'text') return { ...d, x: d.x + dx, y: d.y + dy };
  return { ...d, x1: d.x1 + dx, y1: d.y1 + dy, x2: d.x2 + dx, y2: d.y2 + dy };
}

// El recuadro que ocupa un dibujo (el de un texto, aproximado).
export function drawingBox(d: Drawing): { x: number; y: number; w: number; h: number } {
  if (d.kind === 'text') {
    const fs = fontSize(d.size);
    const lines = d.text.split('\n');
    return { x: d.x, y: d.y - fs, w: Math.max(...lines.map((l) => l.length)) * fs * 0.55, h: lines.length * fs * 1.25 };
  }
  const xs = d.kind === 'pen' ? d.pts.filter((_, i) => i % 3 === 0) : [d.x1, d.x2];
  const ys = d.kind === 'pen' ? d.pts.filter((_, i) => i % 3 === 1) : [d.y1, d.y2];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// ── Trazo libre: perfect-freehand da el contorno de una pincelada ─────

function outline(points: number[][]): string {
  if (!points.length) return '';
  const avg = (a: number, b: number) => (a + b) / 2;
  let d = `M${points[0][0].toFixed(2)},${points[0][1].toFixed(2)} Q`;
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % points.length];
    d += `${x0.toFixed(2)},${y0.toFixed(2)} ${avg(x0, x1).toFixed(2)},${avg(y0, y1).toFixed(2)} `;
  }
  return d + 'Z';
}

function penPoints(pts: number[]) {
  const out: number[][] = [];
  for (let i = 0; i + 2 < pts.length; i += 3) out.push([pts[i], pts[i + 1], pts[i + 2]]);
  return out;
}

// Cómo responde cada pincel a la presión y a la velocidad.
const BRUSH_FEEL: Record<Brush, { thinning: number; smoothing: number; streamline: number }> = {
  // Bolígrafo: se adelgaza con poca presión (el de siempre).
  pen: { thinning: 0.55, smoothing: 0.5, streamline: 0.45 },
  // Lápiz: fino y nervioso, cambia poco de grosor; lleva grano al pintarse.
  pencil: { thinning: 0.25, smoothing: 0.35, streamline: 0.3 },
  // Rotulador y resaltador: el mismo grosor de principio a fin, muy suaves.
  marker: { thinning: 0, smoothing: 0.6, streamline: 0.55 },
  highlighter: { thinning: 0, smoothing: 0.6, streamline: 0.6 },
};

// ── Formas: rough.js les da el aire de dibujo a mano ──────────────────

const gen = rough.generator();
const cache = new WeakMap<Drawing, string[]>();

function arrowHead(d: { x1: number; y1: number; x2: number; y2: number; size: DrawSize }) {
  const a = Math.atan2(d.y2 - d.y1, d.x2 - d.x1);
  const len = Math.min(10 + d.size * 5, Math.hypot(d.x2 - d.x1, d.y2 - d.y1) * 0.45);
  const wing = (s: number): [number, number] => [d.x2 - len * Math.cos(a + s * 0.5), d.y2 - len * Math.sin(a + s * 0.5)];
  return [wing(1), [d.x2, d.y2] as [number, number], wing(-1)];
}

// Los caminos SVG que se pintan de una forma (o el contorno de un trazo libre).
export function drawingPaths(d: Drawing): string[] {
  const hit = cache.get(d);
  if (hit) return hit;
  let paths: string[] = [];
  if (d.kind === 'pen') {
    paths = [outline(getStroke(penPoints(d.pts), { size: strokeDiameter(d), ...BRUSH_FEEL[d.brush ?? 'pen'], simulatePressure: !d.pr && (d.brush ?? 'pen') !== 'marker' && d.brush !== 'highlighter', last: true }))];
  } else if (d.kind !== 'text') {
    const o = { seed: d.seed, roughness: 1, bowing: 1, strokeWidth: strokeWidth(d.size), stroke: 'currentColor' };
    const x = Math.min(d.x1, d.x2);
    const y = Math.min(d.y1, d.y2);
    const w = Math.abs(d.x2 - d.x1);
    const h = Math.abs(d.y2 - d.y1);
    const drawables =
      d.kind === 'rect'
        ? [gen.rectangle(x, y, w, h, o)]
        : d.kind === 'ellipse'
          ? [gen.ellipse(x + w / 2, y + h / 2, w, h, o)]
          : d.kind === 'line'
            ? [gen.line(d.x1, d.y1, d.x2, d.y2, o)]
            : [gen.line(d.x1, d.y1, d.x2, d.y2, o), gen.linearPath(arrowHead(d), o)];
    paths = drawables.flatMap((dr) => gen.toPaths(dr).map((p) => p.d));
  }
  cache.set(d, paths);
  return paths;
}

// Un camino limpio por donde pasa la forma, para poder tocarla y borrarla.
export function hitPath(d: Drawing): string {
  if (d.kind === 'pen') {
    const p = penPoints(d.pts);
    return p.length === 1 ? `M${p[0][0]},${p[0][1]}h0.1` : 'M' + p.map(([x, y]) => `${x},${y}`).join('L');
  }
  if (d.kind === 'text') return '';
  const x = Math.min(d.x1, d.x2);
  const y = Math.min(d.y1, d.y2);
  const w = Math.abs(d.x2 - d.x1);
  const h = Math.abs(d.y2 - d.y1);
  if (d.kind === 'rect') return `M${x},${y}h${w}v${h}h${-w}Z`;
  if (d.kind === 'ellipse') return `M${x},${y + h / 2}a${w / 2},${h / 2} 0 1 0 ${w},0a${w / 2},${h / 2} 0 1 0 ${-w},0`;
  const line = `M${d.x1},${d.y1}L${d.x2},${d.y2}`;
  if (d.kind === 'line') return line;
  const [a, b, c] = arrowHead(d);
  return `${line}M${a[0]},${a[1]}L${b[0]},${b[1]}L${c[0]},${c[1]}`;
}

// Con mayúsculas: líneas a saltos de 15° y formas con los lados iguales.
export function constrain(kind: ShapeKind, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (kind === 'line' || kind === 'arrow') {
    const step = Math.PI / 12;
    const a = Math.round(Math.atan2(dy, dx) / step) * step;
    const len = Math.hypot(dx, dy);
    return { x2: x1 + len * Math.cos(a), y2: y1 + len * Math.sin(a) };
  }
  const s = Math.max(Math.abs(dx), Math.abs(dy));
  return { x2: x1 + Math.sign(dx || 1) * s, y2: y1 + Math.sign(dy || 1) * s };
}

/**
 * La goma que corta: quita de un trazo libre lo que cae a `r` o menos de un
 * punto y deja los trozos que sobran como trazos nuevos (con `newId`). Da null
 * si no toca nada.
 */
export function splitPen(d: Extract<Drawing, { kind: 'pen' }>, x: number, y: number, r: number, newId: () => string): Drawing[] | null {
  const runs: number[][] = [];
  let run: number[] = [];
  let cut = false;
  for (let i = 0; i + 2 < d.pts.length; i += 3) {
    if (Math.hypot(d.pts[i] - x, d.pts[i + 1] - y) <= r) {
      cut = true;
      if (run.length) runs.push(run);
      run = [];
    } else run.push(d.pts[i], d.pts[i + 1], d.pts[i + 2]);
  }
  if (run.length) runs.push(run);
  if (!cut) return null;
  // Un trozo de un solo punto se queda si el trazo era un punto; si no, sobra.
  return runs.filter((p) => p.length >= 6).map((pts) => ({ ...d, id: newId(), pts }));
}
