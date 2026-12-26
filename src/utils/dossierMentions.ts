import {
  DossierEntityKind,
  DossierTarget,
  EntityDossier,
  Story,
} from '../types/genealogy';

export type MentionSegment =
  | {type: 'text'; text: string}
  | {
      type: 'mention';
      kind: DossierEntityKind;
      id: string;
      label: string;
      raw: string;
    };

export interface StoryBacklink {
  storyId: string;
  storyTitle: string;
  stopIndex: number;
  stopTitle: string;
}

export interface DossierBacklinks {
  stories: StoryBacklink[];
  dossiers: EntityDossier[];
}

const MENTION_REGEX = /\[\[(person|place|event|media|story|map|note):([^|\]]+)(?:\|([^\]]*))?\]\]/g;

const INTERNAL_NOTE_TYPES = new Set([
  'ChronoAtlas Story',
  'ChronoAtlas History',
  'ChronoAtlas Workspace',
  'ChronoAtlas Dossier',
]);

export function isUserArchiveNote(note: {type?: string}): boolean {
  return !INTERNAL_NOTE_TYPES.has((note.type || '').trim());
}

export function dossierKey(kind: DossierEntityKind, id: string): string {
  return `${kind}:${id}`;
}

export function hasDossierContent(dossier?: EntityDossier | null): boolean {
  if (!dossier) return false;
  return Boolean(
    dossier.body.trim() ||
      (dossier.summary || '').trim() ||
      (dossier.media?.length || 0) > 0
  );
}

export function formatEntityMention(
  kind: DossierEntityKind,
  id: string,
  label: string
): string {
  const safeId = id.replace(/[|\]]/g, '');
  const safeLabel = (label || id).replace(/[|\]]/g, ' ').replace(/\s+/g, ' ').trim();
  return `[[${kind}:${safeId}|${safeLabel}]]`;
}

export function parseDossierText(text: string): MentionSegment[] {
  if (!text) return [];
  const segments: MentionSegment[] = [];
  let lastIndex = 0;
  MENTION_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_REGEX.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({type: 'text', text: text.slice(lastIndex, match.index)});
    }
    const kind = match[1] as DossierEntityKind;
    const id = match[2].trim();
    const label = (match[3] || id).trim();
    segments.push({
      type: 'mention',
      kind,
      id,
      label,
      raw: match[0],
    });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({type: 'text', text: text.slice(lastIndex)});
  }
  return segments;
}

export function extractMentionsFromText(text: string): DossierTarget[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: DossierTarget[] = [];
  for (const seg of parseDossierText(text)) {
    if (seg.type !== 'mention') continue;
    const k = dossierKey(seg.kind, seg.id);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({kind: seg.kind, id: seg.id});
  }
  return out;
}

export function computeDossierBacklinks(
  target: DossierTarget,
  stories: Story[],
  dossiers: Record<string, EntityDossier>
): DossierBacklinks {
  const targetKey = dossierKey(target.kind, target.id);
  const storyLinks: StoryBacklink[] = [];
  for (const story of stories) {
    for (let idx = 0; idx < story.stops.length; idx++) {
      const stop = story.stops[idx];
      const mentioned = extractMentionsFromText(stop.narrative || '').some(
        (m) => m.kind === target.kind && m.id === target.id
      );
      if (mentioned) {
        storyLinks.push({
          storyId: story.id,
          storyTitle: story.title,
          stopIndex: idx,
          stopTitle: stop.title || `Stop ${idx + 1}`,
        });
      }
    }
  }

  const dossierLinks: EntityDossier[] = [];
  for (const d of Object.values(dossiers)) {
    if (d.key === targetKey || !hasDossierContent(d)) continue;
    const mentioned = extractMentionsFromText(d.body || '').some(
      (m) => m.kind === target.kind && m.id === target.id
    );
    if (mentioned) {
      dossierLinks.push(d);
    }
  }

  return {stories: storyLinks, dossiers: dossierLinks};
}

export function buildWrittenDossierKeySet(
  dossiers: Record<string, EntityDossier>
): Set<string> {
  const keys = new Set<string>();
  for (const d of Object.values(dossiers)) {
    if (hasDossierContent(d)) keys.add(d.key);
  }
  return keys;
}
