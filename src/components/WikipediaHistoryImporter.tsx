import {useMemo, useState} from 'react';
import {Check, ExternalLink, Loader2, Plus, Search, X} from 'lucide-react';
import type {HistoricalMilestone, HistoryPackKey} from '../types/genealogy';
import {
  fetchWikipediaHistoryEvents,
  WIKIPEDIA_HISTORY_PRESETS,
  WikipediaNotFoundError,
  type WikipediaCandidateEvent,
} from '../services/wikipediaHistory';

interface WikipediaHistoryImporterProps {
  existingMilestones: HistoricalMilestone[];
  onImport: (items: HistoricalMilestone[]) => void;
  onClose: () => void;
}

function normalizeMatchKey(year: number, text: string): string {
  return `${year}|${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 28)}`;
}

function inferPackFromTitle(title: string): HistoryPackKey {
  const lower = title.toLowerCase();
  if (lower.includes('cork')) return 'cork';
  if (lower.includes('irish') || lower.includes('ireland')) return 'ireland';
  if (lower.includes('world') || lower.includes('global') || lower.includes('europe')) {
    return 'general';
  }
  return 'custom';
}

export function WikipediaHistoryImporter({
  existingMilestones,
  onImport,
  onClose,
}: WikipediaHistoryImporterProps) {
  const [queryInput, setQueryInput] = useState('History of Cork');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [pageTitle, setPageTitle] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<WikipediaCandidateEvent[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [fromYear, setFromYear] = useState('1800');
  const [toYear, setToYear] = useState('1975');
  const [filterText, setFilterText] = useState('');
  const [targetPack, setTargetPack] = useState<HistoryPackKey>('cork');

  const existingKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const m of existingMilestones) {
      keys.add(normalizeMatchKey(m.year, m.label));
      keys.add(normalizeMatchKey(m.year, m.shortLabel));
    }
    return keys;
  }, [existingMilestones]);

  const isDuplicate = (c: WikipediaCandidateEvent) =>
    existingKeys.has(normalizeMatchKey(c.year, c.label)) ||
    existingKeys.has(normalizeMatchKey(c.year, c.shortLabel));

  const visibleCandidates = useMemo(() => {
    const minY = fromYear.trim() === '' ? -Infinity : parseInt(fromYear, 10);
    const maxY = toYear.trim() === '' ? Infinity : parseInt(toYear, 10);
    const q = filterText.trim().toLowerCase();
    return candidates.filter((c) => {
      if (Number.isFinite(minY) && c.year < minY) return false;
      if (Number.isFinite(maxY) && c.year > maxY) return false;
      if (q && !`${c.year} ${c.label} ${c.shortLabel} ${c.description}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [candidates, fromYear, toYear, filterText]);

  const runFetch = async (overrideTitle?: string) => {
    const target = (overrideTitle ?? queryInput).trim();
    if (!target) return;
    if (overrideTitle) setQueryInput(overrideTitle);
    setLoading(true);
    setError(null);
    setSuggestions([]);
    setCandidates([]);
    setSelectedIds(new Set());
    try {
      const result = await fetchWikipediaHistoryEvents(target);
      setPageTitle(result.pageTitle);
      setPageUrl(result.pageUrl);
      setTargetPack(inferPackFromTitle(result.pageTitle));
      setCandidates(result.events);
      if (result.events.length === 0) {
        setError(
          `Found “${result.pageTitle}”, but couldn’t extract any dated timeline entries. Try “History of Cork” or “Timeline of Irish history”.`
        );
      } else {
        const minY = fromYear.trim() === '' ? -Infinity : parseInt(fromYear, 10);
        const maxY = toYear.trim() === '' ? Infinity : parseInt(toYear, 10);
        const anyInRange = result.events.some(
          (ev) =>
            (!Number.isFinite(minY) || ev.year >= minY) &&
            (!Number.isFinite(maxY) || ev.year <= maxY)
        );
        if (!anyInRange) {
          setFromYear('');
          setToYear('');
        }
      }
    } catch (err) {
      if (err instanceof WikipediaNotFoundError) {
        setSuggestions(err.suggestions);
      }
      setError(err instanceof Error ? err.message : 'Could not fetch Wikipedia page.');
    } finally {
      setLoading(false);
    }
  };

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const c of visibleCandidates) {
        if (!isDuplicate(c)) next.add(c.tempId);
      }
      return next;
    });
  };

  const updateCandidate = (id: string, patch: Partial<WikipediaCandidateEvent>) => {
    setCandidates((prev) =>
      prev.map((c) => (c.tempId === id ? {...c, ...patch} : c))
    );
  };

  const handleImportSelected = () => {
    const chosen = candidates.filter((c) => selectedIds.has(c.tempId) && !isDuplicate(c));
    if (chosen.length === 0) return;
    const now = Date.now();
    const mapped: HistoricalMilestone[] = chosen.map((c, idx) => ({
      id: `wp-hm-${c.year}-${now}-${idx}`,
      year: c.year,
      label: c.label.trim() || c.shortLabel.trim(),
      shortLabel: (c.shortLabel.trim() || c.label.trim()).slice(0, 26),
      category: c.category,
      pack: targetPack,
      isCustom: true,
      description: c.description,
    }));
    onImport(mapped);
    setSelectedIds(new Set());
    onClose();
  };

  const selectedCount = candidates.filter(
    (c) => selectedIds.has(c.tempId) && !isDuplicate(c)
  ).length;

  return (
    <div className="bg-white border border-[#1E3A5F]/35 rounded-lg p-4 space-y-3.5 text-xs shadow-xs">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[#1B1E23]">
            Import historical events from Wikipedia
          </h3>
          <p className="text-[11px] text-[#5C616B] mt-0.5">
            Pulls dated events directly from Wikipedia and lets you edit and cherry-pick which ones to save to your{' '}
            <span className="font-mono-nums text-[#1B1E23]">ChronoAtlas History</span> note in Gramps Web.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#F7F6F2] cursor-pointer"
          aria-label="Close Wikipedia importer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Presets */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[11px] text-[#5C616B] mr-1">Suggested:</span>
        {WIKIPEDIA_HISTORY_PRESETS.map((preset) => (
          <button
            key={preset.title}
            type="button"
            onClick={() => void runFetch(preset.title)}
            className="px-2.5 py-1 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EEF2F6] hover:border-[#C6D2E0] text-[11px] font-medium text-[#1E3A5F] cursor-pointer"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Search / URL input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runFetch();
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={queryInput}
          onChange={(e) => setQueryInput(e.target.value)}
          placeholder="Wikipedia page title or URL (e.g. History of Cork)"
          className="flex-1 h-8 px-3 bg-[#FAF9F5] border border-[#D8D4C9] rounded-md text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
        />
        <button
          type="submit"
          disabled={loading}
          className="h-8 px-3.5 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-60 text-white font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Fetching…</span>
            </>
          ) : (
            <>
              <Search className="w-3.5 h-3.5" />
              <span>Fetch events</span>
            </>
          )}
        </button>
      </form>

      {error && (
        <div className="px-3 py-2 rounded-md border border-[#F2D1D1] bg-[#FDF2F2] text-[#8C3B3B] text-[11px] space-y-2">
          <div>{error}</div>
          {suggestions.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[#6E2C2C] font-medium">Did you mean:</span>
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => void runFetch(suggestion)}
                  className="px-2 py-0.5 rounded border border-[#E5B8B8] bg-white hover:bg-[#FAF0F0] text-[#1E3A5F] font-medium cursor-pointer"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {candidates.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-[#ECEAE3]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium text-[#1B1E23]">{pageTitle}</span>
              <span className="text-[#5C616B]">
                · showing <span className="font-mono-nums">{visibleCandidates.length}</span> of{' '}
                <span className="font-mono-nums">{candidates.length}</span> extracted
              </span>
              {pageUrl && (
                <a
                  href={pageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#1E3A5F] hover:underline inline-flex items-center gap-0.5 text-[11px]"
                >
                  <span>Source</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={selectAllVisible}
                className="text-[11px] font-medium text-[#1E3A5F] hover:underline cursor-pointer"
              >
                Select all shown
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-[11px] text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Filter controls */}
          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end">
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-[#5C616B] mb-0.5">From year</label>
              <input
                type="number"
                value={fromYear}
                onChange={(e) => setFromYear(e.target.value)}
                placeholder="1800"
                className="w-full h-7 px-2 font-mono-nums border border-[#D8D4C9] rounded bg-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-[#5C616B] mb-0.5">To year</label>
              <input
                type="number"
                value={toYear}
                onChange={(e) => setToYear(e.target.value)}
                placeholder="1975"
                className="w-full h-7 px-2 font-mono-nums border border-[#D8D4C9] rounded bg-white"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="button"
                onClick={() => {
                  setFromYear('');
                  setToYear('');
                }}
                className="w-full h-7 px-2 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EFECE4] text-[11px] text-[#1B1E23] cursor-pointer"
              >
                All years
              </button>
            </div>
            <div className="col-span-2 sm:col-span-6">
              <label className="block text-[10px] text-[#5C616B] mb-0.5">Filter keywords</label>
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="e.g. railway, bridge, harbour, cathedral…"
                className="w-full h-7 px-2.5 border border-[#D8D4C9] rounded bg-white"
              />
            </div>
          </div>

          {/* Scrollable candidate list */}
          <div className="max-h-72 overflow-y-auto border border-[#E4E1D9] rounded-md divide-y divide-[#EFECE5]">
            {visibleCandidates.length === 0 ? (
              <div className="p-5 text-center text-[#5C616B]">
                No extracted events match that year range / filter.
              </div>
            ) : (
              visibleCandidates.map((c) => {
                const dup = isDuplicate(c);
                const checked = !dup && selectedIds.has(c.tempId);
                return (
                  <div
                    key={c.tempId}
                    className={`p-2.5 flex items-start gap-2.5 ${
                      dup
                        ? 'bg-[#FAF9F5] opacity-65'
                        : checked
                        ? 'bg-[#F0F4F8]'
                        : 'bg-white hover:bg-[#FAF9F5]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={dup}
                      onChange={() => toggleId(c.tempId)}
                      className="mt-1 accent-[#1E3A5F] cursor-pointer shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <input
                          type="number"
                          value={c.year}
                          disabled={dup}
                          onChange={(e) =>
                            updateCandidate(c.tempId, {
                              year: parseInt(e.target.value, 10) || c.year,
                            })
                          }
                          className="w-16 h-6 px-1.5 font-mono-nums text-[11px] bg-white border border-[#D8D4C9] rounded"
                        />
                        <input
                          type="text"
                          value={c.shortLabel}
                          disabled={dup}
                          onChange={(e) =>
                            updateCandidate(c.tempId, {shortLabel: e.target.value})
                          }
                          title="Short label shown on the timeline"
                          className="w-40 h-6 px-2 text-[11px] font-medium bg-white border border-[#D8D4C9] rounded"
                        />
                        <select
                          value={c.category}
                          disabled={dup}
                          onChange={(e) =>
                            updateCandidate(c.tempId, {
                              category: e.target.value as HistoricalMilestone['category'],
                            })
                          }
                          className="h-6 px-1.5 text-[10.5px] bg-white border border-[#D8D4C9] rounded"
                        >
                          <option value="civic">Civic</option>
                          <option value="culture">Culture</option>
                          <option value="transport">Transport</option>
                          <option value="conflict">Conflict</option>
                          <option value="science">Science</option>
                        </select>
                        {dup && (
                          <span className="px-1.5 py-0.5 rounded bg-[#EAE6DC] text-[#5C616B] text-[10px] inline-flex items-center gap-0.5">
                            <Check className="w-2.5 h-2.5" />
                            Already added
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#5C616B] leading-snug line-clamp-2">
                        {c.description}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#5C616B]">
              <span>Save to source:</span>
              <select
                value={targetPack}
                onChange={(e) => setTargetPack(e.target.value as HistoryPackKey)}
                className="h-7 px-2 rounded border border-[#D8D4C9] bg-white text-[#1B1E23] font-medium focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              >
                <option value="cork">Cork</option>
                <option value="ireland">Ireland</option>
                <option value="general">Global</option>
                <option value="custom">Custom</option>
              </select>
            </label>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={handleImportSelected}
              className="h-8 px-3.5 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-40 text-white font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Import selected ({selectedCount})</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
