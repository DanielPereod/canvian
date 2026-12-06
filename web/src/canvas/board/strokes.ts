import { api } from '../../api';
import { cleanDrawings, type Drawing } from './draw';

// Lo dibujado en un canvas se guarda trazo a trazo en el servidor, aparte del
// JSON del canvas: un dibujo de verdad son miles de trazos y no se puede
// reenviar entero cada vez. Aquí se lleva la cuenta de lo que el servidor ya
// tiene, se manda solo lo que cambia y se une lo que llega de otros
// dispositivos.
//
// El orden (qué se pinta encima) va en `z`: cada trazo tiene uno y la lista
// se ordena por él. Al subir o bajar un trazo solo cambia el suyo.

/**
 * Da a cada trazo un `z` que respete el orden de la lista, cambiando los menos
 * posibles: se quedan con el suyo los de la secuencia creciente más larga y
 * los demás se reparten en los huecos. Lo nuevo al final va de uno en uno.
 */
export function assignZ(list: { id: string }[], zs: Map<string, number>) {
  const n = list.length;
  const known = list.map((d) => zs.get(d.id));
  // Secuencia creciente más larga entre los que ya tienen z.
  const tails: number[] = [];
  const prev = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const z = known[i];
    if (z === undefined) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (known[tails[mid]]! < z) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(i);
  let i = 0;
  while (i < n) {
    if (keep.has(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && !keep.has(j)) j++;
    const gap = j - i;
    const lo = i > 0 ? zs.get(list[i - 1].id)! : j < n ? known[j]! - gap - 1 : 0;
    const hi = j < n ? known[j]! : lo + gap + 1;
    const step = (hi - lo) / (gap + 1);
    for (let k = i; k < j; k++) zs.set(list[k].id, lo + step * (k - i + 1));
    i = j;
  }
}

// Cómo está un trazo, para comparar con lo guardado. Un dibujo no se cambia
// (uno cambiado es otro objeto), así que su texto se calcula una vez.
const texts = new WeakMap<Drawing, string>();
const key = (z: number, d: Drawing) => {
  let t = texts.get(d);
  if (t === undefined) {
    t = JSON.stringify(d);
    texts.set(d, t);
  }
  return `${z}|${t}`;
};

export class StrokeSync {
  /** La versión del canvas hasta la que se ha leído del servidor. */
  private rev = 0;
  /** Lo que el servidor tiene de cada trazo (z y dibujo), según lo último que se sabe. */
  private synced = new Map<string, string>();
  private zs = new Map<string, number>();
  private latest: Drawing[] | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | null = null;
  private pulling: Promise<Drawing[] | null> | null = null;
  private again = false;

  constructor(
    private noteId: string,
    private onError: (e: unknown) => void,
  ) {}

  /** Todo lo dibujado en el canvas, por orden. */
  async load(): Promise<Drawing[]> {
    const { rev, strokes } = await api.strokes(this.noteId, 0);
    this.rev = rev;
    this.synced.clear();
    this.zs.clear();
    const out: Drawing[] = [];
    for (const s of strokes) {
      const [d] = cleanDrawings([s.d]);
      if (!d || d.id !== s.id) continue;
      this.synced.set(d.id, key(s.z, d));
      this.zs.set(d.id, s.z);
      out.push(d);
    }
    return out;
  }

  /** Lo dibujado aquí ha cambiado: se manda al rato (lo que cambie entre medias va junto). */
  changed(drawings: Drawing[]) {
    this.latest = drawings;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 200);
  }

  /** Manda ya lo que quede pendiente (al cerrar el canvas). */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.sending) {
      this.again = true;
      return this.sending;
    }
    const list = this.latest;
    if (!list) return Promise.resolve();
    this.latest = null;
    assignZ(list, this.zs);
    const here = new Set(list.map((d) => d.id));
    const put: { id: string; z: number; d: Drawing }[] = [];
    for (const d of list) {
      const z = this.zs.get(d.id)!;
      if (this.synced.get(d.id) !== key(z, d)) put.push({ id: d.id, z, d });
    }
    const del = [...this.synced.keys()].filter((id) => !here.has(id));
    for (const id of this.zs.keys()) if (!here.has(id)) this.zs.delete(id);
    if (!put.length && !del.length) return Promise.resolve();
    this.sending = (async () => {
      try {
        // De mil en mil, para no mandar de golpe un lienzo entero pegado.
        for (let i = 0; i < Math.max(put.length, del.length); i += 1000) {
          await api.saveStrokes(this.noteId, put.slice(i, i + 1000), del.slice(i, i + 1000));
        }
        for (const s of put) this.synced.set(s.id, key(s.z, s.d));
        for (const id of del) this.synced.delete(id);
      } catch (e) {
        // Se reintenta con el próximo cambio (lo no guardado sigue pendiente).
        this.latest ??= list;
        this.onError(e);
      } finally {
        this.sending = null;
        if (this.again) {
          this.again = false;
          void this.flush();
        }
      }
    })();
    return this.sending;
  }

  /**
   * Trae lo cambiado en otros dispositivos y lo une con lo de aquí: lo que
   * aquí sigue como estaba guardado toma lo de fuera; lo que aquí se ha
   * cambiado y aún no se ha mandado se queda como está (y al mandarlo, gana).
   * Devuelve la lista nueva, o null si no cambia nada.
   */
  pull(current: () => Drawing[]): Promise<Drawing[] | null> {
    if (this.pulling) return this.pulling.then(() => this.pull(current));
    this.pulling = (async () => {
      try {
        const { rev, strokes } = await api.strokes(this.noteId, this.rev);
        if (rev <= this.rev || !strokes.length) {
          this.rev = Math.max(this.rev, rev);
          return null;
        }
        this.rev = rev;
        const local = current();
        assignZ(local, this.zs);
        const byId = new Map(local.map((d) => [d.id, d]));
        let touched = false;
        for (const s of strokes) {
          const before = this.synced.get(s.id);
          const mine = byId.get(s.id);
          const untouched = mine ? key(this.zs.get(s.id)!, mine) === before : before === undefined;
          const [d] = s.d === null ? [] : cleanDrawings([s.d]);
          if (!d) {
            this.synced.delete(s.id);
            if (mine && untouched) {
              byId.delete(s.id);
              this.zs.delete(s.id);
              touched = true;
            }
            continue;
          }
          this.synced.set(s.id, key(s.z, d));
          // Borrado aquí sin mandar aún: sigue borrado.
          if (!mine && before !== undefined) continue;
          if (mine && !untouched) continue;
          if (mine && key(this.zs.get(s.id)!, mine) === key(s.z, d)) continue;
          byId.set(s.id, d);
          this.zs.set(s.id, s.z);
          touched = true;
        }
        if (!touched) return null;
        return [...byId.values()].sort((a, b) => this.zs.get(a.id)! - this.zs.get(b.id)! || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      } catch {
        // Sin conexión: el próximo aviso lo vuelve a intentar.
        return null;
      } finally {
        this.pulling = null;
      }
    })();
    return this.pulling;
  }
}

/**
 * El trazo que se está dibujando, para que los demás lo vean formarse: como
 * mucho unas doce veces por segundo, y siempre el último estado.
 */
export function draftSender(noteId: string) {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Drawing | null = null;
  const send = () => {
    timer = undefined;
    last = Date.now();
    if (pending) api.draftStroke(noteId, pending.id, pending);
  };
  return {
    update(d: Drawing) {
      pending = d;
      if (timer) return;
      const wait = Math.max(0, 80 - (Date.now() - last));
      timer = setTimeout(send, wait);
    },
    /** Se dejó a medias (o no llegó a guardarse): que desaparezca en los demás. */
    drop(id: string) {
      clearTimeout(timer);
      timer = undefined;
      pending = null;
      api.draftStroke(noteId, id, null);
    },
    /** Se guardó: deja de mandar (el trazo guardado sustituye al provisional). */
    done() {
      clearTimeout(timer);
      timer = undefined;
      pending = null;
    },
  };
}
