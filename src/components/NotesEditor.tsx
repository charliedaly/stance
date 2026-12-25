import {useMemo, useState} from 'react';
import {Lock, Plus, Search, Unlock, UserPlus, X} from 'lucide-react';
import type {GrampsNote, LifeEvent, Person} from '../types/genealogy';

const NOTE_TYPES = [
  'General',
  'Event Note',
  'Person Note',
  'Research',
  'Transcript',
  'Source text',
  'Html code',
  'To Do',
];

export interface DraftNoteItem {
  note: GrampsNote;
  /** IDs of people linked to this note (in addition to current item if itemKind === 'person') */
  linkedPersonIds: string[];
}

interface NotesEditorProps {
  /** 'event', 'person', or 'media' being edited */
  ownerKind: 'event' | 'person' | 'media';
  ownerId?: string;
  draftNotes: DraftNoteItem[];
  onChangeDraftNotes: (next: DraftNoteItem[]) => void;
  allNotes: GrampsNote[];
  allPeople: Person[];
  allEvents: LifeEvent[];
  canEdit: boolean;
  defaultNoteType: string;
}

export function NotesEditor({
  ownerKind,
  ownerId,
  draftNotes,
  onChangeDraftNotes,
  allNotes,
  allPeople,
  allEvents,
  canEdit,
  defaultNoteType,
}: NotesEditorProps) {
  const [showAttachPicker, setShowAttachPicker] = useState(false);
  const [attachQuery, setAttachQuery] = useState('');
  const [personPickerForNoteId, setPersonPickerForNoteId] = useState<string | null>(null);
  const [personQuery, setPersonQuery] = useState('');

  const personById = useMemo(
    () => new Map(allPeople.map((p) => [p.id, p])),
    [allPeople]
  );

  const attachedIds = useMemo(
    () => new Set(draftNotes.map((d) => d.note.id)),
    [draftNotes]
  );

  const sortedPeople = useMemo(
    () =>
      [...allPeople].sort((a, b) =>
        a.fullName.localeCompare(b.fullName, undefined, {sensitivity: 'base'})
      ),
    [allPeople]
  );

  const availableNotesToAttach = useMemo(() => {
    const q = attachQuery.trim().toLowerCase();
    const candidates = allNotes.filter(
      (n) =>
        !attachedIds.has(n.id) &&
        n.type !== 'ChronoAtlas Story' &&
        n.type !== 'ChronoAtlas History' &&
        n.type !== 'ChronoAtlas Dossier'
    );
    if (!q) return candidates.slice(0, 20);
    return candidates
      .filter(
        (n) =>
          n.text.toLowerCase().includes(q) ||
          n.type.toLowerCase().includes(q) ||
          (n.grampsId || '').toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [allNotes, attachedIds, attachQuery]);

  const updateNoteAt = (idx: number, patch: Partial<GrampsNote>) => {
    const next = draftNotes.map((d, i) =>
      i === idx ? {...d, note: {...d.note, ...patch}} : d
    );
    onChangeDraftNotes(next);
  };

  const addPersonLinkAt = (idx: number, personId: string) => {
    const next = draftNotes.map((d, i) => {
      if (i !== idx || d.linkedPersonIds.includes(personId)) return d;
      return {...d, linkedPersonIds: [...d.linkedPersonIds, personId]};
    });
    onChangeDraftNotes(next);
    setPersonQuery('');
    setPersonPickerForNoteId(null);
  };

  const removePersonLinkAt = (idx: number, personId: string) => {
    const next = draftNotes.map((d, i) => {
      if (i !== idx) return d;
      return {
        ...d,
        linkedPersonIds: d.linkedPersonIds.filter((id) => id !== personId),
      };
    });
    onChangeDraftNotes(next);
  };

  const handleAddNewNote = () => {
    const newId = `N-local-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const newNote: GrampsNote = {
      id: newId,
      type: defaultNoteType,
      text: '',
      private: false,
    };
    const initialLinkedPeople =
      ownerKind === 'person' && ownerId ? [ownerId] : [];
    onChangeDraftNotes([
      ...draftNotes,
      {note: newNote, linkedPersonIds: initialLinkedPeople},
    ]);
  };

  const handleAttachExisting = (existing: GrampsNote) => {
    const linkedPeople = allPeople
      .filter((p) => p.noteHandles?.includes(existing.id))
      .map((p) => p.id);
    if (
      ownerKind === 'person' &&
      ownerId &&
      !linkedPeople.includes(ownerId)
    ) {
      linkedPeople.push(ownerId);
    }
    onChangeDraftNotes([...draftNotes, {note: existing, linkedPersonIds: linkedPeople}]);
    setAttachQuery('');
    setShowAttachPicker(false);
  };

  const handleDetachNote = (idx: number) => {
    onChangeDraftNotes(draftNotes.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-3 pt-2 border-t border-[#ECEAE3]">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-medium text-[#5C616B]">
          Notes ({draftNotes.length})
        </span>
        {canEdit && (
          <div className="flex items-center gap-2 text-[11px]">
            {allNotes.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAttachPicker((v) => !v)}
                className="px-2 py-1 rounded border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
              >
                Attach existing
              </button>
            )}
            <button
              type="button"
              onClick={handleAddNewNote}
              className="px-2 py-1 rounded border border-[#1E3A5F]/40 bg-[#EEF2F6] hover:bg-[#DFE7F0] text-[#1E3A5F] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Add note</span>
            </button>
          </div>
        )}
      </div>

      {/* Attach existing Gramps note picker */}
      {canEdit && showAttachPicker && (
        <div className="p-2.5 rounded-md border border-[#D8D4C9] bg-[#FAF9F5] space-y-2 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8A8F99] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={attachQuery}
              onChange={(e) => setAttachQuery(e.target.value)}
              placeholder="Search existing notes by text, type, or ID…"
              className="w-full h-8 pl-8 pr-7 bg-white border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
            />
            <button
              type="button"
              onClick={() => setShowAttachPicker(false)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
              aria-label="Close note picker"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="max-h-40 overflow-y-auto divide-y divide-[#ECEAE3] bg-white border border-[#E4E1D9] rounded">
            {availableNotesToAttach.length === 0 ? (
              <div className="px-3 py-2 text-[11px] text-[#8A8F99]">
                No matching unattached notes.
              </div>
            ) : (
              availableNotesToAttach.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleAttachExisting(n)}
                  className="w-full px-3 py-2 text-left hover:bg-[#F7F6F2] cursor-pointer space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#8A8F99]">
                    <span className="font-medium text-[#5C616B]">
                      {n.type}
                      {n.grampsId ? ` · ${n.grampsId}` : ''}
                    </span>
                    {n.private && (
                      <span className="inline-flex items-center gap-0.5 text-[#8A601E]">
                        <Lock className="w-2.5 h-2.5" /> Private
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#1B1E23] line-clamp-2">
                    {n.text || '(Empty note)'}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {draftNotes.length === 0 ? (
        <div className="py-3 px-3 rounded-md border border-dashed border-[#DFDCD3] bg-[#FAF9F5]/60 text-[11px] text-[#8A8F99]">
          No notes attached yet.{canEdit ? ' Click “Add note” to record transcripts or research notes.' : ''}
        </div>
      ) : (
        <div className="space-y-3">
          {draftNotes.map((item, idx) => {
            const {note, linkedPersonIds} = item;
            const otherEventsCount = allEvents.filter(
              (ev) =>
                ev.noteHandles?.includes(note.id) &&
                !(ownerKind === 'event' && ev.id === ownerId)
            ).length;
            const isPickingPerson = personPickerForNoteId === note.id;
            const pq = personQuery.trim().toLowerCase();
            const addablePeople = sortedPeople
              .filter(
                (p) =>
                  !linkedPersonIds.includes(p.id) &&
                  (!pq ||
                    p.fullName.toLowerCase().includes(pq) ||
                    (p.grampsId || '').toLowerCase().includes(pq))
              )
              .slice(0, 15);

            return (
              <div
                key={note.id}
                className={`rounded-lg border overflow-hidden ${
                  note.private
                    ? 'border-[#E2CFA8] bg-[#FFFBF2]'
                    : 'border-[#E4E1D9] bg-[#FAF9F5]'
                }`}
              >
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_190px] divide-y sm:divide-y-0 sm:divide-x divide-[#E4E1D9]">
                  {/* Left: Note header + editable textarea */}
                  <div className="p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        {canEdit ? (
                          <select
                            value={
                              NOTE_TYPES.includes(note.type) ? note.type : NOTE_TYPES[0]
                            }
                            onChange={(e) =>
                              updateNoteAt(idx, {type: e.target.value})
                            }
                            className="h-6 px-1.5 bg-white border border-[#D8D4C9] rounded text-[11px] font-medium text-[#1B1E23] focus:outline-none focus:ring-1 focus:ring-[#1E3A5F]"
                          >
                            {NOTE_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-[#1B1E23]">
                            {note.type}
                          </span>
                        )}
                        {note.grampsId && (
                          <span className="font-mono-nums text-[#8A8F99]">
                            {note.grampsId}
                          </span>
                        )}
                      </div>

                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleDetachNote(idx)}
                          className="text-[11px] text-[#8A8F99] hover:text-[#8C3B3B] cursor-pointer"
                          title="Detach this note from this item"
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    {canEdit ? (
                      <textarea
                        rows={3}
                        value={note.text}
                        onChange={(e) => updateNoteAt(idx, {text: e.target.value})}
                        placeholder="Write note text…"
                        className="w-full px-2.5 py-2 bg-white border border-[#D8D4C9] rounded-md text-xs leading-relaxed text-[#1B1E23] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    ) : (
                      <p className="text-xs leading-relaxed text-[#2A2D34] whitespace-pre-wrap">
                        {note.text || '(Empty note)'}
                      </p>
                    )}
                  </div>

                  {/* Right: Privacy toggle & Linked people sharing this note */}
                  <div className="p-3 space-y-2.5 text-[11px] bg-white/60">
                    {/* Privacy */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#5C616B]">Privacy</span>
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() =>
                            updateNoteAt(idx, {private: !note.private})
                          }
                          className={`px-2 py-0.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                            note.private
                              ? 'bg-[#FAF0DB] border-[#DEC38D] text-[#8A601E]'
                              : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
                          }`}
                        >
                          {note.private ? (
                            <>
                              <Lock className="w-3 h-3" />
                              <span>Private</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="w-3 h-3" />
                              <span>Public</span>
                            </>
                          )}
                        </button>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            note.private ? 'text-[#8A601E]' : 'text-[#5C616B]'
                          }`}
                        >
                          {note.private ? (
                            <>
                              <Lock className="w-3 h-3" /> Private
                            </>
                          ) : (
                            'Public'
                          )}
                        </span>
                      )}
                    </div>

                    {/* Shared people links */}
                    <div className="space-y-1.5 pt-2 border-t border-[#EFECE5]">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[#5C616B]">
                          Linked people ({linkedPersonIds.length})
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setPersonPickerForNoteId(
                                isPickingPerson ? null : note.id
                              );
                              setPersonQuery('');
                            }}
                            className="text-[#1E3A5F] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                            title="Link another person to this note"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>Add</span>
                          </button>
                        )}
                      </div>

                      {linkedPersonIds.length === 0 ? (
                        <div className="text-[10px] text-[#8A8F99]">
                          Not linked to any person record
                        </div>
                      ) : (
                        <div className="space-y-1 max-h-24 overflow-y-auto pr-0.5">
                          {linkedPersonIds.map((pid) => {
                            const p = personById.get(pid);
                            const isSelf =
                              ownerKind === 'person' && ownerId === pid;
                            return (
                              <div
                                key={pid}
                                className="flex items-center justify-between gap-1.5 px-1.5 py-0.5 rounded bg-[#F2F0EA]/80 text-[#1B1E23]"
                              >
                                <span className="truncate text-[10.5px]">
                                  {p ? p.fullName : pid}
                                  {isSelf ? ' (this)' : ''}
                                </span>
                                {canEdit && !isSelf && (
                                  <button
                                    type="button"
                                    onClick={() => removePersonLinkAt(idx, pid)}
                                    className="text-[#8A8F99] hover:text-[#8C3B3B] cursor-pointer shrink-0"
                                    aria-label={`Remove ${p?.fullName || pid} from note`}
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {canEdit && isPickingPerson && (
                        <div className="pt-1 space-y-1">
                          <input
                            type="text"
                            value={personQuery}
                            onChange={(e) => setPersonQuery(e.target.value)}
                            placeholder="Find person…"
                            autoFocus
                            className="w-full h-7 px-2 bg-white border border-[#D8D4C9] rounded text-[11px] focus:outline-none focus:ring-1 focus:ring-[#1E3A5F]"
                          />
                          <div className="max-h-28 overflow-y-auto bg-white border border-[#D8D4C9] rounded divide-y divide-[#F2F0EA]">
                            {addablePeople.length === 0 ? (
                              <div className="px-2 py-1 text-[10px] text-[#8A8F99]">
                                No matches
                              </div>
                            ) : (
                              addablePeople.map((ap) => (
                                <button
                                  key={ap.id}
                                  type="button"
                                  onClick={() => addPersonLinkAt(idx, ap.id)}
                                  className="w-full px-2 py-1 text-left text-[10.5px] hover:bg-[#EEF2F6] text-[#1B1E23] truncate cursor-pointer"
                                >
                                  {ap.fullName}
                                </button>
                              ))
                            )}
                          </div>
                        </div>
                      )}

                      {otherEventsCount > 0 && (
                        <div className="text-[10px] text-[#8A8F99] pt-1">
                          Also linked to {otherEventsCount} other{' '}
                          {otherEventsCount === 1 ? 'event' : 'events'}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
