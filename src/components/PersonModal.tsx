import {useEffect, useMemo, useState} from 'react';
import {AlertTriangle, BookOpen, Check, Lock, RotateCcw, X} from 'lucide-react';
import type {
  GrampsNote,
  GrampsSession,
  LifeEvent,
  Person,
  UserRole,
} from '../types/genealogy';
import {fetchNoteByHandle} from '../services/grampsClient';
import {formatLifeYears, hasKnownYear, PERSON_PALETTE} from '../utils/eventIcons';
import {NotesEditor, type DraftNoteItem} from './NotesEditor';
import {GrampsMediaImage} from './GrampsMediaImage';

interface PersonModalProps {
  person: Person;
  allPeople: Person[];
  allEvents?: LifeEvent[];
  allNotes?: GrampsNote[];
  eventCount: number;
  role: UserRole;
  grampsSession?: GrampsSession | null;
  onInspectMedia?: (mediaId: string) => void;
  onMissingNotesLoaded?: (notes: GrampsNote[]) => void;
  hasDossier?: boolean;
  onOpenDossier?: () => void;
  onClose: () => void;
  onSave: (updated: Person, draftNotes: DraftNoteItem[]) => void;
}

export function PersonModal({
  person,
  allPeople,
  allEvents = [],
  allNotes = [],
  eventCount,
  role,
  grampsSession = null,
  onInspectMedia,
  onMissingNotesLoaded,
  hasDossier = false,
  onOpenDossier,
  onClose,
  onSave,
}: PersonModalProps) {
  const isEditable = role === 'editor';

  const [givenName, setGivenName] = useState(person.givenName);
  const [surname, setSurname] = useState(person.surname);
  const [branch, setBranch] = useState(person.branch || '');
  const [birthYear, setBirthYear] = useState(
    hasKnownYear(person.birthYear) ? String(person.birthYear) : ''
  );
  const [deathYear, setDeathYear] = useState(
    person.deathYear !== undefined ? String(person.deathYear) : ''
  );
  const [gender, setGender] = useState<'F' | 'M' | 'X'>(person.gender);
  const [occupation, setOccupation] = useState(person.occupation || '');
  const [colorOverride, setColorOverride] = useState<string>(person.colorOverride || '');

  const noteById = useMemo(() => new Map(allNotes.map((n) => [n.id, n])), [allNotes]);

  const initialMissingHandles = useMemo(() => {
    if (!person.noteHandles?.length) return [];
    return person.noteHandles.filter((h) => !noteById.has(h) && !h.startsWith('N-local-'));
  }, [person.noteHandles, noteById]);

  const initialDraftNotes = useMemo<DraftNoteItem[]>(() => {
    if (person.noteHandles?.length) {
      const resolved = person.noteHandles
        .map((h) => noteById.get(h))
        .filter((n): n is GrampsNote => Boolean(n))
        .map((n) => ({
          note: n,
          linkedPersonIds: allPeople
            .filter((p) => p.noteHandles?.includes(n.id))
            .map((p) => p.id),
        }));
      if (resolved.length > 0) return resolved;
    }
    if (person.bio?.trim()) {
      return [
        {
          note: {
            id: `N-local-bio-${person.id}`,
            type: 'Person Note',
            text: person.bio,
            private: false,
          },
          linkedPersonIds: [person.id],
        },
      ];
    }
    return [];
  }, [person, noteById, allPeople]);

  const [draftNotes, setDraftNotes] = useState<DraftNoteItem[]>(initialDraftNotes);
  const [missingHandles, setMissingHandles] = useState<string[]>(initialMissingHandles);
  const [loadingNotes, setLoadingNotes] = useState(false);

  // If connected to Gramps and this person has note handles missing from the local catalog, fetch them live
  useEffect(() => {
    if (!grampsSession || initialMissingHandles.length === 0) return;
    let cancelled = false;
    setLoadingNotes(true);
    Promise.allSettled(
      initialMissingHandles.map((h) => fetchNoteByHandle(grampsSession, h))
    )
      .then((results) => {
        if (cancelled) return;
        const loaded: GrampsNote[] = [];
        const stillMissing: string[] = [];
        results.forEach((res, idx) => {
          if (res.status === 'fulfilled') {
            loaded.push(res.value);
          } else {
            stillMissing.push(initialMissingHandles[idx]);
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
                linkedPersonIds: allPeople
                  .filter((p) => p.noteHandles?.includes(n.id))
                  .map((p) => p.id),
              }));
            return [...prev.filter((d) => !d.note.id.startsWith('N-local-bio-')), ...additions];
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
  }, [person.id, grampsSession]);

  const personById = new Map(allPeople.map((p) => [p.id, p]));
  const parents = person.parentIds
    .map((id) => personById.get(id))
    .filter((p): p is Person => Boolean(p));
  const spouses = person.spouseIds
    .map((id) => personById.get(id))
    .filter((p): p is Person => Boolean(p));
  const children = person.childIds
    .map((id) => personById.get(id))
    .filter((p): p is Person => Boolean(p));

  const effectiveColor = colorOverride || person.color;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEditable) return;
    const cleanGiven = givenName.trim() || person.givenName;
    const cleanSurname = surname.trim();
    const parsedBirth = parseInt(birthYear.trim(), 10);
    const parsedDeath = deathYear.trim() ? parseInt(deathYear.trim(), 10) : undefined;

    const combinedBio = draftNotes
      .map((d) => d.note.text.trim())
      .filter(Boolean)
      .join('\n\n');

    const preservedMissing = missingHandles.filter(
      (h) => !draftNotes.some((d) => d.note.id === h)
    );
    const nextNoteHandles = Array.from(
      new Set([...draftNotes.map((d) => d.note.id), ...preservedMissing])
    );

    const updated: Person = {
      ...person,
      givenName: cleanGiven,
      surname: cleanSurname,
      fullName: `${cleanGiven} ${cleanSurname}`.trim(),
      branch: branch.trim() || undefined,
      birthYear: birthYear.trim()
        ? Number.isNaN(parsedBirth)
          ? person.birthYear
          : parsedBirth
        : 0,
      deathYear:
        parsedDeath !== undefined && !Number.isNaN(parsedDeath)
          ? parsedDeath
          : undefined,
      gender,
      occupation: occupation.trim() || undefined,
      bio: combinedBio || undefined,
      noteHandles: nextNoteHandles,
      colorOverride: colorOverride || undefined,
    };
    onSave(updated, draftNotes);
    onClose();
  };

  const mediaSection = (person.mediaRefs?.length || 0) > 0 && (
    <div className="pt-3 border-t border-[#EFECE5] space-y-2">
      <div className="text-xs font-medium text-[#5C616B]">
        Attached media ({person.mediaRefs!.length})
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {person.mediaRefs!.map((m) => (
          <button
            key={`${m.id}-${m.rect?.join('-') || 'full'}`}
            type="button"
            onClick={() => onInspectMedia?.(m.id)}
            className="text-left space-y-1 group cursor-pointer"
          >
            <div className="relative rounded border border-[#E4E1D9] group-hover:border-[#1E3A5F]/60 overflow-hidden bg-[#F2F0EA]">
              <GrampsMediaImage
                media={m}
                session={grampsSession}
                className="w-full h-28 object-cover"
              />
              {m.private && (
                <span
                  className="absolute top-1.5 right-1.5 p-1 rounded bg-[#8A601E]/90 text-white"
                  title="Private media item"
                >
                  <Lock className="w-2.5 h-2.5" />
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#5C616B] group-hover:text-[#1E3A5F] truncate">
              {m.title}
            </div>
          </button>
        ))}
      </div>
    </div>
  );

  const missingNotesNotice = (loadingNotes || missingHandles.length > 0) && (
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
        aria-label={`Details for ${person.fullName}`}
        className="w-full max-w-2xl bg-white border border-[#D8D4C9] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E4E1D9] flex items-start justify-between gap-4">
          <div className="min-w-0 flex items-center gap-3">
            <span
              className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/10"
              style={{backgroundColor: effectiveColor}}
            />
            <div className="min-w-0">
              <div className="text-[11px] font-mono-nums text-[#5C616B]">
                {person.grampsId ? `${person.grampsId} · ` : ''}
                {formatLifeYears(person.birthYear, person.deathYear, {
                  unknownDeath: '…',
                  unknownBoth: 'Dates unknown',
                })}{' '}
                · {eventCount}{' '}
                {eventCount === 1 ? 'event' : 'events'}
              </div>
              <h2 className="font-display text-xl font-semibold text-[#1B1E23] truncate leading-snug">
                {person.fullName}
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenDossier && (
              <button
                type="button"
                onClick={onOpenDossier}
                className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  hasDossier
                    ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                    : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#FAF9F5]'
                }`}
                title="Open person dossier"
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
              aria-label="Close person dialog"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
          {!isEditable ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 pb-3 border-b border-[#EFECE5]">
                <div>
                  <div className="text-[#8A8F99]">Branch</div>
                  <div className="text-sm text-[#1B1E23] mt-0.5">
                    {person.branch || person.surname || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[#8A8F99]">Occupation</div>
                  <div className="text-sm text-[#1B1E23] mt-0.5">
                    {person.occupation || '—'}
                  </div>
                </div>
              </div>
              {missingNotesNotice}
              <NotesEditor
                ownerKind="person"
                ownerId={person.id}
                draftNotes={draftNotes}
                onChangeDraftNotes={setDraftNotes}
                allNotes={allNotes}
                allPeople={allPeople}
                allEvents={allEvents}
                canEdit={false}
                defaultNoteType="Person Note"
              />
              {mediaSection}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#5C616B] mb-1">Given name</label>
                  <input
                    type="text"
                    value={givenName}
                    onChange={(e) => setGivenName(e.target.value)}
                    required
                    className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>
                <div>
                  <label className="block text-[#5C616B] mb-1">Surname</label>
                  <input
                    type="text"
                    value={surname}
                    onChange={(e) => setSurname(e.target.value)}
                    className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[#5C616B] mb-1">Birth year</label>
                  <input
                    type="number"
                    value={birthYear}
                    onChange={(e) => setBirthYear(e.target.value)}
                    placeholder="Unknown"
                    className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>
                <div>
                  <label className="block text-[#5C616B] mb-1">Death year</label>
                  <input
                    type="number"
                    value={deathYear}
                    onChange={(e) => setDeathYear(e.target.value)}
                    placeholder="Optional"
                    className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>
                <div>
                  <label className="block text-[#5C616B] mb-1">Gender</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'F' | 'M' | 'X')}
                    className="w-full h-9 px-2.5 border border-[#D8D4C9] rounded-md bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  >
                    <option value="F">Female</option>
                    <option value="M">Male</option>
                    <option value="X">Other / Unspecified</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#5C616B] mb-1">Family branch</label>
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder={surname || 'e.g. Alder'}
                    className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>
                <div>
                  <label className="block text-[#5C616B] mb-1">Occupation</label>
                  <input
                    type="text"
                    value={occupation}
                    onChange={(e) => setOccupation(e.target.value)}
                    placeholder="e.g. Draughtsman"
                    className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                </div>
              </div>

              {missingNotesNotice}
              <NotesEditor
                ownerKind="person"
                ownerId={person.id}
                draftNotes={draftNotes}
                onChangeDraftNotes={setDraftNotes}
                allNotes={allNotes}
                allPeople={allPeople}
                allEvents={allEvents}
                canEdit={true}
                defaultNoteType="Person Note"
              />
              {mediaSection}

              {/* Timeline & map color override */}
              <div className="pt-2 border-t border-[#EFECE5]">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[#5C616B]">Event & lane color</span>
                  {colorOverride && (
                    <button
                      type="button"
                      onClick={() => setColorOverride('')}
                      className="inline-flex items-center gap-1 text-[11px] text-[#1E3A5F] hover:underline cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Use branch color</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {PERSON_PALETTE.map((swatch) => {
                    const selected = colorOverride === swatch;
                    return (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => setColorOverride(swatch)}
                        style={{backgroundColor: swatch}}
                        className={`w-6 h-6 rounded-full cursor-pointer flex items-center justify-center transition-transform ${
                          selected
                            ? 'ring-2 ring-offset-2 ring-[#1E3A5F] scale-110'
                            : 'hover:scale-110 border border-black/10'
                        }`}
                        aria-label={`Select color ${swatch}`}
                      >
                        {selected && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                    );
                  })}
                  <label
                    className="h-6 px-2 rounded-full border border-[#D8D4C9] text-[11px] text-[#5C616B] hover:text-[#1B1E23] inline-flex items-center gap-1.5 cursor-pointer"
                    title="Pick a custom color"
                  >
                    <span>Custom</span>
                    <input
                      type="color"
                      value={effectiveColor}
                      onChange={(e) => setColorOverride(e.target.value)}
                      className="w-3.5 h-3.5 p-0 border-0 bg-transparent cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            </>
          )}

          {/* Read-only family relationships summary */}
          {(parents.length > 0 || spouses.length > 0 || children.length > 0) && (
            <div className="pt-3 border-t border-[#EFECE5] space-y-1.5 text-[11px] text-[#5C616B]">
              {parents.length > 0 && (
                <div>
                  <span className="font-medium text-[#1B1E23]">Parents: </span>
                  {parents.map((p) => p.fullName).join(', ')}
                </div>
              )}
              {spouses.length > 0 && (
                <div>
                  <span className="font-medium text-[#1B1E23]">Spouse(s): </span>
                  {spouses.map((p) => p.fullName).join(', ')}
                </div>
              )}
              {children.length > 0 && (
                <div>
                  <span className="font-medium text-[#1B1E23]">Children: </span>
                  {children.map((p) => p.fullName).join(', ')}
                </div>
              )}
            </div>
          )}

          {/* Footer actions */}
          <div className="pt-3 border-t border-[#E4E1D9] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[#1B1E23] font-medium cursor-pointer"
            >
              {isEditable ? 'Cancel' : 'Close'}
            </button>
            {isEditable && (
              <button
                type="submit"
                className="px-4 py-2 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white font-medium cursor-pointer"
              >
                Save person
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
