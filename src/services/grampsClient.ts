import type {
  EntityDossier,
  EventType,
  GenealogyDataset,
  GrampsNote,
  GrampsSession,
  HistoricalMilestone,
  LifeEvent,
  MediaAttachment,
  Person,
  Place,
  Story,
  TreeColorMode,
  TreeLayoutMode,
  TreeScopeMode,
  TreeViewPrefs,
  ViewTab,
  WorkspacePrefs,
} from '../types/genealogy';
import {PERSON_PALETTE, extractYear} from '../utils/eventIcons';

const EVENT_TYPE_TO_GRAMPS: Record<EventType, string> = {
  birth: 'Birth',
  baptism: 'Baptism',
  education: 'Education',
  residence: 'Residence',
  marriage: 'Marriage',
  occupation: 'Occupation',
  census: 'Census',
  travel: 'Emigration',
  military: 'Military Service',
  death: 'Death',
  burial: 'Burial',
  other: 'Custom',
};

export type TokenRefreshCallback = (nextToken: string) => void;

/**
 * Cleanly map a Gramps Web API event type string to our EventType enum.
 */
function normalizeEventType(raw?: string): EventType {
  const s = (raw || '').toLowerCase();
  if (s.includes('birth')) return 'birth';
  if (s.includes('bapt') || s.includes('christ')) return 'baptism';
  if (s.includes('educ') || s.includes('school') || s.includes('grad')) return 'education';
  if (s.includes('resid') || s.includes('address') || s.includes('home')) return 'residence';
  if (s.includes('marr') || s.includes('wed')) return 'marriage';
  if (s.includes('occup') || s.includes('employ') || s.includes('work')) return 'occupation';
  if (s.includes('census')) return 'census';
  if (s.includes('travel') || s.includes('emig') || s.includes('immig') || s.includes('arriv'))
    return 'travel';
  if (s.includes('milit') || s.includes('war') || s.includes('enlist')) return 'military';
  if (s.includes('death') || s.includes('die')) return 'death';
  if (s.includes('bur') || s.includes('crem')) return 'burial';
  return 'other';
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Gramps Web URL must begin with http:// or https://');
  }
  return trimmed;
}

function buildAuthHeaders(token: string, jsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (token.trim()) {
    headers['Authorization'] = `Bearer ${token.trim()}`;
  }
  if (jsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function describeGrampsError(status: number, context: string): string {
  if (status === 401) {
    return `Session expired (401) on ${context}. Reconnect Gramps to push your saved change.`;
  }
  if (status === 403) {
    return `Permission denied (403) on ${context}. Make sure your Gramps Web account has Editor or Owner rights.`;
  }
  if (status === 409) {
    return `Conflict (409) on ${context}. This record changed on the server—re-sync and retry.`;
  }
  return `Gramps API error (${status}) on ${context}.`;
}

/**
 * Exchange username/password for BOTH access_token and refresh_token from Gramps Web API.
 * Endpoint: POST {baseUrl}/api/token/
 */
export async function authenticateGrampsWeb(
  baseUrl: string,
  username: string,
  password: string
): Promise<{accessToken: string; refreshToken?: string}> {
  const url = `${normalizeBaseUrl(baseUrl)}/api/token/`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({username, password}),
  });
  if (!res.ok) {
    throw new Error(`Authentication failed (${res.status}). Check your URL and credentials.`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
  };
  if (!data.access_token) {
    throw new Error('Gramps Web did not return an access_token.');
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
  };
}

/**
 * Exchange a valid refresh_token for a fresh access_token without re-entering credentials.
 * Endpoint: POST {baseUrl}/api/token/refresh/
 */
export async function refreshGrampsAccessToken(
  baseUrl: string,
  refreshToken: string
): Promise<string> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const res = await fetch(`${cleanUrl}/api/token/refresh/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${refreshToken.trim()}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Refresh token rejected (${res.status}). Please reconnect.`);
  }
  const data = (await res.json()) as {access_token?: string};
  if (!data.access_token) {
    throw new Error('Gramps Web did not return a refreshed access_token.');
  }
  return data.access_token;
}

export type RememberSessionMode = 'off' | 'tab' | 'device';

export interface SavedGrampsSession {
  baseUrl: string;
  refreshToken: string;
  mode: Exclude<RememberSessionMode, 'off'>;
  savedAt: number;
}

export interface SavedGrampsPrefs {
  baseUrl: string;
  username: string;
  rememberMode: RememberSessionMode;
  wasConnected: boolean;
  lastConnectedAt?: number;
}

const STORAGE_SAVED_GRAMPS_KEY = 'chronoatlas_saved_gramps_session_v1';
const STORAGE_GRAMPS_PREFS_KEY = 'chronoatlas_gramps_prefs_v1';

export function loadSavedGrampsPrefs(): SavedGrampsPrefs | null {
  try {
    const raw = localStorage.getItem(STORAGE_GRAMPS_PREFS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<SavedGrampsPrefs>;
    const baseUrl =
      typeof p.baseUrl === 'string' && isValidHttpUrl(p.baseUrl)
        ? normalizeBaseUrl(p.baseUrl)
        : 'https://localhost';
    const username = typeof p.username === 'string' ? p.username : '';
    const rememberMode: RememberSessionMode =
      p.rememberMode === 'tab' || p.rememberMode === 'device' ? p.rememberMode : 'off';
    return {
      baseUrl,
      username,
      rememberMode,
      wasConnected: Boolean(p.wasConnected),
      lastConnectedAt:
        typeof p.lastConnectedAt === 'number' && Number.isFinite(p.lastConnectedAt)
          ? p.lastConnectedAt
          : undefined,
    };
  } catch {
    return null;
  }
}

export function saveGrampsPrefs(prefs: SavedGrampsPrefs): void {
  try {
    localStorage.setItem(STORAGE_GRAMPS_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function clearSavedGrampsSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_SAVED_GRAMPS_KEY);
  } catch {
    // ignore storage errors
  }
  try {
    localStorage.removeItem(STORAGE_SAVED_GRAMPS_KEY);
  } catch {
    // ignore storage errors
  }
}

export function saveGrampsRefreshSession(
  baseUrl: string,
  refreshToken: string | undefined,
  mode: RememberSessionMode
): void {
  clearSavedGrampsSession();
  if (mode === 'off' || !refreshToken?.trim()) return;
  const cleanUrl = normalizeBaseUrl(baseUrl);
  if (!isValidHttpUrl(cleanUrl)) return;
  const payload: SavedGrampsSession = {
    baseUrl: cleanUrl,
    refreshToken: refreshToken.trim(),
    mode,
    savedAt: Date.now(),
  };
  try {
    const store = mode === 'tab' ? sessionStorage : localStorage;
    store.setItem(STORAGE_SAVED_GRAMPS_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSavedGrampsSession(): SavedGrampsSession | null {
  for (const [store, expectedMode] of [
    [sessionStorage, 'tab'] as const,
    [localStorage, 'device'] as const,
  ]) {
    try {
      const raw = store.getItem(STORAGE_SAVED_GRAMPS_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<SavedGrampsSession>;
      if (
        typeof parsed.baseUrl === 'string' &&
        isValidHttpUrl(parsed.baseUrl) &&
        typeof parsed.refreshToken === 'string' &&
        parsed.refreshToken.trim().length > 10
      ) {
        return {
          baseUrl: normalizeBaseUrl(parsed.baseUrl),
          refreshToken: parsed.refreshToken.trim(),
          mode: expectedMode,
          savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
        };
      }
    } catch {
      // ignore corrupted storage
    }
  }
  return null;
}

/**
 * Authenticated fetch wrapper that automatically refreshes expired 15-min JWT access tokens
 * using the in-memory refreshToken and transparently retries the request once.
 */
async function grampsFetch(
  session: GrampsSession,
  path: string,
  init: RequestInit = {},
  onTokenRefreshed?: TokenRefreshCallback
): Promise<Response> {
  const cleanUrl = normalizeBaseUrl(session.baseUrl);
  const isJson = typeof init.body === 'string';

  const makeHeaders = (token: string): Record<string, string> => ({
    ...buildAuthHeaders(token, isJson),
    ...(init.headers as Record<string, string> | undefined),
  });

  let res = await fetch(`${cleanUrl}${path}`, {
    ...init,
    headers: makeHeaders(session.token),
  });

  if (res.status === 401 && session.refreshToken) {
    try {
      const freshToken = await refreshGrampsAccessToken(
        cleanUrl,
        session.refreshToken
      );
      session.token = freshToken;
      onTokenRefreshed?.(freshToken);
      res = await fetch(`${cleanUrl}${path}`, {
        ...init,
        headers: makeHeaders(freshToken),
      });
    } catch {
      // Fall through returning original 401 so caller surfaces reconnect prompt
    }
  }

  return res;
}

interface RawGrampsMediaRef {
  ref?: string;
  rect?: number[];
}

interface RawGrampsPerson {
  handle: string;
  gramps_id?: string;
  gender?: number;
  primary_name?: {
    first_name?: string;
    surname_list?: Array<{surname?: string}>;
  };
  event_ref_list?: Array<{ref?: string}>;
  family_list?: string[];
  parent_family_list?: string[];
  note_list?: string[];
  media_list?: RawGrampsMediaRef[];
  attribute_list?: Array<{
    type?: string | {string?: string};
    value?: string;
  }>;
}

interface RawGrampsEvent {
  handle: string;
  gramps_id?: string;
  type?: string;
  date?: {text?: string; dateval?: number[]};
  place?: string;
  description?: string;
  note_list?: string[];
  media_list?: RawGrampsMediaRef[];
}

interface RawGrampsPlace {
  handle: string;
  title?: string;
  name?: {value?: string};
  lat?: string | number;
  long?: string | number;
}

interface RawGrampsFamily {
  handle: string;
  father_handle?: string;
  mother_handle?: string;
  child_ref_list?: Array<{ref?: string}>;
  event_ref_list?: Array<{ref?: string}>;
}

interface RawGrampsNote {
  handle: string;
  gramps_id?: string;
  text?: {string?: string} | string;
  type?: string;
  private?: boolean;
}

interface RawGrampsMediaObject {
  handle: string;
  gramps_id?: string;
  desc?: string;
  path?: string;
  mime?: string;
  date?: {text?: string; dateval?: number[]};
  private?: boolean;
  note_list?: string[];
}

function formatGrampsDateVal(date?: {text?: string; dateval?: number[]}): {
  startDate: string;
  endDate?: string;
} {
  if (!date) return {startDate: '1900'};
  if (date.dateval && Array.isArray(date.dateval) && date.dateval.length >= 3) {
    const [d1, m1, y1] = date.dateval;
    if (y1 && y1 > 0) {
      const pad = (n: number) => String(n).padStart(2, '0');
      const startDate =
        m1 && m1 > 0
          ? d1 && d1 > 0
            ? `${y1}-${pad(m1)}-${pad(d1)}`
            : `${y1}-${pad(m1)}`
          : `${y1}`;
      if (date.dateval.length >= 7 && date.dateval[6] > 0) {
        const d2 = date.dateval[4];
        const m2 = date.dateval[5];
        const y2 = date.dateval[6];
        const endDate =
          m2 && m2 > 0
            ? d2 && d2 > 0
              ? `${y2}-${pad(m2)}-${pad(d2)}`
              : `${y2}-${pad(m2)}`
            : `${y2}`;
        return {startDate, endDate};
      }
      return {startDate};
    }
  }
  if (date.text) return {startDate: date.text};
  return {startDate: '1900'};
}

function parseToGrampsDate(
  startDate: string,
  endDate?: string
): Record<string, unknown> {
  const parsePart = (raw?: string): [number, number, number] | null => {
    if (!raw?.trim()) return null;
    const match = raw.trim().match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/);
    if (!match) return null;
    return [
      match[3] ? parseInt(match[3], 10) : 0,
      match[2] ? parseInt(match[2], 10) : 0,
      parseInt(match[1], 10),
    ];
  };

  const s = parsePart(startDate);
  const e = parsePart(endDate);
  if (s && e && (e[2] !== s[2] || e[1] !== s[1] || e[0] !== s[0])) {
    return {
      _class: 'Date',
      modifier: 4,
      quality: 0,
      calendar: 0,
      dateval: [s[0], s[1], s[2], 0, e[0], e[1], e[2], 0],
      text: `${startDate} – ${endDate}`,
    };
  }
  if (s) {
    return {
      _class: 'Date',
      modifier: 0,
      quality: 0,
      calendar: 0,
      dateval: [s[0], s[1], s[2], 0],
      text: startDate,
    };
  }
  return {
    _class: 'Date',
    modifier: 6,
    quality: 0,
    calendar: 0,
    dateval: [0, 0, 0, 0],
    text: startDate || '',
  };
}

function normalizeRect(raw?: number[]): [number, number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined;
  const nums = raw.map((v) => Math.max(0, Math.min(100, Number(v))));
  if (nums.some((n) => Number.isNaN(n))) return undefined;
  const [x1, y1, x2, y2] = nums;
  if (x2 <= x1 || y2 <= y1) return undefined;
  return [x1, y1, x2, y2];
}

async function fetchAllPages<T>(
  session: GrampsSession,
  endpointPath: string,
  pagesize = 100,
  onProgress?: (loaded: number, total?: number) => void,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<T[]> {
  const all: T[] = [];
  let page = 1;
  const maxPages = 100;
  let effectivePageSize = pagesize;

  while (page <= maxPages) {
    const sep = endpointPath.includes('?') ? '&' : '?';
    const path = `${endpointPath}${sep}page=${page}&pagesize=${pagesize}`;
    const res = await grampsFetch(session, path, {}, onTokenRefreshed);
    if (!res.ok) {
      throw new Error(describeGrampsError(res.status, endpointPath));
    }
    const batch = (await res.json()) as T[];
    if (!Array.isArray(batch) || batch.length === 0) break;

    all.push(...batch);
    const totalHeader = res.headers.get('X-Total-Count');
    const total = totalHeader ? parseInt(totalHeader, 10) : undefined;
    onProgress?.(all.length, total && !Number.isNaN(total) ? total : undefined);

    if (total && !Number.isNaN(total)) {
      if (all.length >= total) break;
    } else {
      // If X-Total-Count isn't exposed via CORS and the server silently caps pagesize,
      // remember the actual page size returned on page 1 so we don't stop prematurely.
      if (page === 1 && batch.length < pagesize && batch.length >= 10) {
        effectivePageSize = batch.length;
      } else if (batch.length < effectivePageSize) {
        break;
      }
    }
    page += 1;
  }

  return all;
}

export async function fetchNoteByHandle(
  session: GrampsSession,
  noteHandle: string,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<GrampsNote> {
  const res = await grampsFetch(
    session,
    `/api/notes/${encodeURIComponent(noteHandle)}`,
    {},
    onTokenRefreshed
  );
  if (!res.ok) {
    throw new Error(describeGrampsError(res.status, `note ${noteHandle}`));
  }
  const n = (await res.json()) as RawGrampsNote;
  const text = typeof n.text === 'string' ? n.text : n.text?.string || '';
  return {
    id: n.handle || noteHandle,
    grampsId: n.gramps_id,
    type: typeof n.type === 'string' && n.type.trim() ? n.type.trim() : 'General',
    text,
    private: Boolean(n.private),
  };
}

export async function fetchFromGrampsWeb(
  baseUrl: string,
  token: string,
  onProgress?: (message: string) => void,
  refreshToken?: string,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<GenealogyDataset> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const session: GrampsSession = {baseUrl: cleanUrl, token, refreshToken};
  const syncWarnings: string[] = [];

  onProgress?.('Fetching people…');
  const rawPeople = await fetchAllPages<RawGrampsPerson>(
    session,
    '/api/people/',
    100,
    (n, total) => onProgress?.(`Fetching people (${total ? `${n}/${total}` : n})…`),
    onTokenRefreshed
  );

  onProgress?.('Fetching events…');
  const rawEvents = await fetchAllPages<RawGrampsEvent>(
    session,
    '/api/events/',
    100,
    (n, total) => onProgress?.(`Fetching events (${total ? `${n}/${total}` : n})…`),
    onTokenRefreshed
  );

  onProgress?.('Fetching places…');
  const rawPlaces = await fetchAllPages<RawGrampsPlace>(
    session,
    '/api/places/',
    100,
    (n, total) => onProgress?.(`Fetching places (${total ? `${n}/${total}` : n})…`),
    onTokenRefreshed
  );

  // Fetch families, notes, and media sequentially to avoid parallel 401 token-refresh races
  // and surface real errors instead of silently returning empty arrays.
  onProgress?.('Fetching families…');
  let rawFamilies: RawGrampsFamily[] = [];
  try {
    rawFamilies = await fetchAllPages<RawGrampsFamily>(
      session,
      '/api/families/',
      100,
      (n, total) => onProgress?.(`Fetching families (${total ? `${n}/${total}` : n})…`),
      onTokenRefreshed
    );
  } catch (err) {
    syncWarnings.push(
      `Families: ${err instanceof Error ? err.message : 'failed to load'}`
    );
  }

  onProgress?.('Fetching notes…');
  let rawNotes: RawGrampsNote[] = [];
  try {
    rawNotes = await fetchAllPages<RawGrampsNote>(
      session,
      '/api/notes/',
      100,
      (n, total) => onProgress?.(`Fetching notes (${total ? `${n}/${total}` : n})…`),
      onTokenRefreshed
    );
  } catch (err) {
    syncWarnings.push(
      `Notes: ${err instanceof Error ? err.message : 'failed to load'}`
    );
  }

  onProgress?.('Fetching media…');
  let rawMedia: RawGrampsMediaObject[] = [];
  try {
    rawMedia = await fetchAllPages<RawGrampsMediaObject>(
      session,
      '/api/media/',
      100,
      (n, total) => onProgress?.(`Fetching media (${total ? `${n}/${total}` : n})…`),
      onTokenRefreshed
    );
  } catch (err) {
    syncWarnings.push(
      `Media: ${err instanceof Error ? err.message : 'failed to load'}`
    );
  }

  const dataset = transformGrampsPayload(
    rawPeople,
    rawEvents,
    rawPlaces,
    rawFamilies,
    `Gramps Web (${new URL(cleanUrl).hostname})`,
    rawNotes,
    rawMedia
  );
  if (syncWarnings.length > 0) {
    dataset.syncWarnings = syncWarnings;
  }
  return dataset;
}

function isLikelyImageMedia(mime: string, path?: string): boolean {
  const m = mime.toLowerCase();
  if (m.startsWith('image/')) return true;
  if (path && /\.(jpe?g|png|gif|webp|bmp|tiff?|avif)$/i.test(path.trim())) {
    return true;
  }
  return false;
}

function transformGrampsPayload(
  rawPeople: RawGrampsPerson[],
  rawEvents: RawGrampsEvent[],
  rawPlaces: RawGrampsPlace[],
  rawFamilies: RawGrampsFamily[],
  sourceLabel: string,
  rawNotes: RawGrampsNote[] = [],
  rawMedia: RawGrampsMediaObject[] = []
): GenealogyDataset {
  const notesCatalog: GrampsNote[] = [];
  const noteTextByHandle = new Map<string, string>();
  for (const n of rawNotes) {
    if (!n.handle) continue;
    const text = typeof n.text === 'string' ? n.text : n.text?.string || '';
    noteTextByHandle.set(n.handle, text);
    notesCatalog.push({
      id: n.handle,
      grampsId: n.gramps_id,
      type: typeof n.type === 'string' && n.type.trim() ? n.type.trim() : 'General',
      text,
      private: Boolean(n.private),
    });
  }

  const mediaByHandle = new Map<string, MediaAttachment>();
  const imageCatalog: MediaAttachment[] = [];
  for (const m of rawMedia) {
    const rawMime = (m.mime || '').trim();
    const isImg = isLikelyImageMedia(rawMime, m.path);
    const mime = rawMime || (isImg ? 'image/jpeg' : 'application/octet-stream');
    if (!m.handle) continue;
    const noteHandles = m.note_list?.filter(Boolean);
    const parsedDate = m.date ? formatGrampsDateVal(m.date).startDate : undefined;
    const item: MediaAttachment = {
      id: m.handle,
      grampsId: m.gramps_id,
      title: m.desc?.trim() || m.path?.split('/').pop() || m.gramps_id || 'Media item',
      mime,
      date: parsedDate && parsedDate !== '1900' ? parsedDate : undefined,
      private: Boolean(m.private),
      noteHandles: noteHandles?.length ? noteHandles : undefined,
    };
    mediaByHandle.set(m.handle, item);
    if (isImg) {
      imageCatalog.push(item);
    }
  }

  const resolveMediaRefs = (refs?: RawGrampsMediaRef[]): MediaAttachment[] | undefined => {
    if (!refs?.length) return undefined;
    const out: MediaAttachment[] = [];
    for (const r of refs) {
      if (!r.ref) continue;
      const base = mediaByHandle.get(r.ref);
      if (!base) {
        // Keep a placeholder entry even if /api/media/ failed or omitted this item
        out.push({
          id: r.ref,
          title: 'Attached media',
          mime: 'image/jpeg',
          rect: normalizeRect(r.rect),
        });
        continue;
      }
      out.push({
        ...base,
        rect: normalizeRect(r.rect),
      });
    }
    return out.length ? out : undefined;
  };

  const resolveNoteText = (handles?: string[]): string | undefined => {
    if (!handles?.length) return undefined;
    const parts = handles
      .map((h) => noteTextByHandle.get(h))
      .filter((t): t is string => Boolean(t && t.trim()));
    return parts.length ? parts.join('\n\n') : undefined;
  };

  const places: Place[] = rawPlaces
    .map((pl) => {
      const latNum = pl.lat !== undefined && pl.lat !== '' ? Number(pl.lat) : null;
      const lonNum = pl.long !== undefined && pl.long !== '' ? Number(pl.long) : null;
      return {
        id: pl.handle,
        name: pl.title || pl.name?.value || 'Unnamed Place',
        lat: latNum !== null && !Number.isNaN(latNum) ? latNum : null,
        lon: lonNum !== null && !Number.isNaN(lonNum) ? lonNum : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, {sensitivity: 'base'}));

  const eventMap = new Map<string, LifeEvent>();
  const eventRawTypeMap = new Map<string, string>();
  for (const ev of rawEvents) {
    const {startDate, endDate} = formatGrampsDateVal(ev.date);
    const type = normalizeEventType(ev.type);
    const noteHandles = ev.note_list?.filter(Boolean);
    if (ev.type) eventRawTypeMap.set(ev.handle, ev.type);
    eventMap.set(ev.handle, {
      id: ev.handle,
      grampsId: ev.gramps_id,
      type,
      title: ev.description || ev.type || 'Event',
      startDate,
      endDate,
      placeId: ev.place || undefined,
      description: ev.description || `${ev.type || 'Event'} recorded in Gramps.`,
      notes: resolveNoteText(noteHandles),
      noteHandles: noteHandles?.length ? noteHandles : undefined,
      mediaRefs: resolveMediaRefs(ev.media_list),
      personIds: [],
    });
  }

  const personSpouses = new Map<string, Set<string>>();
  const personChildren = new Map<string, Set<string>>();
  const personParents = new Map<string, Set<string>>();

  const ensureSet = (map: Map<string, Set<string>>, key: string) => {
    let s = map.get(key);
    if (!s) {
      s = new Set();
      map.set(key, s);
    }
    return s;
  };

  for (const fam of rawFamilies) {
    const f = fam.father_handle;
    const m = fam.mother_handle;
    if (f && m) {
      ensureSet(personSpouses, f).add(m);
      ensureSet(personSpouses, m).add(f);
    }
    for (const cRef of fam.child_ref_list || []) {
      const c = cRef.ref;
      if (!c) continue;
      if (f) {
        ensureSet(personChildren, f).add(c);
        ensureSet(personParents, c).add(f);
      }
      if (m) {
        ensureSet(personChildren, m).add(c);
        ensureSet(personParents, c).add(m);
      }
    }
    for (const eRef of fam.event_ref_list || []) {
      const ev = eRef.ref ? eventMap.get(eRef.ref) : undefined;
      if (!ev) continue;
      if (f && !ev.personIds.includes(f)) ev.personIds.push(f);
      if (m && !ev.personIds.includes(m)) ev.personIds.push(m);
    }
  }

  const people: Person[] = rawPeople.map((p, idx) => {
    const given = p.primary_name?.first_name?.trim() || 'Unknown';
    const surname = p.primary_name?.surname_list?.[0]?.surname?.trim() || '';
    const fullName = `${given} ${surname}`.trim();
    const linkedEvents: LifeEvent[] = [];

    for (const er of p.event_ref_list || []) {
      if (!er.ref) continue;
      const ev = eventMap.get(er.ref);
      if (ev) {
        if (!ev.personIds.includes(p.handle)) {
          ev.personIds.push(p.handle);
        }
        linkedEvents.push(ev);
      }
    }

    const birthEv = linkedEvents.find((e) => e.type === 'birth');
    const deathEv = linkedEvents.find((e) => e.type === 'death');
    const eventYears = linkedEvents
      .map((e) => extractYear(e.startDate))
      .filter((y): y is number => y !== null);

    const birthYear =
      extractYear(birthEv?.startDate) ??
      (eventYears.length ? Math.min(...eventYears) : 0);
    const deathYear = extractYear(deathEv?.startDate) ?? undefined;
    const noteHandles = p.note_list?.filter(Boolean);

    // Extract religion from Gramps Person Attribute ("Religion") or a linked "Religion" event
    let religion: string | undefined;
    for (const attr of p.attribute_list || []) {
      const attrType =
        typeof attr.type === 'string'
          ? attr.type
          : typeof attr.type?.string === 'string'
          ? attr.type.string
          : '';
      if (attrType.trim().toLowerCase() === 'religion' && attr.value?.trim()) {
        religion = attr.value.trim();
        break;
      }
    }
    if (!religion) {
      for (const er of p.event_ref_list || []) {
        if (!er.ref) continue;
        const rawT = (eventRawTypeMap.get(er.ref) || '').toLowerCase();
        if (rawT === 'religion') {
          const ev = eventMap.get(er.ref);
          const candidate = ev?.description?.trim();
          if (candidate && candidate.toLowerCase() !== 'religion recorded in gramps.') {
            religion = candidate;
            break;
          }
        }
      }
    }

    return {
      id: p.handle,
      grampsId: p.gramps_id,
      givenName: given,
      surname,
      fullName,
      birthYear,
      deathYear,
      gender: p.gender === 0 ? 'F' : p.gender === 1 ? 'M' : 'X',
      color: PERSON_PALETTE[idx % PERSON_PALETTE.length],
      bio: resolveNoteText(noteHandles),
      noteHandles: noteHandles?.length ? noteHandles : undefined,
      mediaRefs: resolveMediaRefs(p.media_list),
      religion,
      spouseIds: Array.from(personSpouses.get(p.handle) || []),
      childIds: Array.from(personChildren.get(p.handle) || []),
      parentIds: Array.from(personParents.get(p.handle) || []),
    };
  });

  return {
    sourceLabel,
    people,
    places,
    events: Array.from(eventMap.values()),
    grampsMedia: imageCatalog.sort((a, b) =>
      a.title.localeCompare(b.title, undefined, {sensitivity: 'base'})
    ),
    notesCatalog,
  };
}

// =============================================================================
// In-memory Authenticated Media Fetching + Client-Side Certificate/Photo Cropping
// =============================================================================

const mediaBlobCache = new Map<string, string>();
const mediaBlobDataCache = new Map<string, Blob>();
const inFlightMediaBlobs = new Map<string, Promise<Blob>>();

export function clearGrampsMediaCache(): void {
  for (const url of mediaBlobCache.values()) {
    URL.revokeObjectURL(url);
  }
  mediaBlobCache.clear();
  mediaBlobDataCache.clear();
  inFlightMediaBlobs.clear();
}

async function cropBlobToRect(
  blob: Blob,
  rect: [number, number, number, number]
): Promise<string> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode media image'));
      el.src = objectUrl;
    });

    const [x1, y1, x2, y2] = rect;
    const sx = Math.floor((x1 / 100) * img.naturalWidth);
    const sy = Math.floor((y1 / 100) * img.naturalHeight);
    const sw = Math.max(1, Math.round(((x2 - x1) / 100) * img.naturalWidth));
    const sh = Math.max(1, Math.round(((y2 - y1) / 100) * img.naturalHeight));

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable for cropping');
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const croppedBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to export cropped image'))),
        'image/jpeg',
        0.9
      );
    });
    return URL.createObjectURL(croppedBlob);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function fetchGrampsMediaBlobUrl(
  session: GrampsSession,
  mediaHandle: string,
  rect?: [number, number, number, number],
  onTokenRefreshed?: TokenRefreshCallback
): Promise<string> {
  const cleanUrl = normalizeBaseUrl(session.baseUrl);
  const cacheKey = `${cleanUrl}|${mediaHandle}|${rect ? rect.join(',') : 'full'}`;
  const cached = mediaBlobCache.get(cacheKey);
  if (cached) return cached;

  const fullKey = `${cleanUrl}|${mediaHandle}|full`;
  let sourceBlob = mediaBlobDataCache.get(fullKey);

  if (!sourceBlob) {
    let pending = inFlightMediaBlobs.get(fullKey);
    if (!pending) {
      pending = (async () => {
        let res: Response;
        try {
          res = await grampsFetch(
            session,
            `/api/media/${encodeURIComponent(mediaHandle)}/file`,
            {},
            onTokenRefreshed
          );
        } catch (err) {
          if (err instanceof TypeError) {
            throw new Error(
              'Gramps server unreachable — check gramps.localhost or retry'
            );
          }
          throw err;
        }
        if (!res.ok) {
          throw new Error(describeGrampsError(res.status, 'media file'));
        }
        const blob = await res.blob();
        mediaBlobDataCache.set(fullKey, blob);
        mediaBlobCache.set(fullKey, URL.createObjectURL(blob));
        return blob;
      })().finally(() => {
        inFlightMediaBlobs.delete(fullKey);
      });
      inFlightMediaBlobs.set(fullKey, pending);
    }
    sourceBlob = await pending;
  }

  if (!rect) {
    let fullUrl = mediaBlobCache.get(fullKey);
    if (!fullUrl) {
      fullUrl = URL.createObjectURL(sourceBlob);
      mediaBlobCache.set(fullKey, fullUrl);
    }
    return fullUrl;
  }

  const croppedUrl = await cropBlobToRect(sourceBlob, rect);
  mediaBlobCache.set(cacheKey, croppedUrl);
  return croppedUrl;
}

// =============================================================================
// Safe GET → Patch → PUT Write-Back (Notes, Places, Events, People)
// =============================================================================

export async function saveNoteToGramps(
  session: GrampsSession,
  note: GrampsNote,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<GrampsNote> {
  const isLocalNew = note.id.startsWith('N-local-');

  if (!isLocalNew) {
    const getRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(note.id)}`,
      {},
      onTokenRefreshed
    );
    if (!getRes.ok) {
      throw new Error(describeGrampsError(getRes.status, 'reading note'));
    }
    const existing = (await getRes.json()) as Record<string, unknown>;
    const updated = {
      ...existing,
      type: note.type || 'General',
      private: Boolean(note.private),
      text: {
        ...(existing.text as Record<string, unknown> | undefined),
        _class: 'StyledText',
        string: note.text,
      },
    };
    const putRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(note.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(updated),
      },
      onTokenRefreshed
    );
    if (!putRes.ok) {
      throw new Error(describeGrampsError(putRes.status, 'updating note'));
    }
    return note;
  }

  const createRes = await grampsFetch(
    session,
    '/api/notes/',
    {
      method: 'POST',
      body: JSON.stringify({
        type: note.type || 'General',
        private: Boolean(note.private),
        text: {_class: 'StyledText', string: note.text, tags: []},
      }),
    },
    onTokenRefreshed
  );
  if (!createRes.ok) {
    throw new Error(describeGrampsError(createRes.status, 'creating note'));
  }
  const created = (await createRes.json()) as
    | Array<{new?: {handle?: string; gramps_id?: string}}>
    | {handle?: string; gramps_id?: string};
  const newHandle = Array.isArray(created) ? created[0]?.new?.handle : created?.handle;
  const newGrampsId = Array.isArray(created)
    ? created[0]?.new?.gramps_id
    : created?.gramps_id;
  if (!newHandle) {
    throw new Error('Gramps Web did not return a handle for the new note.');
  }
  return {
    ...note,
    id: newHandle,
    grampsId: newGrampsId || note.grampsId,
  };
}

export async function syncPersonNoteLinkInGramps(
  session: GrampsSession,
  personId: string,
  noteHandle: string,
  action: 'add' | 'remove',
  onTokenRefreshed?: TokenRefreshCallback
): Promise<void> {
  const getRes = await grampsFetch(
    session,
    `/api/people/${encodeURIComponent(personId)}`,
    {},
    onTokenRefreshed
  );
  if (!getRes.ok) {
    throw new Error(describeGrampsError(getRes.status, 'reading linked person'));
  }
  const existing = (await getRes.json()) as Record<string, unknown>;
  const list = Array.isArray(existing.note_list)
    ? (existing.note_list as string[])
    : [];
  const nextList =
    action === 'add'
      ? list.includes(noteHandle)
        ? list
        : [...list, noteHandle]
      : list.filter((h) => h !== noteHandle);
  if (nextList.length === list.length && nextList.every((v, i) => v === list[i])) {
    return;
  }
  const putRes = await grampsFetch(
    session,
    `/api/people/${encodeURIComponent(personId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({...existing, note_list: nextList}),
    },
    onTokenRefreshed
  );
  if (!putRes.ok) {
    throw new Error(describeGrampsError(putRes.status, 'updating person note links'));
  }
}

export async function createPlaceInGramps(
  session: GrampsSession,
  place: Place,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<string> {
  const payload: Record<string, unknown> = {
    name: {_class: 'PlaceName', value: place.name},
    title: place.name,
  };
  if (place.lat !== null && place.lon !== null) {
    payload.lat = String(place.lat);
    payload.long = String(place.lon);
  }
  const res = await grampsFetch(
    session,
    '/api/places/',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    onTokenRefreshed
  );
  if (!res.ok) {
    throw new Error(describeGrampsError(res.status, 'creating place'));
  }
  const data = (await res.json()) as Array<{new?: {handle?: string}}> | {handle?: string};
  const handle = Array.isArray(data) ? data[0]?.new?.handle : data?.handle;
  if (!handle) {
    throw new Error('Gramps Web did not return a handle for the new place.');
  }
  return handle;
}

export async function savePlaceToGramps(
  session: GrampsSession,
  place: Place,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<Place> {
  const getRes = await grampsFetch(
    session,
    `/api/places/${encodeURIComponent(place.id)}`,
    {},
    onTokenRefreshed
  );
  if (!getRes.ok) {
    throw new Error(describeGrampsError(getRes.status, 'reading place'));
  }
  const existing = (await getRes.json()) as Record<string, unknown>;
  const existingName = (existing.name as Record<string, unknown> | undefined) || {};
  const payload: Record<string, unknown> = {
    ...existing,
    name: {...existingName, _class: 'PlaceName', value: place.name},
    title: place.name,
    lat: place.lat !== null ? String(place.lat) : '',
    long: place.lon !== null ? String(place.lon) : '',
  };
  const putRes = await grampsFetch(
    session,
    `/api/places/${encodeURIComponent(place.id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
    onTokenRefreshed
  );
  if (!putRes.ok) {
    throw new Error(describeGrampsError(putRes.status, 'updating place coordinates'));
  }
  return place;
}

export async function saveEventToGramps(
  session: GrampsSession,
  event: LifeEvent,
  isNew: boolean,
  newPlace?: Place,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<{event: LifeEvent; createdPlace?: Place}> {
  let placeId = event.placeId;
  let createdPlace: Place | undefined;

  if (newPlace) {
    const newHandle = await createPlaceInGramps(session, newPlace, onTokenRefreshed);
    placeId = newHandle;
    createdPlace = {...newPlace, id: newHandle};
  }

  const grampsType = EVENT_TYPE_TO_GRAMPS[event.type] || 'Custom';
  const dateObj = parseToGrampsDate(event.startDate, event.endDate);
  const realNoteHandles = (event.noteHandles || []).filter(
    (h) => !h.startsWith('N-local-')
  );

  if (!isNew) {
    const getRes = await grampsFetch(
      session,
      `/api/events/${encodeURIComponent(event.id)}`,
      {},
      onTokenRefreshed
    );
    if (!getRes.ok) {
      throw new Error(describeGrampsError(getRes.status, 'reading event'));
    }
    const existing = (await getRes.json()) as Record<string, unknown>;
    const updated = {
      ...existing,
      type: grampsType,
      description: event.title,
      date: dateObj,
      place: placeId || '',
      note_list:
        event.noteHandles !== undefined
          ? realNoteHandles
          : (existing.note_list as string[] | undefined) || [],
    };
    const putRes = await grampsFetch(
      session,
      `/api/events/${encodeURIComponent(event.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(updated),
      },
      onTokenRefreshed
    );
    if (!putRes.ok) {
      throw new Error(describeGrampsError(putRes.status, 'updating event'));
    }
    return {
      event: {...event, placeId},
      createdPlace,
    };
  }

  const createRes = await grampsFetch(
    session,
    '/api/events/',
    {
      method: 'POST',
      body: JSON.stringify({
        type: grampsType,
        description: event.title,
        date: dateObj,
        place: placeId || '',
        note_list: realNoteHandles,
      }),
    },
    onTokenRefreshed
  );
  if (!createRes.ok) {
    throw new Error(describeGrampsError(createRes.status, 'creating event'));
  }
  const created = (await createRes.json()) as
    | Array<{new?: {handle?: string; gramps_id?: string}}>
    | {handle?: string; gramps_id?: string};
  const newHandle = Array.isArray(created) ? created[0]?.new?.handle : created?.handle;
  const newGrampsId = Array.isArray(created)
    ? created[0]?.new?.gramps_id
    : created?.gramps_id;
  if (!newHandle) {
    throw new Error('Gramps Web did not return a handle for the new event.');
  }

  for (const pid of event.personIds) {
    const pGet = await grampsFetch(
      session,
      `/api/people/${encodeURIComponent(pid)}`,
      {},
      onTokenRefreshed
    );
    if (!pGet.ok) continue;
    const rawP = (await pGet.json()) as Record<string, unknown>;
    const refs = Array.isArray(rawP.event_ref_list)
      ? (rawP.event_ref_list as Array<{ref?: string}>)
      : [];
    if (refs.some((r) => r.ref === newHandle)) continue;
    const putP = await grampsFetch(
      session,
      `/api/people/${encodeURIComponent(pid)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          ...rawP,
          event_ref_list: [...refs, {ref: newHandle, role: 'Primary'}],
        }),
      },
      onTokenRefreshed
    );
    if (!putP.ok) {
      throw new Error(describeGrampsError(putP.status, 'linking event to person'));
    }
  }

  return {
    event: {
      ...event,
      id: newHandle,
      grampsId: newGrampsId || event.grampsId,
      placeId,
    },
    createdPlace,
  };
}

export async function deleteEventFromGramps(
  session: GrampsSession,
  eventId: string,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<void> {
  const res = await grampsFetch(
    session,
    `/api/events/${encodeURIComponent(eventId)}`,
    {method: 'DELETE'},
    onTokenRefreshed
  );
  if (!res.ok) {
    throw new Error(describeGrampsError(res.status, 'deleting event'));
  }
}

export async function savePersonToGramps(
  session: GrampsSession,
  person: Person,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<Person> {
  const getRes = await grampsFetch(
    session,
    `/api/people/${encodeURIComponent(person.id)}`,
    {},
    onTokenRefreshed
  );
  if (!getRes.ok) {
    throw new Error(describeGrampsError(getRes.status, 'reading person'));
  }
  const existing = (await getRes.json()) as Record<string, unknown>;

  const realNoteHandles = (person.noteHandles || []).filter(
    (h) => !h.startsWith('N-local-')
  );

  const existingPrimaryName = (existing.primary_name as Record<string, unknown>) || {};
  const existingSurnames = Array.isArray(existingPrimaryName.surname_list)
    ? (existingPrimaryName.surname_list as Array<Record<string, unknown>>)
    : [];
  const nextSurnameList = person.surname
    ? [
        {
          ...(existingSurnames[0] || {primary: true}),
          surname: person.surname,
          primary: true,
        },
        ...existingSurnames.slice(1),
      ]
    : existingSurnames;

  const updated = {
    ...existing,
    gender: person.gender === 'F' ? 0 : person.gender === 'M' ? 1 : 2,
    primary_name: {
      ...existingPrimaryName,
      first_name: person.givenName,
      surname_list: nextSurnameList,
    },
    note_list:
      person.noteHandles !== undefined
        ? realNoteHandles
        : (existing.note_list as string[] | undefined) || [],
  };

  const putRes = await grampsFetch(
    session,
    `/api/people/${encodeURIComponent(person.id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(updated),
    },
    onTokenRefreshed
  );
  if (!putRes.ok) {
    throw new Error(describeGrampsError(putRes.status, 'updating person'));
  }

  return person;
}

export async function saveMediaToGramps(
  session: GrampsSession,
  media: MediaAttachment,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<MediaAttachment> {
  if (media.id.startsWith('M-local-')) {
    return media;
  }
  const getRes = await grampsFetch(
    session,
    `/api/media/${encodeURIComponent(media.id)}`,
    {},
    onTokenRefreshed
  );
  if (!getRes.ok) {
    throw new Error(describeGrampsError(getRes.status, 'reading media item'));
  }
  const existing = (await getRes.json()) as Record<string, unknown>;
  const realNoteHandles = (media.noteHandles || []).filter(
    (h) => !h.startsWith('N-local-')
  );
  const updated: Record<string, unknown> = {
    ...existing,
    desc: media.title,
    private: Boolean(media.private),
    note_list:
      media.noteHandles !== undefined
        ? realNoteHandles
        : (existing.note_list as string[] | undefined) || [],
  };
  if (media.date?.trim()) {
    updated.date = parseToGrampsDate(media.date.trim());
  }
  const putRes = await grampsFetch(
    session,
    `/api/media/${encodeURIComponent(media.id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(updated),
    },
    onTokenRefreshed
  );
  if (!putRes.ok) {
    throw new Error(describeGrampsError(putRes.status, 'updating media item'));
  }
  return media;
}

export async function syncMediaLinkInGramps(
  session: GrampsSession,
  ownerKind: 'event' | 'person',
  ownerId: string,
  mediaHandle: string,
  action: 'add' | 'remove' | 'update-rect',
  rect?: [number, number, number, number],
  onTokenRefreshed?: TokenRefreshCallback
): Promise<void> {
  if (mediaHandle.startsWith('M-local-')) return;
  const endpoint =
    ownerKind === 'event'
      ? `/api/events/${encodeURIComponent(ownerId)}`
      : `/api/people/${encodeURIComponent(ownerId)}`;
  const getRes = await grampsFetch(session, endpoint, {}, onTokenRefreshed);
  if (!getRes.ok) {
    throw new Error(
      describeGrampsError(getRes.status, `reading linked ${ownerKind}`)
    );
  }
  const existing = (await getRes.json()) as Record<string, unknown>;
  const list = Array.isArray(existing.media_list)
    ? (existing.media_list as Array<Record<string, unknown>>)
    : [];

  let nextList: Array<Record<string, unknown>>;
  if (action === 'remove') {
    nextList = list.filter((r) => r.ref !== mediaHandle);
  } else if (action === 'update-rect') {
    let found = false;
    nextList = list.map((r) => {
      if (r.ref !== mediaHandle) return r;
      found = true;
      return rect ? {...r, rect} : (() => {
        const copy = {...r};
        delete copy.rect;
        return copy;
      })();
    });
    if (!found) return;
  } else {
    const idx = list.findIndex((r) => r.ref === mediaHandle);
    if (idx >= 0) {
      nextList = list.map((r, i) => {
        if (i !== idx) return r;
        return rect ? {...r, rect} : r;
      });
    } else {
      const entry: Record<string, unknown> = {
        _class: 'MediaRef',
        ref: mediaHandle,
      };
      if (rect) entry.rect = rect;
      nextList = [...list, entry];
    }
  }

  const putRes = await grampsFetch(
    session,
    endpoint,
    {
      method: 'PUT',
      body: JSON.stringify({...existing, media_list: nextList}),
    },
    onTokenRefreshed
  );
  if (!putRes.ok) {
    throw new Error(
      describeGrampsError(putRes.status, `updating ${ownerKind} media links`)
    );
  }
}

// =============================================================================
// Stories Stored as Structured Gramps Notes (type: "ChronoAtlas Story")
// =============================================================================

export const STORY_NOTE_TYPE = 'ChronoAtlas Story';
const STORY_SCHEMA_ID = 'chronoatlas-story-v1';

interface StoredStoryEnvelope {
  schema: string;
  story: Story;
}

function sanitizeStoryForGramps(story: Story): Story {
  const {grampsNoteHandle: _omit, ...rest} = story;
  void _omit;
  return {
    ...rest,
    stops: story.stops.map((stop) => ({
      ...stop,
      media: stop.media
        ? stop.media.map((m) =>
            m.url && m.url.startsWith('data:') ? {...m, url: undefined} : m
          )
        : undefined,
    })),
  };
}

/**
 * Parse every Gramps Note with type "ChronoAtlas Story" back into Story objects.
 */
export function extractStoriesFromNotes(notesCatalog?: GrampsNote[]): Story[] {
  if (!notesCatalog?.length) return [];
  const stories: Story[] = [];
  for (const note of notesCatalog) {
    if (note.type !== STORY_NOTE_TYPE || !note.text.trim()) continue;
    try {
      const parsed = JSON.parse(note.text) as StoredStoryEnvelope | Story;
      const candidate =
        parsed && typeof parsed === 'object' && 'story' in parsed && parsed.story
          ? parsed.story
          : (parsed as Story);
      if (candidate?.id && candidate?.title && Array.isArray(candidate.stops)) {
        stories.push({
          ...candidate,
          grampsNoteHandle: note.id,
        });
      }
    } catch {
      // Ignore malformed JSON notes without breaking dataset loading
    }
  }
  return stories;
}

/**
 * Save a Story into Gramps Web as a structured Note (POST if new, safe GET→PUT if existing).
 */
export async function saveStoryToGramps(
  session: GrampsSession,
  story: Story,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<Story> {
  const envelope: StoredStoryEnvelope = {
    schema: STORY_SCHEMA_ID,
    story: sanitizeStoryForGramps(story),
  };
  const serialized = JSON.stringify(envelope, null, 2);
  const existingHandle = story.grampsNoteHandle;

  if (existingHandle && !existingHandle.startsWith('N-local-')) {
    const getRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(existingHandle)}`,
      {},
      onTokenRefreshed
    );
    if (!getRes.ok) {
      throw new Error(describeGrampsError(getRes.status, 'reading story note'));
    }
    const existing = (await getRes.json()) as Record<string, unknown>;
    const putRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(existingHandle)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          ...existing,
          type: STORY_NOTE_TYPE,
          text: {
            ...(existing.text as Record<string, unknown> | undefined),
            _class: 'StyledText',
            string: serialized,
          },
        }),
      },
      onTokenRefreshed
    );
    if (!putRes.ok) {
      throw new Error(describeGrampsError(putRes.status, 'updating story note'));
    }
    return story;
  }

  const createRes = await grampsFetch(
    session,
    '/api/notes/',
    {
      method: 'POST',
      body: JSON.stringify({
        type: STORY_NOTE_TYPE,
        private: false,
        text: {_class: 'StyledText', string: serialized, tags: []},
      }),
    },
    onTokenRefreshed
  );
  if (!createRes.ok) {
    throw new Error(describeGrampsError(createRes.status, 'creating story note'));
  }
  const created = (await createRes.json()) as
    | Array<{new?: {handle?: string}}>
    | {handle?: string};
  const newHandle = Array.isArray(created) ? created[0]?.new?.handle : created?.handle;
  if (!newHandle) {
    throw new Error('Gramps Web did not return a handle for the story note.');
  }
  return {
    ...story,
    grampsNoteHandle: newHandle,
  };
}

// =============================================================================
// Custom History Milestones Stored as a Structured Gramps Note
// (type: "ChronoAtlas History")
// =============================================================================

export const HISTORY_NOTE_TYPE = 'ChronoAtlas History';
const HISTORY_SCHEMA_ID = 'chronoatlas-history-v1';

interface StoredHistoryEnvelope {
  schema: string;
  milestones: HistoricalMilestone[];
}

export function extractHistoryMilestonesFromNotes(notesCatalog?: GrampsNote[]): {
  noteHandle: string | null;
  milestones: HistoricalMilestone[];
} {
  if (!notesCatalog?.length) return {noteHandle: null, milestones: []};
  for (const note of notesCatalog) {
    if (note.type !== HISTORY_NOTE_TYPE || !note.text.trim()) continue;
    try {
      const parsed = JSON.parse(note.text) as
        | StoredHistoryEnvelope
        | HistoricalMilestone[];
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.milestones)
        ? parsed.milestones
        : null;
      if (list) {
        const clean = list.filter(
          (m) => m && typeof m.id === 'string' && typeof m.year === 'number' && typeof m.label === 'string'
        );
        return {noteHandle: note.id, milestones: clean};
      }
    } catch {
      // Ignore malformed JSON notes
    }
  }
  return {noteHandle: null, milestones: []};
}

export async function saveHistoryMilestonesToGramps(
  session: GrampsSession,
  milestones: HistoricalMilestone[],
  existingNoteHandle: string | null,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<string> {
  const envelope: StoredHistoryEnvelope = {
    schema: HISTORY_SCHEMA_ID,
    milestones,
  };
  const serialized = JSON.stringify(envelope, null, 2);

  if (existingNoteHandle && !existingNoteHandle.startsWith('N-local-')) {
    const getRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(existingNoteHandle)}`,
      {},
      onTokenRefreshed
    );
    if (!getRes.ok) {
      throw new Error(describeGrampsError(getRes.status, 'reading history note'));
    }
    const existing = (await getRes.json()) as Record<string, unknown>;
    const putRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(existingNoteHandle)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          ...existing,
          type: HISTORY_NOTE_TYPE,
          text: {
            ...(existing.text as Record<string, unknown> | undefined),
            _class: 'StyledText',
            string: serialized,
          },
        }),
      },
      onTokenRefreshed
    );
    if (!putRes.ok) {
      throw new Error(describeGrampsError(putRes.status, 'updating history note'));
    }
    return existingNoteHandle;
  }

  const createRes = await grampsFetch(
    session,
    '/api/notes/',
    {
      method: 'POST',
      body: JSON.stringify({
        type: HISTORY_NOTE_TYPE,
        private: false,
        text: {_class: 'StyledText', string: serialized, tags: []},
      }),
    },
    onTokenRefreshed
  );
  if (!createRes.ok) {
    throw new Error(describeGrampsError(createRes.status, 'creating history note'));
  }
  const created = (await createRes.json()) as
    | Array<{new?: {handle?: string}}>
    | {handle?: string};
  const newHandle = Array.isArray(created) ? created[0]?.new?.handle : created?.handle;
  if (!newHandle) {
    throw new Error('Gramps Web did not return a handle for the history note.');
  }
  return newHandle;
}

export const WORKSPACE_NOTE_TYPE = 'ChronoAtlas Workspace';
const WORKSPACE_SCHEMA_ID = 'chronoatlas-workspace-v1';
const MAX_GRAMPS_MAP_DATA_URL_LEN = 400_000;

export interface StoredWorkspaceState {
  activePersonIds: string[];
  treePersonIds?: string[];
  customMaps: import('../types/genealogy').HistoricMapLayer[];
  prefs?: WorkspacePrefs;
}

interface StoredWorkspaceEnvelope {
  schema: string;
  activePersonIds: string[];
  treePersonIds?: string[];
  customMaps: import('../types/genealogy').HistoricMapLayer[];
  prefs?: WorkspacePrefs;
}

const VALID_VIEW_TABS = new Set<ViewTab>([
  'atlas',
  'spiral',
  'stories',
  'tree',
  'mapprep',
  'archive',
]);
const VALID_TREE_LAYOUTS = new Set<TreeLayoutMode>(['generations', 'radial', 'force']);
const VALID_TREE_COLORS = new Set<TreeColorMode>([
  'surname',
  'religion',
  'branch',
  'generation',
]);
const VALID_TREE_SCOPES = new Set<TreeScopeMode>(['all', 'selected', 'path']);

function sanitizeWorkspacePrefs(raw: unknown): WorkspacePrefs | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const out: WorkspacePrefs = {};

  if (typeof p.activeTab === 'string' && VALID_VIEW_TABS.has(p.activeTab as ViewTab)) {
    out.activeTab = p.activeTab as ViewTab;
  }
  if (p.historyPacks && typeof p.historyPacks === 'object') {
    const hp = p.historyPacks as Record<string, unknown>;
    if (
      typeof hp.general === 'boolean' &&
      typeof hp.ireland === 'boolean' &&
      typeof hp.cork === 'boolean' &&
      typeof hp.custom === 'boolean'
    ) {
      out.historyPacks = {
        general: hp.general,
        ireland: hp.ireland,
        cork: hp.cork,
        custom: hp.custom,
      };
    }
  }
  if (typeof p.showHistoricalTimeline === 'boolean') {
    out.showHistoricalTimeline = p.showHistoricalTimeline;
  }
  if (typeof p.atlasOverlayMode === 'string' && p.atlasOverlayMode.trim()) {
    out.atlasOverlayMode = p.atlasOverlayMode;
  }
  if (p.tree && typeof p.tree === 'object') {
    const t = p.tree as Record<string, unknown>;
    const tree: Partial<TreeViewPrefs> = {};
    if (
      typeof t.layoutMode === 'string' &&
      VALID_TREE_LAYOUTS.has(t.layoutMode as TreeLayoutMode)
    ) {
      tree.layoutMode = t.layoutMode as TreeLayoutMode;
    }
    if (
      typeof t.colorMode === 'string' &&
      VALID_TREE_COLORS.has(t.colorMode as TreeColorMode)
    ) {
      tree.colorMode = t.colorMode as TreeColorMode;
    }
    if (
      typeof t.scopeMode === 'string' &&
      VALID_TREE_SCOPES.has(t.scopeMode as TreeScopeMode)
    ) {
      tree.scopeMode = t.scopeMode as TreeScopeMode;
    }
    if (typeof t.includeDescendants === 'boolean') {
      tree.includeDescendants = t.includeDescendants;
    }
    if (typeof t.lensEnabled === 'boolean') {
      tree.lensEnabled = t.lensEnabled;
    }
    if (
      tree.layoutMode &&
      tree.colorMode &&
      tree.scopeMode &&
      typeof tree.includeDescendants === 'boolean' &&
      typeof tree.lensEnabled === 'boolean'
    ) {
      out.tree = tree as TreeViewPrefs;
    }
  }

  return Object.keys(out).length > 0 ? out : null;
}

export function extractWorkspaceStateFromNotes(notesCatalog?: GrampsNote[]): {
  noteHandle: string | null;
  activePersonIds: string[] | null;
  treePersonIds: string[] | null;
  customMaps: import('../types/genealogy').HistoricMapLayer[] | null;
  prefs: WorkspacePrefs | null;
} {
  if (!notesCatalog?.length) {
    return {
      noteHandle: null,
      activePersonIds: null,
      treePersonIds: null,
      customMaps: null,
      prefs: null,
    };
  }
  for (const note of notesCatalog) {
    if (note.type !== WORKSPACE_NOTE_TYPE || !note.text.trim()) continue;
    try {
      const parsed = JSON.parse(note.text) as Partial<StoredWorkspaceEnvelope>;
      if (!parsed || typeof parsed !== 'object') continue;
      const activePersonIds = Array.isArray(parsed.activePersonIds)
        ? parsed.activePersonIds.filter((id): id is string => typeof id === 'string')
        : null;
      const treePersonIds = Array.isArray(parsed.treePersonIds)
        ? parsed.treePersonIds.filter((id): id is string => typeof id === 'string')
        : null;
      const customMaps = Array.isArray(parsed.customMaps)
        ? parsed.customMaps.filter(
            (m): m is import('../types/genealogy').HistoricMapLayer =>
              Boolean(
                m &&
                  typeof m.id === 'string' &&
                  typeof m.title === 'string' &&
                  m.bounds &&
                  typeof m.bounds.north === 'number'
              )
          )
        : null;
      const prefs = sanitizeWorkspacePrefs(parsed.prefs);
      return {
        noteHandle: note.id,
        activePersonIds,
        treePersonIds,
        customMaps,
        prefs,
      };
    } catch {
      // Ignore malformed workspace JSON notes
    }
  }
  return {
    noteHandle: null,
    activePersonIds: null,
    treePersonIds: null,
    customMaps: null,
    prefs: null,
  };
}

export function filterMapsForGrampsSync(
  customMaps: import('../types/genealogy').HistoricMapLayer[]
): {
  syncableMaps: import('../types/genealogy').HistoricMapLayer[];
  skippedCount: number;
} {
  const syncableMaps: import('../types/genealogy').HistoricMapLayer[] = [];
  let skippedCount = 0;
  for (const m of customMaps) {
    const isHugeDataUrl =
      typeof m.imageUrl === 'string' &&
      m.imageUrl.startsWith('data:') &&
      m.imageUrl.length > MAX_GRAMPS_MAP_DATA_URL_LEN &&
      !m.tileUrlTemplate;
    if (isHugeDataUrl) {
      skippedCount++;
      continue;
    }
    // Strip oversized inline preview image if a real tileUrlTemplate is present so the note stays light;
    // also omit inline sourceImageUrl data URLs so the Gramps workspace note stays compact while keeping gcpPoints
    const needsStripSource =
      typeof m.sourceImageUrl === 'string' && m.sourceImageUrl.startsWith('data:');
    if (
      typeof m.imageUrl === 'string' &&
      m.imageUrl.startsWith('data:') &&
      m.imageUrl.length > MAX_GRAMPS_MAP_DATA_URL_LEN &&
      m.tileUrlTemplate
    ) {
      syncableMaps.push({
        ...m,
        imageUrl: '',
        ...(needsStripSource ? {sourceImageUrl: undefined} : {}),
      });
    } else if (needsStripSource) {
      syncableMaps.push({...m, sourceImageUrl: undefined});
    } else {
      syncableMaps.push(m);
    }
  }
  return {syncableMaps, skippedCount};
}

export async function saveWorkspaceStateToGramps(
  session: GrampsSession,
  state: StoredWorkspaceState,
  existingNoteHandle: string | null,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<{noteHandle: string; skippedMaps: number; serialized: string}> {
  const {syncableMaps, skippedCount} = filterMapsForGrampsSync(state.customMaps);
  const envelope: StoredWorkspaceEnvelope = {
    schema: WORKSPACE_SCHEMA_ID,
    activePersonIds: state.activePersonIds,
    ...(state.treePersonIds ? {treePersonIds: state.treePersonIds} : {}),
    customMaps: syncableMaps,
    ...(state.prefs ? {prefs: state.prefs} : {}),
  };
  const serialized = JSON.stringify(envelope, null, 2);

  if (existingNoteHandle && !existingNoteHandle.startsWith('N-local-')) {
    const getRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(existingNoteHandle)}`,
      {},
      onTokenRefreshed
    );
    if (!getRes.ok) {
      throw new Error(describeGrampsError(getRes.status, 'reading workspace note'));
    }
    const existing = (await getRes.json()) as Record<string, unknown>;
    const putRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(existingNoteHandle)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          ...existing,
          type: WORKSPACE_NOTE_TYPE,
          text: {
            ...(existing.text as Record<string, unknown> | undefined),
            _class: 'StyledText',
            string: serialized,
          },
        }),
      },
      onTokenRefreshed
    );
    if (!putRes.ok) {
      throw new Error(describeGrampsError(putRes.status, 'updating workspace note'));
    }
    return {noteHandle: existingNoteHandle, skippedMaps: skippedCount, serialized};
  }

  const createRes = await grampsFetch(
    session,
    '/api/notes/',
    {
      method: 'POST',
      body: JSON.stringify({
        type: WORKSPACE_NOTE_TYPE,
        private: false,
        text: {_class: 'StyledText', string: serialized, tags: []},
      }),
    },
    onTokenRefreshed
  );
  if (!createRes.ok) {
    throw new Error(describeGrampsError(createRes.status, 'creating workspace note'));
  }
  const created = (await createRes.json()) as
    | Array<{new?: {handle?: string}}>
    | {handle?: string};
  const newHandle = Array.isArray(created) ? created[0]?.new?.handle : created?.handle;
  if (!newHandle) {
    throw new Error('Gramps Web did not return a handle for the workspace note.');
  }
  return {noteHandle: newHandle, skippedMaps: skippedCount, serialized};
}

/**
 * Delete a story's backing Note from Gramps Web.
 */
export async function deleteStoryFromGramps(
  session: GrampsSession,
  grampsNoteHandle: string,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<void> {
  if (!grampsNoteHandle || grampsNoteHandle.startsWith('N-local-')) return;
  const res = await grampsFetch(
    session,
    `/api/notes/${encodeURIComponent(grampsNoteHandle)}`,
    {method: 'DELETE'},
    onTokenRefreshed
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(describeGrampsError(res.status, 'deleting story note'));
  }
}

// =============================================================================
// Entity Dossiers Stored as Structured Gramps Notes (type: "ChronoAtlas Dossier")
// =============================================================================

export const DOSSIER_NOTE_TYPE = 'ChronoAtlas Dossier';
const DOSSIER_SCHEMA_ID = 'chronoatlas-dossier-v1';

interface StoredDossierEnvelope {
  schema: string;
  dossier: Omit<EntityDossier, 'grampsNoteHandle'>;
}

export function extractDossiersFromNotes(
  notesCatalog?: GrampsNote[]
): Record<string, EntityDossier> {
  const map: Record<string, EntityDossier> = {};
  if (!notesCatalog?.length) return map;
  for (const note of notesCatalog) {
    if (note.type !== DOSSIER_NOTE_TYPE || !note.text.trim()) continue;
    try {
      const parsed = JSON.parse(note.text) as StoredDossierEnvelope | EntityDossier;
      const candidate =
        parsed && typeof parsed === 'object' && 'dossier' in parsed && parsed.dossier
          ? parsed.dossier
          : (parsed as EntityDossier);
      if (
        candidate?.entityId &&
        (candidate.entityKind === 'person' ||
          candidate.entityKind === 'place' ||
          candidate.entityKind === 'event' ||
          candidate.entityKind === 'media' ||
          candidate.entityKind === 'story' ||
          candidate.entityKind === 'map')
      ) {
        const key = candidate.key || `${candidate.entityKind}:${candidate.entityId}`;
        map[key] = {
          ...candidate,
          key,
          body: typeof candidate.body === 'string' ? candidate.body : '',
          updatedAt: candidate.updatedAt || new Date().toISOString(),
          grampsNoteHandle: note.id,
        };
      }
    } catch {
      // Ignore malformed JSON notes without breaking dataset loading
    }
  }
  return map;
}

export async function saveDossierToGramps(
  session: GrampsSession,
  dossier: EntityDossier,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<EntityDossier> {
  const {grampsNoteHandle: existingHandle, ...rest} = dossier;
  const sanitizedDossier: Omit<EntityDossier, 'grampsNoteHandle'> = {
    ...rest,
    media: rest.media
      ? rest.media.map((m) =>
          m.url && m.url.startsWith('data:') ? {...m, url: undefined} : m
        )
      : undefined,
  };
  const envelope: StoredDossierEnvelope = {
    schema: DOSSIER_SCHEMA_ID,
    dossier: sanitizedDossier,
  };
  const serialized = JSON.stringify(envelope, null, 2);

  if (existingHandle && !existingHandle.startsWith('N-local-')) {
    const getRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(existingHandle)}`,
      {},
      onTokenRefreshed
    );
    if (!getRes.ok) {
      throw new Error(describeGrampsError(getRes.status, 'reading dossier note'));
    }
    const existing = (await getRes.json()) as Record<string, unknown>;
    const putRes = await grampsFetch(
      session,
      `/api/notes/${encodeURIComponent(existingHandle)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          ...existing,
          type: DOSSIER_NOTE_TYPE,
          text: {
            ...(existing.text as Record<string, unknown> | undefined),
            _class: 'StyledText',
            string: serialized,
          },
        }),
      },
      onTokenRefreshed
    );
    if (!putRes.ok) {
      throw new Error(describeGrampsError(putRes.status, 'updating dossier note'));
    }
    return dossier;
  }

  const createRes = await grampsFetch(
    session,
    '/api/notes/',
    {
      method: 'POST',
      body: JSON.stringify({
        type: DOSSIER_NOTE_TYPE,
        private: false,
        text: {_class: 'StyledText', string: serialized, tags: []},
      }),
    },
    onTokenRefreshed
  );
  if (!createRes.ok) {
    throw new Error(describeGrampsError(createRes.status, 'creating dossier note'));
  }
  const created = (await createRes.json()) as
    | Array<{new?: {handle?: string}}>
    | {handle?: string};
  const newHandle = Array.isArray(created) ? created[0]?.new?.handle : created?.handle;
  if (!newHandle) {
    throw new Error('Gramps Web did not return a handle for the dossier note.');
  }
  return {
    ...dossier,
    grampsNoteHandle: newHandle,
  };
}

export async function deleteDossierFromGramps(
  session: GrampsSession,
  grampsNoteHandle: string,
  onTokenRefreshed?: TokenRefreshCallback
): Promise<void> {
  if (!grampsNoteHandle || grampsNoteHandle.startsWith('N-local-')) return;
  const res = await grampsFetch(
    session,
    `/api/notes/${encodeURIComponent(grampsNoteHandle)}`,
    {method: 'DELETE'},
    onTokenRefreshed
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(describeGrampsError(res.status, 'deleting dossier note'));
  }
}

export function parseImportedDataset(rawJsonText: string): GenealogyDataset {
  const parsed = JSON.parse(rawJsonText) as Record<string, unknown>;

  if (
    Array.isArray(parsed.people) &&
    Array.isArray(parsed.events) &&
    Array.isArray(parsed.places)
  ) {
    const firstPerson = parsed.people[0] as Record<string, unknown> | undefined;
    if (firstPerson && 'fullName' in firstPerson) {
      return {
        sourceLabel:
          typeof parsed.sourceLabel === 'string'
            ? parsed.sourceLabel
            : 'Imported JSON Archive',
        people: parsed.people as Person[],
        places: parsed.places as Place[],
        events: parsed.events as LifeEvent[],
        grampsMedia: Array.isArray(parsed.grampsMedia)
          ? (parsed.grampsMedia as MediaAttachment[])
          : undefined,
        notesCatalog: Array.isArray(parsed.notesCatalog)
          ? (parsed.notesCatalog as GrampsNote[])
          : undefined,
      };
    }
    return transformGrampsPayload(
      parsed.people as RawGrampsPerson[],
      parsed.events as RawGrampsEvent[],
      parsed.places as RawGrampsPlace[],
      Array.isArray(parsed.families) ? (parsed.families as RawGrampsFamily[]) : [],
      'Imported Gramps JSON',
      Array.isArray(parsed.notes) ? (parsed.notes as RawGrampsNote[]) : [],
      Array.isArray(parsed.media) ? (parsed.media as RawGrampsMediaObject[]) : []
    );
  }

  throw new Error('Unrecognized JSON format. Expected people, events, and places arrays.');
}

export function downloadJsonFile(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
