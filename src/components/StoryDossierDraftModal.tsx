import {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Loader2,
  MapPin,
  Square,
  User,
  X,
} from 'lucide-react';
import type {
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
import {
  collectStoryDossierCandidates,
  requestDraftDossier,
  type StoryScopeCandidate,
} from '../utils/dossierDraftClient';

interface StoryDossierDraftModalProps {
  open: boolean;
  initialTab?: 'draft' | 'review';
  story: Story;
  people: Person[];
  places: Place[];
  events: LifeEvent[];
  stories: Story[];
  historicMaps?: HistoricMapLayer[];
  notesCatalog: GrampsNote[];
  grampsMedia: MediaAttachment[];
  grampsSession: GrampsSession | null;
  dossiers: Record<string, EntityDossier>;
  onSaveDossier: (dossier: EntityDossier) => void;
  onMarkReviewed: (key: string) => void;
  onMarkAllReviewed: () => void;
  onOpenDossier: (target: DossierTarget) => void;
  onClose: () => void;
}

type RowStatus = 'idle' | 'running' | 'done' | 'error';

export function StoryDossierDraftModal({
  open,
  initialTab = 'draft',
  story,
  people,
  places,
  events,
  stories,
  historicMaps = [],
  notesCatalog,
  grampsMedia,
  grampsSession,
  dossiers,
  onSaveDossier,
  onMarkReviewed,
  onMarkAllReviewed,
  onOpenDossier,
  onClose,
}: StoryDossierDraftModalProps) {
  const [tab, setTab] = useState<'draft' | 'review'>(initialTab);
  const [includeEvents, setIncludeEvents] = useState(true);
  const [includePeople, setIncludePeople] = useState(false);
  const [includePlaces, setIncludePlaces] = useState(false);
  const [includeImages, setIncludeImages] = useState(true);
  const [deselectedKeys, setDeselectedKeys] = useState<Set<string>>(() => new Set());
  const [statusMap, setStatusMap] = useState<Record<string, RowStatus>>({});
  const [errorMap, setErrorMap] = useState<Record<string, string>>({});
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<{done: number; total: number; currentLabel: string}>({
    done: 0,
    total: 0,
    currentLabel: '',
  });
  const [fatalError, setFatalError] = useState<string | null>(null);
  const stopRef = useRef(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setFatalError(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRunning) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isRunning, onClose]);

  const scope = useMemo(
    () => collectStoryDossierCandidates(story, people, places, events, dossiers, notesCatalog),
    [story, people, places, events, dossiers, notesCatalog]
  );

  const activeCandidates = useMemo(() => {
    const list: StoryScopeCandidate[] = [];
    if (includeEvents) list.push(...scope.events);
    if (includePeople) list.push(...scope.people);
    if (includePlaces) list.push(...scope.places);
    return list;
  }, [scope, includeEvents, includePeople, includePlaces]);

  const missingCandidates = useMemo(
    () => activeCandidates.filter((c) => !c.hasDossier),
    [activeCandidates]
  );

  const existingCandidatesCount = activeCandidates.length - missingCandidates.length;

  const selectedToDraft = useMemo(
    () => missingCandidates.filter((c) => !deselectedKeys.has(c.key)),
    [missingCandidates, deselectedKeys]
  );

  const reviewItems = useMemo(() => {
    const personMap = new Map(people.map((p) => [p.id, p]));
    const placeMap = new Map(places.map((p) => [p.id, p]));
    const eventMap = new Map(events.map((e) => [e.id, e]));
    const mediaMap = new Map(grampsMedia.map((m) => [m.id, m]));
    const storyMap = new Map(stories.map((s) => [s.id, s]));
    const mapLayerMap = new Map(historicMaps.map((m) => [m.id, m]));
    const noteMap = new Map(notesCatalog.map((n) => [n.id, n]));

    return Object.values(dossiers)
      .filter((d) => Boolean(d.needsReview))
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .map((d) => {
        let label = d.entityId;
        let sub = '';
        if (d.entityKind === 'event') {
          const ev = eventMap.get(d.entityId);
          label = ev?.title || 'Event';
          sub = (ev?.startDate || '').slice(0, 10);
        } else if (d.entityKind === 'person') {
          const p = personMap.get(d.entityId);
          label = p?.fullName || 'Person';
          sub = p?.birthYear ? `${p.birthYear}–${p.deathYear || ''}` : '';
        } else if (d.entityKind === 'place') {
          const pl = placeMap.get(d.entityId);
          label = pl?.name || 'Place';
          sub = pl?.region || pl?.country || '';
        } else if (d.entityKind === 'media') {
          const m = mediaMap.get(d.entityId);
          label = m?.title || 'Media';
          sub = m?.date || '';
        } else if (d.entityKind === 'story') {
          label = storyMap.get(d.entityId)?.title || 'Story';
        } else if (d.entityKind === 'note') {
          const n = noteMap.get(d.entityId);
          label = n?.grampsId ? `${n.type || 'Note'} (${n.grampsId})` : n?.type || 'Note';
          sub = (n?.text || '').replace(/\s+/g, ' ').trim().slice(0, 48);
        } else {
          label = mapLayerMap.get(d.entityId)?.title || 'Map';
        }
        return {dossier: d, label, sub};
      });
  }, [dossiers, people, places, events, grampsMedia, stories, historicMaps, notesCatalog]);

  if (!open) return null;

  const toggleItem = (key: string) => {
    setDeselectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleRunDrafts = async () => {
    if (isRunning || selectedToDraft.length === 0) return;
    stopRef.current = false;
    setFatalError(null);
    setIsRunning(true);
    const queue = [...selectedToDraft];
    setProgress({done: 0, total: queue.length, currentLabel: queue[0]?.label || ''});

    let completed = 0;
    for (const candidate of queue) {
      if (stopRef.current) break;
      setProgress({done: completed, total: queue.length, currentLabel: candidate.label});
      setStatusMap((prev) => ({...prev, [candidate.key]: 'running'}));
      setErrorMap((prev) => {
        if (!prev[candidate.key]) return prev;
        const next = {...prev};
        delete next[candidate.key];
        return next;
      });

      try {
        const draft = await requestDraftDossier({
          candidate,
          story,
          people,
          places,
          events,
          notesCatalog,
          grampsMedia,
          grampsSession,
          includeImages,
        });

        onSaveDossier({
          key: candidate.key,
          entityKind: candidate.kind,
          entityId: candidate.id,
          summary: draft.summary || undefined,
          body: draft.body,
          updatedAt: new Date().toISOString(),
          needsReview: true,
          reviewSource: 'ai-draft',
        });

        setStatusMap((prev) => ({...prev, [candidate.key]: 'done'}));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Draft failed.';
        setStatusMap((prev) => ({...prev, [candidate.key]: 'error'}));
        setErrorMap((prev) => ({...prev, [candidate.key]: msg}));
        // Stop immediately on missing key or rejected key / quota errors
        if (
          msg.includes('GEMINI_API_KEY') ||
          msg.includes('Settings → Secrets') ||
          msg.includes('Rate limit')
        ) {
          setFatalError(msg);
          break;
        }
      }
      completed += 1;
      setProgress({done: completed, total: queue.length, currentLabel: ''});
    }

    setIsRunning(false);
    stopRef.current = false;
  };

  const renderKindIcon = (kind: string) => {
    if (kind === 'person') return <User className="w-3.5 h-3.5 text-[#1E3A5F] shrink-0" />;
    if (kind === 'place') return <MapPin className="w-3.5 h-3.5 text-[#8A601E] shrink-0" />;
    if (kind === 'note') return <FileText className="w-3.5 h-3.5 text-[#5C616B] shrink-0" />;
    return <Calendar className="w-3.5 h-3.5 text-[#7A5416] shrink-0" />;
  };

  return (
    <div
      className="fixed inset-0 z-[1060] flex items-center justify-center p-4 bg-[#1B1E23]/40"
      onClick={() => {
        if (!isRunning) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[86vh] bg-[#FAF9F5] border border-[#D8D4C9] rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Draft missing dossiers"
      >
        {/* Header */}
        <div className="shrink-0 px-5 py-4 bg-white border-b border-[#E4E1D9] flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#1B1E23]">
              Story Dossiers
            </h2>
            <p className="text-xs text-[#5C616B] mt-0.5">
              Story: <strong className="text-[#1B1E23]">{story.title}</strong> · Existing dossiers are always skipped.
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="w-7 h-7 rounded hover:bg-[#F2F0EA] text-[#5C616B] hover:text-[#1B1E23] disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="shrink-0 px-5 pt-3 bg-white border-b border-[#E4E1D9] flex items-center gap-4 text-xs">
          <button
            type="button"
            onClick={() => setTab('draft')}
            className={`pb-2.5 font-medium border-b-2 inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'draft'
                ? 'border-[#1E3A5F] text-[#1E3A5F]'
                : 'border-transparent text-[#5C616B] hover:text-[#1B1E23]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Draft missing ({missingCandidates.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('review')}
            className={`pb-2.5 font-medium border-b-2 inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'review'
                ? 'border-[#B08D57] text-[#7A5416]'
                : 'border-transparent text-[#5C616B] hover:text-[#1B1E23]'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>Needs review ({reviewItems.length})</span>
          </button>
        </div>

        {tab === 'draft' ? (
          <>
            {/* Scope controls */}
            <div className="shrink-0 px-5 py-3 bg-[#F7F6F2] border-b border-[#E4E1D9] space-y-2.5 text-xs">
              <div className="flex items-center gap-4 flex-wrap">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#1B1E23]">
                  <input
                    type="checkbox"
                    checked={includeEvents}
                    disabled={isRunning}
                    onChange={(e) => setIncludeEvents(e.target.checked)}
                    className="accent-[#1E3A5F]"
                  />
                  <span>Events ({scope.events.length})</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#1B1E23]">
                  <input
                    type="checkbox"
                    checked={includePeople}
                    disabled={isRunning}
                    onChange={(e) => setIncludePeople(e.target.checked)}
                    className="accent-[#1E3A5F]"
                  />
                  <span>People ({scope.people.length})</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#1B1E23]">
                  <input
                    type="checkbox"
                    checked={includePlaces}
                    disabled={isRunning}
                    onChange={(e) => setIncludePlaces(e.target.checked)}
                    className="accent-[#1E3A5F]"
                  />
                  <span>Places ({scope.places.length})</span>
                </label>
              </div>

              <label className="flex items-start gap-2 text-[11px] text-[#5C616B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeImages}
                  disabled={isRunning}
                  onChange={(e) => setIncludeImages(e.target.checked)}
                  className="accent-[#1E3A5F] mt-0.5"
                />
                <span>
                  Read attached photo/document scans (downscaled up to 2 images per record when reachable).
                </span>
              </label>

              {fatalError && (
                <div className="px-3 py-2 rounded-md border border-[#F2D1D1] bg-[#FDF2F2] text-[#8C3B3B] text-[11px] flex items-start gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{fatalError}</span>
                </div>
              )}

              {isRunning && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#1E3A5F] font-medium">
                    <span className="truncate">
                      Drafting {Math.min(progress.done + 1, progress.total)} of {progress.total}:{' '}
                      {progress.currentLabel}
                    </span>
                    <span className="font-mono-nums shrink-0 ml-2">
                      {progress.done}/{progress.total}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#E4E1D9] overflow-hidden">
                    <div
                      className="h-full bg-[#1E3A5F] transition-all duration-300"
                      style={{
                        width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Candidate list */}
            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-1.5">
              {activeCandidates.length === 0 ? (
                <p className="text-xs text-[#5C616B] text-center py-8">
                  Select at least one record type above (Events, People, or Places).
                </p>
              ) : missingCandidates.length === 0 ? (
                <div className="text-center py-8 space-y-1.5">
                  <CheckCircle2 className="w-6 h-6 text-[#2B6247] mx-auto" />
                  <p className="text-sm font-medium text-[#1B1E23]">
                    All {existingCandidatesCount} linked items already have dossiers.
                  </p>
                </div>
              ) : (
                <>
                  {existingCandidatesCount > 0 && (
                    <p className="text-[11px] text-[#5C616B] pb-1">
                      {existingCandidatesCount} record{existingCandidatesCount === 1 ? '' : 's'} already have a dossier and will be skipped.
                    </p>
                  )}
                  {missingCandidates.map((c) => {
                    const checked = !deselectedKeys.has(c.key);
                    const rowStatus = statusMap[c.key] || 'idle';
                    const rowErr = errorMap[c.key];
                    return (
                      <div
                        key={c.key}
                        className="px-3 py-2 rounded-md border border-[#E4E1D9] bg-white flex items-start justify-between gap-3 text-xs"
                      >
                        <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isRunning}
                            onChange={() => toggleItem(c.key)}
                            className="accent-[#1E3A5F] mt-0.5 shrink-0"
                          />
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 font-medium text-[#1B1E23]">
                              {renderKindIcon(c.kind)}
                              <span className="truncate">{c.label}</span>
                            </div>
                            <div className="text-[11px] text-[#5C616B] flex items-center gap-2 flex-wrap">
                              <span>{c.sublabel}</span>
                              {c.noteCount > 0 && (
                                <span className="font-mono-nums text-[#1E3A5F]">
                                  {c.noteCount} note{c.noteCount === 1 ? '' : 's'}
                                </span>
                              )}
                              {c.mediaCount > 0 && (
                                <span className="font-mono-nums text-[#7A5416]">
                                  {c.mediaCount} media
                                </span>
                              )}
                            </div>
                            {rowErr && (
                              <div className="text-[11px] text-[#8C3B3B]">{rowErr}</div>
                            )}
                          </div>
                        </label>

                        <div className="shrink-0 pt-0.5">
                          {rowStatus === 'running' && (
                            <Loader2 className="w-4 h-4 text-[#1E3A5F] animate-spin" />
                          )}
                          {rowStatus === 'done' && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#2B6247] font-medium">
                              <Check className="w-3.5 h-3.5" />
                              Drafted
                            </span>
                          )}
                          {rowStatus === 'error' && (
                            <span className="text-[11px] text-[#8C3B3B] font-medium">Failed</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {/* Footer */}
            <div className="shrink-0 px-5 py-3 bg-white border-t border-[#E4E1D9] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[11px] text-[#5C616B]">
                {missingCandidates.length > 0 && !isRunning && (
                  <>
                    <button
                      type="button"
                      onClick={() => setDeselectedKeys(new Set())}
                      className="text-[#1E3A5F] hover:underline cursor-pointer"
                    >
                      Select all
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDeselectedKeys(new Set(missingCandidates.map((c) => c.key)))
                      }
                      className="text-[#5C616B] hover:underline cursor-pointer"
                    >
                      Select none
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={() => {
                      stopRef.current = true;
                    }}
                    className="h-8 px-3.5 rounded-md border border-[#8C3B3B] bg-white hover:bg-[#FDF2F2] text-[#8C3B3B] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Stop after current</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onClose}
                      className="h-8 px-3 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#F2F0EA] text-xs font-medium text-[#5C616B] cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      disabled={selectedToDraft.length === 0}
                      onClick={handleRunDrafts}
                      className="h-8 px-4 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>
                        Draft {selectedToDraft.length}{' '}
                        {selectedToDraft.length === 1 ? 'dossier' : 'dossiers'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2">
              {reviewItems.length === 0 ? (
                <div className="text-center py-10 space-y-1.5">
                  <CheckCircle2 className="w-6 h-6 text-[#2B6247] mx-auto" />
                  <p className="text-sm font-medium text-[#1B1E23]">
                    Everything is reviewed.
                  </p>
                  <p className="text-xs text-[#5C616B]">
                    Auto-drafted dossiers will appear here until you mark them reviewed.
                  </p>
                </div>
              ) : (
                reviewItems.map(({dossier, label, sub}) => (
                  <div
                    key={dossier.key}
                    className="px-3.5 py-2.5 rounded-md border border-[#D4B982] bg-[#FAF4E8]/55 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-medium text-[#1B1E23]">
                        {renderKindIcon(dossier.entityKind)}
                        <span className="truncate">{label}</span>
                        {sub && (
                          <span className="text-[11px] font-mono-nums text-[#5C616B] shrink-0">
                            · {sub}
                          </span>
                        )}
                      </div>
                      {dossier.summary && (
                        <p className="text-[11px] text-[#5C616B] truncate">
                          {dossier.summary}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenDossier({kind: dossier.entityKind, id: dossier.entityId});
                          onClose();
                        }}
                        className="h-7 px-2.5 rounded border border-[#D8D4C9] bg-white hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium cursor-pointer"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => onMarkReviewed(dossier.key)}
                        className="h-7 px-2.5 rounded bg-[#2B6247] hover:bg-[#224F39] text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        <span>Reviewed</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="shrink-0 px-5 py-3 bg-white border-t border-[#E4E1D9] flex items-center justify-between gap-3">
              {reviewItems.length > 0 ? (
                <button
                  type="button"
                  onClick={onMarkAllReviewed}
                  className="text-xs font-medium text-[#2B6247] hover:underline cursor-pointer"
                >
                  Mark all {reviewItems.length} reviewed
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-3 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#F2F0EA] text-xs font-medium text-[#5C616B] cursor-pointer"
              >
                Close
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
