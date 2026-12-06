import RBush from 'rbush';
import { BASE_LAYER, type Layer } from './board';
import { drawingBox, drawingPaths, hitPath, inkOpacity, lineWidthOf, strokeDiameter, type Drawing } from './draw';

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
    ink = { path, fill: d.kind === 'pen', width: d.kind === 'pen' || d.kind === 'text' ? 0 : lineWidthOf(d) };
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
  const pad = d.kind === 'pen' ? strokeDiameter(d) : d.kind === 'text' ? 0 : lineWidthOf(d) * 2 + 4;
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
  // Las capas: su orden, cuáles no se ven, cuáles no se tocan y su opacidad.
  private rank = new Map<string, number>([[BASE_LAYER, 0]]);
  private first = BASE_LAYER;
  private hidden = new Set<string>();
  private locked = new Set<string>();
  private alpha = new Map<string, number>();

  setLayers(layers: Layer[]) {
    this.rank = new Map(layers.map((l, i) => [l.id, i]));
    this.first = layers[0]?.id ?? BASE_LAYER;
    this.hidden = new Set(layers.filter((l) => l.hidden).map((l) => l.id));
    this.locked = new Set(layers.filter((l) => l.locked).map((l) => l.id));
    this.alpha = new Map(layers.filter((l) => l.opacity !== undefined).map((l) => [l.id, l.opacity!]));
  }
  /** La capa de un dibujo (sin ninguna, `base`; si ya no existe, la primera). */
  layerOf(d: Drawing) {
    const l = d.layer ?? BASE_LAYER;
    return this.rank.has(l) ? l : this.first;
  }
  /** Lo que hay que pintar, en orden: capa a capa, sin las escondidas. */
  visible(list: Drawing[]) {
    if (this.rank.size < 2 && !this.hidden.size) return list;
    return list.filter((d) => this.shows(d)).sort((a, b) => this.rank.get(this.layerOf(a))! - this.rank.get(this.layerOf(b))! || this.order.get(a.id)! - this.order.get(b.id)!);
  }
  shows(d: Drawing) {
    return !this.hidden.has(this.layerOf(d));
  }
  touchable(d: Drawing) {
    const l = this.layerOf(d);
    return !this.hidden.has(l) && !this.locked.has(l);
  }
  /** Si va en la capa de más arriba (lo nuevo ahí se puede pintar encima de todo). */
  onTop(d: Drawing) {
    return this.rank.get(this.layerOf(d)) === this.rank.size - 1;
  }
  /** La opacidad de la capa de un dibujo. */
  alphaOf = (d: Drawing) => this.alpha.get(this.layerOf(d)) ?? 1;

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
      .filter((d) => this.shows(d))
      .sort((a, b) => this.rank.get(this.layerOf(a))! - this.rank.get(this.layerOf(b))! || this.order.get(a.id)! - this.order.get(b.id)!);
  }

  /** Lo que pasa a `tol` o menos de un punto del lienzo, lo de encima primero. */
  at(x: number, y: number, tol: number): string[] {
    const ctx = probeCtx();
    if (!ctx) return [];
    const out: string[] = [];
    for (const d of this.within({ minX: x - tol, minY: y - tol, maxX: x + tol, maxY: y + tol }).reverse()) {
      if (!this.touchable(d)) continue;
      ctx.lineWidth = (d.kind === 'pen' ? strokeDiameter(d) : d.kind === 'text' ? 0 : lineWidthOf(d)) + tol * 2;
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
export function paintInk(ctx: CanvasRenderingContext2D, list: Drawing[], colorOf: (d: Drawing) => string, zoom: number, faded?: Set<string>, layerAlpha?: (d: Drawing) => number) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of list) {
    if (d.kind === 'text') continue;
    const color = colorOf(d);
    ctx.globalAlpha = (faded?.has(d.id) ? 0.2 : 1) * inkOpacity(d) * (layerAlpha?.(d) ?? 1);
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
