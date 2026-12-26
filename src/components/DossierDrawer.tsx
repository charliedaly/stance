import {useEffect, useMemo, useState} from 'react';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  Compass,
  FileEdit,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Map as MapIcon,
  MapPin,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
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
  UserRole,
} from '../types/genealogy';
import {
  computeDossierBacklinks,
  dossierKey,
  hasDossierContent,
} from '../utils/dossierMentions';
import {requestDraftForDossierTarget} from '../utils/dossierDraftClient';
import {formatLifeYears} from '../utils/eventIcons';
import {MentionText} from './MentionText';
import {MentionTextarea} from './MentionTextarea';
import {GrampsMediaImage} from './GrampsMediaImage';

interface DossierDrawerProps {
  stack: DossierTarget[];
  people: Person[];
  places: Place[];
  events: LifeEvent[];
  stories: Story[];
  historicMaps?: HistoricMapLayer[];
  dossiers: Record<string, EntityDossier>;
  dossierKeys: Set<string>;
  role: UserRole;
  grampsSession?: GrampsSession | null;
  grampsMedia?: MediaAttachment[];
  notesCatalog?: GrampsNote[];
  onNavigate: (target: DossierTarget) => void;
  onBack: () => void;
  onJumpToBreadcrumb: (index: number) => void;
  onClose: () => void;
  onSaveDossier: (dossier: EntityDossier) => void;
  onDeleteDossier: (key: string) => void;
  onOpenInAtlas: (target: DossierTarget) => void;
  onOpenRecord: (target: DossierTarget) => void;
  onOpenStoryStop: (storyId: string, stopIndex: number) => void;
}

export function DossierDrawer({
  stack,
  people,
  places,
  events,
  stories,
  historicMaps = [],
  dossiers,
  dossierKeys,
  role,
  grampsSession = null,
  grampsMedia = [],
  notesCatalog = [],
  onNavigate,
  onBack,
  onJumpToBreadcrumb,
  onClose,
  onSaveDossier,
  onDeleteDossier,
  onOpenInAtlas,
  onOpenRecord,
  onOpenStoryStop,
}: DossierDrawerProps) {
  const target = stack.length > 0 ? stack[stack.length - 1] : null;
  const key = target ? dossierKey(target.kind, target.id) : '';
  const existingDossier = key ? dossiers[key] : undefined;

  const [isEditing, setIsEditing] = useState(false);
  const [draftSummary, setDraftSummary] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftMedia, setDraftMedia] = useState<MediaAttachment[]>([]);
  const [editingCropIdx, setEditingCropIdx] = useState<number | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDraftingAi, setIsDraftingAi] = useState(false);
  const [draftAiError, setDraftAiError] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const placeMap = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const eventMap = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const mediaMap = useMemo(() => new Map(grampsMedia.map((m) => [m.id, m])), [grampsMedia]);
  const storyMap = useMemo(() => new Map(stories.map((s) => [s.id, s])), [stories]);
  const mapLayerMap = useMemo(
    () => new Map(historicMaps.map((m) => [m.id, m])),
    [historicMaps]
  );
  const noteMap = useMemo(
    () => new Map(notesCatalog.map((n) => [n.id, n])),
    [notesCatalog]
  );

  useEffect(() => {
    setDraftSummary(existingDossier?.summary || '');
    setDraftBody(existingDossier?.body || '');
    setDraftMedia(existingDossier?.media ? [...existingDossier.media] : []);
    setEditingCropIdx(null);
    setLightboxMedia(null);
    setIsEditing(false);
    setConfirmDelete(false);
    setDraftAiError(null);
  }, [key, existingDossier?.summary, existingDossier?.body, existingDossier?.media]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxMedia) setLightboxMedia(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, lightboxMedia, onClose]);

  const resolveLabel = (t: DossierTarget): string => {
    if (t.kind === 'person') return personMap.get(t.id)?.fullName || 'Person';
    if (t.kind === 'place') return placeMap.get(t.id)?.name || 'Place';
    if (t.kind === 'event') return eventMap.get(t.id)?.title || 'Event';
    if (t.kind === 'media') return mediaMap.get(t.id)?.title || 'Media item';
    if (t.kind === 'story') return storyMap.get(t.id)?.title || 'Story';
    if (t.kind === 'note') {
      const n = noteMap.get(t.id);
      if (n?.grampsId) return `${n.type || 'Note'} (${n.grampsId})`;
      return n?.type || 'Archive note';
    }
    return mapLayerMap.get(t.id)?.title || 'Historic map';
  };

  const backlinks = useMemo(() => {
    if (!target) return {stories: [], dossiers: []};
    return computeDossierBacklinks(target, stories, dossiers);
  }, [target, stories, dossiers]);

  const related = useMemo(() => {
    if (!target) return {people: [] as Person[], places: [] as Place[], events: [] as LifeEvent[]};
    if (target.kind === 'person') {
      const p = personMap.get(target.id);
      if (!p) return {people: [], places: [], events: []};
      const relIds = Array.from(
        new Set([...p.parentIds, ...p.spouseIds, ...p.childIds])
      ).filter((id) => id !== p.id);
      const relPeople = relIds
        .map((id) => personMap.get(id))
        .filter((x): x is Person => Boolean(x));
      const relEvents = events
        .filter((ev) => ev.personIds.includes(p.id))
        .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
      const relPlaceIds = Array.from(
        new Set(relEvents.map((ev) => ev.placeId).filter((id): id is string => Boolean(id)))
      );
      const relPlaces = relPlaceIds
        .map((id) => placeMap.get(id))
        .filter((x): x is Place => Boolean(x));
      return {people: relPeople, places: relPlaces, events: relEvents};
    }
    if (target.kind === 'place') {
      const relEvents = events
        .filter((ev) => ev.placeId === target.id)
        .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
      const pidSet = new Set<string>();
      for (const ev of relEvents) {
        for (const pid of ev.personIds) pidSet.add(pid);
      }
      const relPeople = Array.from(pidSet)
        .map((id) => personMap.get(id))
        .filter((x): x is Person => Boolean(x));
      return {people: relPeople, places: [], events: relEvents};
    }
    if (target.kind === 'event') {
      const ev = eventMap.get(target.id);
      if (!ev) return {people: [], places: [], events: []};
      const relPeople = ev.personIds
        .map((id) => personMap.get(id))
        .filter((x): x is Person => Boolean(x));
      const pl = ev.placeId ? placeMap.get(ev.placeId) : undefined;
      return {people: relPeople, places: pl ? [pl] : [], events: []};
    }
    if (target.kind === 'media') {
      const relPeople = people.filter((p) => p.mediaRefs?.some((r) => r.id === target.id));
      const relEvents = events
        .filter((ev) => ev.mediaRefs?.some((r) => r.id === target.id))
        .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
      const relPlaceIds = Array.from(
        new Set(relEvents.map((ev) => ev.placeId).filter((id): id is string => Boolean(id)))
      );
      const relPlaces = relPlaceIds
        .map((id) => placeMap.get(id))
        .filter((x): x is Place => Boolean(x));
      return {people: relPeople, places: relPlaces, events: relEvents};
    }
    if (target.kind === 'story') {
      const st = storyMap.get(target.id);
      if (!st) return {people: [], places: [], events: []};
      const pidSet = new Set<string>(st.treePersonIds || []);
      const plSet = new Set<string>();
      const evSet = new Set<string>();
      for (const stop of st.stops) {
        for (const pid of stop.personIds || []) pidSet.add(pid);
        if (stop.placeId) plSet.add(stop.placeId);
        for (const sid of stop.secondaryPlaceIds || []) plSet.add(sid);
        if (stop.eventId) evSet.add(stop.eventId);
      }
      return {
        people: Array.from(pidSet)
          .map((id) => personMap.get(id))
          .filter((x): x is Person => Boolean(x)),
        places: Array.from(plSet)
          .map((id) => placeMap.get(id))
          .filter((x): x is Place => Boolean(x)),
        events: Array.from(evSet)
          .map((id) => eventMap.get(id))
          .filter((x): x is LifeEvent => Boolean(x)),
      };
    }
    if (target.kind === 'note') {
      const relPeople = people.filter((p) => p.noteHandles?.includes(target.id));
      const relEvents = events
        .filter((ev) => ev.noteHandles?.includes(target.id))
        .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
      const relPlaceIds = Array.from(
        new Set(relEvents.map((ev) => ev.placeId).filter((id): id is string => Boolean(id)))
      );
      const relPlaces = relPlaceIds
        .map((id) => placeMap.get(id))
        .filter((x): x is Place => Boolean(x));
      return {people: relPeople, places: relPlaces, events: relEvents};
    }
    // Historic map: show places falling inside its geographic bounds
    const hm = mapLayerMap.get(target.id);
    if (!hm) return {people: [], places: [], events: []};
    const relPlaces = places.filter(
      (pl) =>
        pl.lat !== null &&
        pl.lon !== null &&
        pl.lat <= hm.bounds.north &&
        pl.lat >= hm.bounds.south &&
        pl.lon >= hm.bounds.west &&
        pl.lon <= hm.bounds.east
    );
    return {people: [], places: relPlaces, events: []};
  }, [target, personMap, placeMap, eventMap, storyMap, mapLayerMap, people, places, events]);

  if (!target) return null;

  const entityPerson = target.kind === 'person' ? personMap.get(target.id) : undefined;
  const entityPlace = target.kind === 'place' ? placeMap.get(target.id) : undefined;
  const entityEvent = target.kind === 'event' ? eventMap.get(target.id) : undefined;
  const entityMedia = target.kind === 'media' ? mediaMap.get(target.id) : undefined;
  const entityStory = target.kind === 'story' ? storyMap.get(target.id) : undefined;
  const entityMapLayer = target.kind === 'map' ? mapLayerMap.get(target.id) : undefined;
  const entityNote = target.kind === 'note' ? noteMap.get(target.id) : undefined;

  const heading = resolveLabel(target);
  const metaLine = entityPerson
    ? formatLifeYears(entityPerson.birthYear, entityPerson.deathYear, {unknownDeath: '…'})
    : entityPlace
      ? entityPlace.region || ''
      : entityEvent
        ? [
            (entityEvent.startDate || '').slice(0, 10),
            entityEvent.placeId ? placeMap.get(entityEvent.placeId)?.name : undefined,
          ]
            .filter(Boolean)
            .join(' · ')
        : entityMedia
          ? [entityMedia.date, entityMedia.grampsId, entityMedia.mime].filter(Boolean).join(' · ')
          : entityStory
            ? `${entityStory.stops.length} ${entityStory.stops.length === 1 ? 'stop' : 'stops'}${entityStory.subtitle ? ` · ${entityStory.subtitle}` : ''}`
            : entityNote
              ? [entityNote.type || 'Note', entityNote.grampsId, entityNote.private ? 'Private' : '']
                  .filter(Boolean)
                  .join(' · ')
              : entityMapLayer
                ? [entityMapLayer.year, entityMapLayer.city].filter(Boolean).join(' · ')
                : '';

  const KindIcon =
    target.kind === 'person'
      ? User
      : target.kind === 'place'
        ? MapPin
        : target.kind === 'event'
          ? Calendar
          : target.kind === 'media'
            ? ImageIcon
            : target.kind === 'story'
              ? BookOpen
              : target.kind === 'note'
                ? FileText
                : MapIcon;
  const kindLabel =
    target.kind === 'person'
      ? 'Person dossier'
      : target.kind === 'place'
        ? 'Place dossier'
        : target.kind === 'event'
          ? 'Event dossier'
          : target.kind === 'media'
            ? 'Media dossier'
            : target.kind === 'story'
              ? 'Story dossier'
              : target.kind === 'note'
                ? 'Note dossier'
                : 'Map dossier';
  const written =
    hasDossierContent(existingDossier) || Boolean(existingDossier?.media?.length);
  const isDirty =
    draftSummary !== (existingDossier?.summary || '') ||
    draftBody !== (existingDossier?.body || '') ||
    JSON.stringify(draftMedia) !== JSON.stringify(existingDossier?.media || []);

  const handleSave = () => {
    const trimmedSummary = draftSummary.trim();
    const trimmedBody = draftBody.trim();
    if (!trimmedSummary && !trimmedBody && draftMedia.length === 0) {
      if (existingDossier) onDeleteDossier(key);
      setIsEditing(false);
      return;
    }
    onSaveDossier({
      key,
      entityKind: target.kind,
      entityId: target.id,
      summary: trimmedSummary || undefined,
      body: draftBody,
      media: draftMedia.length > 0 ? draftMedia : undefined,
      updatedAt: new Date().toISOString(),
      grampsNoteHandle: existingDossier?.grampsNoteHandle,
      // Saving manual edits marks the dossier as reviewed
      needsReview: false,
      reviewSource: existingDossier?.reviewSource,
    });
    setIsEditing(false);
  };

  const handleMarkReviewed = () => {
    if (!existingDossier) return;
    onSaveDossier({
      ...existingDossier,
      needsReview: false,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDraftWithAi = async (mode: 'save' | 'edit') => {
    if (isDraftingAi) return;
    setDraftAiError(null);
    setIsDraftingAi(true);
    try {
      const result = await requestDraftForDossierTarget({
        target,
        people,
        places,
        events,
        stories,
        historicMaps,
        notesCatalog,
        grampsMedia,
        grampsSession,
        includeImages: true,
      });
      if (mode === 'save') {
        onSaveDossier({
          key,
          entityKind: target.kind,
          entityId: target.id,
          summary: result.summary || undefined,
          body: result.body,
          media: existingDossier?.media,
          updatedAt: new Date().toISOString(),
          grampsNoteHandle: existingDossier?.grampsNoteHandle,
          needsReview: true,
          reviewSource: 'ai-draft',
        });
      } else {
        setDraftSummary(result.summary || '');
        setDraftBody(result.body);
        setIsEditing(true);
      }
    } catch (err) {
      setDraftAiError(err instanceof Error ? err.message : 'Could not generate AI draft.');
    } finally {
      setIsDraftingAi(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1050] flex justify-end pointer-events-none"
      role="dialog"
      aria-label={heading}
    >
      {/* Subtle scrim so clicks outside close cleanly while keeping context faintly visible */}
      <div
        className="absolute inset-0 bg-[#1B1E23]/18 pointer-events-auto"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative pointer-events-auto w-full max-w-[460px] h-full bg-[#FAF9F5] border-l border-[#D8D4C9] shadow-2xl flex flex-col overflow-hidden">
        {/* Top breadcrumb & close bar */}
        <div className="shrink-0 px-4 py-2.5 bg-white border-b border-[#E4E1D9] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {stack.length > 1 && (
              <button
                type="button"
                onClick={onBack}
                className="h-7 px-2 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#F2F0EA] text-[#1B1E23] text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                title="Back to previous dossier"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            <div className="flex items-center gap-1 text-[11px] text-[#5C616B] truncate min-w-0">
              {stack.length > 1 ? (
                stack.map((item, idx) => (
                  <span key={`${item.kind}:${item.id}:${idx}`} className="inline-flex items-center gap-1 min-w-0">
                    {idx > 0 && <span className="opacity-45">→</span>}
                    {idx === stack.length - 1 ? (
                      <span className="font-medium text-[#1B1E23] truncate max-w-[140px]">
                        {resolveLabel(item)}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onJumpToBreadcrumb(idx)}
                        className="hover:text-[#1E3A5F] hover:underline truncate max-w-[100px] cursor-pointer"
                      >
                        {resolveLabel(item)}
                      </button>
                    )}
                  </span>
                ))
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[#8A601E] font-medium">
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>{kindLabel}</span>
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded hover:bg-[#F2F0EA] text-[#5C616B] hover:text-[#1B1E23] inline-flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Close dossier"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Entity heading & actions */}
        <div className="shrink-0 px-5 pt-5 pb-4 bg-white border-b border-[#E4E1D9] space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5C616B]">
                <KindIcon className="w-3 h-3 text-[#B08D57]" />
                <span>{kindLabel}</span>
                {written && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[#B08D57]"
                    aria-hidden="true"
                  />
                )}
              </div>
              <h2 className="font-display text-2xl font-semibold text-[#1B1E23] leading-tight">
                {heading}
              </h2>
              {metaLine && (
                <p className="text-xs font-mono-nums text-[#5C616B]">{metaLine}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {target.kind !== 'media' && target.kind !== 'note' && (
              <button
                type="button"
                onClick={() => onOpenInAtlas(target)}
                className="h-7 px-2.5 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>
                  {target.kind === 'story'
                    ? 'Open Story'
                    : target.kind === 'map'
                      ? 'View Map in Atlas'
                      : 'Open on Map'}
                </span>
              </button>
            )}
            {target.kind !== 'note' && (
              <button
                type="button"
                onClick={() => onOpenRecord(target)}
                className="h-7 px-2.5 rounded border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[#1B1E23] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileEdit className="w-3.5 h-3.5" />
                <span>
                  {target.kind === 'media'
                    ? 'Inspect media'
                    : target.kind === 'story'
                      ? 'Edit story'
                      : target.kind === 'map'
                        ? 'Open Map Prep'
                        : 'Edit record'}
                </span>
              </button>
            )}
            {role === 'editor' && (
              <div className="flex items-center gap-1.5 ml-auto">
                <button
                  type="button"
                  disabled={isDraftingAi}
                  onClick={() => handleDraftWithAi(written || isEditing ? 'edit' : 'save')}
                  className="h-7 px-2.5 rounded border border-[#C6D2E0] bg-[#EEF2F6] hover:bg-[#DCE4EE] disabled:opacity-60 text-[#1E3A5F] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  title={
                    written
                      ? 'Generate a fresh AI draft in the editor to review before saving'
                      : 'Draft a factual dossier from this record, its notes, and images'
                  }
                >
                  {isDraftingAi ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{isDraftingAi ? 'Drafting…' : 'Draft with AI'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isEditing && isDirty) {
                      handleSave();
                    } else {
                      setIsEditing((v) => !v);
                    }
                  }}
                  className={`h-7 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    isEditing
                      ? 'bg-[#1E3A5F] text-white hover:bg-[#162C49]'
                      : 'bg-[#FAF4E8] border border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>{isEditing ? (isDirty ? 'Save dossier' : 'Done') : written ? 'Edit dossier' : 'Write dossier'}</span>
                </button>
              </div>
            )}
          </div>
          {draftAiError && (
            <div className="px-3 py-2 rounded-md border border-[#E8B8B8] bg-[#FDF2F2] text-[11px] text-[#8C3B3B]">
              {draftAiError}
            </div>
          )}
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {entityMedia && !isEditing && (
            <figure className="space-y-1.5">
              <GrampsMediaImage
                media={entityMedia}
                session={grampsSession}
                onClick={() => setLightboxMedia(entityMedia)}
                className="w-full max-h-56 object-contain rounded-lg border border-[#E4E1D9] bg-white"
              />
            </figure>
          )}
          {entityNote && !isEditing && (
            <section className="rounded-lg border border-[#E4E1D9] bg-white p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#5C616B]">
                <span className="font-medium text-[#1E3A5F] inline-flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5" />
                  <span>Original archive note</span>
                </span>
                {entityNote.grampsId && (
                  <span className="font-mono-nums text-[#8A8F99]">{entityNote.grampsId}</span>
                )}
              </div>
              <p className="text-[13px] text-[#2A2D34] leading-relaxed whitespace-pre-wrap">
                {entityNote.text || 'This note has no text.'}
              </p>
            </section>
          )}
          {isEditing ? (
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-[#5C616B] mb-1">
                  One-line summary (optional)
                </label>
                <input
                  type="text"
                  value={draftSummary}
                  onChange={(e) => setDraftSummary(e.target.value)}
                  placeholder="Short headline or theme for this page…"
                  className="w-full h-8 px-2.5 border border-[#D8D4C9] rounded-md bg-white text-xs text-[#1B1E23] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#5C616B] mb-1">
                  Dossier notes
                </label>
                <MentionTextarea
                  value={draftBody}
                  onChange={setDraftBody}
                  people={people}
                  places={places}
                  events={events}
                  mediaList={grampsMedia}
                  stories={stories}
                  historicMaps={historicMaps}
                  notesCatalog={notesCatalog}
                  dossierKeys={dossierKeys}
                  rows={8}
                  placeholder="Write biographical notes, local history, or context. Type [[ to link any person, place, event, media, story, map, or note…"
                  className="w-full px-3 py-2.5 border border-[#D8D4C9] rounded-md bg-white text-[13px] leading-relaxed text-[#1B1E23] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>

              {/* Photos & certificate crops */}
              <div className="pt-3 border-t border-[#E4E1D9] space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#1B1E23]">
                    Photos &amp; document scans ({draftMedia.length})
                  </span>
                  {!grampsSession && grampsMedia.length > 0 && (
                    <span className="text-[10px] text-[#8A601E]">
                      Reconnect Gramps to view
                    </span>
                  )}
                </div>

                {draftMedia.map((m, mIdx) => {
                  const rect = m.rect || [0, 0, 100, 100];
                  const cropOpen = editingCropIdx === mIdx;
                  return (
                    <div
                      key={`${m.id}-${mIdx}`}
                      className="p-2.5 rounded-md border border-[#E4E1D9] bg-white space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <GrampsMediaImage
                          media={m}
                          session={grampsSession}
                          className="w-12 h-12 object-cover rounded border border-[#D8D4C9] shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <input
                            type="text"
                            value={m.title}
                            onChange={(e) => {
                              const next = [...draftMedia];
                              next[mIdx] = {...m, title: e.target.value};
                              setDraftMedia(next);
                            }}
                            className="w-full h-7 px-2 bg-[#FAF9F5] border border-[#D8D4C9] rounded text-[11px] focus:outline-none focus:ring-1 focus:ring-[#1E3A5F]"
                          />
                          <div className="flex items-center gap-3 text-[10px]">
                            <button
                              type="button"
                              onClick={() => setEditingCropIdx(cropOpen ? null : mIdx)}
                              className="text-[#1E3A5F] hover:underline cursor-pointer"
                            >
                              {cropOpen
                                ? 'Hide crop'
                                : m.rect
                                  ? 'Edit crop'
                                  : 'Crop region'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDraftMedia(draftMedia.filter((_, i) => i !== mIdx));
                                setEditingCropIdx(null);
                              }}
                              className="text-[#8C3B3B] hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>

                      {cropOpen && (
                        <div className="pt-2 border-t border-[#EFECE5] space-y-2 text-[10px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {[
                              {label: 'Full', r: undefined},
                              {label: 'Top half', r: [0, 0, 100, 50] as [number, number, number, number]},
                              {label: 'Middle band', r: [0, 30, 100, 70] as [number, number, number, number]},
                              {label: 'Bottom half', r: [0, 50, 100, 100] as [number, number, number, number]},
                            ].map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => {
                                  const next = [...draftMedia];
                                  next[mIdx] = {...m, rect: preset.r};
                                  setDraftMedia(next);
                                }}
                                className="px-2 py-0.5 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EEF2F6] text-[#5C616B] cursor-pointer"
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                            {(['Left %', 'Top %', 'Right %', 'Bottom %'] as const).map(
                              (label, rIdx) => (
                                <label key={label} className="space-y-0.5">
                                  <div className="flex justify-between text-[#5C616B] font-mono-nums">
                                    <span>{label}</span>
                                    <span>{Math.round(rect[rIdx])}%</span>
                                  </div>
                                  <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    value={rect[rIdx]}
                                    onChange={(e) => {
                                      const val = Number(e.target.value);
                                      const nr = [...rect] as [number, number, number, number];
                                      nr[rIdx] = val;
                                      if (nr[2] <= nr[0] + 4) {
                                        if (rIdx === 0) nr[2] = Math.min(100, nr[0] + 5);
                                        else nr[0] = Math.max(0, nr[2] - 5);
                                      }
                                      if (nr[3] <= nr[1] + 4) {
                                        if (rIdx === 1) nr[3] = Math.min(100, nr[1] + 5);
                                        else nr[1] = Math.max(0, nr[3] - 5);
                                      }
                                      const next = [...draftMedia];
                                      next[mIdx] = {...m, rect: nr};
                                      setDraftMedia(next);
                                    }}
                                    className="w-full accent-[#1E3A5F]"
                                  />
                                </label>
                              )
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                <div className="flex items-center gap-2">
                  {grampsMedia.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const mid = e.target.value;
                        if (!mid) return;
                        const chosen = grampsMedia.find((gm) => gm.id === mid);
                        if (!chosen) return;
                        setDraftMedia([...draftMedia, {...chosen}]);
                      }}
                      className="flex-1 min-w-0 h-8 px-2 border border-[#D8D4C9] rounded-md bg-white text-[11px] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    >
                      <option value="">+ Attach Gramps image…</option>
                      {grampsMedia.map((gm) => (
                        <option key={gm.id} value={gm.id}>
                          {gm.title}
                        </option>
                      ))}
                    </select>
                  )}
                  <label className="h-8 px-2.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[11px] font-medium text-[#1B1E23] inline-flex items-center gap-1 cursor-pointer shrink-0">
                    <ImagePlus className="w-3.5 h-3.5 text-[#1E3A5F]" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === 'string') {
                            setDraftMedia((prev) => [
                              ...prev,
                              {
                                id: `local-dossier-media-${Date.now()}`,
                                title: file.name.replace(/\.[^.]+$/, ''),
                                mime: file.type || 'image/jpeg',
                                url: reader.result as string,
                              },
                            ]);
                          }
                        };
                        reader.readAsDataURL(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                {existingDossier ? (
                  confirmDelete ? (
                    <div className="inline-flex items-center gap-2 text-[11px]">
                      <span className="text-[#8C3B3B] font-medium">Delete dossier?</span>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteDossier(key);
                          setIsEditing(false);
                          setConfirmDelete(false);
                        }}
                        className="px-2 py-1 rounded bg-[#8C3B3B] text-white font-medium cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2 py-1 rounded border border-[#D8D4C9] bg-white text-[#5C616B] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="text-[11px] text-[#8C3B3B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Delete dossier</span>
                    </button>
                  )
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDraftSummary(existingDossier?.summary || '');
                      setDraftBody(existingDossier?.body || '');
                      setDraftMedia(existingDossier?.media ? [...existingDossier.media] : []);
                      setEditingCropIdx(null);
                      setIsEditing(false);
                    }}
                    className="h-8 px-3 rounded border border-[#D8D4C9] bg-white hover:bg-[#F2F0EA] text-xs font-medium text-[#5C616B] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    className="h-8 px-3.5 rounded bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-medium cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          ) : written ? (
            <div className="space-y-4">
              {existingDossier?.needsReview && (
                <div className="px-3 py-2.5 rounded-md border border-[#D4B982] bg-[#FAF4E8] flex items-center justify-between gap-2 text-xs">
                  <span className="text-[#7A5416] leading-snug">
                    <strong>Draft — needs review.</strong> Check facts against your original record.
                  </span>
                  {role === 'editor' && (
                    <button
                      type="button"
                      onClick={handleMarkReviewed}
                      className="h-7 px-2.5 rounded bg-[#2B6247] hover:bg-[#224F39] text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Check className="w-3 h-3" />
                      <span>Mark reviewed</span>
                    </button>
                  )}
                </div>
              )}
              {existingDossier?.summary && (
                <p className="text-sm font-medium text-[#5C616B] leading-relaxed border-l-2 border-[#B08D57] pl-3">
                  {existingDossier.summary}
                </p>
              )}
              {existingDossier?.body?.trim() && (
                <MentionText
                  text={existingDossier.body}
                  people={people}
                  places={places}
                  events={events}
                  mediaList={grampsMedia}
                  stories={stories}
                  historicMaps={historicMaps}
                  notesCatalog={notesCatalog}
                  dossierKeys={dossierKeys}
                  onOpenDossier={onNavigate}
                  className="text-[15px] text-[#2A2D34] leading-[1.7] whitespace-pre-wrap"
                />
              )}
              {(existingDossier?.media?.length || 0) > 0 && (
                <div className="pt-2 space-y-3">
                  {existingDossier!.media!.map((m, mIdx) => (
                    <figure key={`${m.id}-${mIdx}`} className="space-y-1.5">
                      <GrampsMediaImage
                        media={m}
                        session={grampsSession}
                        onClick={() => setLightboxMedia(m)}
                        className="w-full max-h-56 object-cover rounded-lg border border-[#E4E1D9] bg-[#F7F6F2]"
                      />
                      <figcaption className="text-[11px] text-[#5C616B] flex items-center justify-between gap-2">
                        <span className="truncate">{m.title}</span>
                        {m.rect && (
                          <span className="font-mono-nums text-[10px] text-[#8A8F99] shrink-0">
                            Cropped
                          </span>
                        )}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-[#D8D4C9] bg-white px-4 py-6 text-center space-y-2.5">
              <BookOpen className="w-5 h-5 text-[#B08D57] mx-auto opacity-80" />
              <p className="text-xs text-[#5C616B] leading-relaxed">
                No archival dossier has been written for <strong className="text-[#1B1E23]">{heading}</strong> yet.
              </p>
              {role === 'editor' && (
                <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
                  <button
                    type="button"
                    disabled={isDraftingAi}
                    onClick={() => handleDraftWithAi('save')}
                    className="h-8 px-3.5 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {isDraftingAi ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{isDraftingAi ? 'Drafting…' : 'Draft with AI'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="h-8 px-3.5 rounded-md bg-[#FAF4E8] border border-[#D4B982] hover:bg-[#F3E7CE] text-[#7A5416] text-xs font-medium cursor-pointer"
                  >
                    Write dossier
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Automatic "Referenced in" backlinks */}
          {(backlinks.stories.length > 0 || backlinks.dossiers.length > 0) && (
            <section className="pt-4 border-t border-[#E4E1D9] space-y-2.5">
              <h3 className="text-xs font-semibold text-[#1B1E23]">
                Referenced in
              </h3>
              <div className="space-y-1.5">
                {backlinks.stories.map((sb) => (
                  <button
                    key={`${sb.storyId}:${sb.stopIndex}`}
                    type="button"
                    onClick={() => onOpenStoryStop(sb.storyId, sb.stopIndex)}
                    className="w-full px-3 py-2 rounded-md border border-[#E4E1D9] bg-white hover:bg-[#EEF2F6] hover:border-[#C6D2E0] text-left flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="truncate">
                      <span className="font-medium text-[#1B1E23]">{sb.storyTitle}</span>
                      <span className="text-[#5C616B]"> · {sb.stopTitle}</span>
                    </span>
                    <span className="text-[10px] font-mono-nums text-[#8A8F99] shrink-0">
                      Stop {sb.stopIndex + 1}
                    </span>
                  </button>
                ))}
                {backlinks.dossiers.map((bd) => (
                  <button
                    key={bd.key}
                    type="button"
                    onClick={() => onNavigate({kind: bd.entityKind, id: bd.entityId})}
                    className="w-full px-3 py-2 rounded-md border border-[#E4E1D9] bg-white hover:bg-[#FAF4E8] hover:border-[#D4B982] text-left flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0" />
                      <span className="font-medium text-[#1B1E23] truncate">
                        {resolveLabel({kind: bd.entityKind, id: bd.entityId})}
                      </span>
                    </span>
                    <span className="text-[10px] text-[#8A8F99] capitalize shrink-0">
                      {bd.entityKind}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Related connections for seamless hopping */}
          {(related.people.length > 0 || related.places.length > 0 || related.events.length > 0) && (
            <section className="pt-4 border-t border-[#E4E1D9] space-y-3">
              <h3 className="text-xs font-semibold text-[#1B1E23]">
                Connected records
              </h3>

              {related.people.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#5C616B]">People</div>
                  <div className="flex flex-wrap gap-1.5">
                    {related.people.slice(0, 16).map((p) => {
                      const has = dossierKeys.has(dossierKey('person', p.id));
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => onNavigate({kind: 'person', id: p.id})}
                          className={`px-2 py-1 rounded text-[11px] inline-flex items-center gap-1.5 cursor-pointer ${
                            has
                              ? 'bg-[#FAF4E8] border border-[#D4B982] text-[#1B1E23] font-medium'
                              : 'bg-white border border-[#E4E1D9] text-[#1B1E23] hover:bg-[#F2F0EA]'
                          }`}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{backgroundColor: has ? '#B08D57' : p.colorOverride || p.color}}
                          />
                          <span>{p.fullName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {related.places.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#5C616B]">Places</div>
                  <div className="flex flex-wrap gap-1.5">
                    {related.places.slice(0, 12).map((pl) => {
                      const has = dossierKeys.has(dossierKey('place', pl.id));
                      return (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => onNavigate({kind: 'place', id: pl.id})}
                          className={`px-2 py-1 rounded text-[11px] inline-flex items-center gap-1.5 cursor-pointer ${
                            has
                              ? 'bg-[#FAF4E8] border border-[#D4B982] text-[#1B1E23] font-medium'
                              : 'bg-white border border-[#E4E1D9] text-[#1B1E23] hover:bg-[#F2F0EA]'
                          }`}
                        >
                          <MapPin className="w-3 h-3 text-[#8A601E] shrink-0" />
                          <span>{pl.name}</span>
                          {has && <span className="w-1.5 h-1.5 rounded-full bg-[#B08D57]" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {related.events.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#5C616B]">Events</div>
                  <div className="space-y-1">
                    {related.events.slice(0, 12).map((ev) => {
                      const has = dossierKeys.has(dossierKey('event', ev.id));
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => onNavigate({kind: 'event', id: ev.id})}
                          className={`w-full px-2.5 py-1.5 rounded text-left text-[11px] flex items-center justify-between gap-2 cursor-pointer ${
                            has
                              ? 'bg-[#FAF4E8] border border-[#D4B982] text-[#1B1E23] font-medium'
                              : 'bg-white border border-[#E4E1D9] text-[#1B1E23] hover:bg-[#F2F0EA]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 truncate">
                            {has && <span className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0" />}
                            <span className="truncate">{ev.title}</span>
                          </span>
                          <span className="font-mono-nums text-[10px] text-[#8A8F99] shrink-0">
                            {(ev.startDate || '').slice(0, 4)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </aside>

      {lightboxMedia && (
        <div
          className="fixed inset-0 z-[1100] bg-[#1B1E23]/82 pointer-events-auto flex items-center justify-center p-6"
          onClick={() => setLightboxMedia(null)}
        >
          <div
            className="max-w-3xl max-h-[90vh] bg-white rounded-lg shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-[#E4E1D9] flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-[#1B1E23] truncate">
                {lightboxMedia.title}
              </span>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                className="p-1 text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                aria-label="Close image preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-[#FAF9F5] overflow-auto flex items-center justify-center">
              <GrampsMediaImage
                media={lightboxMedia}
                session={grampsSession}
                className="max-w-full max-h-[75vh] object-contain rounded border border-[#E4E1D9] bg-white"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
