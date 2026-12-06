import { and, asc, eq, gt, isNotNull, like, max } from 'drizzle-orm';
import type { Db } from './db/index.js';
import { canvasStrokes, notes } from './db/schema.js';

// Lo dibujado a mano en un canvas va trazo a trazo en `canvas_strokes`, no en
// el JSON del canvas (ver la tabla en db/schema.ts). Aquí se lee, se guarda y
// se pasa a la tabla lo que aún venga dentro del JSON (canvas de antes, o lo
// que mande una pestaña que no se haya recargado).

export type StrokeOut = { id: string; z: number; d: unknown | null };
export type StrokePut = { id: string; z: number; d: Record<string, unknown> };

const nowIso = () => new Date().toISOString();

type Tx = Pick<Db, 'select' | 'insert' | 'update'>;

const lastRev = (tx: Tx, noteId: string) =>
  tx.select({ rev: max(canvasStrokes.rev) }).from(canvasStrokes).where(eq(canvasStrokes.noteId, noteId)).get()?.rev ?? 0;

/** Lo que ha cambiado en un canvas después de `after` (con `after` 0, todo lo que hay). */
export function strokesOf(db: Db, noteId: string, after = 0): { rev: number; strokes: StrokeOut[] } {
  const rows = db
    .select()
    .from(canvasStrokes)
    .where(and(eq(canvasStrokes.noteId, noteId), gt(canvasStrokes.rev, after), ...(after ? [] : [isNotNull(canvasStrokes.data)])))
    .orderBy(asc(canvasStrokes.z), asc(canvasStrokes.id))
    .all();
  return {
    rev: lastRev(db, noteId),
    strokes: rows.map((r) => ({ id: r.id, z: r.z, d: r.data === null ? null : JSON.parse(r.data) })),
  };
}

/** Guarda trazos nuevos o cambiados y borra otros; devuelve la nueva versión del canvas. */
export function writeStrokes(tx: Tx, noteId: string, put: StrokePut[], del: string[]): number {
  const rev = lastRev(tx, noteId) + 1;
  const updatedAt = nowIso();
  for (const s of put) {
    const data = JSON.stringify({ ...s.d, id: s.id });
    tx.insert(canvasStrokes)
      .values({ noteId, id: s.id, z: s.z, data, rev, updatedAt })
      .onConflictDoUpdate({ target: [canvasStrokes.noteId, canvasStrokes.id], set: { z: s.z, data, rev, updatedAt } })
      .run();
  }
  for (const id of del) {
    tx.update(canvasStrokes)
      .set({ data: null, rev, updatedAt })
      .where(and(eq(canvasStrokes.noteId, noteId), eq(canvasStrokes.id, id), isNotNull(canvasStrokes.data)))
      .run();
  }
  return rev;
}

/**
 * Saca los dibujos de dentro del JSON de un canvas y los pasa a la tabla.
 * Solo entran los que la tabla aún no conoce: uno que ya está (o que se
 * borró) lo conoce mejor la tabla, así que una pestaña antigua no resucita lo
 * borrado. Devuelve el JSON sin los dibujos (o el mismo, si no tenía).
 */
export function absorbDrawings(tx: Tx, noteId: string, bodyJson: string | null | undefined): string | null | undefined {
  if (!bodyJson || !bodyJson.includes('"drawings"')) return bodyJson;
  let board: { drawings?: unknown };
  try {
    board = JSON.parse(bodyJson);
  } catch {
    return bodyJson;
  }
  if (!board || typeof board !== 'object' || !('drawings' in board)) return bodyJson;
  const { drawings, ...rest } = board;
  const list = Array.isArray(drawings) ? drawings : [];
  const known = new Set(
    tx.select({ id: canvasStrokes.id }).from(canvasStrokes).where(eq(canvasStrokes.noteId, noteId)).all().map((r) => r.id),
  );
  const top = tx.select({ z: max(canvasStrokes.z) }).from(canvasStrokes).where(eq(canvasStrokes.noteId, noteId)).get()?.z ?? 0;
  const put: StrokePut[] = [];
  list.forEach((d, i) => {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id || d.id.length > 60 || known.has(d.id)) return;
    known.add(d.id);
    put.push({ id: d.id, z: top + 1 + i, d });
  });
  if (put.length) writeStrokes(tx, noteId, put, []);
  return JSON.stringify(rest);
}

/** Al arrancar: los canvas que aún guardan sus dibujos dentro, a la tabla. */
export function absorbAllDrawings(db: Db) {
  const rows = db
    .select({ id: notes.id, bodyJson: notes.bodyJson })
    .from(notes)
    .where(and(eq(notes.kind, 'canvas'), like(notes.bodyJson, '%"drawings"%')))
    .all();
  if (!rows.length) return;
  db.transaction((tx) => {
    for (const r of rows) {
      const body = absorbDrawings(tx, r.id, r.bodyJson);
      if (body !== r.bodyJson) tx.update(notes).set({ bodyJson: body }).where(eq(notes.id, r.id)).run();
    }
  });
}

/** El JSON del canvas con sus dibujos dentro, para quien lo lee entero (una nota pública). */
export function withDrawings(db: Db, noteId: string, bodyJson: string | null): string | null {
  const { strokes } = strokesOf(db, noteId);
  if (!strokes.length) return bodyJson;
  let board: Record<string, unknown> = { type: 'canvas', nodes: [], edges: [] };
  try {
    const v = bodyJson ? JSON.parse(bodyJson) : null;
    if (v && typeof v === 'object') board = v;
  } catch {
    // Un cuerpo roto: se enseña al menos lo dibujado.
  }
  return JSON.stringify({ ...board, drawings: strokes.map((s) => s.d) });
}
