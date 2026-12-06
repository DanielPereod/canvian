import RBush from 'rbush';
import { drawingBox, drawingPaths, hitPath, inkOpacity, strokeDiameter, strokeWidth, type Drawing } from './draw';

// Pintar lo dibujado en un <canvas> en vez de un elemento SVG por trazo: con
// miles de trazos el SVG se arrastra al mover y acercar. Cada trazo guarda su
// camino ya hecho (Path2D) y su recuadro en un índice espacial, así que al
// pintar solo se recorre lo que se ve y al tocar solo lo que hay cerca.

type Ink = { path: Path2D; fill: boolean; width: number };
const inks = new WeakMap<Drawing, Ink>();
const hits = new WeakMap<Drawing, Path2D>();

/** El camino con el que se pinta un trazo o una forma (no los textos). */
export function inkOf(d: Drawing): Ink {
  let ink = inks.get(d);
  if (!ink) {
    const path = new Path2D();
    for (const p of drawingPaths(d)) path.addPath(new Path2D(p));
    ink = { path, fill: d.kind === 'pen', width: d.kind === 'pen' ? 0 : strokeWidth(d.size) };
    inks.set(d, ink);
  }
  return ink;
}

const hitOf = (d: Drawing) => {
  let h = hits.get(d);
  if (!h) {
    h = new Path2D(hitPath(d));
    hits.set(d, h);
  }
  return h;
};

/** Lo que ocupa de verdad (con el grosor del trazo y el temblor de las formas). */
export function inkBox(d: Drawing) {
  const b = drawingBox(d);
  const pad = d.kind === 'pen' ? strokeDiameter(d) : d.kind === 'text' ? 0 : strokeWidth(d.size) * 2 + 4;
  return { minX: b.x - pad, minY: b.y - pad, maxX: b.x + b.w + pad, maxY: b.y + b.h + pad };
}

type Item = { minX: number; minY: number; maxX: number; maxY: number; d: Drawing };

let probe: CanvasRenderingContext2D | null = null;
const probeCtx = () => (probe ??= document.createElement('canvas').getContext('2d'));

/** Los trazos de un lienzo (sin los textos, que siguen en SVG), con su índice. */
export class StrokeIndex {
  private tree = new RBush<Item>();
  private items = new Map<string, Item>();
  private order = new Map<string, number>();

  update(list: Drawing[]) {
    const fresh: Item[] = [];
    const here = new Set<string>();
    this.order.clear();
    list.forEach((d, i) => {
      this.order.set(d.id, i);
      if (d.kind === 'text') return;
      here.add(d.id);
      const old = this.items.get(d.id);
      if (old?.d === d) return;
      if (old) this.tree.remove(old);
      const item = { ...inkBox(d), d };
      this.items.set(d.id, item);
      fresh.push(item);
    });
    for (const [id, item] of this.items) {
      if (here.has(id)) continue;
      this.tree.remove(item);
      this.items.delete(id);
    }
    if (fresh.length > 50) this.tree.load(fresh);
    else for (const item of fresh) this.tree.insert(item);
  }

  /** Lo que cae dentro de un recuadro, por orden (lo de encima, al final). */
  within(r: { minX: number; minY: number; maxX: number; maxY: number }): Drawing[] {
    return this.tree
      .search(r)
      .map((i) => i.d)
      .sort((a, b) => this.order.get(a.id)! - this.order.get(b.id)!);
  }

  /** Lo que pasa a `tol` o menos de un punto del lienzo, lo de encima primero. */
  at(x: number, y: number, tol: number): string[] {
    const ctx = probeCtx();
    if (!ctx) return [];
    const out: string[] = [];
    for (const d of this.within({ minX: x - tol, minY: y - tol, maxX: x + tol, maxY: y + tol }).reverse()) {
      ctx.lineWidth = (d.kind === 'pen' ? strokeDiameter(d) : strokeWidth(d.size)) + tol * 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (ctx.isPointInStroke(hitOf(d), x, y)) out.push(d.id);
    }
    return out;
  }
}

// El grano del lápiz: el color con puntitos más y menos transparentes.
const grains = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern | null>>();
function grainOf(ctx: CanvasRenderingContext2D, color: string): CanvasPattern | string {
  let per = grains.get(ctx);
  if (!per) grains.set(ctx, (per = new Map()));
  if (!per.has(color)) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 48;
    const t = tile.getContext('2d');
    let pattern: CanvasPattern | null = null;
    if (t) {
      t.fillStyle = color;
      t.fillRect(0, 0, 48, 48);
      const img = t.getImageData(0, 0, 48, 48);
      // Siempre el mismo grano (no cambia al repintar).
      let seed = 7;
      for (let i = 3; i < img.data.length; i += 4) {
        seed = (seed * 16807) % 2147483647;
        img.data[i] = Math.round(img.data[i] * (0.45 + 0.55 * (seed / 2147483647)));
      }
      t.putImageData(img, 0, 0);
      pattern = ctx.createPattern(tile, 'repeat');
    }
    per.set(color, pattern);
  }
  return per.get(color) ?? color;
}

/** Pinta trazos en un contexto ya puesto en coordenadas del lienzo. */
export function paintInk(ctx: CanvasRenderingContext2D, list: Drawing[], colorOf: (d: Drawing) => string, zoom: number, faded?: Set<string>) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of list) {
    if (d.kind === 'text') continue;
    const color = colorOf(d);
    ctx.globalAlpha = (faded?.has(d.id) ? 0.2 : 1) * inkOpacity(d);
    // Muy lejos, lo que no llega a un píxel es un punto.
    const b = inkBox(d);
    if ((b.maxX - b.minX) * zoom < 1 && (b.maxY - b.minY) * zoom < 1) {
      ctx.fillStyle = color;
      ctx.fillRect(b.minX, b.minY, 1 / zoom, 1 / zoom);
      continue;
    }
    const ink = inkOf(d);
    if (ink.fill) {
      ctx.fillStyle = d.kind === 'pen' && d.brush === 'pencil' ? grainOf(ctx, color) : color;
      ctx.fill(ink.path);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = ink.width;
      ctx.stroke(ink.path);
    }
  }
  ctx.globalAlpha = 1;
}

/** El color de cada trazo, sacado del tema (los de la paleta cambian con él). */
export function colorReader(host: HTMLElement) {
  const el = document.createElement('span');
  el.style.display = 'none';
  host.appendChild(el);
  const seen = new Map<string, string>();
  return {
    of(d: Drawing) {
      if (d.color.startsWith('#')) return d.color;
      let c = seen.get(d.color);
      if (!c) {
        el.className = `draw-shape draw-c-${d.color}`;
        c = getComputedStyle(el).color;
        seen.set(d.color, c);
      }
      return c;
    },
    /** El tema ha podido cambiar: se vuelven a leer. */
    reset: () => seen.clear(),
    dispose: () => el.remove(),
  };
}
