import type {
  DossierEntityKind,
  EntityDossier,
  GrampsNote,
  GrampsSession,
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

  const res = await fetch('/api/draft-dossier', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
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
