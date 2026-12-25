import {useEffect, useMemo, useRef, useState} from 'react';
import {
  BookOpen,
  CalendarPlus,
  Crop,
  ImageOff,
  Loader2,
  Lock,
  RotateCcw,
  Search,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  GrampsNote,
  GrampsSession,
  LifeEvent,
  MediaAttachment,
  Person,
  Story,
  UserRole,
} from '../types/genealogy';
import {fetchGrampsMediaBlobUrl} from '../services/grampsClient';
import {
  getCachedMediaThumbnail,
  makeMediaCacheKey,
  saveCachedMediaThumbnail,
} from '../services/mediaCache';
import {formatEventDate, hasKnownYear} from '../utils/eventIcons';
import {NotesEditor, type DraftNoteItem} from './NotesEditor';
import {GrampsMediaImage} from './GrampsMediaImage';

export interface SaveMediaPayload {
  media: MediaAttachment;
  draftNotes: DraftNoteItem[];
  linkedEventIds: string[];
  linkedPersonIds: string[];
  applyCropToLinks: boolean;
}

interface MediaInspectorProps {
  media: MediaAttachment;
  allPeople: Person[];
  allEvents: LifeEvent[];
  allNotes: GrampsNote[];
  stories: Story[];
  role: UserRole;
  grampsSession: GrampsSession | null;
  onSave: (payload: SaveMediaPayload) => void;
  onInspectEvent?: (eventId: string) => void;
  hasDossier?: boolean;
  onOpenDossier?: () => void;
  onClose: () => void;
}

type CropRect = [number, number, number, number];
type DragMode =
  | {kind: 'draw'; startX: number; startY: number}
  | {kind: 'move'; startX: number; startY: number; orig: CropRect}
  | {
      kind: 'resize';
      corner: 'nw' | 'ne' | 'sw' | 'se';
      orig: CropRect;
    };

function clampPct(v: number): number {
  return Math.max(0, Math.min(100, v));
}

function roundPct(v: number): number {
  return Math.round(v * 10) / 10;
}

function normalizeRect(x1: number, y1: number, x2: number, y2: number): CropRect {
  const left = roundPct(clampPct(Math.min(x1, x2)));
  const top = roundPct(clampPct(Math.min(y1, y2)));
  const right = roundPct(clampPct(Math.max(x1, x2)));
  const bottom = roundPct(clampPct(Math.max(y1, y2)));
  return [left, top, right, bottom];
}

export function MediaInspector({
  media,
  allPeople,
  allEvents,
  allNotes,
  stories,
  role,
  grampsSession,
  onSave,
  onInspectEvent,
  hasDossier = false,
  onOpenDossier,
  onClose,
}: MediaInspectorProps) {
  const canEdit = role === 'editor';

  const [title, setTitle] = useState(media.title);
  const [date, setDate] = useState(media.date || '');
  const [isPrivate, setIsPrivate] = useState(Boolean(media.private));
  const [rect, setRect] = useState<CropRect | undefined>(media.rect);
  const [applyCropToLinks, setApplyCropToLinks] = useState(true);

  const initialLinkedEventIds = useMemo(
    () =>
      allEvents
        .filter((ev) => ev.mediaRefs?.some((r) => r.id === media.id))
        .map((ev) => ev.id),
    [allEvents, media.id]
  );

  const initialLinkedPersonIds = useMemo(
    () =>
      allPeople
        .filter((p) => p.mediaRefs?.some((r) => r.id === media.id))
        .map((p) => p.id),
    [allPeople, media.id]
  );

  const [linkedEventIds, setLinkedEventIds] = useState<string[]>(initialLinkedEventIds);
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>(initialLinkedPersonIds);

  const initialDraftNotes = useMemo<DraftNoteItem[]>(() => {
    const noteById = new Map(allNotes.map((n) => [n.id, n]));
    if (!media.noteHandles?.length) return [];
    return media.noteHandles
      .map((h) => noteById.get(h))
      .filter((n): n is GrampsNote => Boolean(n))
      .map((n) => ({
        note: n,
        linkedPersonIds: allPeople
          .filter((p) => p.noteHandles?.includes(n.id))
          .map((p) => p.id),
      }));
  }, [allNotes, allPeople, media.noteHandles]);

  const [draftNotes, setDraftNotes] = useState<DraftNoteItem[]>(initialDraftNotes);

  // Linked story stops (read-only usage summary)
  const linkedStories = useMemo(() => {
    const hits: Array<{storyTitle: string; stopTitle: string}> = [];
    for (const s of stories) {
      for (const st of s.stops) {
        if (st.media?.some((m) => m.id === media.id)) {
          hits.push({storyTitle: s.title, stopTitle: st.title});
        }
      }
    }
    return hits;
  }, [stories, media.id]);

  // Pickers for attaching events / people
  const [showEventPicker, setShowEventPicker] = useState(false);
  const [eventQuery, setEventQuery] = useState('');
  const [showPersonPicker, setShowPersonPicker] = useState(false);
  const [personQuery, setPersonQuery] = useState('');

  // Load FULL uncropped image for interactive crop box drawing
  const [fullSrc, setFullSrc] = useState<string | null>(media.url || null);
  const [imgLoading, setImgLoading] = useState(!media.url && Boolean(grampsSession));
  const [imgError, setImgError] = useState<string | null>(null);
  const [imgRetryCount, setImgRetryCount] = useState(0);

  useEffect(() => {
    if (media.url) {
      setFullSrc(media.url);
      setImgLoading(false);
      setImgError(null);
      return;
    }
    const cacheKey = makeMediaCacheKey(media.id);
    let cancelled = false;
    let cachedObjUrl: string | null = null;
    let hasCachedPreview = false;

    if (!grampsSession) {
      setImgLoading(true);
      setImgError(null);
      getCachedMediaThumbnail(cacheKey)
        .then((blob) => {
          if (cancelled) return;
          if (blob) {
            cachedObjUrl = URL.createObjectURL(blob);
            setFullSrc(cachedObjUrl);
            setImgError(null);
          } else {
            setFullSrc(null);
            setImgError('Reconnect Gramps to view the full image.');
          }
          setImgLoading(false);
        })
        .catch(() => {
          if (!cancelled) {
            setFullSrc(null);
            setImgError('Reconnect Gramps to view the full image.');
            setImgLoading(false);
          }
        });
      return () => {
        cancelled = true;
        if (cachedObjUrl) URL.revokeObjectURL(cachedObjUrl);
      };
    }

    setImgLoading(true);
    setImgError(null);
    getCachedMediaThumbnail(cacheKey)
      .then((blob) => {
        if (cancelled || !blob) return;
        hasCachedPreview = true;
        cachedObjUrl = URL.createObjectURL(blob);
        setFullSrc(cachedObjUrl);
        setImgLoading(false);
      })
      .catch(() => {});

    fetchGrampsMediaBlobUrl(grampsSession, media.id)
      .then((blobUrl) => {
        if (cancelled) return;
        setFullSrc(blobUrl);
        setImgError(null);
        setImgLoading(false);
        void saveCachedMediaThumbnail(cacheKey, blobUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        if (!hasCachedPreview) {
          setImgError(err instanceof Error ? err.message : 'Unable to load image');
        }
        setImgLoading(false);
      });
    return () => {
      cancelled = true;
      if (cachedObjUrl) URL.revokeObjectURL(cachedObjUrl);
    };
  }, [media.id, media.url, grampsSession, imgRetryCount]);

  // Interactive drag-to-crop logic
  const imageWrapRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragMode | null>(null);

  const getPointerPct = (clientX: number, clientY: number): [number, number] | null => {
    const el = imageWrapRef.current;
    if (!el) return null;
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    return [
      clampPct(((clientX - box.left) / box.width) * 100),
      clampPct(((clientY - box.top) / box.height) * 100),
    ];
  };

  useEffect(() => {
    if (!drag) return;

    const onMove = (e: PointerEvent) => {
      const pt = getPointerPct(e.clientX, e.clientY);
      if (!pt) return;
      const [px, py] = pt;

      if (drag.kind === 'draw') {
        const next = normalizeRect(drag.startX, drag.startY, px, py);
        if (next[2] - next[0] >= 1 && next[3] - next[1] >= 1) {
          setRect(next);
        }
      } else if (drag.kind === 'move') {
        const dx = px - drag.startX;
        const dy = py - drag.startY;
        const [ox1, oy1, ox2, oy2] = drag.orig;
        const w = ox2 - ox1;
        const h = oy2 - oy1;
        const nx1 = Math.max(0, Math.min(100 - w, ox1 + dx));
        const ny1 = Math.max(0, Math.min(100 - h, oy1 + dy));
        setRect([roundPct(nx1), roundPct(ny1), roundPct(nx1 + w), roundPct(ny1 + h)]);
      } else {
        const [ox1, oy1, ox2, oy2] = drag.orig;
        let x1 = ox1;
        let y1 = oy1;
        let x2 = ox2;
        let y2 = oy2;
        if (drag.corner === 'nw') {
          x1 = px;
          y1 = py;
        } else if (drag.corner === 'ne') {
          x2 = px;
          y1 = py;
        } else if (drag.corner === 'sw') {
          x1 = px;
          y2 = py;
        } else {
          x2 = px;
          y2 = py;
        }
        const next = normalizeRect(x1, y1, x2, y2);
        if (next[2] - next[0] >= 2 && next[3] - next[1] >= 2) {
          setRect(next);
        }
      }
    };

    const onUp = () => setDrag(null);

    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag]);

  const handleStartDraw = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || !fullSrc) return;
    const pt = getPointerPct(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    setDrag({kind: 'draw', startX: pt[0], startY: pt[1]});
  };

  const handleStartMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || !rect) return;
    const pt = getPointerPct(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    setDrag({kind: 'move', startX: pt[0], startY: pt[1], orig: rect});
  };

  const handleStartResize = (
    corner: 'nw' | 'ne' | 'sw' | 'se',
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (!canEdit || !rect) return;
    e.preventDefault();
    e.stopPropagation();
    setDrag({kind: 'resize', corner, orig: rect});
  };

  const personById = useMemo(
    () => new Map(allPeople.map((p) => [p.id, p])),
    [allPeople]
  );
  const eventById = useMemo(
    () => new Map(allEvents.map((e) => [e.id, e])),
    [allEvents]
  );

  const eventCandidates = useMemo(() => {
    const linked = new Set(linkedEventIds);
    const q = eventQuery.trim().toLowerCase();
    const list = allEvents
      .filter((e) => !linked.has(e.id))
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    if (!q) return list.slice(0, 15);
    return list
      .filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.startDate.toLowerCase().includes(q) ||
          e.type.toLowerCase().includes(q)
      )
      .slice(0, 15);
  }, [allEvents, linkedEventIds, eventQuery]);

  const personCandidates = useMemo(() => {
    const linked = new Set(linkedPersonIds);
    const q = personQuery.trim().toLowerCase();
    const list = allPeople
      .filter((p) => !linked.has(p.id))
      .sort((a, b) =>
        a.fullName.localeCompare(b.fullName, undefined, {sensitivity: 'base'})
      );
    if (!q) return list.slice(0, 15);
    return list
      .filter(
        (p) =>
          p.fullName.toLowerCase().includes(q) ||
          (hasKnownYear(p.birthYear) && String(p.birthYear).includes(q))
      )
      .slice(0, 15);
  }, [allPeople, linkedPersonIds, personQuery]);

  const handleSubmit = () => {
    const nextMedia: MediaAttachment = {
      ...media,
      title: title.trim() || media.title,
      date: date.trim() || undefined,
      private: isPrivate,
      rect,
      noteHandles: draftNotes.map((d) => d.note.id),
    };
    onSave({
      media: nextMedia,
      draftNotes,
      linkedEventIds,
      linkedPersonIds,
      applyCropToLinks,
    });
    onClose();
  };

  const previewMedia: MediaAttachment = {
    ...media,
    title,
    rect,
  };

  const isLocal = media.id.startsWith('M-local-');

  return (
    <div
      className="fixed inset-0 z-[1100] bg-[#1B1E23]/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Inspect media: ${media.title}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[92vh] bg-white border border-[#D8D4C9] rounded-xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <header className="px-5 py-3.5 border-b border-[#E4E1D9] bg-[#FAF9F5] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] text-[#5C616B]">
              <Crop className="w-3.5 h-3.5 text-[#1E3A5F]" />
              <span className="font-mono-nums">
                {media.grampsId || (isLocal ? 'Local image' : media.id.slice(0, 8))}
              </span>
              <span>·</span>
              <span>{media.mime || 'image'}</span>
              {isPrivate && (
                <span className="inline-flex items-center gap-1 text-[#8A601E] font-medium">
                  <Lock className="w-3 h-3" />
                  Private
                </span>
              )}
            </div>
            <h2 className="font-display text-lg font-semibold text-[#1B1E23] truncate mt-0.5">
              {title || media.title}
            </h2>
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
                title="Open media dossier"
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
              className="p-1.5 rounded-md text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#EAE7DF] cursor-pointer"
              aria-label="Close media inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* 2-column body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] divide-y lg:divide-y-0 lg:divide-x divide-[#E4E1D9] overflow-hidden">
          {/* Left: Full image + interactive drag-to-crop canvas */}
          <div className="p-4 sm:p-5 bg-[#F2F0EA] flex flex-col gap-3 min-h-[280px] overflow-y-auto">
            <div className="flex items-center justify-between gap-2 text-xs text-[#5C616B]">
              <span>
                {canEdit
                  ? 'Drag on the image to draw a crop box. Drag inside to move or pull a corner to resize.'
                  : 'Read-only view (switch to Editor to crop or modify).'}
              </span>
            </div>

            <div className="flex-1 flex items-center justify-center min-h-[220px] bg-[#E8E5DC] rounded-lg border border-[#D8D4C9] p-2 overflow-hidden">
              {imgLoading && (
                <div className="flex items-center gap-2 text-xs text-[#5C616B] py-12">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading full image…</span>
                </div>
              )}

              {!imgLoading && (imgError || !fullSrc) && (
                <div className="flex flex-col items-center justify-center gap-2 text-xs text-[#8A8F99] py-12 text-center px-4">
                  <ImageOff className="w-6 h-6" />
                  <span>{imgError || 'Image unavailable'}</span>
                  {grampsSession && !media.url && (
                    <button
                      type="button"
                      onClick={() => setImgRetryCount((c) => c + 1)}
                      className="mt-1 px-3 py-1 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#EEF2F6] text-[11px] font-medium text-[#1E3A5F] cursor-pointer"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}

              {!imgLoading && fullSrc && (
                <div
                  ref={imageWrapRef}
                  onPointerDown={handleStartDraw}
                  className={`relative inline-block max-w-full select-none leading-none touch-none ${
                    canEdit ? 'cursor-crosshair' : ''
                  }`}
                >
                  <img
                    src={fullSrc}
                    alt={title || media.title}
                    draggable={false}
                    className="block max-h-[50vh] max-w-full w-auto h-auto rounded-sm pointer-events-none"
                  />

                  {/* Scrim outside the crop box */}
                  {rect && (
                    <>
                      <div
                        className="absolute left-0 right-0 top-0 bg-[#1B1E23]/55 pointer-events-none"
                        style={{height: `${rect[1]}%`}}
                      />
                      <div
                        className="absolute left-0 right-0 bottom-0 bg-[#1B1E23]/55 pointer-events-none"
                        style={{top: `${rect[3]}%`}}
                      />
                      <div
                        className="absolute left-0 bg-[#1B1E23]/55 pointer-events-none"
                        style={{
                          top: `${rect[1]}%`,
                          height: `${rect[3] - rect[1]}%`,
                          width: `${rect[0]}%`,
                        }}
                      />
                      <div
                        className="absolute right-0 bg-[#1B1E23]/55 pointer-events-none"
                        style={{
                          top: `${rect[1]}%`,
                          height: `${rect[3] - rect[1]}%`,
                          left: `${rect[2]}%`,
                        }}
                      />

                      {/* Interactive crop frame */}
                      <div
                        onPointerDown={handleStartMove}
                        className={`absolute border-2 border-[#FFFFFF] shadow-[0_0_0_1px_rgba(30,58,95,0.85)] ${
                          canEdit ? 'cursor-move' : 'pointer-events-none'
                        }`}
                        style={{
                          left: `${rect[0]}%`,
                          top: `${rect[1]}%`,
                          width: `${rect[2] - rect[0]}%`,
                          height: `${rect[3] - rect[1]}%`,
                        }}
                      >
                        {/* Subtle rule-of-thirds guides */}
                        <span className="absolute left-1/3 top-0 bottom-0 w-px bg-white/35 pointer-events-none" />
                        <span className="absolute left-2/3 top-0 bottom-0 w-px bg-white/35 pointer-events-none" />
                        <span className="absolute top-1/3 left-0 right-0 h-px bg-white/35 pointer-events-none" />
                        <span className="absolute top-2/3 left-0 right-0 h-px bg-white/35 pointer-events-none" />

                        {canEdit &&
                          (
                            [
                              {c: 'nw', cls: '-left-1.5 -top-1.5 cursor-nwse-resize'},
                              {c: 'ne', cls: '-right-1.5 -top-1.5 cursor-nesw-resize'},
                              {c: 'sw', cls: '-left-1.5 -bottom-1.5 cursor-nesw-resize'},
                              {c: 'se', cls: '-right-1.5 -bottom-1.5 cursor-nwse-resize'},
                            ] as const
                          ).map(({c, cls}) => (
                            <button
                              key={c}
                              type="button"
                              aria-label={`Resize crop ${c}`}
                              onPointerDown={(e) => handleStartResize(c, e)}
                              className={`absolute w-3 h-3 rounded-sm bg-white border border-[#1E3A5F] shadow-sm ${cls}`}
                            />
                          ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Crop readout + live preview */}
            <div className="bg-white border border-[#E4E1D9] rounded-lg p-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 min-w-0">
                {rect && (
                  <div className="w-16 h-12 rounded border border-[#D8D4C9] overflow-hidden shrink-0 bg-[#FAF9F5]">
                    <GrampsMediaImage
                      media={previewMedia}
                      session={grampsSession}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#1B1E23]">
                    {rect ? 'Crop rectangle active' : 'Showing full uncropped image'}
                  </div>
                  {rect ? (
                    <div className="text-[11px] font-mono-nums text-[#5C616B]">
                      {Math.round(rect[0])}%, {Math.round(rect[1])}% →{' '}
                      {Math.round(rect[2])}%, {Math.round(rect[3])}%
                    </div>
                  ) : (
                    <div className="text-[11px] text-[#8A8F99]">
                      Drag across a section (e.g. church or certificate row) to crop.
                    </div>
                  )}
                </div>
              </div>

              {canEdit && rect && (
                <button
                  type="button"
                  onClick={() => setRect(undefined)}
                  className="h-7 px-2.5 rounded-md border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EAE7DF] text-[11px] font-medium text-[#1B1E23] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset to full</span>
                </button>
              )}
            </div>
          </div>

          {/* Right: Metadata, Notes, and Links */}
          <div className="p-5 overflow-y-auto space-y-4">
            {/* Title */}
            <div>
              <label className="block text-xs font-medium text-[#5C616B] mb-1">
                Title / description
              </label>
              <input
                type="text"
                value={title}
                disabled={!canEdit}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Marriage Certificate — Arthur & Clara (1874)"
                className="w-full h-9 px-3 bg-[#FAF9F5] border border-[#D8D4C9] rounded-md text-sm text-[#1B1E23] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1E3A5F] disabled:opacity-75"
              />
            </div>

            {/* Date + Privacy toggle */}
            <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-[#5C616B] mb-1">
                  Date (optional)
                </label>
                <input
                  type="text"
                  value={date}
                  disabled={!canEdit}
                  onChange={(e) => setDate(e.target.value)}
                  placeholder="YYYY-MM-DD or YYYY"
                  className="w-full h-9 px-3 bg-[#FAF9F5] border border-[#D8D4C9] rounded-md text-sm font-mono-nums text-[#1B1E23] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1E3A5F] disabled:opacity-75"
                />
              </div>

              <button
                type="button"
                disabled={!canEdit}
                onClick={() => setIsPrivate((v) => !v)}
                className={`h-9 px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-70 ${
                  isPrivate
                    ? 'bg-[#FDF6E8] border-[#DFC793] text-[#8A601E]'
                    : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
                }`}
                title="Toggle media privacy flag in Gramps"
              >
                {isPrivate ? (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>Private</span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Public</span>
                  </>
                )}
              </button>
            </div>

            {/* Apply crop option */}
            {canEdit && (linkedEventIds.length > 0 || linkedPersonIds.length > 0) && (
              <label className="flex items-start gap-2 p-2.5 rounded-md bg-[#FAF9F5] border border-[#E4E1D9] text-xs text-[#5C616B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyCropToLinks}
                  onChange={(e) => setApplyCropToLinks(e.target.checked)}
                  className="mt-0.5 accent-[#1E3A5F]"
                />
                <span>
                  <span className="font-medium text-[#1B1E23]">
                    Apply this crop to all linked events &amp; people
                  </span>
                  <span className="block text-[11px] text-[#8A8F99] mt-0.5">
                    Gramps stores crop rectangles on each link, so enabling this updates existing attachments too.
                  </span>
                </span>
              </label>
            )}

            {/* Shared multi-note editor */}
            <NotesEditor
              ownerKind="media"
              ownerId={media.id}
              draftNotes={draftNotes}
              onChangeDraftNotes={setDraftNotes}
              allNotes={allNotes}
              allPeople={allPeople}
              allEvents={allEvents}
              canEdit={canEdit}
              defaultNoteType="Research"
            />

            {/* Linked records */}
            <div className="space-y-3 pt-2 border-t border-[#ECEAE3]">
              {/* Linked Events */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#5C616B]">
                    Linked events ({linkedEventIds.length})
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setShowEventPicker((v) => !v)}
                      className="text-[11px] font-medium text-[#1E3A5F] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CalendarPlus className="w-3 h-3" />
                      <span>Add event</span>
                    </button>
                  )}
                </div>

                {showEventPicker && canEdit && (
                  <div className="p-2 rounded-md border border-[#D8D4C9] bg-[#FAF9F5] space-y-1.5">
                    <div className="relative">
                      <Search className="w-3 h-3 text-[#8A8F99] absolute left-2 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={eventQuery}
                        onChange={(e) => setEventQuery(e.target.value)}
                        placeholder="Search events by title or year…"
                        className="w-full h-7 pl-6 pr-2 text-xs bg-white border border-[#D8D4C9] rounded focus:outline-none focus:ring-1 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-[#ECEAE3]">
                      {eventCandidates.length === 0 ? (
                        <div className="py-2 px-1 text-[11px] text-[#8A8F99]">
                          No matching events.
                        </div>
                      ) : (
                        eventCandidates.map((ev) => (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => {
                              setLinkedEventIds((prev) => [...prev, ev.id]);
                              setEventQuery('');
                              setShowEventPicker(false);
                            }}
                            className="w-full text-left px-1.5 py-1.5 hover:bg-white rounded text-xs flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="truncate text-[#1B1E23]">{ev.title}</span>
                            <span className="text-[11px] font-mono-nums text-[#8A8F99] shrink-0">
                              {formatEventDate(ev.startDate, ev.endDate)}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {linkedEventIds.length === 0 ? (
                  <p className="text-[11px] text-[#8A8F99]">No events linked yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {linkedEventIds.map((eid) => {
                      const ev = eventById.get(eid);
                      if (!ev) return null;
                      return (
                        <span
                          key={eid}
                          className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-md bg-[#FAF9F5] border border-[#D8D4C9] text-xs text-[#1B1E23]"
                        >
                          <button
                            type="button"
                            onClick={() => onInspectEvent?.(eid)}
                            className="hover:text-[#1E3A5F] hover:underline truncate max-w-[200px] cursor-pointer"
                            title="Open event details"
                          >
                            {ev.title}{' '}
                            <span className="text-[#8A8F99] font-mono-nums text-[10px]">
                              {formatEventDate(ev.startDate, ev.endDate)}
                            </span>
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                setLinkedEventIds((prev) =>
                                  prev.filter((id) => id !== eid)
                                )
                              }
                              className="text-[#8A8F99] hover:text-[#8C3B3B] cursor-pointer"
                              aria-label={`Unlink ${ev.title}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Linked People */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#5C616B]">
                    Linked people ({linkedPersonIds.length})
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setShowPersonPicker((v) => !v)}
                      className="text-[11px] font-medium text-[#1E3A5F] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <UserPlus className="w-3 h-3" />
                      <span>Add person</span>
                    </button>
                  )}
                </div>

                {showPersonPicker && canEdit && (
                  <div className="p-2 rounded-md border border-[#D8D4C9] bg-[#FAF9F5] space-y-1.5">
                    <div className="relative">
                      <Search className="w-3 h-3 text-[#8A8F99] absolute left-2 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={personQuery}
                        onChange={(e) => setPersonQuery(e.target.value)}
                        placeholder="Search people by name or year…"
                        className="w-full h-7 pl-6 pr-2 text-xs bg-white border border-[#D8D4C9] rounded focus:outline-none focus:ring-1 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-[#ECEAE3]">
                      {personCandidates.length === 0 ? (
                        <div className="py-2 px-1 text-[11px] text-[#8A8F99]">
                          No matching people.
                        </div>
                      ) : (
                        personCandidates.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setLinkedPersonIds((prev) => [...prev, p.id]);
                              setPersonQuery('');
                              setShowPersonPicker(false);
                            }}
                            className="w-full text-left px-1.5 py-1.5 hover:bg-white rounded text-xs flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1.5 truncate text-[#1B1E23]">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{backgroundColor: p.colorOverride || p.color}}
                              />
                              <span className="truncate">{p.fullName}</span>
                            </span>
                            <span className="text-[11px] font-mono-nums text-[#8A8F99] shrink-0">
                              {hasKnownYear(p.birthYear) ? p.birthYear : ''}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {linkedPersonIds.length === 0 ? (
                  <p className="text-[11px] text-[#8A8F99]">No people linked yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {linkedPersonIds.map((pid) => {
                      const p = personById.get(pid);
                      if (!p) return null;
                      return (
                        <span
                          key={pid}
                          className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-md bg-[#FAF9F5] border border-[#D8D4C9] text-xs text-[#1B1E23]"
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{backgroundColor: p.colorOverride || p.color}}
                          />
                          <span>{p.fullName}</span>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                setLinkedPersonIds((prev) =>
                                  prev.filter((id) => id !== pid)
                                )
                              }
                              className="text-[#8A8F99] hover:text-[#8C3B3B] cursor-pointer"
                              aria-label={`Unlink ${p.fullName}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Story usage summary */}
              {linkedStories.length > 0 && (
                <div className="pt-1 space-y-1">
                  <div className="text-xs font-medium text-[#5C616B] inline-flex items-center gap-1">
                    <BookOpen className="w-3 h-3" />
                    <span>Used in stories ({linkedStories.length})</span>
                  </div>
                  <div className="space-y-1">
                    {linkedStories.map((hit, idx) => (
                      <div
                        key={idx}
                        className="text-[11px] text-[#5C616B] bg-[#FAF9F5] border border-[#ECEAE3] rounded px-2 py-1"
                      >
                        <span className="font-medium text-[#1B1E23]">
                          {hit.storyTitle}
                        </span>{' '}
                        · {hit.stopTitle}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="px-5 py-3 border-t border-[#E4E1D9] bg-[#FAF9F5] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-[#8A8F99]">
            {isLocal
              ? 'Stored locally in this browser archive.'
              : grampsSession
              ? 'Changes sync to Gramps Web (with offline queue fallback).'
              : 'Saved locally — reconnect Gramps to sync.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#F2F0EA] text-xs font-medium text-[#1B1E23] cursor-pointer"
            >
              {canEdit ? 'Cancel' : 'Close'}
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={handleSubmit}
                className="h-8 px-4 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-medium cursor-pointer"
              >
                {grampsSession && !isLocal ? 'Save to Gramps Web' : 'Save changes'}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
