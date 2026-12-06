import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { openDb, type Db } from '../src/db/index.js';
import { notes } from '../src/db/schema.js';
import { scopeOf } from '../src/live.js';
import { absorbAllDrawings } from '../src/strokes.js';

let db: Db;
let app: ReturnType<typeof createApp>;
let cookie = '';
let profile: string;

const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return res;
};
const data = async (method: string, path: string, body?: unknown) => (await call(method, path, body)).json();

const pen = (id: string, x = 0) => ({ id, kind: 'pen', pts: [x, 0, 0.5, x + 10, 10, 0.5], color: 'ink', size: 2 });
const board = (drawings?: unknown[]) => JSON.stringify({ type: 'canvas', nodes: [], edges: [], ...(drawings ? { drawings } : {}) });

async function changes(res: Response, n: number) {
  const reader = res.body!.getReader();
  const text = new TextDecoder();
  let buf = '';
  const out: unknown[] = [];
  while (out.length < n) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += text.decode(value, { stream: true });
    let cut;
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      if (block.includes('event: change')) out.push(JSON.parse(block.split('data: ')[1]));
    }
  }
  await reader.cancel();
  return out;
}

beforeEach(async () => {
  db = openDb(':memory:');
  app = createApp(db);
  cookie = '';
  await call('POST', '/api/auth/setup', { password: 'una-clave-larga' });
  [{ id: profile }] = await data('GET', '/api/profiles');
});

const newCanvas = (bodyJson = board()) => data('POST', `/api/profiles/${profile}/notes`, { x: 0, y: 0, kind: 'canvas', bodyJson });

describe('canvas strokes', () => {
  it('saves, changes and deletes strokes one by one, and tells what changed since a version', async () => {
    const note = await newCanvas();
    expect(await data('GET', `/api/notes/${note.id}/strokes`)).toEqual({ rev: 0, strokes: [] });

    const { rev: r1 } = await data('POST', `/api/notes/${note.id}/strokes`, { put: [{ id: 'a', z: 1, d: pen('a') }, { id: 'b', z: 2, d: pen('b') }] });
    expect(r1).toBe(1);
    const { rev: r2 } = await data('POST', `/api/notes/${note.id}/strokes`, { put: [{ id: 'a', z: 3, d: pen('a', 50) }], del: ['b'] });
    expect(r2).toBe(2);

    // Todo: sin lo borrado, por orden.
    expect(await data('GET', `/api/notes/${note.id}/strokes`)).toEqual({ rev: 2, strokes: [{ id: 'a', z: 3, d: pen('a', 50) }] });
    // Desde la versión 1: el cambio y el borrado.
    const since = await data('GET', `/api/notes/${note.id}/strokes?after=1`);
    expect(since.strokes).toEqual([
      { id: 'b', z: 2, d: null },
      { id: 'a', z: 3, d: pen('a', 50) },
    ]);
    expect((await data('GET', `/api/notes/${note.id}/strokes?after=2`)).strokes).toEqual([]);

    // Deshacer un borrado lo trae de vuelta.
    await data('POST', `/api/notes/${note.id}/strokes`, { put: [{ id: 'b', z: 2, d: pen('b') }] });
    expect((await data('GET', `/api/notes/${note.id}/strokes`)).strokes.map((s: { id: string }) => s.id)).toEqual(['b', 'a']);
  });

  it('only works on canvases and rejects what is not a stroke', async () => {
    const text = await data('POST', `/api/profiles/${profile}/notes`, { x: 0, y: 0, title: 'Texto' });
    expect((await call('GET', `/api/notes/${text.id}/strokes`)).status).toBe(404);
    const note = await newCanvas();
    expect((await call('POST', `/api/notes/${note.id}/strokes`, { put: [{ id: 'a', d: pen('a') }] })).status).toBe(400);
    expect((await call('POST', `/api/notes/${note.id}/strokes`, { put: [{ id: 'a', z: 1, d: 'x' }] })).status).toBe(400);
  });

  it('moves drawings sent inside the canvas JSON to their table, without bringing back deleted ones', async () => {
    const note = await newCanvas(board([pen('a'), pen('b')]));
    expect(JSON.parse(note.bodyJson)).toEqual({ type: 'canvas', nodes: [], edges: [] });
    expect((await data('GET', `/api/notes/${note.id}/strokes`)).strokes.map((s: { id: string }) => s.id)).toEqual(['a', 'b']);

    await data('POST', `/api/notes/${note.id}/strokes`, { del: ['a'] });
    // Una pestaña sin recargar guarda el canvas con lo de antes y algo nuevo.
    const saved = await data('PATCH', `/api/notes/${note.id}`, { bodyJson: board([pen('a'), pen('b'), pen('c')]) });
    expect(saved.bodyJson).not.toContain('drawings');
    expect((await data('GET', `/api/notes/${note.id}/strokes`)).strokes.map((s: { id: string }) => s.id)).toEqual(['b', 'c']);
  });

  it('moves the drawings of existing canvases to the table on start', async () => {
    const note = await newCanvas();
    db.update(notes).set({ bodyJson: board([pen('x'), pen('y')]) }).where(eq(notes.id, note.id)).run();
    absorbAllDrawings(db);
    expect(db.select().from(notes).where(eq(notes.id, note.id)).get()!.bodyJson).toBe(board());
    expect((await data('GET', `/api/notes/${note.id}/strokes`)).strokes.map((s: { id: string }) => s.id)).toEqual(['x', 'y']);
  });

  it('announces saved strokes and passes on the one being drawn', async () => {
    const note = await newCanvas();
    const stream = await call('GET', '/api/events');
    const heard = changes(stream, 2);
    await call('POST', `/api/notes/${note.id}/strokes`, { put: [{ id: 'a', z: 1, d: pen('a') }] }, { 'x-canvian-client': 'tablet' });
    expect((await call('POST', `/api/notes/${note.id}/strokes/draft`, { id: 'b', d: pen('b') }, { 'x-canvian-client': 'tablet' })).status).toBe(204);
    expect(await heard).toEqual([
      { scope: 'strokes', client: 'tablet', noteId: note.id, rev: 1 },
      { scope: 'draft', client: 'tablet', noteId: note.id, stroke: { id: 'b', d: pen('b') } },
    ]);
    // El trazo a medias no se guarda.
    expect((await data('GET', `/api/notes/${note.id}/strokes`)).strokes).toHaveLength(1);
    expect(scopeOf('POST', '/api/notes/1/strokes')).toBeNull();
    expect(scopeOf('POST', '/api/notes/1/strokes/draft')).toBeNull();
  });

  it('puts the drawings back inside a public canvas, for whoever reads it', async () => {
    const note = await newCanvas();
    await data('POST', `/api/notes/${note.id}/strokes`, { put: [{ id: 'a', z: 1, d: pen('a') }, { id: 'b', z: 2, d: pen('b') }], del: [] });
    await data('POST', `/api/notes/${note.id}/strokes`, { del: ['b'] });
    const { id: slug } = await data('PUT', `/api/notes/${note.id}/share`, { scope: 'note' });
    cookie = '';
    const page = await data('GET', `/api/public/${slug}`);
    expect(JSON.parse(page.notes[0].bodyJson).drawings).toEqual([pen('a')]);
  });
});
