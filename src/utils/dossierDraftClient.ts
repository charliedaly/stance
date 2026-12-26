import type {
  DossierEntityKind,
  DossierTarget,
  EntityDossier,
  GrampsNote,
  GrampsSession,
  HistoricMapLayer,
  LifeEvent,
  MediaAttachment,
  Person,
  Place,
  Story,
} from '../types/genealogy';
import {dossierKey, hasDossierContent} from './dossierMentions';
import {fetchGrampsMediaBlobUrl} from '../services/grampsClient';

export interface StoryScopeCandidate {
  key: string;
  kind: 'event' | 'person' | 'place';
  id: string;
  label: string;
  sublabel: string;
  noteCount: number;
  mediaCount: number;
  hasDossier: boolean;
  needsReview: boolean;
}

export interface CollectStoryScopeResult {
  events: StoryScopeCandidate[];
  people: StoryScopeCandidate[];
  places: StoryScopeCandidate[];
}

/**
 * Gather all events, people, and places connected to a story:
 * - People referenced in story stops or story.treePersonIds
 * - Places referenced in story stops, secondaryPlaceIds, or any connected event
 * - Events directly referenced in stops, involving any story person, or at any story place
 */
export function collectStoryDossierCandidates(
  story: Story,
  people: Person[],
  places: Place[],
  events: LifeEvent[],
  dossiers: Record<string, EntityDossier>,
  notesCatalog: GrampsNote[] = []
): CollectStoryScopeResult {
  const personMap = new Map(people.map((p) => [p.id, p]));
  const placeMap = new Map(places.map((p) => [p.id, p]));
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const noteMap = new Map(notesCatalog.map((n) => [n.id, n]));

  const storyPersonIds = new Set<string>(story.treePersonIds || []);
  const storyPlaceIds = new Set<string>();
  const storyEventIds = new Set<string>();

  for (const stop of story.stops) {
    for (const pid of stop.personIds || []) {
      if (personMap.has(pid)) storyPersonIds.add(pid);
    }
    if (stop.placeId && placeMap.has(stop.placeId)) {
      storyPlaceIds.add(stop.placeId);
    }
    for (const sid of stop.secondaryPlaceIds || []) {
      if (placeMap.has(sid)) storyPlaceIds.add(sid);
    }
    if (stop.eventId && eventMap.has(stop.eventId)) {
      storyEventIds.add(stop.eventId);
      const ev = eventMap.get(stop.eventId)!;
      for (const pid of ev.personIds) {
        if (personMap.has(pid)) storyPersonIds.add(pid);
      }
      if (ev.placeId && placeMap.has(ev.placeId)) {
        storyPlaceIds.add(ev.placeId);
      }
    }
  }

  // Expand events to all events involving any story person or occurring at any story place
  for (const ev of events) {
    if (
      ev.personIds.some((pid) => storyPersonIds.has(pid)) ||
      (ev.placeId && storyPlaceIds.has(ev.placeId))
    ) {
      storyEventIds.add(ev.id);
      if (ev.placeId && placeMap.has(ev.placeId)) {
        storyPlaceIds.add(ev.placeId);
      }
    }
  }

  const checkDossier = (kind: DossierEntityKind, id: string) => {
    const key = dossierKey(kind, id);
    const d = dossiers[key];
    const hasDossier = hasDossierContent(d) || Boolean(d?.media?.length);
    return {key, hasDossier, needsReview: Boolean(d?.needsReview)};
  };

  const countNotes = (handles?: string[], inlineText?: string) => {
    let count = inlineText && inlineText.trim() ? 1 : 0;
    if (handles) {
      for (const h of handles) {
        if (noteMap.get(h)?.text?.trim()) count += 1;
      }
    }
    return count;
  };

  const eventItems: StoryScopeCandidate[] = Array.from(storyEventIds)
    .map((id) => eventMap.get(id))
    .filter((ev): ev is LifeEvent => Boolean(ev))
    .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''))
    .map((ev) => {
      const {key, hasDossier, needsReview} = checkDossier('event', ev.id);
      const pl = ev.placeId ? placeMap.get(ev.placeId)?.name : undefined;
      const dateStr = (ev.startDate || '').slice(0, 10);
      return {
        key,
        kind: 'event',
        id: ev.id,
        label: ev.title || ev.type,
        sublabel: [dateStr, pl].filter(Boolean).join(' · ') || ev.type,
        noteCount: countNotes(ev.noteHandles, ev.notes),
        mediaCount: ev.mediaRefs?.length || 0,
        hasDossier,
        needsReview,
      };
    });

  const personItems: StoryScopeCandidate[] = Array.from(storyPersonIds)
    .map((id) => personMap.get(id))
    .filter((p): p is Person => Boolean(p))
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((p) => {
      const {key, hasDossier, needsReview} = checkDossier('person', p.id);
      const life =
        p.birthYear || p.deathYear
          ? `${p.birthYear || '?'}–${p.deathYear || ''}`
          : '';
      return {
        key,
        kind: 'person',
        id: p.id,
        label: p.fullName,
        sublabel: [life, p.occupation].filter(Boolean).join(' · ') || 'Person',
        noteCount: countNotes(p.noteHandles, p.bio),
        mediaCount: p.mediaRefs?.length || 0,
        hasDossier,
        needsReview,
      };
    });

  const placeItems: StoryScopeCandidate[] = Array.from(storyPlaceIds)
    .map((id) => placeMap.get(id))
    .filter((pl): pl is Place => Boolean(pl))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((pl) => {
      const {key, hasDossier, needsReview} = checkDossier('place', pl.id);
      const linkedEvs = eventItems.filter(
        (ev) => eventMap.get(ev.id)?.placeId === pl.id
      ).length;
      return {
        key,
        kind: 'place',
        id: pl.id,
        label: pl.name,
        sublabel:
          [pl.region || pl.country, linkedEvs > 0 ? `${linkedEvs} event${linkedEvs === 1 ? '' : 's'}` : '']
            .filter(Boolean)
            .join(' · ') || 'Place',
        noteCount: 0,
        mediaCount: 0,
        hasDossier,
        needsReview,
      };
    });

  return {events: eventItems, people: personItems, places: placeItems};
}

/** Downscale an image URL into a compact JPEG base64 payload (without data: prefix) */
async function encodeCompactImageForDraft(
  url: string,
  maxSide = 1280
): Promise<{mimeType: 'image/jpeg'; data: string} | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!url.startsWith('blob:') && !url.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      try {
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        if (!iw || !ih) return resolve(null);
        const scale = Math.min(1, maxSide / Math.max(iw, ih));
        const tw = Math.max(1, Math.round(iw * scale));
        const th = Math.max(1, Math.round(ih * scale));
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, tw, th);
        ctx.drawImage(img, 0, 0, tw, th);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx < 0) return resolve(null);
        resolve({mimeType: 'image/jpeg', data: dataUrl.slice(commaIdx + 1)});
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function gatherCompactImages(
  mediaRefs: MediaAttachment[],
  grampsSession: GrampsSession | null,
  maxImages = 2
): Promise<Array<{mimeType: 'image/jpeg'; data: string}>> {
  const out: Array<{mimeType: 'image/jpeg'; data: string}> = [];
  for (const m of mediaRefs) {
    if (out.length >= maxImages) break;
    if (m.mime && !m.mime.toLowerCase().startsWith('image/')) continue;
    try {
      let url = m.url || '';
      if (!url && grampsSession) {
        url = await fetchGrampsMediaBlobUrl(grampsSession, m.id, m.rect);
      }
      if (!url) continue;
      const encoded = await encodeCompactImageForDraft(url);
      if (encoded && encoded.data.length <= 2_100_000) {
        out.push(encoded);
      }
    } catch {
      // Skip unreachable media scans silently; text metadata is still included
    }
  }
  return out;
}

export async function requestDraftDossier(params: {
  candidate: StoryScopeCandidate;
  story: Story;
  people: Person[];
  places: Place[];
  events: LifeEvent[];
  notesCatalog: GrampsNote[];
  grampsMedia: MediaAttachment[];
  grampsSession: GrampsSession | null;
  includeImages: boolean;
}): Promise<{summary: string; body: string}> {
  const {
    candidate,
    story,
    people,
    places,
    events,
    notesCatalog,
    grampsMedia,
    grampsSession,
    includeImages,
  } = params;

  const personMap = new Map(people.map((p) => [p.id, p]));
  const placeMap = new Map(places.map((p) => [p.id, p]));
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const noteMap = new Map(notesCatalog.map((n) => [n.id, n]));
  const mediaMap = new Map(grampsMedia.map((m) => [m.id, m]));

  const notes: Array<{type: string; text: string}> = [];
  const mediaItems: Array<{title: string; date?: string; mime?: string}> = [];
  const mediaRefsForImages: MediaAttachment[] = [];
  const references: Array<{kind: DossierEntityKind; id: string; label: string}> = [];
  const refSeen = new Set<string>();
  const addRef = (kind: DossierEntityKind, id: string, label: string) => {
    const k = `${kind}:${id}`;
    if (refSeen.has(k) || !label) return;
    refSeen.add(k);
    references.push({kind, id, label});
  };

  addRef('story', story.id, story.title);

  const collectMediaAndNotes = (handles?: string[], mediaRefs?: MediaAttachment[]) => {
    for (const h of handles || []) {
      const n = noteMap.get(h);
      if (n?.text?.trim()) {
        notes.push({type: n.type || 'Note', text: n.text.trim()});
      }
    }
    for (const m of mediaRefs || []) {
      const full = mediaMap.get(m.id) || m;
      mediaItems.push({title: full.title, date: full.date, mime: full.mime});
      mediaRefsForImages.push(full);
      addRef('media', full.id, full.title);
      for (const mh of full.noteHandles || []) {
        const mn = noteMap.get(mh);
        if (mn?.text?.trim()) {
          notes.push({type: `Media Note (${full.title})`, text: mn.text.trim()});
        }
      }
    }
  };

  let heading = candidate.label;
  let eventType = '';
  let dateLabel = '';
  let description = '';
  let source = '';
  let placeSummary = '';
  let personMeta = '';

  if (candidate.kind === 'event') {
    const ev = eventMap.get(candidate.id);
    if (!ev) throw new Error('Event record not found.');
    heading = ev.title || ev.type;
    eventType = ev.type;
    dateLabel = [ev.startDate, ev.endDate ? `to ${ev.endDate}` : ''].filter(Boolean).join(' ');
    description = ev.description || '';
    source = ev.source || '';
    if (ev.notes?.trim()) {
      notes.push({type: 'Event Note', text: ev.notes.trim()});
    }
    if (ev.placeId) {
      const pl = placeMap.get(ev.placeId);
      if (pl) {
        placeSummary = [pl.name, pl.address, pl.region, pl.country].filter(Boolean).join(', ');
        addRef('place', pl.id, pl.name);
      }
    }
    const linkedPeopleNames: string[] = [];
    for (const pid of ev.personIds) {
      const p = personMap.get(pid);
      if (p) {
        linkedPeopleNames.push(p.fullName);
        addRef('person', p.id, p.fullName);
      }
    }
    if (linkedPeopleNames.length > 0) {
      personMeta = `People involved: ${linkedPeopleNames.join(', ')}`;
    }
    collectMediaAndNotes(ev.noteHandles, ev.mediaRefs);
  } else if (candidate.kind === 'person') {
    const p = personMap.get(candidate.id);
    if (!p) throw new Error('Person record not found.');
    heading = p.fullName;
    dateLabel = p.birthYear || p.deathYear ? `${p.birthYear || '?'}–${p.deathYear || ''}` : '';
    description = p.bio || '';
    const bits: string[] = [];
    if (p.occupation) bits.push(`Occupation: ${p.occupation}`);
    if (p.religion) bits.push(`Religion: ${p.religion}`);
    if (p.branch) bits.push(`Branch: ${p.branch}`);
    const parents = p.parentIds.map((id) => personMap.get(id)).filter((x): x is Person => Boolean(x));
    const spouses = p.spouseIds.map((id) => personMap.get(id)).filter((x): x is Person => Boolean(x));
    const children = p.childIds.map((id) => personMap.get(id)).filter((x): x is Person => Boolean(x));
    if (parents.length) {
      bits.push(`Parents: ${parents.map((x) => x.fullName).join(', ')}`);
      parents.forEach((x) => addRef('person', x.id, x.fullName));
    }
    if (spouses.length) {
      bits.push(`Spouses: ${spouses.map((x) => x.fullName).join(', ')}`);
      spouses.forEach((x) => addRef('person', x.id, x.fullName));
    }
    if (children.length) {
      bits.push(`Children: ${children.map((x) => x.fullName).join(', ')}`);
      children.forEach((x) => addRef('person', x.id, x.fullName));
    }
    const personEvents = events
      .filter((ev) => ev.personIds.includes(p.id))
      .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''))
      .slice(0, 12);
    if (personEvents.length) {
      bits.push(
        `Timeline events: ${personEvents
          .map((ev) => `${(ev.startDate || '').slice(0, 10)} ${ev.title}`)
          .join('; ')}`
      );
      personEvents.forEach((ev) => {
        addRef('event', ev.id, ev.title);
        if (ev.placeId) {
          const pl = placeMap.get(ev.placeId);
          if (pl) addRef('place', pl.id, pl.name);
        }
      });
    }
    personMeta = bits.join('\n');
    collectMediaAndNotes(p.noteHandles, p.mediaRefs);
  } else if (candidate.kind === 'place') {
    const pl = placeMap.get(candidate.id);
    if (!pl) throw new Error('Place record not found.');
    heading = pl.name;
    placeSummary = [pl.name, pl.address, pl.region, pl.country].filter(Boolean).join(', ');
    const placeEvents = events
      .filter((ev) => ev.placeId === pl.id)
      .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''))
      .slice(0, 15);
    const peopleAtPlace = new Set<string>();
    for (const ev of placeEvents) {
      addRef('event', ev.id, ev.title);
      for (const pid of ev.personIds) {
        const p = personMap.get(pid);
        if (p) {
          peopleAtPlace.add(p.fullName);
          addRef('person', p.id, p.fullName);
        }
      }
    }
    description = placeEvents
      .map(
        (ev) =>
          `${(ev.startDate || '').slice(0, 10) || 'Undated'}: ${ev.title}${ev.description ? ` — ${ev.description}` : ''}`
      )
      .join('\n');
    if (peopleAtPlace.size > 0) {
      personMeta = `Associated people: ${Array.from(peopleAtPlace).slice(0, 20).join(', ')}`;
    }
  }

  const images =
    includeImages && mediaRefsForImages.length > 0
      ? await gatherCompactImages(mediaRefsForImages, grampsSession, 2)
      : [];

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 40000);
  let res: Response;
  try {
    res = await fetch('/api/draft-dossier', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      signal: controller.signal,
      body: JSON.stringify({
        entityKind: candidate.kind,
        heading,
        storyTitle: story.title,
        eventType,
        dateLabel,
        placeSummary,
        personMeta,
        description,
        source,
        notes,
        mediaItems,
        references,
        images,
      }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Draft request timed out — please retry.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }

  const payload = (await res.json().catch(() => ({}))) as {
    summary?: string;
    body?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status}).`);
  }
  if (!payload.body) {
    throw new Error('Server returned an empty dossier draft.');
  }

  return {
    summary: payload.summary || '',
    body: payload.body,
  };
}

/**
 * Draft an archival dossier for any single entity (person, place, event, media, story, map, or note).
 */
export async function requestDraftForDossierTarget(params: {
  target: DossierTarget;
  people: Person[];
  places: Place[];
  events: LifeEvent[];
  stories: Story[];
  historicMaps: HistoricMapLayer[];
  notesCatalog: GrampsNote[];
  grampsMedia: MediaAttachment[];
  grampsSession: GrampsSession | null;
  includeImages?: boolean;
}): Promise<{summary: string; body: string}> {
  const {
    target,
    people,
    places,
    events,
    stories,
    historicMaps,
    notesCatalog,
    grampsMedia,
    grampsSession,
    includeImages = true,
  } = params;

  const personMap = new Map(people.map((p) => [p.id, p]));
  const placeMap = new Map(places.map((p) => [p.id, p]));
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const storyMap = new Map(stories.map((s) => [s.id, s]));
  const mapLayerMap = new Map(historicMaps.map((m) => [m.id, m]));
  const noteMap = new Map(notesCatalog.map((n) => [n.id, n]));
  const mediaMap = new Map(grampsMedia.map((m) => [m.id, m]));

  const notes: Array<{type: string; text: string}> = [];
  const mediaItems: Array<{title: string; date?: string; mime?: string}> = [];
  const mediaRefsForImages: MediaAttachment[] = [];
  const references: Array<{kind: DossierEntityKind; id: string; label: string}> = [];
  const refSeen = new Set<string>();
  const addRef = (kind: DossierEntityKind, id: string, label: string) => {
    const k = `${kind}:${id}`;
    if (refSeen.has(k) || !label) return;
    refSeen.add(k);
    references.push({kind, id, label});
  };

  const collectMediaAndNotes = (handles?: string[], mediaRefs?: MediaAttachment[]) => {
    for (const h of handles || []) {
      const n = noteMap.get(h);
      if (n?.text?.trim()) {
        notes.push({type: n.type || 'Note', text: n.text.trim()});
        addRef('note', n.id, n.grampsId || n.type || 'Note');
      }
    }
    for (const m of mediaRefs || []) {
      const full = mediaMap.get(m.id) || m;
      mediaItems.push({title: full.title, date: full.date, mime: full.mime});
      mediaRefsForImages.push(full);
      addRef('media', full.id, full.title);
      for (const mh of full.noteHandles || []) {
        const mn = noteMap.get(mh);
        if (mn?.text?.trim()) {
          notes.push({type: `Media Note (${full.title})`, text: mn.text.trim()});
          addRef('note', mn.id, mn.grampsId || mn.type || 'Note');
        }
      }
    }
  };

  let heading = '';
  let storyTitle = '';
  let eventType = '';
  let dateLabel = '';
  let description = '';
  let source = '';
  let placeSummary = '';
  let personMeta = '';

  if (target.kind === 'event') {
    const ev = eventMap.get(target.id);
    if (!ev) throw new Error('Event record not found.');
    heading = ev.title || ev.type;
    eventType = ev.type;
    dateLabel = [ev.startDate, ev.endDate ? `to ${ev.endDate}` : ''].filter(Boolean).join(' ');
    description = ev.description || '';
    source = ev.source || '';
    if (ev.notes?.trim()) notes.push({type: 'Event Note', text: ev.notes.trim()});
    if (ev.placeId) {
      const pl = placeMap.get(ev.placeId);
      if (pl) {
        placeSummary = [pl.name, pl.address, pl.region, pl.country].filter(Boolean).join(', ');
        addRef('place', pl.id, pl.name);
      }
    }
    const linkedPeopleNames: string[] = [];
    for (const pid of ev.personIds) {
      const p = personMap.get(pid);
      if (p) {
        linkedPeopleNames.push(p.fullName);
        addRef('person', p.id, p.fullName);
      }
    }
    if (linkedPeopleNames.length > 0) {
      personMeta = `People involved: ${linkedPeopleNames.join(', ')}`;
    }
    collectMediaAndNotes(ev.noteHandles, ev.mediaRefs);
  } else if (target.kind === 'person') {
    const p = personMap.get(target.id);
    if (!p) throw new Error('Person record not found.');
    heading = p.fullName;
    dateLabel = p.birthYear || p.deathYear ? `${p.birthYear || '?'}–${p.deathYear || ''}` : '';
    description = p.bio || '';
    const bits: string[] = [];
    if (p.occupation) bits.push(`Occupation: ${p.occupation}`);
    if (p.religion) bits.push(`Religion: ${p.religion}`);
    if (p.branch) bits.push(`Branch: ${p.branch}`);
    const parents = p.parentIds.map((id) => personMap.get(id)).filter((x): x is Person => Boolean(x));
    const spouses = p.spouseIds.map((id) => personMap.get(id)).filter((x): x is Person => Boolean(x));
    const children = p.childIds.map((id) => personMap.get(id)).filter((x): x is Person => Boolean(x));
    if (parents.length) {
      bits.push(`Parents: ${parents.map((x) => x.fullName).join(', ')}`);
      parents.forEach((x) => addRef('person', x.id, x.fullName));
    }
    if (spouses.length) {
      bits.push(`Spouses: ${spouses.map((x) => x.fullName).join(', ')}`);
      spouses.forEach((x) => addRef('person', x.id, x.fullName));
    }
    if (children.length) {
      bits.push(`Children: ${children.map((x) => x.fullName).join(', ')}`);
      children.forEach((x) => addRef('person', x.id, x.fullName));
    }
    const personEvents = events
      .filter((ev) => ev.personIds.includes(p.id))
      .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''))
      .slice(0, 14);
    if (personEvents.length) {
      bits.push(
        `Timeline events: ${personEvents
          .map((ev) => `${(ev.startDate || '').slice(0, 10)} ${ev.title}`)
          .join('; ')}`
      );
      personEvents.forEach((ev) => {
        addRef('event', ev.id, ev.title);
        if (ev.placeId) {
          const pl = placeMap.get(ev.placeId);
          if (pl) addRef('place', pl.id, pl.name);
        }
      });
    }
    personMeta = bits.join('\n');
    collectMediaAndNotes(p.noteHandles, p.mediaRefs);
  } else if (target.kind === 'place') {
    const pl = placeMap.get(target.id);
    if (!pl) throw new Error('Place record not found.');
    heading = pl.name;
    placeSummary = [pl.name, pl.address, pl.region, pl.country].filter(Boolean).join(', ');
    const placeEvents = events
      .filter((ev) => ev.placeId === pl.id)
      .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''))
      .slice(0, 15);
    const peopleAtPlace = new Set<string>();
    for (const ev of placeEvents) {
      addRef('event', ev.id, ev.title);
      for (const pid of ev.personIds) {
        const p = personMap.get(pid);
        if (p) {
          peopleAtPlace.add(p.fullName);
          addRef('person', p.id, p.fullName);
        }
      }
    }
    description = placeEvents
      .map(
        (ev) =>
          `${(ev.startDate || '').slice(0, 10) || 'Undated'}: ${ev.title}${ev.description ? ` — ${ev.description}` : ''}`
      )
      .join('\n');
    if (peopleAtPlace.size > 0) {
      personMeta = `Associated people: ${Array.from(peopleAtPlace).slice(0, 20).join(', ')}`;
    }
  } else if (target.kind === 'media') {
    const m = mediaMap.get(target.id);
    if (!m) throw new Error('Media item not found.');
    heading = m.title;
    dateLabel = m.date || '';
    mediaItems.push({title: m.title, date: m.date, mime: m.mime});
    mediaRefsForImages.push(m);
    for (const mh of m.noteHandles || []) {
      const mn = noteMap.get(mh);
      if (mn?.text?.trim()) {
        notes.push({type: mn.type || 'Media Note', text: mn.text.trim()});
        addRef('note', mn.id, mn.grampsId || mn.type || 'Note');
      }
    }
    const relPeople = people.filter((p) => p.mediaRefs?.some((r) => r.id === m.id));
    const relEvents = events.filter((ev) => ev.mediaRefs?.some((r) => r.id === m.id));
    relPeople.forEach((p) => addRef('person', p.id, p.fullName));
    relEvents.forEach((ev) => {
      addRef('event', ev.id, ev.title);
      if (ev.placeId) {
        const pl = placeMap.get(ev.placeId);
        if (pl) addRef('place', pl.id, pl.name);
      }
    });
    const bits: string[] = [];
    if (relPeople.length) bits.push(`Linked people: ${relPeople.map((p) => p.fullName).join(', ')}`);
    if (relEvents.length) bits.push(`Linked events: ${relEvents.map((e) => e.title).join(', ')}`);
    personMeta = bits.join('\n');
  } else if (target.kind === 'story') {
    const st = storyMap.get(target.id);
    if (!st) throw new Error('Story record not found.');
    heading = st.title;
    storyTitle = st.title;
    description = [
      st.subtitle,
      ...st.stops.map((s, i) => `Stop ${i + 1}: ${s.title}${s.yearLabel ? ` (${s.yearLabel})` : ''} — ${s.narrative || ''}`),
    ]
      .filter(Boolean)
      .join('\n');
    const seenPeople = new Set<string>(st.treePersonIds || []);
    for (const s of st.stops) {
      (s.personIds || []).forEach((id) => seenPeople.add(id));
      if (s.placeId) {
        const pl = placeMap.get(s.placeId);
        if (pl) addRef('place', pl.id, pl.name);
      }
      if (s.eventId) {
        const ev = eventMap.get(s.eventId);
        if (ev) addRef('event', ev.id, ev.title);
      }
    }
    seenPeople.forEach((id) => {
      const p = personMap.get(id);
      if (p) addRef('person', p.id, p.fullName);
    });
  } else if (target.kind === 'map') {
    const hm = mapLayerMap.get(target.id);
    if (!hm) throw new Error('Historic map record not found.');
    heading = hm.title;
    dateLabel = hm.year ? String(hm.year) : '';
    placeSummary = [hm.city, hm.attribution].filter(Boolean).join(' · ');
    const inBounds = places
      .filter(
        (pl) =>
          pl.lat !== null &&
          pl.lon !== null &&
          pl.lat <= hm.bounds.north &&
          pl.lat >= hm.bounds.south &&
          pl.lon >= hm.bounds.west &&
          pl.lon <= hm.bounds.east
      )
      .slice(0, 20);
    if (inBounds.length > 0) {
      personMeta = `Archive places inside map bounds: ${inBounds.map((pl) => pl.name).join(', ')}`;
      inBounds.forEach((pl) => addRef('place', pl.id, pl.name));
    }
    description = `Map bounds: N ${hm.bounds.north.toFixed(4)}, S ${hm.bounds.south.toFixed(4)}, W ${hm.bounds.west.toFixed(4)}, E ${hm.bounds.east.toFixed(4)}.`;
  } else if (target.kind === 'note') {
    const n = noteMap.get(target.id);
    if (!n) throw new Error('Note record not found.');
    heading = n.grampsId ? `${n.type || 'Note'} (${n.grampsId})` : n.type || 'Archive Note';
    notes.push({type: n.type || 'Note', text: n.text.trim()});
    const relPeople = people.filter((p) => p.noteHandles?.includes(n.id));
    const relEvents = events.filter((ev) => ev.noteHandles?.includes(n.id));
    const relMedia = grampsMedia.filter((m) => m.noteHandles?.includes(n.id));
    relPeople.forEach((p) => addRef('person', p.id, p.fullName));
    relEvents.forEach((ev) => addRef('event', ev.id, ev.title));
    relMedia.forEach((m) => addRef('media', m.id, m.title));
    const bits: string[] = [];
    if (relPeople.length) bits.push(`Attached to people: ${relPeople.map((p) => p.fullName).join(', ')}`);
    if (relEvents.length) bits.push(`Attached to events: ${relEvents.map((e) => e.title).join(', ')}`);
    if (relMedia.length) bits.push(`Attached to media: ${relMedia.map((m) => m.title).join(', ')}`);
    personMeta = bits.join('\n');
  }

  const images =
    includeImages && mediaRefsForImages.length > 0
      ? await gatherCompactImages(mediaRefsForImages, grampsSession, 2)
      : [];

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 40000);
  let res: Response;
  try {
    res = await fetch('/api/draft-dossier', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      signal: controller.signal,
      body: JSON.stringify({
        entityKind: target.kind,
        heading,
        storyTitle,
        eventType,
        dateLabel,
        placeSummary,
        personMeta,
        description,
        source,
        notes,
        mediaItems,
        references,
        images,
      }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Draft request timed out — please retry.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }

  const payload = (await res.json().catch(() => ({}))) as {
    summary?: string;
    body?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status}).`);
  }
  if (!payload.body) {
    throw new Error('Server returned an empty dossier draft.');
  }

  return {
    summary: payload.summary || '',
    body: payload.body,
  };
}
