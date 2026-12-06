// Avisos en vivo: cada cambio guardado se anuncia a los demás dispositivos
// abiertos, que vuelven a pedir lo que haya cambiado. Solo se dice qué parte
// cambió (y quién lo cambió), nunca los datos: esos siguen yendo por la API.

export type LiveScope = 'canvas' | 'prefs' | 'profiles' | 'db' | 'nb' | 'strokes' | 'draft';
// `strokes`: cambiaron los trazos de un canvas (`noteId`, hasta la versión
// `rev`). `draft`: un trazo a medias (`stroke`), que aún no se ha guardado:
// este sí lleva los datos, para verlo dibujarse en los demás dispositivos.
export type LiveEvent = { scope: LiveScope; client: string | null; noteId?: string; rev?: number; stroke?: unknown };

export function createHub() {
  const listeners = new Set<(e: LiveEvent) => void>();
  return {
    publish(e: LiveEvent) {
      for (const l of listeners) l(e);
    },
    listen(l: (e: LiveEvent) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    get size() {
      return listeners.size;
    },
  };
}

// Qué parte cambia con cada escritura; null si no le importa a nadie más
// (la sesión, la posición de la vista, subir un archivo).
export function scopeOf(method: string, path: string): LiveScope | null {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
  const p = path.replace(/^\/api/, '');
  if (p.startsWith('/auth') || p.startsWith('/media') || p.startsWith('/mcp') || p.startsWith('/koreader') || p.startsWith('/opdshelf') || p.endsWith('/viewport') || p.endsWith('/active')) return null;
  if (p.startsWith('/prefs')) return 'prefs';
  // Los trazos de un canvas avisan ellos mismos, con qué canvas ha cambiado.
  if (/^\/notes\/[^/]+\/strokes(\/|$)/.test(p)) return null;
  // Los cuadernos (la conexión con Claude no le importa a nadie más).
  if (p.startsWith('/ai/')) return null;
  if (/^\/(notebooks|topics|nb-sources|nb-cards)\//.test(p) || /^\/profiles\/[^/]+\/notebooks(\/|$)/.test(p)) return 'nb';
  // Las bases de datos (consultar no cambia nada).
  if (/^\/profiles\/[^/]+\/db\/query$/.test(p)) return null;
  if (p.startsWith('/db/') || /^\/profiles\/[^/]+\/db(\/|$)/.test(p)) return 'db';
  if (/^\/profiles(\/[^/]+)?$/.test(p)) return 'profiles';
  return 'canvas';
}
