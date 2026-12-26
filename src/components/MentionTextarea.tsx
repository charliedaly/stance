import {useMemo, useRef, useState} from 'react';
import {
  Bold,
  BookOpen,
  Calendar,
  Eye,
  FileText,
  Heading2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  Map as MapIcon,
  MapPin,
  Pencil,
  Quote,
  Search,
  User,
} from 'lucide-react';
import {
  DossierEntityKind,
  GrampsNote,
  HistoricMapLayer,
  LifeEvent,
  MediaAttachment,
  Person,
  Place,
  Story,
} from '../types/genealogy';
import {
  dossierKey,
  formatEntityMention,
  isUserArchiveNote,
} from '../utils/dossierMentions';
import {formatLifeYears} from '../utils/eventIcons';
import {MentionText} from './MentionText';

interface CandidateItem {
  kind: DossierEntityKind;
  id: string;
  grampsId?: string;
  label: string;
  meta: string;
  hasDossier: boolean;
}

interface MentionTextareaProps {
  value: string;
  onChange: (next: string) => void;
  people: Person[];
  places: Place[];
  events: LifeEvent[];
  mediaList?: MediaAttachment[];
  stories?: Story[];
  historicMaps?: HistoricMapLayer[];
  notesCatalog?: GrampsNote[];
  dossierKeys: Set<string>;
  rows?: number;
  placeholder?: string;
  className?: string;
}

export function MentionTextarea({
  value,
  onChange,
  people,
  places,
  events,
  mediaList = [],
  stories = [],
  historicMaps = [],
  notesCatalog = [],
  dossierKeys,
  rows = 5,
  placeholder,
  className,
}: MentionTextareaProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [triggerRange, setTriggerRange] = useState<{start: number; end: number} | null>(
    null
  );
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [manualPickerOpen, setManualPickerOpen] = useState(false);
  const [wrappedLabel, setWrappedLabel] = useState('');
  const [useWrappedLabel, setUseWrappedLabel] = useState(true);
  const [showPreview, setShowPreview] = useState(false);

  const wrapSelection = (before: string, after: string, placeholderText: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const selected = value.slice(lo, hi) || placeholderText;
    const next = `${value.slice(0, lo)}${before}${selected}${after}${value.slice(hi)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(lo + before.length, lo + before.length + selected.length);
    });
  };

  const prefixLines = (prefix: string, placeholderText: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const lineStart = value.lastIndexOf('\n', Math.max(0, lo - 1)) + 1;
    const selectedBlock = value.slice(lineStart, hi);
    const replaced = selectedBlock
      ? selectedBlock
          .split('\n')
          .map((l) => (l.startsWith(prefix) ? l : `${prefix}${l}`))
          .join('\n')
      : `${prefix}${placeholderText}`;
    const next = `${value.slice(0, lineStart)}${replaced}${value.slice(hi)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(lineStart + replaced.length, lineStart + replaced.length);
    });
  };

  const allCandidates = useMemo<CandidateItem[]>(() => {
    const items: CandidateItem[] = [];
    for (const p of people) {
      const yrs = formatLifeYears(p.birthYear, p.deathYear, {unknownDeath: '…'});
      items.push({
        kind: 'person',
        id: p.id,
        grampsId: p.grampsId,
        label: p.fullName,
        meta: [p.grampsId, yrs || 'Person'].filter(Boolean).join(' · '),
        hasDossier: dossierKeys.has(dossierKey('person', p.id)),
      });
    }
    for (const pl of places) {
      items.push({
        kind: 'place',
        id: pl.id,
        label: pl.name,
        meta: pl.region || 'Place',
        hasDossier: dossierKeys.has(dossierKey('place', pl.id)),
      });
    }
    for (const ev of events) {
      const yr = (ev.startDate || '').slice(0, 4);
      items.push({
        kind: 'event',
        id: ev.id,
        grampsId: ev.grampsId,
        label: ev.title,
        meta: [ev.grampsId, yr ? `${yr} · Event` : 'Event'].filter(Boolean).join(' · '),
        hasDossier: dossierKeys.has(dossierKey('event', ev.id)),
      });
    }
    for (const m of mediaList) {
      items.push({
        kind: 'media',
        id: m.id,
        grampsId: m.grampsId,
        label: m.title,
        meta: [m.grampsId, m.date ? `${m.date} · Media` : 'Media']
          .filter(Boolean)
          .join(' · '),
        hasDossier: dossierKeys.has(dossierKey('media', m.id)),
      });
    }
    for (const st of stories) {
      items.push({
        kind: 'story',
        id: st.id,
        label: st.title,
        meta: `${st.stops.length} ${st.stops.length === 1 ? 'stop' : 'stops'} · Story`,
        hasDossier: dossierKeys.has(dossierKey('story', st.id)),
      });
    }
    for (const hm of historicMaps) {
      items.push({
        kind: 'map',
        id: hm.id,
        label: hm.title,
        meta: hm.year ? `${hm.year} · Map` : 'Map',
        hasDossier: dossierKeys.has(dossierKey('map', hm.id)),
      });
    }
    for (const n of notesCatalog) {
      if (!isUserArchiveNote(n)) continue;
      const firstLine = (n.text || '').replace(/\s+/g, ' ').trim();
      const shortSnippet =
        firstLine.length > 56 ? `${firstLine.slice(0, 56)}…` : firstLine || n.grampsId || 'Note';
      items.push({
        kind: 'note',
        id: n.id,
        grampsId: n.grampsId,
        label: n.grampsId ? `${n.grampsId} — ${shortSnippet}` : shortSnippet,
        meta: [n.type || 'Note', n.grampsId, firstLine].filter(Boolean).join(' · ').slice(0, 120),
        hasDossier: dossierKeys.has(dossierKey('note', n.id)),
      });
    }
    return items.sort((a, b) => {
      if (a.hasDossier !== b.hasDossier) return a.hasDossier ? -1 : 1;
      return a.label.localeCompare(b.label, undefined, {sensitivity: 'base'});
    });
  }, [people, places, events, mediaList, stories, historicMaps, notesCatalog, dossierKeys]);

  const filteredCandidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allCandidates.slice(0, 15);
    const scored: Array<{item: CandidateItem; score: number}> = [];
    for (const c of allCandidates) {
      const gid = (c.grampsId || '').toLowerCase();
      const cid = c.id.toLowerCase();
      const lbl = c.label.toLowerCase();
      const meta = c.meta.toLowerCase();
      let score = 0;
      if (gid === q || cid === q) score = 100;
      else if (gid.startsWith(q) || cid.startsWith(q)) score = 80;
      else if (lbl === q) score = 90;
      else if (lbl.startsWith(q)) score = 60;
      else if (lbl.includes(q)) score = 40;
      else if (gid.includes(q) || cid.includes(q)) score = 35;
      else if (meta.includes(q) || c.kind.includes(q)) score = 20;
      if (score > 0) scored.push({item: c, score});
    }
    return scored
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (a.item.hasDossier !== b.item.hasDossier) return a.item.hasDossier ? -1 : 1;
        return a.item.label.localeCompare(b.item.label, undefined, {sensitivity: 'base'});
      })
      .slice(0, 15)
      .map((s) => s.item);
  }, [allCandidates, query]);

  const isPickerOpen = triggerRange !== null || manualPickerOpen;

  const detectTrigger = (text: string, cursor: number) => {
    const before = text.slice(0, cursor);
    const openIdx = before.lastIndexOf('[[');
    if (openIdx === -1) {
      if (!manualPickerOpen) setTriggerRange(null);
      return;
    }
    const between = before.slice(openIdx + 2);
    if (between.includes(']]') || between.includes('\n')) {
      if (!manualPickerOpen) setTriggerRange(null);
      return;
    }
    setTriggerRange({start: openIdx, end: cursor});
    setQuery(between);
    setActiveIdx(0);
    setManualPickerOpen(false);
    setWrappedLabel('');
  };

  const closePicker = () => {
    setTriggerRange(null);
    setManualPickerOpen(false);
    setQuery('');
    setWrappedLabel('');
    setUseWrappedLabel(true);
    setActiveIdx(0);
  };

  const insertCandidate = (item: CandidateItem) => {
    const displayLabel =
      manualPickerOpen && useWrappedLabel && wrappedLabel ? wrappedLabel : item.label;
    const token = formatEntityMention(item.kind, item.id, displayLabel);
    const el = textareaRef.current;
    let start = triggerRange?.start ?? el?.selectionStart ?? value.length;
    let end = triggerRange?.end ?? el?.selectionEnd ?? value.length;
    if (start > end) [start, end] = [end, start];
    const nextValue = `${value.slice(0, start)}${token}${value.slice(end)}`;
    onChange(nextValue);
    closePicker();
    const nextCursor = start + token.length;
    window.requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handleOpenManualPicker = () => {
    if (manualPickerOpen) {
      closePicker();
      return;
    }
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const selected = value.slice(lo, hi).trim();
    setTriggerRange({start: lo, end: hi});
    setWrappedLabel(selected);
    setUseWrappedLabel(Boolean(selected));
    setQuery(selected);
    setActiveIdx(0);
    setManualPickerOpen(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isPickerOpen || filteredCandidates.length === 0) {
      if (isPickerOpen && e.key === 'Escape') {
        closePicker();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % filteredCandidates.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + filteredCandidates.length) % filteredCandidates.length);
    } else if (e.key === 'Enter' && triggerRange !== null && !manualPickerOpen) {
      e.preventDefault();
      insertCandidate(filteredCandidates[Math.min(activeIdx, filteredCandidates.length - 1)]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePicker();
    }
  };

  const renderIcon = (kind: DossierEntityKind) => {
    if (kind === 'person') return <User className="w-3.5 h-3.5 text-[#1E3A5F] shrink-0" />;
    if (kind === 'place') return <MapPin className="w-3.5 h-3.5 text-[#8A601E] shrink-0" />;
    if (kind === 'event') return <Calendar className="w-3.5 h-3.5 text-[#2B6247] shrink-0" />;
    if (kind === 'media') return <ImageIcon className="w-3.5 h-3.5 text-[#6B5B95] shrink-0" />;
    if (kind === 'story') return <BookOpen className="w-3.5 h-3.5 text-[#B08D57] shrink-0" />;
    if (kind === 'note') return <FileText className="w-3.5 h-3.5 text-[#5C616B] shrink-0" />;
    return <MapIcon className="w-3.5 h-3.5 text-[#1E3A5F] shrink-0" />;
  };

  return (
    <div className="space-y-1.5 relative">
      {/* Compact Markdown formatting + live preview bar */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#F2F0EA] border border-[#E4E1D9] rounded-md">
          <button
            type="button"
            disabled={showPreview}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => wrapSelection('**', '**', 'bold text')}
            className="h-6 w-6 rounded hover:bg-white text-[#5C616B] hover:text-[#1B1E23] inline-flex items-center justify-center cursor-pointer disabled:opacity-40"
            title="Bold (**text**)"
            aria-label="Bold"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={showPreview}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => wrapSelection('*', '*', 'italic text')}
            className="h-6 w-6 rounded hover:bg-white text-[#5C616B] hover:text-[#1B1E23] inline-flex items-center justify-center cursor-pointer disabled:opacity-40"
            title="Italic (*text*)"
            aria-label="Italic"
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={showPreview}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => prefixLines('## ', 'Section heading')}
            className="h-6 w-6 rounded hover:bg-white text-[#5C616B] hover:text-[#1B1E23] inline-flex items-center justify-center cursor-pointer disabled:opacity-40"
            title="Heading (## title)"
            aria-label="Heading"
          >
            <Heading2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={showPreview}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => prefixLines('> ', 'Quoted passage')}
            className="h-6 w-6 rounded hover:bg-white text-[#5C616B] hover:text-[#1B1E23] inline-flex items-center justify-center cursor-pointer disabled:opacity-40"
            title="Blockquote (> quote)"
            aria-label="Quote"
          >
            <Quote className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={showPreview}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => prefixLines('- ', 'List item')}
            className="h-6 w-6 rounded hover:bg-white text-[#5C616B] hover:text-[#1B1E23] inline-flex items-center justify-center cursor-pointer disabled:opacity-40"
            title="Bullet list (- item)"
            aria-label="Bullet list"
          >
            <List className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowPreview((v) => !v)}
          className={`h-6 px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
            showPreview
              ? 'bg-[#EEF2F6] border-[#1E3A5F] text-[#1E3A5F]'
              : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
          }`}
        >
          {showPreview ? (
            <>
              <Pencil className="w-3 h-3" />
              <span>Write</span>
            </>
          ) : (
            <>
              <Eye className="w-3 h-3" />
              <span>Preview</span>
            </>
          )}
        </button>
      </div>

      {showPreview ? (
        <div className="min-h-[120px] px-3 py-2.5 rounded-md border border-[#E4E1D9] bg-[#FAF9F5]">
          {value.trim() ? (
            <MentionText
              text={value}
              people={people}
              places={places}
              events={events}
              mediaList={mediaList}
              stories={stories}
              historicMaps={historicMaps}
              notesCatalog={notesCatalog}
              dossierKeys={dossierKeys}
              className="text-[14px] text-[#2A2D34] leading-[1.65]"
            />
          ) : (
            <span className="text-xs text-[#8A8F99]">Nothing to preview yet.</span>
          )}
        </div>
      ) : (
        <textarea
          ref={textareaRef}
          rows={rows}
          value={value}
          onChange={(e) => {
            const val = e.target.value;
            onChange(val);
            detectTrigger(val, e.target.selectionStart ?? val.length);
          }}
          onClick={(e) => detectTrigger(value, e.currentTarget.selectionStart ?? value.length)}
          onKeyUp={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              detectTrigger(value, e.currentTarget.selectionStart ?? value.length);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={
            className ||
            'w-full px-3 py-2 border border-[#D8D4C9] rounded-md text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]'
          }
        />
      )}

      {!showPreview && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#5C616B]">
          <span>
            Supports <code className="px-1 py-0.5 rounded bg-[#F2F0EA] text-[#1B1E23]">**bold**</code>,{' '}
            <code className="px-1 py-0.5 rounded bg-[#F2F0EA] text-[#1B1E23]">*italic*</code>,{' '}
            <code className="px-1 py-0.5 rounded bg-[#F2F0EA] text-[#1B1E23]">[[</code> links.
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleOpenManualPicker}
            className="h-6 px-2 rounded border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[#1E3A5F] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Link2 className="w-3 h-3" />
            <span>Link item</span>
          </button>
        </div>
      )}

      {isPickerOpen && (
        <div className="rounded-lg border border-[#D8D4C9] bg-white shadow-lg overflow-hidden z-20">
          {manualPickerOpen && (
            <div className="border-b border-[#EFECE5] bg-[#FAF9F5]">
              <div className="p-2 flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5 text-[#8A8F99] shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      closePicker();
                    } else if (e.key === 'ArrowDown' && filteredCandidates.length > 0) {
                      e.preventDefault();
                      setActiveIdx((i) => (i + 1) % filteredCandidates.length);
                    } else if (e.key === 'ArrowUp' && filteredCandidates.length > 0) {
                      e.preventDefault();
                      setActiveIdx(
                        (i) => (i - 1 + filteredCandidates.length) % filteredCandidates.length
                      );
                    } else if (e.key === 'Enter' && filteredCandidates.length > 0) {
                      e.preventDefault();
                      insertCandidate(
                        filteredCandidates[Math.min(activeIdx, filteredCandidates.length - 1)]
                      );
                    }
                  }}
                  placeholder="Search by name or ID (e.g. E0042, I0012)…"
                  className="flex-1 bg-transparent text-xs text-[#1B1E23] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={closePicker}
                  className="text-[11px] text-[#5C616B] hover:text-[#1B1E23] px-1 cursor-pointer"
                >
                  Close
                </button>
              </div>
              {wrappedLabel && (
                <div className="px-2.5 pb-2 flex items-center justify-between gap-2 text-[10.5px] text-[#5C616B]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={useWrappedLabel}
                      onChange={(e) => setUseWrappedLabel(e.target.checked)}
                      className="accent-[#1E3A5F]"
                    />
                    <span className="truncate">
                      Keep <strong className="text-[#1B1E23]">“{wrappedLabel}”</strong> as link text
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setActiveIdx(0);
                    }}
                    className="text-[#1E3A5F] hover:underline shrink-0 cursor-pointer"
                  >
                    Clear search
                  </button>
                </div>
              )}
            </div>
          )}

          {filteredCandidates.length === 0 ? (
            <div className="px-3 py-2.5 text-xs text-[#5C616B]">
              No matching record found for “{query.trim()}”. Try a name, Gramps ID (e.g. E0042), or click Clear search.
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto py-1">
              {filteredCandidates.map((item, idx) => (
                <button
                  key={`${item.kind}:${item.id}`}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertCandidate(item)}
                  className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-xs cursor-pointer ${
                    idx === activeIdx ? 'bg-[#EEF2F6] text-[#1B1E23]' : 'hover:bg-[#FAF9F5]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    {renderIcon(item.kind)}
                    <span className="truncate font-medium">{item.label}</span>
                    {item.hasDossier && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0"
                        title="Has a written dossier"
                      />
                    )}
                  </span>
                  <span className="text-[10px] font-mono-nums text-[#8A8F99] shrink-0">
                    {item.meta}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
