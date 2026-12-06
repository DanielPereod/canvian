import { Hono } from 'hono';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/index.js';
import { notes } from '../db/schema.js';
import type { createHub } from '../live.js';
import { strokesOf, writeStrokes } from '../strokes.js';

// Los trazos de un canvas, de uno en uno (ver strokes.ts). Cada cambio avisa a
// los demás dispositivos con qué canvas ha cambiado y su nueva versión; el
// trazo a medias se reparte tal cual, sin guardarlo.

type Hub = ReturnType<typeof createHub>;

const id = z.string().min(1).max(60);
// Un trazo largo con el lápiz son unos cientos de puntos; esto deja de sobra.
const MAX_STROKE = 400_000;
const stroke = z
  .record(z.string(), z.unknown())
  .refine((d) => JSON.stringify(d).length <= MAX_STROKE, 'Trazo demasiado grande');
const writeBody = z.object({
  put: z.array(z.object({ id, z: z.number().finite(), d: stroke })).max(2000).default([]),
  del: z.array(id).max(5000).default([]),
});
const draftBody = z.object({ id, d: stroke.nullable() });

export function strokeRoutes(db: Db, hub: Hub) {
  const r = new Hono();

  const canvas = (noteId: string) =>
    db
      .select({ id: notes.id })
      .from(notes)
      .where(and(eq(notes.id, noteId), eq(notes.kind, 'canvas'), isNull(notes.deletedAt)))
      .get();

  r.get('/notes/:id/strokes', (c) => {
    const noteId = c.req.param('id');
    if (!canvas(noteId)) return c.json({ error: 'Canvas no encontrado' }, 404);
    const after = Math.max(0, Number.parseInt(c.req.query('after') ?? '0', 10) || 0);
    return c.json(strokesOf(db, noteId, after));
  });

  r.post('/notes/:id/strokes', async (c) => {
    const noteId = c.req.param('id');
    if (!canvas(noteId)) return c.json({ error: 'Canvas no encontrado' }, 404);
    const body = writeBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Trazos no válidos' }, 400);
    const { put, del } = body.data;
    if (!put.length && !del.length) return c.json({ rev: strokesOf(db, noteId, Number.MAX_SAFE_INTEGER).rev });
    const rev = db.transaction((tx) => writeStrokes(tx, noteId, put, del));
    hub.publish({ scope: 'strokes', client: c.req.header('x-canvian-client') ?? null, noteId, rev });
    return c.json({ rev });
  });

  // El trazo que se está dibujando ahora mismo (d: null, que se dejó a medias).
  r.post('/notes/:id/strokes/draft', async (c) => {
    const noteId = c.req.param('id');
    if (!canvas(noteId)) return c.json({ error: 'Canvas no encontrado' }, 404);
    const body = draftBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Trazo no válido' }, 400);
    hub.publish({ scope: 'draft', client: c.req.header('x-canvian-client') ?? null, noteId, stroke: { id: body.data.id, d: body.data.d } });
    return c.body(null, 204);
  });

  return r;
}
