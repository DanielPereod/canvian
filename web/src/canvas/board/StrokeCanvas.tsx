import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { useStore } from '@xyflow/react';
import type { Drawing } from './draw';
import { colorReader, paintInk, type StrokeIndex } from './paint';

// Lo dibujado, pintado en dos <canvas> encima del lienzo (ver paint.ts):
// - abajo, todo lo guardado; se repinta al mover, acercar o cambiar algo, y
//   solo lo que se ve;
// - arriba, el trazo que se está haciendo (y los que hacen otros ahora mismo).
//   Se pinta a mano en cada movimiento del lápiz, sin pasar por React, y sin
//   esperar al resto de la página (`desynchronized`), para que vaya pegado a
//   la punta.

export type LiveInk = {
  /** El trazo en curso (y los puntos que se adivinan por delante), o null. */
  draw(d: Drawing | null): void;
};

type Props = {
  index: StrokeIndex;
  drawings: Drawing[];
  erasing: Set<string>;
  // Hay un trazo en curso; al acabar se borra del lienzo de arriba a la vez que
  // aparece, ya guardado, en el de abajo.
  drafting: boolean;
  ghosts?: Drawing[];
  /** Cambia cuando cambian las capas (su orden, cuáles se ven, su opacidad). */
  layersKey?: string;
};

const DPR_MAX = 2.5;
// Si pintar todo lo que se ve tarda más que esto, al mover y acercar se
// estira una foto de lo pintado (con margen alrededor) y se repinta nítido al
// parar. Si tarda menos, se repinta de verdad en cada fotograma.
const SLOW_MS = 8;
const SNAP_MARGIN = 0.3;
const SNAP_DPR = 1.5;
const SETTLE_MS = 140;

export const StrokeCanvas = forwardRef<LiveInk, Props>(function StrokeCanvas({ index, drawings, erasing, drafting, ghosts, layersKey }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const liveCtx = useRef<CanvasRenderingContext2D | null>(null);
  const colors = useRef<ReturnType<typeof colorReader> | null>(null);
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const [tx, ty, zoom] = useStore((s) => s.transform);
  const view = useRef({ tx, ty, zoom });
  view.current = { tx, ty, zoom };
  const state = useRef({ erasing, ghosts, draft: null as Drawing | null });
  state.current.erasing = erasing;
  state.current.ghosts = ghosts;
  const frame = useRef(0);
  const cost = useRef(0);
  const snap = useRef<{ c: HTMLCanvasElement; tx: number; ty: number; zoom: number; dpr: number; valid: boolean } | null>(null);
  const snapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const colorOf = (d: Drawing) => colors.current?.of(d) ?? '#000';

  const paintBase = () => {
    frame.current = 0;
    const c = base.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const { w, h, dpr } = size.current;
    const v = view.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, dpr * v.tx, dpr * v.ty);
    const t0 = performance.now();
    const seen = index.within({ minX: -v.tx / v.zoom, minY: -v.ty / v.zoom, maxX: (w - v.tx) / v.zoom, maxY: (h - v.ty) / v.zoom });
    paintInk(ctx, seen, colorOf, v.zoom, state.current.erasing, index.alphaOf);
    cost.current = performance.now() - t0;
    // La foto para mover y acercar se hace al rato, cuando no se toca nada.
    if (snap.current) snap.current.valid = false;
    snapGen.current++;
    clearTimeout(snapTimer.current);
    if (cost.current > SLOW_MS) snapTimer.current = setTimeout(paintSnap, 250);
  };

  // Lo que se ve y un margen alrededor, a menos resolución.
  // Se pinta a trozos, entre fotograma y fotograma, en un lienzo aparte que
  // pasa a ser la foto al acabar; si mientras tanto cambia algo, se deja.
  const snapGen = useRef(0);
  const paintSnap = () => {
    const { w, h } = size.current;
    if (!w || !h) return;
    // Mientras se dibuja, nada: se hace al acabar.
    if (state.current.draft) {
      snapTimer.current = setTimeout(paintSnap, 400);
      return;
    }
    const gen = snapGen.current;
    const v = view.current;
    const sd = Math.min(size.current.dpr, SNAP_DPR);
    const mw = w * SNAP_MARGIN;
    const mh = h * SNAP_MARGIN;
    const c = document.createElement('canvas');
    c.width = Math.round((w + mw * 2) * sd);
    c.height = Math.round((h + mh * 2) * sd);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(sd * v.zoom, 0, 0, sd * v.zoom, sd * (v.tx + mw), sd * (v.ty + mh));
    const seen = index.within({ minX: (-v.tx - mw) / v.zoom, minY: (-v.ty - mh) / v.zoom, maxX: (w + mw - v.tx) / v.zoom, maxY: (h + mh - v.ty) / v.zoom });
    const erasing = state.current.erasing;
    let i = 0;
    const step = () => {
      if (gen !== snapGen.current || state.current.draft) return;
      const t0 = performance.now();
      while (i < seen.length && performance.now() - t0 < 6) {
        paintInk(ctx, seen.slice(i, i + 50), colorOf, v.zoom, erasing, index.alphaOf);
        i += 50;
      }
      if (i < seen.length) {
        snapTimer.current = setTimeout(step, 0);
        return;
      }
      snap.current = { c, tx: v.tx, ty: v.ty, zoom: v.zoom, dpr: sd, valid: true };
    };
    step();
  };

  // Al mover o acercar: repintar si es rápido; si no, estirar la foto y
  // repintar al parar.
  const paintView = () => {
    const s = snap.current;
    const c = base.current;
    const ctx = c?.getContext('2d');
    const v = view.current;
    const k = s ? v.zoom / s.zoom : 1;
    if (cost.current <= SLOW_MS || !s?.valid || !c || !ctx || k < 0.25 || k > 4) {
      cancelAnimationFrame(frame.current);
      paintBase();
      return;
    }
    const { w, h, dpr } = size.current;
    const mw = w * SNAP_MARGIN;
    const mh = h * SNAP_MARGIN;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    // Un punto de la foto en (x, y) CSS es el punto del lienzo ((x - mw - s.tx) / s.zoom, …).
    const dx = v.tx + (-mw - s.tx) * k;
    const dy = v.ty + (-mh - s.ty) * k;
    ctx.drawImage(s.c, dx * dpr, dy * dpr, (w + mw * 2) * k * dpr, (h + mh * 2) * k * dpr);
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      settleTimer.current = undefined;
      const keep = snap.current?.valid;
      paintBase();
      // Lo que se ve no ha cambiado: la foto sigue valiendo si se vuelve a mover enseguida.
      if (keep && snap.current) {
        clearTimeout(snapTimer.current);
        snapTimer.current = setTimeout(paintSnap, 250);
      }
    }, SETTLE_MS);
  };
  const schedule = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paintBase);
  };

  const paintLive = () => {
    const c = live.current;
    const ctx = liveCtx.current;
    if (!c || !ctx) return;
    const { dpr } = size.current;
    const v = view.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const { ghosts, draft } = state.current;
    if (!ghosts?.length && !draft) return;
    ctx.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, dpr * v.tx, dpr * v.ty);
    paintInk(ctx, [...(ghosts ?? []), ...(draft ? [draft] : [])], colorOf, v.zoom, undefined, index.alphaOf);
  };

  useImperativeHandle(ref, () => ({
    draw(d) {
      state.current.draft = d;
      paintLive();
    },
  }));

  // Tamaño (a la resolución de la pantalla, con tope para no ir lento) y tema.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    colors.current = colorReader(el);
    liveCtx.current = live.current?.getContext('2d', { desynchronized: true }) ?? null;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, DPR_MAX);
      size.current = { w: r.width, h: r.height, dpr };
      for (const c of [base.current, live.current]) {
        if (!c) continue;
        c.width = Math.round(r.width * dpr);
        c.height = Math.round(r.height * dpr);
      }
      paintBase();
      paintLive();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const retheme = () => {
      colors.current?.reset();
      schedule();
      paintLive();
    };
    const mo = new MutationObserver(retheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
    dark?.addEventListener('change', retheme);
    return () => {
      ro.disconnect();
      mo.disconnect();
      dark?.removeEventListener('change', retheme);
      colors.current?.dispose();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      clearTimeout(snapTimer.current);
      clearTimeout(settleTimer.current);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Lo guardado: al cambiar algo o moverse la vista, antes de que se pinte la
  // página, para que los trazos no se queden un fotograma detrás de las tarjetas.
  const painted = useRef<{ drawings: Drawing[]; erasing: Set<string>; layersKey?: string } | null>(null);
  useLayoutEffect(() => {
    const before = painted.current;
    painted.current = { drawings, erasing, layersKey };
    // Lo normal al dibujar: solo hay trazos nuevos al final. Se pintan encima
    // de lo que ya hay, sin repintar todo (con miles de trazos se nota).
    let added =
      before && before.erasing === erasing && before.layersKey === layersKey && !settleTimer.current && drawings.length > before.drawings.length && before.drawings.every((d, i) => drawings[i] === d)
        ? drawings.slice(before.drawings.length)
        : null;
    // Solo si lo nuevo va en la capa de arriba (si no, quedaría encima de lo que tapa).
    if (added && !added.every((d) => index.onTop(d))) added = null;
    const ctx = base.current?.getContext('2d');
    if (added && ctx) {
      const v = view.current;
      const { dpr } = size.current;
      ctx.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, dpr * v.tx, dpr * v.ty);
      paintInk(ctx, added.filter((d) => index.shows(d)), colorOf, v.zoom, undefined, index.alphaOf);
      const sn = snap.current;
      const sctx = sn?.valid ? sn.c.getContext('2d') : null;
      if (sn && sctx) {
        const { w, h } = size.current;
        sctx.setTransform(sn.dpr * sn.zoom, 0, 0, sn.dpr * sn.zoom, sn.dpr * (sn.tx + w * SNAP_MARGIN), sn.dpr * (sn.ty + h * SNAP_MARGIN));
        paintInk(sctx, added.filter((d) => index.shows(d)), colorOf, sn.zoom, undefined, index.alphaOf);
      }
      return;
    }
    cancelAnimationFrame(frame.current);
    clearTimeout(settleTimer.current);
    settleTimer.current = undefined;
    paintBase();
  }, [drawings, erasing, layersKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    paintView();
  }, [tx, ty, zoom]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (drafting) return;
    state.current.draft = null;
    paintLive();
    // La foto se dejó a medias para no dar tirones al dibujar: ahora sí.
    if (!snap.current?.valid && cost.current > SLOW_MS) {
      clearTimeout(snapTimer.current);
      snapTimer.current = setTimeout(paintSnap, 250);
    }
  }, [drafting]); // eslint-disable-line react-hooks/exhaustive-deps
  // Lo de otros y lo propio en curso también siguen a la vista.
  useLayoutEffect(paintLive, [ghosts, tx, ty, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} className="draw-canvases" aria-hidden>
      <canvas ref={base} />
      <canvas ref={live} />
    </div>
  );
});
