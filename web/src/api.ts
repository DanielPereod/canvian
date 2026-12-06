import { t } from './i18n';
import type { CalEvent } from './calendars';

export type Profile = {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
  position: number;
};

export type Viewport = { x: number; y: number; zoom: number };

export type TaskStatus = 'todo' | 'doing' | 'blocked' | 'done';

// Las tareas no son un tipo de nota: son las casillas «- [ ]» de dentro (ver canvas/tasks.ts).
export type NoteKind = 'text' | 'canvas' | 'link' | 'image' | 'checklist' | 'code';

export type NoteRow = {
  id: string;
  profileId: string;
  kind: NoteKind;
  title: string | null;
  bodyJson: string | null;
  bodyText: string | null;
  x: number;
  y: number;
  w: number | null;
  h: number | null;
  z: number;
  zoneId: string | null;
  status: TaskStatus | null;
  priority: number | null;
  dueAt: string | null;
  doneAt: string | null;
  // Archivada: oculta en todas las vistas salvo al mostrar las ocultas.
  archivedAt?: string | null;
  // Portada opcional (ver canvas/cover.ts).
  cover?: string | null;
  // JSON con los valores de las propiedades personalizadas, por id de propiedad.
  props: string;
  updatedAt: string;
};

export function parseProps(raw: string | null | undefined): Record<string, PropValue> {
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export type PropertyType = 'text' | 'number' | 'select' | 'tags' | 'date' | 'checkbox' | 'url' | 'image';
export type PropValue = string | number | boolean | null | string[];

export type PropertyDef = {
  id: string;
  profileId: string;
  name: string;
  type: PropertyType;
  options: string[];
  position: number;
};

export type Lens = { id: string; profileId: string; name: string; query: string; mode: string; slot: number | null };

export type MailLinkRow = { noteId: string; blockId: string; subject: string | null; url: string | null };
// Un trazo guardado: `d` es el dibujo (null si se borró) y `z`, su orden.
export type StrokeRow = { id: string; z: number; d: unknown | null };
export type EdgeRow = {
  id: string;
  profileId: string;
  fromId: string;
  toId: string;
  label: string | null;
};

export type LayoutItem = {
  id: string;
  x: number;
  y: number;
  w?: number | null;
  h?: number | null;
  zoneId?: string | null;
};

export type ExtensionStatus = { token: string | null; publicUrl: string | null };
export type KoreaderStatus = { token: string | null; publicUrl: string | null; folders: Record<string, string | null> };
export type OpdshelfStatus = {
  config: { url: string; username: string | null; profileId: string | null; hasKey: boolean; hasPassword: boolean } | null;
  lastSync: string | null;
  lastError: string | null;
  books: number;
};
export type OpdshelfConfig = { url: string; username?: string | null; password?: string | null; key?: string | null; profileId?: string | null };
export type McpStatus = { enabled: boolean; fromEnv: boolean; token: string | null; publicUrl: string | null };

// Una nota pública: su enlace (id), qué hijas se ven y si pide contraseña.
export type ShareScope = 'note' | 'all' | 'some';
export type Share = { id: string; noteId: string; scope: ShareScope; childIds: string[]; hasPassword: boolean; createdAt: string; updatedAt: string };
// Lo que ve quien abre el enlace.
export type PublicPage = { id: string; kind: NoteKind; title: string | null; parentId: string | null; bodyJson: string | null; cover: string | null; updatedAt: string };
export type PublicShare = { id: string; rootId: string; look: { appearance: unknown; type: unknown; accent: string | null }; notes: PublicPage[] };

// Bases de datos: tablas propias, aparte de las notas.
export type DbColumnType = 'text' | 'number' | 'select' | 'tags' | 'date' | 'checkbox' | 'url' | 'image' | 'note' | 'relation';
export type DbColumn = {
  id: string;
  tableId: string;
  name: string;
  type: DbColumnType;
  options: { choices?: string[]; target?: string; pair?: string; owner?: boolean; primary?: boolean };
  position: number;
};
export type DbTable = { id: string; profileId: string; name: string; icon: string | null; folder: string | null; position: number; columns: DbColumn[]; rows: number };
export type DbValue = string | number | boolean | null | string[];
export type DbRow = { id: string; tableId: string; position: number; values: Record<string, DbValue>; createdAt: string; updatedAt: string };
export type DbResultType = 'text' | 'number' | 'date' | 'checkbox' | 'url' | 'image' | 'note' | 'select' | 'list' | 'any';
export type DbResult = { table: { id: string; name: string }; columns: { name: string; type: DbResultType }[]; rows: unknown[][]; ids: string[] | null; more: boolean };

export type SearchHit = { id: string; title: string | null; bodyText: string | null; kind: NoteKind };

// Lo que se envía al servidor: igual que una fila pero con `props` como objeto.
export type NoteInput = Partial<Omit<NoteRow, 'id' | 'profileId' | 'updatedAt' | 'props'>> & {
  props?: Record<string, PropValue>;
};

// ── Cuadernos (aprender con la IA) ──────────────────────────────────
export type ClaudeStatus = { connected: boolean; tokenHint: string | null; model: string; checkedAt: string | null; lastError: string | null };
export type Mastery = 'sin-tocar' | 'fallas' | 'fragil' | 'dominado';
export type Notebook = {
  id: string;
  profileId: string;
  title: string;
  goal: string | null;
  level: string | null;
  color: string | null;
  status: 'diagnostico' | 'activo';
  diagnosis: { q: string; a: string }[];
  sourceMode: 'auto' | 'manual';
  folderId: string | null;
  topics: number;
  done: number;
  next: string | null;
  due: number;
  updatedAt: string;
};
export type NbSource = { id: string; notebookId: string; topicId: string | null; kind: string; title: string; url: string | null; noteId: string | null; why: string | null; origin: 'ia' | 'manual'; pinned: number; removed: number };
export type NbTopic = {
  id: string;
  notebookId: string;
  position: number;
  title: string;
  summary: string | null;
  dependsOn: string[];
  status: 'pendiente' | 'estudiando' | 'hecho';
  stage: string | null;
  gaps: string[];
  solid: string[];
  lesson: string | null;
  brief: string | null;
  noteId: string | null;
  mastery?: { level: Mastery; cards: number; due: number; recall: number | null };
};
export type NbFull = { notebook: Notebook; topics: NbTopic[]; sources: NbSource[]; next: string | null; calibration: { confidence: number; answers: number; right: number | null }[] };
export type NbMessage = { id: string; role: 'tutor' | 'yo'; stage: string | null; body: string; createdAt: string };
export type NbCard = { id: string; notebookId: string; topicId: string | null; kind: 'dato' | 'explica' | 'problema'; front: string; back: string; due: string; reps: number; lapses: number; state: number; notebook?: string; topic?: string | null; next?: string[] };
export type NbReview = {
  covered: { idea: string; ok: boolean }[];
  question: string;
  links: { title: string; id: string | null }[];
  lesson: string;
  cards: { kind: 'dato' | 'explica' | 'problema'; front: string; back: string }[];
};
export type NbTopicFull = {
  topic: NbTopic;
  messages: NbMessage[];
  sources: NbSource[];
  cards: NbCard[];
  note: { id: string; title: string; markdown: string } | null;
  review?: NbReview | null;
  reviewError?: string;
};
export type NbLink = { noteId: string; topicId: string; topic: string; notebookId: string; notebook: string };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** De la IA: auth (hay que volver a conectar), off (sin conectar) o fail. */
    readonly code?: string,
  ) {
    super(message);
  }
}

// Este dispositivo (esta pestaña): va con cada escritura para que el aviso en
// vivo que provoca no nos haga recargar lo que ya tenemos.
export const CLIENT = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

// Escrituras que aún no han vuelto del servidor. Recargar mientras tanto
// traería los datos de antes y desharía en pantalla lo que se acaba de hacer.
let busy = 0;
let started = 0;
let idle: (() => void)[] = [];
/** Cuántas escrituras han salido hasta ahora (para saber si hubo alguna entre medias). */
export const writesSoFar = () => started;
export function whenIdle(): Promise<void> {
  return busy ? new Promise((r) => idle.push(r)) : Promise.resolve();
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const write = method !== 'GET';
  if (write) {
    busy++;
    started++;
  }
  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(write ? { 'x-canvian-client': CLIENT } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(t(data.error ?? 'Algo ha fallado'), res.status, data.code);
    return data as T;
  } finally {
    if (write && --busy === 0) {
      const waiting = idle;
      idle = [];
      for (const r of waiting) r();
    }
  }
}

async function upload(file: File): Promise<{ url: string; kind: 'image' | 'video' | 'audio' | 'file' }> {
  const res = await fetch('/api/media', {
    method: 'POST',
    headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
    body: file,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(t(data.error ?? 'No se pudo subir el archivo'), res.status);
  return data;
}

export const api = {
  uploadMedia: upload,
  // La ficha (título, descripción, imagen) de un enlace web.
  unfurl: (url: string) => request<{ url: string; title: string | null; description: string | null; image: string | null; site: string | null }>('GET', `/unfurl?url=${encodeURIComponent(url)}`),
  prefs: () => request<Record<string, unknown>>('GET', '/prefs'),
  savePref: (key: string, value: unknown) => request('PUT', `/prefs/${key}`, value),
  deletePref: (key: string) => request('DELETE', `/prefs/${key}`),
  status: () => request<{ setupDone: boolean; authenticated: boolean }>('GET', '/auth/status'),
  setup: (password: string) => request('POST', '/auth/setup', { password }),
  login: (password: string) => request('POST', '/auth/login', { password }),
  logout: () => request('POST', '/auth/logout'),
  profiles: () => request<Profile[]>('GET', '/profiles'),
  setActiveProfile: (id: string) => request('PUT', `/profiles/${id}/active`),
  createProfile: (name: string) => request<Profile>('POST', '/profiles', { name }),
  updateProfile: (id: string, patch: Partial<Pick<Profile, 'name' | 'color'>>) =>
    request<Profile>('PATCH', `/profiles/${id}`, patch),
  getViewport: (id: string) => request<Viewport>('GET', `/profiles/${id}/viewport`),
  saveViewport: (id: string, v: Viewport) => request('PUT', `/profiles/${id}/viewport`, v),
  canvas: (profileId: string) =>
    request<{ notes: NoteRow[]; edges: EdgeRow[]; mailLinks?: MailLinkRow[] }>('GET', `/profiles/${profileId}/canvas`),
  createNote: (profileId: string, note: NoteInput & { id: string; x: number; y: number }) =>
    request<NoteRow>('POST', `/profiles/${profileId}/notes`, note),
  patchNote: (id: string, patch: NoteInput) =>
    request<NoteRow>('PATCH', `/notes/${id}`, patch),
  saveLayout: (items: LayoutItem[]) => request('PATCH', '/notes/layout', items),
  deleteNote: (id: string) => request('DELETE', `/notes/${id}`),
  // Los trazos de un canvas, de uno en uno (ver canvas/board/strokes.ts).
  strokes: (noteId: string, after = 0) => request<{ rev: number; strokes: StrokeRow[] }>('GET', `/notes/${noteId}/strokes?after=${after}`),
  saveStrokes: (noteId: string, put: StrokeRow[], del: string[]) => request<{ rev: number }>('POST', `/notes/${noteId}/strokes`, { put, del }),
  // El trazo a medias: sale sin esperar respuesta y sin contar como escritura
  // (no cambia nada guardado), muchas veces por segundo mientras se dibuja.
  draftStroke: (noteId: string, id: string, d: unknown | null) =>
    void fetch(`/api/notes/${noteId}/strokes/draft`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-canvian-client': CLIENT },
      body: JSON.stringify({ id, d }),
      credentials: 'same-origin',
      keepalive: true,
    }).catch(() => {}),
  createEdge: (profileId: string, edge: { id: string; fromId: string; toId: string }) =>
    request<EdgeRow>('POST', `/profiles/${profileId}/edges`, edge),
  deleteEdge: (id: string) => request('DELETE', `/edges/${id}`),
  properties: (profileId: string) => request<PropertyDef[]>('GET', `/profiles/${profileId}/properties`),
  createProperty: (profileId: string, def: { id: string; name: string; type: PropertyType; options?: string[] }) =>
    request<PropertyDef>('POST', `/profiles/${profileId}/properties`, def),
  updateProperty: (id: string, patch: Partial<Pick<PropertyDef, 'name' | 'options' | 'position' | 'type'>>) =>
    request<PropertyDef>('PATCH', `/properties/${id}`, patch),
  deleteProperty: (id: string) => request('DELETE', `/properties/${id}`),
  lenses: (profileId: string) => request<Lens[]>('GET', `/profiles/${profileId}/lenses`),
  createLens: (profileId: string, lens: { id: string; name: string; query: string; mode: string }) =>
    request<Lens>('POST', `/profiles/${profileId}/lenses`, lens),
  updateLens: (id: string, patch: Partial<Pick<Lens, 'name' | 'query' | 'mode' | 'slot'>>) => request<Lens>('PATCH', `/lenses/${id}`, patch),
  deleteLens: (id: string) => request('DELETE', `/lenses/${id}`),
  calendarEvents: (from: string, to: string, fresh = false) =>
    request<{ events: CalEvent[]; errors: Record<string, string> }>('GET', `/calendars/events?from=${from}&to=${to}${fresh ? '&fresh=1' : ''}`),
  mcpStatus: () => request<McpStatus>('GET', '/mcp'),
  setMcpPublicUrl: (url: string | null) => request<McpStatus>('PUT', '/mcp/public-url', { url }),
  createMcpToken: () => request<{ token: string }>('POST', '/mcp/token'),
  revokeMcpToken: () => request('DELETE', '/mcp/token'),
  extensionStatus: () => request<ExtensionStatus>('GET', '/extension'),
  createExtensionToken: () => request<{ token: string }>('POST', '/extension/token'),
  revokeExtensionToken: () => request('DELETE', '/extension/token'),
  koreaderStatus: () => request<KoreaderStatus>('GET', '/koreader'),
  createKoreaderToken: () => request<{ token: string }>('POST', '/koreader/token'),
  revokeKoreaderToken: () => request('DELETE', '/koreader/token'),
  setKoreaderFolder: (profileId: string, noteId: string | null) => request<KoreaderStatus>('PUT', '/koreader/folder', { profileId, noteId }),
  opdshelfStatus: () => request<OpdshelfStatus>('GET', '/opdshelf'),
  setOpdshelf: (config: OpdshelfConfig) => request<OpdshelfStatus>('PUT', '/opdshelf', config),
  removeOpdshelf: () => request('DELETE', '/opdshelf'),
  syncOpdshelf: (all = false) => request<{ books: number; created: number; updated: number; status: OpdshelfStatus }>('POST', '/opdshelf/sync', { all }),
  shares: (profileId: string) => request<Share[]>('GET', `/profiles/${profileId}/shares`),
  share: (noteId: string) => request<Share | null>('GET', `/notes/${noteId}/share`),
  saveShare: (noteId: string, body: { scope: ShareScope; childIds: string[]; password?: string | null }) => request<Share>('PUT', `/notes/${noteId}/share`, body),
  deleteShare: (noteId: string) => request('DELETE', `/notes/${noteId}/share`),
  publicShare: (slug: string) => request<PublicShare>('GET', `/public/${encodeURIComponent(slug)}`),
  unlockShare: (slug: string, password: string) => request('POST', `/public/${encodeURIComponent(slug)}/unlock`, { password }),
  dbTables: (profileId: string) => request<DbTable[]>('GET', `/profiles/${profileId}/db`),
  createDbTable: (profileId: string, body: { id: string; name: string; folder?: string | null }) => request<DbTable>('POST', `/profiles/${profileId}/db/tables`, body),
  updateDbTable: (id: string, patch: { name?: string; icon?: string | null; position?: number; folder?: string | null }) => request<DbTable>('PATCH', `/db/tables/${id}`, patch),
  deleteDbTable: (id: string) => request('DELETE', `/db/tables/${id}`),
  dbRows: (tableId: string) => request<{ rows: DbRow[]; titles: Record<string, string> }>('GET', `/db/tables/${tableId}/rows`),
  createDbColumn: (tableId: string, body: { id: string; name: string; type: DbColumnType; choices?: string[]; target?: string }) => request<DbColumn>('POST', `/db/tables/${tableId}/columns`, body),
  updateDbColumn: (id: string, patch: { name?: string; type?: DbColumnType; choices?: string[]; position?: number }) => request<DbColumn>('PATCH', `/db/columns/${id}`, patch),
  deleteDbColumn: (id: string) => request('DELETE', `/db/columns/${id}`),
  createDbRow: (tableId: string, body: { id: string; values?: Record<string, DbValue>; position?: number }) => request<DbRow>('POST', `/db/tables/${tableId}/rows`, body),
  updateDbRow: (id: string, patch: { values?: Record<string, DbValue>; position?: number }) => request<DbRow>('PATCH', `/db/rows/${id}`, patch),
  deleteDbRow: (id: string) => request('DELETE', `/db/rows/${id}`),
  importDbCsv: async (tableId: string, csv: string) => {
    const res = await fetch(`/api/db/tables/${tableId}/csv`, { method: 'POST', headers: { 'content-type': 'text/csv', 'x-canvian-client': CLIENT }, body: csv, credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(t(data.error ?? 'Algo ha fallado'), res.status);
    return data as { rows: number; columns: number };
  },
  dbQuery: (profileId: string, query: string) => request<DbResult>('POST', `/profiles/${profileId}/db/query`, { query }),
  publicDbQuery: (slug: string, query: string) => request<DbResult>('POST', `/public/${encodeURIComponent(slug)}/db`, { query }),
  // Claude (la IA de los cuadernos), con la suscripción de la persona.
  claudeStatus: () => request<ClaudeStatus>('GET', '/ai/claude'),
  claudeLogin: () => request<{ url: string }>('POST', '/ai/claude/login'),
  claudeLoginCode: (code: string) => request<ClaudeStatus>('POST', '/ai/claude/login/code', { code }),
  claudeLoginCancel: () => request('DELETE', '/ai/claude/login'),
  claudeToken: (token: string) => request<ClaudeStatus>('PUT', '/ai/claude/token', { token }),
  claudeForget: () => request('DELETE', '/ai/claude/token'),
  claudeModel: (model: string) => request<ClaudeStatus>('PUT', '/ai/claude/model', { model }),
  claudeTest: () => request<{ ok: boolean; reply: string; status: ClaudeStatus }>('POST', '/ai/claude/test'),
  notebooks: (profileId: string) => request<Notebook[]>('GET', `/profiles/${profileId}/notebooks`),
  createNotebook: (profileId: string, body: { title: string; goal?: string | null }) => request<Notebook>('POST', `/profiles/${profileId}/notebooks`, body),
  notebook: (id: string) => request<NbFull>('GET', `/notebooks/${id}`),
  patchNotebook: (id: string, patch: Partial<Pick<Notebook, 'title' | 'goal' | 'sourceMode' | 'folderId' | 'color'>>) => request<NbFull>('PATCH', `/notebooks/${id}`, patch),
  deleteNotebook: (id: string) => request('DELETE', `/notebooks/${id}`),
  nbDiagnosis: (id: string) => request<NbFull>('POST', `/notebooks/${id}/diagnosis`),
  nbPlan: (id: string, answers: { q: string; a: string }[]) => request<NbFull>('POST', `/notebooks/${id}/plan`, { answers }),
  nbAddTopic: (id: string, title: string) => request<NbFull>('POST', `/notebooks/${id}/topics`, { title }),
  nbPatchTopic: (id: string, patch: Partial<Pick<NbTopic, 'title' | 'summary' | 'status' | 'position' | 'dependsOn'>>) => request<NbFull>('PATCH', `/topics/${id}`, patch),
  nbDeleteTopic: (id: string) => request<NbFull>('DELETE', `/topics/${id}`),
  nbTopic: (id: string) => request<NbTopicFull>('GET', `/topics/${id}`),
  nbTurn: (id: string, text?: string) => request<NbTopicFull>('POST', `/topics/${id}/turn`, text ? { text } : {}),
  nbAutoSources: (id: string) => request<NbTopicFull>('POST', `/topics/${id}/sources/auto`),
  nbAddSource: (topicId: string, body: { url?: string; noteId?: string; title?: string }) => request<NbTopicFull>('POST', `/topics/${topicId}/sources`, body),
  nbAddNotebookSource: (id: string, body: { url?: string; noteId?: string; title?: string }) => request<NbFull>('POST', `/notebooks/${id}/sources`, body),
  nbPatchSource: (id: string, patch: { pinned?: boolean; removed?: boolean }) => request<NbTopicFull | NbFull>('PATCH', `/nb-sources/${id}`, patch),
  nbSaveNote: (topicId: string, body: { markdown?: string; title?: string; parentId?: string | null; review?: boolean }) => request<NbTopicFull>('POST', `/topics/${topicId}/note`, body),
  nbLink: (topicId: string, noteId: string) => request<NbTopicFull>('POST', `/topics/${topicId}/link`, { noteId }),
  nbAddCards: (topicId: string, cards: { kind?: string; front: string; back: string }[], finish = false) => request<NbTopicFull>('POST', `/topics/${topicId}/cards`, { cards, finish }),
  nbReview: (profileId: string, notebookId?: string) => request<NbCard[]>('GET', `/profiles/${profileId}/review${notebookId ? `?notebook=${notebookId}` : ''}`),
  nbGrade: (cardId: string, body: { rating: number; confidence?: number | null; answer?: string | null }) => request<NbCard>('POST', `/nb-cards/${cardId}/grade`, body),
  nbPatchCard: (cardId: string, patch: { front?: string; back?: string }) => request<NbCard>('PATCH', `/nb-cards/${cardId}`, patch),
  nbDeleteCard: (cardId: string) => request('DELETE', `/nb-cards/${cardId}`),
  nbLinks: (profileId: string) => request<NbLink[]>('GET', `/profiles/${profileId}/notebook-links`),
  search: (profileId: string, q: string) =>
    request<SearchHit[]>('GET', `/profiles/${profileId}/search?q=${encodeURIComponent(q)}`),
};
