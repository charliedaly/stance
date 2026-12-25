import {useEffect, useMemo, useRef, useState} from 'react';
import {AlertTriangle, BookOpen, Lock, Search, Trash2, X} from 'lucide-react';
import type {
  EventType,
  GrampsNote,
  GrampsSession,
  LifeEvent,
  Person,
  Place,
  UserRole,
} from '../types/genealogy';
import {fetchNoteByHandle} from '../services/grampsClient';
import {
  EVENT_TYPE_LIST,
  EVENT_TYPE_META,
  formatEventDate,
  formatLifeYears,
  hasKnownYear,
} from '../utils/eventIcons';
import {GrampsMediaImage} from './GrampsMediaImage';
import {NotesEditor, type DraftNoteItem} from './NotesEditor';

interface EventModalProps {
  event: LifeEvent | null;
  isNew?: boolean;
  people: Person[];
  places: Place[];
  allEvents?: LifeEvent[];
  allNotes?: GrampsNote[];
  role: UserRole;
  defaultPersonId?: string;
  defaultStartDate?: string;
  grampsSession?: GrampsSession | null;
  onClose: () => void;
  onSave: (event: LifeEvent, newPlace?: Place, draftNotes?: DraftNoteItem[]) => void;
  onDelete: (eventId: string) => void;
  onAddPersonToMap: (personId: string) => void;
  onInspectMedia?: (mediaId: string) => void;
  onMissingNotesLoaded?: (notes: GrampsNote[]) => void;
  hasDossier?: boolean;
  onOpenDossier?: () => void;
  activePersonIds: string[];
}

export function EventModal({
  event,
  isNew = false,
  people,
  places,
  allEvents = [],
  allNotes = [],
  role,
  defaultPersonId,
  defaultStartDate,
  grampsSession = null,
  onClose,
  onSave,
  onDelete,
  onAddPersonToMap,
  onInspectMedia,
  onMissingNotesLoaded,
  hasDossier = false,
  onOpenDossier,
  activePersonIds,
}: EventModalProps) {
  const canEdit = role === 'editor';

  const [title, setTitle] = useState('');
  const [type, setType] = useState<EventType>('residence');
  const [startDate, setStartDate] = useState('1880');
  const [endDate, setEndDate] = useState('');
  const [placeMode, setPlaceMode] = useState<'existing' | 'new' | 'none'>('existing');
  const [placeId, setPlaceId] = useState('');
  const [newPlaceName, setNewPlaceName] = useState('');
  const [newPlaceLat, setNewPlaceLat] = useState('');
  const [newPlaceLon, setNewPlaceLon] = useState('');
  const [description, setDescription] = useState('');
  const [draftNotes, setDraftNotes] = useState<DraftNoteItem[]>([]);
  const [missingHandles, setMissingHandles] = useState<string[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [source, setSource] = useState('');
  const [personIds, setPersonIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Searchable place combobox state
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeOpen, setPlaceOpen] = useState(false);
  const placeWrapRef = useRef<HTMLDivElement | null>(null);

  // Searchable linked-people picker state
  const [personQuery, setPersonQuery] = useState('');
  const [personOpen, setPersonOpen] = useState(false);
  const personWrapRef = useRef<HTMLDivElement | null>(null);

  const sortedPlaces = useMemo(
    () =>
      [...places].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, {sensitivity: 'base'})
      ),
    [places]
  );

  const selectedPlaceObj = useMemo(
    () => places.find((p) => p.id === placeId) || null,
    [places, placeId]
  );

  const filteredPlaces = useMemo(() => {
    const q = placeQuery.trim().toLowerCase();
    const matches = q
      ? sortedPlaces.filter(
          (pl) =>
            pl.name.toLowerCase().includes(q) ||
            (pl.address || '').toLowerCase().includes(q) ||
            (pl.region || '').toLowerCase().includes(q) ||
            (pl.country || '').toLowerCase().includes(q)
        )
      : sortedPlaces;
    return {items: matches.slice(0, 60), total: matches.length};
  }, [sortedPlaces, placeQuery]);

  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        a.fullName.localeCompare(b.fullName, undefined, {sensitivity: 'base'})
      ),
    [people]
  );

  const linkedPeople = useMemo(
    () =>
      personIds
        .map((id) => people.find((p) => p.id === id))
        .filter((p): p is Person => Boolean(p)),
    [personIds, people]
  );

  const filteredPeopleToAdd = useMemo(() => {
    const q = personQuery.trim().toLowerCase();
    const available = sortedPeople.filter((p) => !personIds.includes(p.id));
    const matches = q
      ? available.filter(
          (p) =>
            p.fullName.toLowerCase().includes(q) ||
            (p.grampsId || '').toLowerCase().includes(q) ||
            (hasKnownYear(p.birthYear) && String(p.birthYear).includes(q))
        )
      : available;
    return {items: matches.slice(0, 25), total: matches.length};
  }, [sortedPeople, personIds, personQuery]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (placeWrapRef.current && !placeWrapRef.current.contains(e.target as Node)) {
        setPlaceOpen(false);
      }
      if (personWrapRef.current && !personWrapRef.current.contains(e.target as Node)) {
        setPersonOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  useEffect(() => {
    if (isNew) {
      setTitle('');
      setType('residence');
      setStartDate(defaultStartDate || '1885');
      setEndDate('');
      setPlaceMode('existing');
      setPlaceId('');
      setPlaceQuery('');
      setPlaceOpen(false);
      setNewPlaceName('');
      setNewPlaceLat('');
      setNewPlaceLon('');
      setDescription('');
      setDraftNotes([]);
      setMissingHandles([]);
      setLoadingNotes(false);
      setSource('');
      setPersonIds(defaultPersonId ? [defaultPersonId] : []);
      setPersonQuery('');
      setPersonOpen(false);
      setError(null);
      return;
    }
    if (!event) return;
    setTitle(event.title);
    setType(event.type);
    setStartDate(event.startDate);
    setEndDate(event.endDate || '');
    if (event.placeId) {
      setPlaceMode('existing');
      setPlaceId(event.placeId);
      const found = places.find((p) => p.id === event.placeId);
      setPlaceQuery(found?.name || '');
    } else {
      setPlaceMode('none');
      setPlaceId('');
      setPlaceQuery('');
    }
    setPlaceOpen(false);
    setNewPlaceName('');
    setNewPlaceLat('');
    setNewPlaceLon('');
    setDescription(event.description);
    const noteById = new Map(allNotes.map((n) => [n.id, n]));
    const uncached = (event.noteHandles || []).filter(
      (h) => !noteById.has(h) && !h.startsWith('N-local-')
    );
    setMissingHandles(uncached);
    if (event.noteHandles?.length) {
      const resolved = event.noteHandles
        .map((h) => noteById.get(h))
        .filter((n): n is GrampsNote => Boolean(n))
        .map((n) => ({
          note: n,
          linkedPersonIds: people
            .filter((p) => p.noteHandles?.includes(n.id))
            .map((p) => p.id),
        }));
      if (resolved.length > 0) {
        setDraftNotes(resolved);
      } else if (event.notes?.trim()) {
        setDraftNotes([
          {
            note: {
              id: `N-local-ev-${event.id}`,
              type: 'Event Note',
              text: event.notes,
              private: false,
            },
            linkedPersonIds: [],
          },
        ]);
      } else {
        setDraftNotes([]);
      }
    } else if (event.notes?.trim()) {
      setDraftNotes([
        {
          note: {
            id: `N-local-ev-${event.id}`,
            type: 'Event Note',
            text: event.notes,
            private: false,
          },
          linkedPersonIds: [],
        },
      ]);
    } else {
      setDraftNotes([]);
    }
    setSource(event.source || '');
    setPersonIds(event.personIds);
    setPersonQuery('');
    setPersonOpen(false);
    setError(null);
  }, [event?.id, isNew, defaultPersonId, defaultStartDate]);

  // If connected to Gramps and this event has note handles missing locally, fetch them live
  useEffect(() => {
    if (isNew || !event?.noteHandles?.length || !grampsSession) return;
    const noteById = new Map(allNotes.map((n) => [n.id, n]));
    const uncached = event.noteHandles.filter(
      (h) => !noteById.has(h) && !h.startsWith('N-local-')
    );
    if (uncached.length === 0) return;

    let cancelled = false;
    setLoadingNotes(true);
    Promise.allSettled(
      uncached.map((h) => fetchNoteByHandle(grampsSession, h))
    )
      .then((results) => {
        if (cancelled) return;
        const loaded: GrampsNote[] = [];
        const stillMissing: string[] = [];
        results.forEach((res, idx) => {
          if (res.status === 'fulfilled') {
            loaded.push(res.value);
          } else {
            stillMissing.push(uncached[idx]);
          }
        });
        if (loaded.length > 0) {
          onMissingNotesLoaded?.(loaded);
          setDraftNotes((prev) => {
            const existingIds = new Set(prev.map((d) => d.note.id));
            const additions = loaded
              .filter((n) => !existingIds.has(n.id))
              .map((n) => ({
                note: n,
                linkedPersonIds: people
                  .filter((p) => p.noteHandles?.includes(n.id))
                  .map((p) => p.id),
              }));
            return [
              ...prev.filter((d) => !d.note.id.startsWith('N-local-ev-')),
              ...additions,
            ];
          });
        }
        setMissingHandles(stillMissing);
      })
      .finally(() => {
        if (!cancelled) setLoadingNotes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [event?.id, isNew, grampsSession]);

  if (!event && !isNew) return null;

  const currentPlace =
    event?.placeId ? places.find((p) => p.id === event.placeId) || null : null;
  const meta = EVENT_TYPE_META[type] || EVENT_TYPE_META.other;

  const addLinkedPerson = (pid: string) => {
    setPersonIds((prev) => (prev.includes(pid) ? prev : [...prev, pid]));
    setPersonQuery('');
    setPersonOpen(false);
  };

  const removeLinkedPerson = (pid: string) => {
    setPersonIds((prev) => prev.filter((id) => id !== pid));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!title.trim()) {
      setError('Please enter a title for this event.');
      return;
    }
    if (!startDate.trim() || !/^\d{4}/.test(startDate.trim())) {
      setError('Start date should begin with a 4-digit year (e.g. 1882 or 1882-06-14).');
      return;
    }
    if (personIds.length === 0) {
      setError('Attach at least one person to this event.');
      return;
    }

    let finalPlaceId: string | undefined = undefined;
    let createdPlace: Place | undefined = undefined;

    if (placeMode === 'existing' && placeId) {
      finalPlaceId = placeId;
    } else if (placeMode === 'new') {
      if (!newPlaceName.trim()) {
        setError('Enter a name for the new place, or select an existing place.');
        return;
      }
      const latNum = newPlaceLat.trim() === '' ? null : Number(newPlaceLat);
      const lonNum = newPlaceLon.trim() === '' ? null : Number(newPlaceLon);
      if (
        (latNum !== null && (Number.isNaN(latNum) || latNum < -90 || latNum > 90)) ||
        (lonNum !== null && (Number.isNaN(lonNum) || lonNum < -180 || lonNum > 180))
      ) {
        setError('Coordinates must be valid latitude (-90 to 90) and longitude (-180 to 180).');
        return;
      }
      const newId = `p-custom-${Date.now()}`;
      createdPlace = {
        id: newId,
        name: newPlaceName.trim(),
        lat: latNum,
        lon: lonNum,
      };
      finalPlaceId = newId;
    }

    const combinedNotes = draftNotes
      .map((d) => d.note.text.trim())
      .filter(Boolean)
      .join('\n\n');

    const preservedMissing = missingHandles.filter(
      (h) => !draftNotes.some((d) => d.note.id === h)
    );
    const nextNoteHandles = Array.from(
      new Set([...draftNotes.map((d) => d.note.id), ...preservedMissing])
    );

    const updated: LifeEvent = {
      id: isNew ? `E-custom-${Date.now()}` : event!.id,
      grampsId: isNew ? undefined : event!.grampsId,
      type,
      title: title.trim(),
      startDate: startDate.trim(),
      endDate: endDate.trim() || undefined,
      placeId: finalPlaceId,
      description: description.trim(),
      notes: combinedNotes || undefined,
      noteHandles: nextNoteHandles,
      mediaRefs: isNew ? undefined : event!.mediaRefs,
      source: source.trim() || undefined,
      personIds,
    };

    onSave(updated, createdPlace, draftNotes);
    onClose();
  };

  const missingNotesNotice = !isNew && (loadingNotes || missingHandles.length > 0) && (
    <div className="flex items-start gap-2 p-2.5 rounded-md bg-[#FDF6E8] border border-[#DFC793] text-[11px] text-[#8A601E]">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
      <span>
        {loadingNotes
          ? `Loading ${missingHandles.length} linked note${missingHandles.length === 1 ? '' : 's'} from Gramps Web…`
          : `${missingHandles.length} linked Gramps note${missingHandles.length === 1 ? ' is' : 's are'} not loaded locally yet.${
              grampsSession
                ? ' Re-sync Gramps Web to refresh the notes catalog.'
                : ' Reconnect to Gramps Web to view them.'
            }`}
      </span>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-[1000] bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-modal-title"
        className="w-full max-w-2xl bg-white border border-[#D8D4C9] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#E4E1D9] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-[#5C616B] flex items-center gap-2">
              <span className="font-medium" style={{color: meta.accent}}>
                {meta.label}
              </span>
              {!isNew && event?.grampsId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-nums">{event.grampsId}</span>
                </>
              )}
              {!canEdit && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[#8A601E]">
                    <Lock className="w-3 h-3" /> Read-only
                  </span>
                </>
              )}
            </div>
            <h2
              id="event-modal-title"
              className="font-display text-xl font-semibold text-[#1B1E23] mt-0.5 leading-snug"
            >
              {isNew ? 'Add Life Event' : event?.title}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!isNew && event && onOpenDossier && (
              <button
                type="button"
                onClick={onOpenDossier}
                className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  hasDossier
                    ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                    : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#FAF9F5]'
                }`}
                title="Open event dossier"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Dossier</span>
                {hasDossier && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#B08D57]" aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {!canEdit && !isNew && event ? (
          <div className="p-6 overflow-y-auto space-y-5 text-sm">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-y-4 gap-x-6 border-b border-[#ECEAE3] pb-5">
              <div>
                <dt className="text-xs text-[#5C616B]">Date</dt>
                <dd className="font-mono-nums text-[#1B1E23] mt-0.5">
                  {formatEventDate(event.startDate, event.endDate)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C616B]">Location</dt>
                <dd className="text-[#1B1E23] mt-0.5">
                  {currentPlace ? currentPlace.name : 'No place recorded'}
                  {currentPlace?.lat != null && currentPlace?.lon != null && (
                    <div className="text-xs font-mono-nums text-[#8A8F99]">
                      {currentPlace.lat.toFixed(4)}, {currentPlace.lon.toFixed(4)}
                    </div>
                  )}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-[#5C616B]">Description</dt>
                <dd className="text-[#1B1E23] leading-relaxed mt-0.5">
                  {event.description || 'No description provided.'}
                </dd>
              </div>
              {event.source && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[#5C616B]">Source citation</dt>
                  <dd className="text-[#1B1E23] mt-0.5">{event.source}</dd>
                </div>
              )}
              {(event.mediaRefs?.length || 0) > 0 && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[#5C616B] mb-2">Attached media</dt>
                  <dd className="grid grid-cols-2 gap-2.5">
                    {event.mediaRefs!.map((m) => (
                      <div key={`${m.id}-${m.rect?.join('-') || 'full'}`} className="space-y-1">
                        <GrampsMediaImage
                          media={m}
                          session={grampsSession}
                          onClick={onInspectMedia ? () => onInspectMedia(m.id) : undefined}
                          className="w-full h-32 object-cover rounded border border-[#E4E1D9] hover:border-[#1E3A5F]/60 transition-colors"
                        />
                        <div className="text-[11px] text-[#5C616B] truncate">
                          {m.title}
                        </div>
                      </div>
                    ))}
                  </dd>
                </div>
              )}
            </dl>

            <div>
              <h3 className="text-xs font-medium text-[#5C616B] mb-2">
                People linked to this event
              </h3>
              <div className="space-y-2">
                {event.personIds.map((pid) => {
                  const p = people.find((x) => x.id === pid);
                  if (!p) return null;
                  const onMap = activePersonIds.includes(pid);
                  return (
                    <div
                      key={pid}
                      className="flex items-center justify-between py-1.5 border-b border-[#F1EFE9] last:border-b-0"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{backgroundColor: p.color}}
                        />
                        <span className="text-[#1B1E23] font-medium">{p.fullName}</span>
                        <span className="font-mono-nums text-xs text-[#8A8F99]">
                          {formatLifeYears(p.birthYear, p.deathYear, {unknownDeath: '…'})}
                        </span>
                      </div>
                      {!onMap && (
                        <button
                          type="button"
                          onClick={() => onAddPersonToMap(pid)}
                          className="text-xs font-medium text-[#1E3A5F] hover:underline cursor-pointer"
                        >
                          Add to map
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {missingNotesNotice}
            <NotesEditor
              ownerKind="event"
              ownerId={event.id}
              draftNotes={draftNotes}
              onChangeDraftNotes={setDraftNotes}
              allNotes={allNotes}
              allPeople={people}
              allEvents={allEvents}
              canEdit={false}
              defaultNoteType="Event Note"
            />

            <div className="pt-2 text-xs text-[#5C616B] bg-[#FAF9F5] border border-[#E4E1D9] rounded-md px-3.5 py-2.5">
              Viewing with <strong className="text-[#1B1E23]">Viewer</strong> privileges.
              Switch to <strong className="text-[#1B1E23]">Editor</strong> in the toolbar to modify records.
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4 text-sm">
            {error && (
              <div className="text-xs text-[#8C3B3B] bg-[#FDF2F2] border border-[#F2D1D1] rounded-md px-3 py-2">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#5C616B] mb-1">
                  Event title
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Apprentice at Albion Foundry"
                  className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5C616B] mb-1">
                  Event type
                </label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as EventType)}
                  className="w-full h-9 px-2.5 border border-[#D8D4C9] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                >
                  {EVENT_TYPE_LIST.map((t) => (
                    <option key={t} value={t}>
                      {EVENT_TYPE_META[t].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#5C616B] mb-1">
                  Start date (YYYY or YYYY-MM-DD)
                </label>
                <input
                  type="text"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  placeholder="1881-04-03"
                  className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5C616B] mb-1">
                  End date (optional range)
                </label>
                <input
                  type="text"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  placeholder="1888-11"
                  className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
            </div>

            {/* Place section */}
            <div className="space-y-2.5 pt-2 border-t border-[#ECEAE3]">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#5C616B]">Location</label>
                <div className="flex items-center gap-1 p-0.5 bg-[#F2F0EA] rounded text-[11px]">
                  {(['existing', 'new', 'none'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setPlaceMode(mode)}
                      className={`px-2 py-0.5 rounded capitalize cursor-pointer ${
                        placeMode === mode
                          ? 'bg-white text-[#1B1E23] font-medium shadow-xs'
                          : 'text-[#5C616B]'
                      }`}
                    >
                      {mode === 'existing' ? 'Existing' : mode === 'new' ? 'New place' : 'None'}
                    </button>
                  ))}
                </div>
              </div>

              {placeMode === 'existing' && (
                <div ref={placeWrapRef} className="relative">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#8A8F99] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={placeQuery}
                      onFocus={() => setPlaceOpen(true)}
                      onChange={(e) => {
                        setPlaceQuery(e.target.value);
                        setPlaceOpen(true);
                        if (selectedPlaceObj && e.target.value !== selectedPlaceObj.name) {
                          setPlaceId('');
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setPlaceOpen(false);
                        if (e.key === 'Enter' && placeOpen && filteredPlaces.items.length > 0) {
                          e.preventDefault();
                          const first = filteredPlaces.items[0];
                          setPlaceId(first.id);
                          setPlaceQuery(first.name);
                          setPlaceOpen(false);
                        }
                      }}
                      placeholder={`Search ${sortedPlaces.length} places (A–Z)…`}
                      className="w-full h-9 pl-8 pr-8 border border-[#D8D4C9] rounded-md bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                    {(placeQuery || placeId) && (
                      <button
                        type="button"
                        onClick={() => {
                          setPlaceId('');
                          setPlaceQuery('');
                          setPlaceOpen(true);
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
                        aria-label="Clear place"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {selectedPlaceObj && !placeOpen && (
                    <div className="mt-1 text-[11px] text-[#5C616B]">
                      Selected:{' '}
                      <span className="text-[#1B1E23] font-medium">
                        {selectedPlaceObj.name}
                      </span>
                      {selectedPlaceObj.lat !== null && selectedPlaceObj.lon !== null ? (
                        <span className="font-mono-nums text-[#8A8F99]">
                          {' '}· {selectedPlaceObj.lat.toFixed(4)}, {selectedPlaceObj.lon.toFixed(4)}
                        </span>
                      ) : (
                        <span className="text-[#8A601E]"> · no coordinates</span>
                      )}
                    </div>
                  )}

                  {placeOpen && (
                    <div className="absolute left-0 right-0 top-10 z-50 bg-white border border-[#D8D4C9] rounded-lg shadow-xl max-h-56 overflow-y-auto divide-y divide-[#F2F0EA]">
                      {filteredPlaces.items.length === 0 ? (
                        <div className="px-3 py-2.5 text-xs text-[#5C616B]">
                          No places match “{placeQuery}”.
                        </div>
                      ) : (
                        <>
                          {filteredPlaces.items.map((pl) => {
                            const isSelected = pl.id === placeId;
                            return (
                              <button
                                key={pl.id}
                                type="button"
                                onClick={() => {
                                  setPlaceId(pl.id);
                                  setPlaceQuery(pl.name);
                                  setPlaceOpen(false);
                                }}
                                className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#EEF2F6] text-[#1E3A5F] font-medium'
                                    : 'text-[#1B1E23] hover:bg-[#FAF9F5]'
                                }`}
                              >
                                <span className="truncate">{pl.name}</span>
                                <span className="text-[10px] shrink-0 text-[#8A8F99] font-mono-nums">
                                  {pl.lat === null ? 'no coords' : `${pl.lat.toFixed(2)}, ${pl.lon?.toFixed(2)}`}
                                </span>
                              </button>
                            );
                          })}
                          {filteredPlaces.total > filteredPlaces.items.length && (
                            <div className="px-3 py-1.5 text-[11px] text-[#8A8F99] bg-[#FAF9F5]">
                              Showing first {filteredPlaces.items.length} of {filteredPlaces.total} places — type to narrow results.
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {placeMode === 'new' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    value={newPlaceName}
                    onChange={(e) => setNewPlaceName(e.target.value)}
                    placeholder="Place name"
                    className="sm:col-span-3 h-9 px-3 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                  <input
                    type="text"
                    value={newPlaceLat}
                    onChange={(e) => setNewPlaceLat(e.target.value)}
                    placeholder="Latitude (e.g. 51.515)"
                    className="sm:col-span-1 h-9 px-3 font-mono-nums text-xs border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                  <input
                    type="text"
                    value={newPlaceLon}
                    onChange={(e) => setNewPlaceLon(e.target.value)}
                    placeholder="Longitude (e.g. -0.125)"
                    className="sm:col-span-2 h-9 px-3 font-mono-nums text-xs border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>
              )}
            </div>

            <div className="space-y-2 pt-2 border-t border-[#ECEAE3]">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-[#5C616B]">
                  People linked ({linkedPeople.length})
                </label>
                <span className="text-[11px] text-[#8A8F99]">
                  Used for shared events like marriages or censuses
                </span>
              </div>

              {linkedPeople.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {linkedPeople.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1.5 h-7 pl-2.5 pr-1.5 rounded-md bg-[#EEF2F6] border border-[#C6D2E0] text-xs font-medium text-[#1B1E23]"
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{backgroundColor: p.color}}
                      />
                      <span>{p.fullName}</span>
                      <span className="font-mono-nums text-[10px] text-[#5C616B]">
                        {hasKnownYear(p.birthYear) ? p.birthYear : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeLinkedPerson(p.id)}
                        className="p-0.5 text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                        aria-label={`Unlink ${p.fullName}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div ref={personWrapRef} className="relative">
                <Search className="w-3.5 h-3.5 text-[#8A8F99] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={personQuery}
                  onFocus={() => setPersonOpen(true)}
                  onChange={(e) => {
                    setPersonQuery(e.target.value);
                    setPersonOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setPersonOpen(false);
                    if (
                      e.key === 'Enter' &&
                      personOpen &&
                      filteredPeopleToAdd.items.length > 0
                    ) {
                      e.preventDefault();
                      addLinkedPerson(filteredPeopleToAdd.items[0].id);
                    }
                  }}
                  placeholder="Link another person by name, year, or ID…"
                  className="w-full h-8 pl-8 pr-3 border border-[#D8D4C9] rounded-md bg-[#FAF9F5] focus:bg-white text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />

                {personOpen && (
                  <div className="absolute left-0 right-0 top-9 z-50 bg-white border border-[#D8D4C9] rounded-lg shadow-xl max-h-48 overflow-y-auto divide-y divide-[#F2F0EA]">
                    {filteredPeopleToAdd.items.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-[#5C616B]">
                        No matching people left to link.
                      </div>
                    ) : (
                      <>
                        {filteredPeopleToAdd.items.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => addLinkedPerson(p.id)}
                            className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#FAF9F5] flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{backgroundColor: p.color}}
                              />
                              <span className="truncate text-[#1B1E23] font-medium">
                                {p.fullName}
                              </span>
                            </span>
                            <span className="font-mono-nums text-[10px] text-[#8A8F99] shrink-0">
                              {formatLifeYears(p.birthYear, p.deathYear, {unknownDeath: '…'})}
                            </span>
                          </button>
                        ))}
                        {filteredPeopleToAdd.total > filteredPeopleToAdd.items.length && (
                          <div className="px-3 py-1.5 text-[11px] text-[#8A8F99] bg-[#FAF9F5]">
                            Showing first {filteredPeopleToAdd.items.length} of {filteredPeopleToAdd.total} — type to filter.
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5C616B] mb-1">
                Description
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#5C616B] mb-1">
                  Source citation
                </label>
                <input
                  type="text"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder="Parish register, census folio…"
                  className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>
              {missingNotesNotice}
              <NotesEditor
                ownerKind="event"
                ownerId={isNew ? undefined : event?.id}
                draftNotes={draftNotes}
                onChangeDraftNotes={setDraftNotes}
                allNotes={allNotes}
                allPeople={people}
                allEvents={allEvents}
                canEdit={true}
                defaultNoteType="Event Note"
              />
              {!isNew && (event?.mediaRefs?.length || 0) > 0 && (
                <div className="pt-2 border-t border-[#EFECE5]">
                  <div className="text-xs font-medium text-[#5C616B] mb-2">
                    Attached Gramps media ({event!.mediaRefs!.length})
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {event!.mediaRefs!.map((m) => (
                      <div key={`${m.id}-${m.rect?.join('-') || 'full'}`} className="space-y-1">
                        <GrampsMediaImage
                          media={m}
                          session={grampsSession}
                          onClick={onInspectMedia ? () => onInspectMedia(m.id) : undefined}
                          className="w-full h-28 object-cover rounded border border-[#E4E1D9] hover:border-[#1E3A5F]/60 transition-colors"
                        />
                        <div className="text-[11px] text-[#5C616B] truncate">{m.title}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-[#E4E1D9] flex items-center justify-between gap-3">
              {!isNew && event ? (
                <button
                  type="button"
                  onClick={() => {
                    onDelete(event.id);
                    onClose();
                  }}
                  className="px-3 py-2 text-xs font-medium text-[#8C3B3B] hover:bg-[#FDF2F2] rounded-md flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete event</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-md cursor-pointer"
                >
                  {isNew ? 'Create event' : 'Save changes'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
