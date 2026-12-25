import {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CalendarPlus,
  Check,
  ChevronDown,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  DossierTarget,
  HistoricalMilestone,
  HistoryPackPrefs,
  LifeEvent,
  Person,
  Place,
  UserRole,
} from '../types/genealogy';
import {
  EVENT_TYPE_META,
  PERSON_PALETTE,
  formatEventDate,
  formatLifeYears,
  hasKnownYear,
  parseDateToDecimalYear,
} from '../utils/eventIcons';

interface LinearTimelineProps {
  people: Person[];
  activePersonIds: string[];
  events: LifeEvent[];
  places: Place[];
  milestones: HistoricalMilestone[];
  historyPacks?: HistoryPackPrefs;
  onChangeHistoryPacks?: (next: HistoryPackPrefs) => void;
  historySourceCounts?: Record<keyof HistoryPackPrefs, number>;
  showHistorical?: boolean;
  onChangeShowHistorical?: (next: boolean) => void;
  selectedEventId: string | null;
  role: UserRole;
  expanded?: boolean;
  allowRowControls?: boolean;
  onSelectEvent: (eventId: string) => void;
  onInspectEvent: (eventId: string) => void;
  onTogglePerson: (personId: string) => void;
  onAddPeople?: (personIds: string[]) => void;
  onReorderPeople?: (nextIds: string[]) => void;
  onInspectPerson?: (personId: string) => void;
  onUpdatePersonColor?: (personId: string, colorOverride?: string) => void;
  onFitPersonEvents?: (personId: string) => void;
  onAddNewEvent?: () => void;
  onAddEventAt?: (personId: string, year: number) => void;
  dossierKeys?: Set<string>;
  onOpenDossier?: (target: DossierTarget) => void;
}

const BRANCH_COLORS: Record<string, string> = {
  Alder: '#1E3A5F',
  Finch: '#8C3B3B',
  Harrow: '#2B6247',
  Associate: '#8A601E',
  Crane: '#8A601E',
};

const FALLBACK_BRANCH_PALETTE = [
  '#1E3A5F',
  '#8C3B3B',
  '#2B6247',
  '#8A601E',
  '#554073',
  '#2A6B78',
  '#6B4A35',
];

export function getBranchName(person: Person): string {
  return person.branch?.trim() || person.surname?.trim() || 'Other';
}

export function getBranchColor(person: Person, branchIndexMap: Map<string, number>): string {
  const branch = getBranchName(person);
  if (BRANCH_COLORS[branch]) return BRANCH_COLORS[branch];
  const idx = branchIndexMap.get(branch) ?? 0;
  return FALLBACK_BRANCH_PALETTE[idx % FALLBACK_BRANCH_PALETTE.length];
}

interface FloatingAnchor {
  personId: string;
  top: number;
  left: number;
}

const STORAGE_TIMELINE_PREFS_KEY = 'chronoatlas_timeline_prefs_v1';

interface TimelinePrefs {
  zoom: number;
  showHistorical: boolean;
  colorByBranch: boolean;
  showRowControls: boolean;
}

function loadTimelinePrefs(): TimelinePrefs {
  try {
    const raw = localStorage.getItem(STORAGE_TIMELINE_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<TimelinePrefs>;
      return {
        zoom:
          typeof p.zoom === 'number' && Number.isFinite(p.zoom)
            ? Math.max(0.5, Math.min(8, p.zoom))
            : 1,
        showHistorical:
          typeof p.showHistorical === 'boolean' ? p.showHistorical : true,
        colorByBranch:
          typeof p.colorByBranch === 'boolean' ? p.colorByBranch : true,
        showRowControls:
          typeof p.showRowControls === 'boolean' ? p.showRowControls : false,
      };
    }
  } catch {
    // ignore invalid cache
  }
  return {
    zoom: 1,
    showHistorical: true,
    colorByBranch: true,
    showRowControls: false,
  };
}

export function LinearTimeline({
  people,
  activePersonIds,
  events,
  places,
  milestones,
  historyPacks,
  onChangeHistoryPacks,
  historySourceCounts,
  showHistorical: controlledShowHistorical,
  onChangeShowHistorical,
  selectedEventId,
  role,
  expanded = false,
  allowRowControls = true,
  onSelectEvent,
  onInspectEvent,
  onTogglePerson,
  onAddPeople,
  onReorderPeople,
  onInspectPerson,
  onUpdatePersonColor,
  onFitPersonEvents,
  onAddNewEvent,
  onAddEventAt,
  dossierKeys,
  onOpenDossier,
}: LinearTimelineProps) {
  const initialPrefs = useMemo(loadTimelinePrefs, []);
  const [zoom, setZoom] = useState(initialPrefs.zoom);
  const [localShowHistorical, setLocalShowHistorical] = useState(initialPrefs.showHistorical);
  const showHistorical =
    controlledShowHistorical !== undefined ? controlledShowHistorical : localShowHistorical;
  const setShowHistorical = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(showHistorical) : next;
    setLocalShowHistorical(resolved);
    onChangeShowHistorical?.(resolved);
  };
  const [colorByBranch, setColorByBranch] = useState(initialPrefs.colorByBranch);
  const [showRowControls, setShowRowControls] = useState(initialPrefs.showRowControls);
  const [showPicker, setShowPicker] = useState(false);
  const [showHistoryMenu, setShowHistoryMenu] = useState(false);
  const [peopleSearch, setPeopleSearch] = useState('');
  const [colorMenu, setColorMenu] = useState<FloatingAnchor | null>(null);
  const [familyMenu, setFamilyMenu] = useState<FloatingAnchor | null>(null);

  useEffect(() => {
    try {
      const prefs: TimelinePrefs = {
        zoom,
        showHistorical,
        colorByBranch,
        showRowControls,
      };
      localStorage.setItem(STORAGE_TIMELINE_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage quota errors
    }
  }, [zoom, showHistorical, colorByBranch, showRowControls]);

  const [hovered, setHovered] = useState<{
    title: string;
    subtitle: string;
    color: string;
    x: number;
    y: number;
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);
  const pickerInputRef = useRef<HTMLInputElement | null>(null);
  const floatingMenuRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRef = useRef<{startPct: number; endPct: number} | null>(null);

  const placeMap = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const personById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  // Deterministic index map for any custom surname branches from Gramps imports
  const branchIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    let idx = 0;
    for (const p of people) {
      const b = getBranchName(p);
      if (!map.has(b)) {
        map.set(b, idx++);
      }
    }
    return map;
  }, [people]);

  // Preserve exact manual lane order from activePersonIds
  const activePeople = useMemo(() => {
    return activePersonIds
      .map((id) => personById.get(id))
      .filter((p): p is Person => Boolean(p));
  }, [activePersonIds, personById]);

  const filteredPeoplePicker = useMemo(() => {
    const q = peopleSearch.trim().toLowerCase();
    const sorted = [...people].sort((a, b) => {
      const aActive = activePersonIds.includes(a.id) ? 0 : 1;
      const bActive = activePersonIds.includes(b.id) ? 0 : 1;
      if (aActive !== bActive && !q) return aActive - bActive;
      return a.fullName.localeCompare(b.fullName, undefined, {sensitivity: 'base'});
    });
    if (!q) return sorted;
    return sorted.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        getBranchName(p).toLowerCase().includes(q) ||
        (p.occupation || '').toLowerCase().includes(q) ||
        (p.grampsId || '').toLowerCase().includes(q) ||
        (hasKnownYear(p.birthYear) && String(p.birthYear).includes(q))
    );
  }, [people, peopleSearch, activePersonIds]);

  // Close popovers on outside click or Escape
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showPicker && pickerRef.current && !pickerRef.current.contains(target)) {
        setShowPicker(false);
      }
      if (
        showHistoryMenu &&
        historyMenuRef.current &&
        !historyMenuRef.current.contains(target)
      ) {
        setShowHistoryMenu(false);
      }
      if (
        (colorMenu || familyMenu) &&
        floatingMenuRef.current &&
        !floatingMenuRef.current.contains(target)
      ) {
        setColorMenu(null);
        setFamilyMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowPicker(false);
        setShowHistoryMenu(false);
        setColorMenu(null);
        setFamilyMenu(null);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showPicker, showHistoryMenu, colorMenu, familyMenu]);

  // Auto-focus search box whenever People popover opens
  useEffect(() => {
    if (showPicker) {
      const id = window.setTimeout(() => pickerInputRef.current?.focus(), 20);
      return () => window.clearTimeout(id);
    }
  }, [showPicker]);

  // Shared horizontal calendar window spanning every displayed person
  const {minYear, maxYear} = useMemo(() => {
    if (activePeople.length === 0) return {minYear: 1840, maxYear: 1960};
    let min = Infinity;
    let max = -Infinity;
    for (const p of activePeople) {
      if (hasKnownYear(p.birthYear)) {
        if (p.birthYear < min) min = p.birthYear;
        const end = p.deathYear ?? Math.max(p.birthYear + 65, 1960);
        if (end > max) max = end;
      } else if (hasKnownYear(p.deathYear)) {
        if (p.deathYear - 65 < min) min = p.deathYear - 65;
        if (p.deathYear > max) max = p.deathYear;
      }
    }
    for (const ev of events) {
      if (!ev.personIds.some((id) => activePersonIds.includes(id))) continue;
      const sy = parseDateToDecimalYear(ev.startDate);
      const ey = parseDateToDecimalYear(ev.endDate);
      if (sy !== null && sy < min) min = Math.floor(sy);
      if (ey !== null && ey > max) max = Math.ceil(ey);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return {minYear: 1840, maxYear: 1960};
    }
    const paddedMin = Math.floor((min - 3) / 10) * 10;
    const paddedMax = Math.ceil((max + 4) / 10) * 10;
    return {
      minYear: paddedMin,
      maxYear: Math.max(paddedMin + 20, paddedMax),
    };
  }, [activePeople, events, activePersonIds]);

  const spanYears = Math.max(20, maxYear - minYear);
  const labelColWidth = allowRowControls && showRowControls ? 268 : 196;
  const trackMinWidth = Math.round(680 * zoom);

  // Smoothly scroll horizontally after Fit-person-events zoom update
  useEffect(() => {
    const req = pendingScrollRef.current;
    const el = scrollContainerRef.current;
    if (!req || !el) return;
    pendingScrollRef.current = null;
    const id = window.requestAnimationFrame(() => {
      const visibleTrackWidth = Math.max(240, el.clientWidth - labelColWidth);
      const totalTrackWidth = Math.max(visibleTrackWidth, trackMinWidth);
      const centerPct = (req.startPct + req.endPct) / 200;
      const targetLeft = Math.max(0, centerPct * totalTrackWidth - visibleTrackWidth / 2);
      el.scrollTo({left: targetLeft, behavior: 'smooth'});
    });
    return () => window.cancelAnimationFrame(id);
  }, [zoom, trackMinWidth, labelColWidth]);

  const pctAtYear = (year: number): number => {
    return ((year - minYear) / spanYears) * 100;
  };

  // Decade grid ticks
  const ticks = useMemo(() => {
    const step = spanYears > 130 ? 20 : spanYears > 70 ? 10 : 5;
    const out: number[] = [];
    const first = Math.ceil(minYear / step) * step;
    for (let y = first; y <= maxYear; y += step) {
      out.push(y);
    }
    return out;
  }, [minYear, maxYear, spanYears]);

  const visibleMilestones = useMemo(() => {
    if (!showHistorical) return [];
    return milestones.filter((m) => m.year >= minYear && m.year <= maxYear);
  }, [milestones, showHistorical, minYear, maxYear]);

  // Distinct branches visible for the legend
  const visibleBranches = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of activePeople) {
      const b = getBranchName(p);
      if (!seen.has(b)) seen.set(b, getBranchColor(p, branchIndexMap));
    }
    return Array.from(seen.entries()).map(([name, color]) => ({name, color}));
  }, [activePeople, branchIndexMap]);

  const resolveColor = (p: Person) =>
    p.colorOverride ||
    (colorByBranch ? getBranchColor(p, branchIndexMap) : p.color);

  const selectedEvent = events.find((e) => e.id === selectedEventId) || null;

  const openFloatingMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    personId: string,
    kind: 'color' | 'family'
  ) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = kind === 'family' ? 308 : 220;
    const menuHeight = kind === 'family' ? 236 : 148;
    const left = Math.max(
      12,
      Math.min(window.innerWidth - menuWidth - 12, rect.left)
    );
    const fitsBelow = rect.bottom + 8 + menuHeight <= window.innerHeight - 12;
    const top = fitsBelow
      ? rect.bottom + 6
      : Math.max(12, rect.top - menuHeight - 6);

    if (kind === 'color') {
      setFamilyMenu(null);
      setColorMenu((prev) =>
        prev?.personId === personId ? null : {personId, top, left}
      );
    } else {
      setColorMenu(null);
      setFamilyMenu((prev) =>
        prev?.personId === personId ? null : {personId, top, left}
      );
    }
  };

  const handleMoveLane = (personId: string, dir: -1 | 1) => {
    if (!onReorderPeople) return;
    const idx = activePersonIds.indexOf(personId);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= activePersonIds.length) return;
    const next = [...activePersonIds];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    onReorderPeople(next);
  };

  const handleResetLaneOrder = () => {
    if (!onReorderPeople) return;
    const sorted = [...activePeople]
      .sort((a, b) => {
        const ba = getBranchName(a);
        const bb = getBranchName(b);
        if (ba !== bb) return ba.localeCompare(bb);
        const ya = hasKnownYear(a.birthYear) ? a.birthYear : 9999;
        const yb = hasKnownYear(b.birthYear) ? b.birthYear : 9999;
        return ya - yb;
      })
      .map((p) => p.id);
    onReorderPeople(sorted);
  };

  const handleFitPerson = (p: Person) => {
    const pEvents = events.filter((ev) => ev.personIds.includes(p.id));
    let start = hasKnownYear(p.birthYear) ? p.birthYear : minYear;
    let end = hasKnownYear(p.deathYear)
      ? p.deathYear
      : hasKnownYear(p.birthYear)
      ? p.birthYear + 65
      : maxYear;

    if (pEvents.length > 0) {
      let minEv = Infinity;
      let maxEv = -Infinity;
      for (const ev of pEvents) {
        const s = parseDateToDecimalYear(ev.startDate);
        const e = parseDateToDecimalYear(ev.endDate) ?? s;
        if (s !== null && s < minEv) minEv = s;
        if (e !== null && e > maxEv) maxEv = e;
      }
      if (minEv !== Infinity && maxEv !== -Infinity) {
        start = Math.min(start, minEv);
        end = Math.max(end, maxEv);
      }
    }

    const paddedStart = Math.max(minYear, start - 2);
    const paddedEnd = Math.min(maxYear, Math.max(paddedStart + 8, end + 2));
    const personSpan = Math.max(8, paddedEnd - paddedStart);

    const el = scrollContainerRef.current;
    const visibleTrackWidth = el ? Math.max(240, el.clientWidth - labelColWidth) : 680;
    const desiredTotalWidth = (spanYears / personSpan) * visibleTrackWidth;
    const nextZoom = Math.max(0.8, Math.min(5, Number((desiredTotalWidth / 680).toFixed(2))));

    pendingScrollRef.current = {
      startPct: pctAtYear(paddedStart),
      endPct: pctAtYear(paddedEnd),
    };
    setZoom(nextZoom);
    onFitPersonEvents?.(p.id);
  };

  const handleAddAllChildren = (parent: Person) => {
    if (parent.childIds.length === 0) return;
    if (onAddPeople) {
      onAddPeople(parent.childIds);
    } else {
      parent.childIds.forEach((cid) => {
        if (!activePersonIds.includes(cid)) onTogglePerson(cid);
      });
    }
  };

  const colorMenuPerson = colorMenu ? personById.get(colorMenu.personId) || null : null;
  const familyMenuPerson = familyMenu ? personById.get(familyMenu.personId) || null : null;

  return (
    <div className="relative w-full h-full bg-[#FAF9F5] flex flex-col overflow-hidden">
      {/* Compact toolbar */}
      <div className="shrink-0 px-4 py-2 border-b border-[#E4E1D9] bg-white/90 flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex items-center gap-3 flex-wrap">
          <span className="font-display text-sm font-semibold text-[#1B1E23] whitespace-nowrap">
            Parallel Timelines
          </span>
          <span className="font-mono-nums text-xs text-[#5C616B] whitespace-nowrap">
            {minYear}–{maxYear}
          </span>
          {visibleBranches.length > 0 && (
            <div className="hidden md:flex items-center gap-3 text-[11px] text-[#5C616B]">
              {visibleBranches.map((br) => (
                <span key={br.name} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-1 rounded-full"
                    style={{backgroundColor: br.color}}
                  />
                  <span>{br.name}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => setColorByBranch((v) => !v)}
            className={`h-7 px-2.5 rounded border text-xs font-medium whitespace-nowrap cursor-pointer ${
              colorByBranch
                ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
            }`}
            title="Toggle between family branch coloring and individual coloring"
          >
            {colorByBranch ? 'By branch' : 'By person'}
          </button>

          {historyPacks && onChangeHistoryPacks ? (
            <div ref={historyMenuRef} className="relative">
              {(() => {
                const sourceKeys: Array<{
                  key: keyof HistoryPackPrefs;
                  label: string;
                  hint: string;
                }> = [
                  {key: 'cork', label: 'Cork', hint: 'Local city & county events'},
                  {key: 'ireland', label: 'Ireland', hint: 'National Irish milestones'},
                  {key: 'general', label: 'Global', hint: 'World historical context'},
                  {key: 'custom', label: 'Custom', hint: 'Saved & Wikipedia imports'},
                ];
                const enabledCount = sourceKeys.filter((s) => historyPacks[s.key]).length;
                const activeCount = showHistorical ? enabledCount : 0;
                const buttonSummary =
                  !showHistorical || enabledCount === 0
                    ? 'History (off)'
                    : enabledCount === sourceKeys.length
                    ? 'History'
                    : `History (${activeCount}/${sourceKeys.length})`;
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowHistoryMenu((v) => !v)}
                      className={`h-7 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                        showHistorical && enabledCount > 0
                          ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                          : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
                      }`}
                      title="Choose which history sources appear on the timeline"
                    >
                      <span>{buttonSummary}</span>
                      <ChevronDown className="w-3 h-3 opacity-75" />
                    </button>

                    {showHistoryMenu && (
                      <div className="absolute right-0 top-8 z-40 w-56 bg-white border border-[#D8D4C9] rounded-lg shadow-xl p-2 space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2 pb-1 px-1 border-b border-[#EFECE5]">
                          <span className="font-semibold text-[#1B1E23]">
                            History sources
                          </span>
                          <div className="flex items-center gap-2 text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                setShowHistorical(true);
                                onChangeHistoryPacks({
                                  cork: true,
                                  ireland: true,
                                  general: true,
                                  custom: true,
                                });
                              }}
                              className="text-[#1E3A5F] hover:underline cursor-pointer"
                            >
                              All
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowHistorical(false);
                                onChangeHistoryPacks({
                                  cork: false,
                                  ireland: false,
                                  general: false,
                                  custom: false,
                                });
                              }}
                              className="text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                            >
                              None
                            </button>
                          </div>
                        </div>

                        <label className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[#FAF9F5] cursor-pointer text-[#1B1E23] font-medium">
                          <input
                            type="checkbox"
                            checked={showHistorical}
                            onChange={(e) => setShowHistorical(e.target.checked)}
                            className="accent-[#1E3A5F] cursor-pointer"
                          />
                          <span>Show on timeline</span>
                        </label>

                        <div className="border-t border-[#EFECE5] pt-1 space-y-0.5">
                          {sourceKeys.map((src) => {
                            const count = historySourceCounts?.[src.key] ?? 0;
                            const checked = historyPacks[src.key];
                            return (
                              <label
                                key={src.key}
                                title={src.hint}
                                className="flex items-center justify-between gap-2 px-1.5 py-1 rounded hover:bg-[#FAF9F5] cursor-pointer"
                              >
                                <span className="inline-flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      const next = {
                                        ...historyPacks,
                                        [src.key]: !checked,
                                      };
                                      onChangeHistoryPacks(next);
                                      if (!checked && !showHistorical) {
                                        setShowHistorical(true);
                                      }
                                    }}
                                    className="accent-[#1E3A5F] cursor-pointer shrink-0"
                                  />
                                  <span className="font-medium text-[#1B1E23] truncate">
                                    {src.label}
                                  </span>
                                </span>
                                <span className="font-mono-nums text-[10.5px] text-[#5C616B] shrink-0">
                                  {count}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowHistorical((v) => !v)}
              className={`h-7 px-2.5 rounded border text-xs font-medium whitespace-nowrap cursor-pointer ${
                showHistorical
                  ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                  : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
              }`}
            >
              History
            </button>
          )}

          {allowRowControls && (
            <button
              type="button"
              onClick={() => {
                setShowRowControls((v) => !v);
                setFamilyMenu(null);
              }}
              className={`h-7 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                showRowControls
                  ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                  : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
              }`}
              title="Show or hide per-person row buttons (family, reorder, fit, add event, remove)"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Row controls</span>
            </button>
          )}

          {/* People picker popover with live search box */}
          <div ref={pickerRef} className="relative">
            <button
              type="button"
              onClick={() => setShowPicker((v) => !v)}
              className="h-7 px-2.5 rounded border border-[#D8D4C9] bg-white hover:bg-[#F7F6F2] text-xs font-medium text-[#1B1E23] flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#1E3A5F]" />
              <span>People ({activePeople.length})</span>
            </button>

            {showPicker && (
              <div className="absolute right-0 top-8 z-40 w-72 bg-white border border-[#D8D4C9] rounded-lg shadow-xl p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#1B1E23]">
                    Add or remove people
                  </span>
                  {onReorderPeople && activePeople.length > 1 && (
                    <button
                      type="button"
                      onClick={handleResetLaneOrder}
                      className="text-[11px] text-[#1E3A5F] hover:underline cursor-pointer"
                      title="Sort shown lanes by branch and birth year"
                    >
                      Sort by branch
                    </button>
                  )}
                </div>

                {/* Live search box */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#8A8F99] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={pickerInputRef}
                    type="text"
                    value={peopleSearch}
                    onChange={(e) => setPeopleSearch(e.target.value)}
                    placeholder="Search name, branch, year, ID…"
                    className="w-full h-8 pl-8 pr-7 bg-[#FAF9F5] border border-[#D8D4C9] rounded-md text-xs text-[#1B1E23] placeholder:text-[#8A8F99] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1E3A5F]"
                  />
                  {peopleSearch && (
                    <button
                      type="button"
                      onClick={() => setPeopleSearch('')}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
                      aria-label="Clear people search"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="max-h-60 overflow-y-auto space-y-0.5 pr-0.5">
                  {filteredPeoplePicker.length === 0 ? (
                    <p className="py-4 text-center text-[11px] text-[#5C616B]">
                      No people match “{peopleSearch}”.
                    </p>
                  ) : (
                    filteredPeoplePicker.map((p) => {
                      const active = activePersonIds.includes(p.id);
                      const c = resolveColor(p);
                      return (
                        <label
                          key={p.id}
                          className={`flex items-center justify-between gap-2 py-1.5 px-1.5 rounded cursor-pointer ${
                            active ? 'bg-[#F0F4F8]' : 'hover:bg-[#FAF9F5]'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={() => onTogglePerson(p.id)}
                              className="accent-[#1E3A5F] cursor-pointer shrink-0"
                            />
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{backgroundColor: c}}
                            />
                            <span className="min-w-0 truncate text-[#1B1E23]">
                              {p.fullName}
                            </span>
                          </span>
                          <span className="text-[10px] font-mono-nums text-[#8A8F99] shrink-0">
                            {hasKnownYear(p.birthYear) ? p.birthYear : ''}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {role === 'editor' && onAddNewEvent && (
            <button
              type="button"
              onClick={onAddNewEvent}
              className="h-7 px-2 rounded border border-[#D8D4C9] bg-white hover:bg-[#F7F6F2] text-xs font-medium text-[#1B1E23] flex items-center cursor-pointer"
              title="Add new event"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}

          <div className="flex items-center border border-[#D8D4C9] rounded bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.8, Number((z - 0.25).toFixed(2))))}
              className="w-6 h-7 flex items-center justify-center text-[#5C616B] hover:bg-[#F7F6F2] cursor-pointer"
              aria-label="Zoom out timeline"
            >
              <Minimize2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
              className="w-6 h-7 flex items-center justify-center text-[#5C616B] hover:bg-[#F7F6F2] border-l border-[#E4E1D9] cursor-pointer"
              aria-label="Zoom in timeline"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="w-6 h-7 flex items-center justify-center text-[#5C616B] hover:bg-[#F7F6F2] border-l border-[#E4E1D9] cursor-pointer"
              aria-label="Reset timeline zoom"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Main horizontal swimlane viewport */}
      {activePeople.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-6 text-center">
          <div>
            <p className="font-display text-base font-semibold text-[#1B1E23]">
              No people on the timeline
            </p>
            <p className="text-xs text-[#5C616B] mt-1">
              Search above or open People to compare ancestors and contemporaries side by side.
            </p>
          </div>
        </div>
      ) : (
        <div ref={scrollContainerRef} className="relative flex-1 min-h-0 overflow-auto">
          <div
            className="flex min-w-full"
            style={{minWidth: `${trackMinWidth + labelColWidth}px`}}
          >
            {/* Sticky left labels column */}
            <div
              style={{width: `${labelColWidth}px`}}
              className="sticky left-0 z-20 shrink-0 bg-white border-r border-[#E4E1D9] flex flex-col transition-[width] duration-150"
            >
              {/* Header spacer aligning with year axis */}
              <div className="h-[46px] shrink-0 border-b border-[#E4E1D9] px-3 flex items-end justify-between pb-1.5 text-[11px] font-medium text-[#8A8F99]">
                <span>Person · Branch</span>
                {allowRowControls && showRowControls && (
                  <span className="text-[10px]">Actions</span>
                )}
              </div>

              {activePeople.map((p, rowIdx) => {
                const c = resolveColor(p);
                const isFirst = rowIdx === 0;
                const isLast = rowIdx === activePeople.length - 1;
                return (
                  <div
                    key={p.id}
                    className={`shrink-0 border-b border-[#EFECE5] px-2.5 flex items-center justify-between gap-1.5 hover:bg-[#FAF9F5] ${
                      expanded ? 'h-[68px]' : 'h-[58px]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2 flex-1">
                      {/* Clickable color swatch dot */}
                      <button
                        type="button"
                        onClick={(e) => openFloatingMenu(e, p.id, 'color')}
                        className="w-3.5 h-3.5 rounded-full shrink-0 cursor-pointer ring-1 ring-black/15 hover:ring-2 hover:ring-[#1E3A5F] hover:ring-offset-1 transition-all"
                        style={{backgroundColor: c}}
                        title={`Change color for ${p.fullName}`}
                        aria-label={`Change color for ${p.fullName}`}
                      />

                      {/* Name & dates — double-click opens Edit Person dialog */}
                      <button
                        type="button"
                        onDoubleClick={() => onInspectPerson?.(p.id)}
                        className="min-w-0 text-left cursor-pointer flex-1 select-none"
                        title={
                          onInspectPerson
                            ? `Double-click to ${role === 'editor' ? 'edit' : 'view'} ${p.fullName}`
                            : p.fullName
                        }
                      >
                        <div className="text-xs font-medium text-[#1B1E23] truncate leading-tight flex items-center gap-1">
                          <span className="truncate">
                            {p.givenName} {p.surname}
                          </span>
                          {dossierKeys?.has(`person:${p.id}`) && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0"
                              title="Has archival dossier"
                            />
                          )}
                        </div>
                        <div className="text-[10px] text-[#8A8F99] truncate mt-0.5">
                          <span className="font-mono-nums">
                            {formatLifeYears(p.birthYear, p.deathYear, {
                              unknownDeath: '…',
                              unknownBoth: 'Dates unknown',
                            })}
                          </span>
                          {' · '}
                          <span>{getBranchName(p)}</span>
                        </div>
                      </button>
                    </div>

                    {/* Toggleable 6 per-person action buttons */}
                    {allowRowControls && showRowControls && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        {/* 1. Family compass (+) */}
                        <button
                          type="button"
                          onClick={(e) => openFloatingMenu(e, p.id, 'family')}
                          className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                            familyMenu?.personId === p.id
                              ? 'bg-[#1E3A5F] text-white'
                              : 'text-[#5C616B] hover:bg-[#EAE7DF] hover:text-[#1E3A5F]'
                          }`}
                          title="Add parents, spouse, or children"
                          aria-label={`Add relatives of ${p.fullName}`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>

                        {/* 2. Move lane up */}
                        <button
                          type="button"
                          disabled={isFirst || !onReorderPeople}
                          onClick={() => handleMoveLane(p.id, -1)}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#5C616B] hover:bg-[#EAE7DF] hover:text-[#1B1E23] disabled:opacity-30 cursor-pointer"
                          title="Move up"
                          aria-label={`Move ${p.fullName} up`}
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>

                        {/* 3. Move lane down */}
                        <button
                          type="button"
                          disabled={isLast || !onReorderPeople}
                          onClick={() => handleMoveLane(p.id, 1)}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#5C616B] hover:bg-[#EAE7DF] hover:text-[#1B1E23] disabled:opacity-30 cursor-pointer"
                          title="Move down"
                          aria-label={`Move ${p.fullName} down`}
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>

                        {/* 4. Fit all events rectangle */}
                        <button
                          type="button"
                          onClick={() => handleFitPerson(p)}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#5C616B] hover:bg-[#EAE7DF] hover:text-[#1E3A5F] cursor-pointer"
                          title={`Fit ${p.fullName}'s events on screen`}
                          aria-label={`Fit events for ${p.fullName}`}
                        >
                          <span
                            aria-hidden="true"
                            className="w-3 h-2 border-[1.5px] border-current rounded-[1px]"
                          />
                        </button>

                        {/* 5. Add event for person */}
                        <button
                          type="button"
                          disabled={role !== 'editor' || !onAddEventAt}
                          onClick={() =>
                            onAddEventAt?.(
                              p.id,
                              hasKnownYear(p.birthYear)
                                ? p.birthYear + 20
                                : Math.round((minYear + maxYear) / 2)
                            )
                          }
                          className="w-5 h-5 rounded flex items-center justify-center text-[#5C616B] hover:bg-[#EAE7DF] hover:text-[#1E3A5F] disabled:opacity-30 cursor-pointer"
                          title={
                            role === 'editor'
                              ? `Add event for ${p.fullName}`
                              : 'Switch to Editor to add events'
                          }
                          aria-label={`Add event for ${p.fullName}`}
                        >
                          <CalendarPlus className="w-3 h-3" />
                        </button>

                        {/* 6. Remove person */}
                        <button
                          type="button"
                          onClick={() => onTogglePerson(p.id)}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#8A8F99] hover:bg-[#F5E8E8] hover:text-[#8C3B3B] cursor-pointer"
                          title={`Remove ${p.fullName}`}
                          aria-label={`Remove ${p.fullName}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Right scrollable calendar tracks */}
            <div className="relative flex-1 min-w-0">
              {/* Year axis & historical context header */}
              <div className="sticky top-0 z-10 h-[46px] bg-[#FAF9F5]/95 backdrop-blur-[1px] border-b border-[#E4E1D9]">
                {ticks.map((y) => {
                  const left = pctAtYear(y);
                  return (
                    <div
                      key={y}
                      style={{left: `${left}%`}}
                      className="absolute bottom-0 -translate-x-1/2 flex flex-col items-center pointer-events-none"
                    >
                      <span className="font-mono-nums text-[10px] text-[#5C616B] mb-1">
                        {y}
                      </span>
                      <span className="w-px h-1.5 bg-[#C9C3B6]" />
                    </div>
                  );
                })}

                {visibleMilestones.map((m) => {
                  const left = pctAtYear(m.year);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      style={{left: `${left}%`}}
                      onMouseEnter={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setHovered({
                          title: `${m.year} · ${m.label}`,
                          subtitle: m.description,
                          color: '#8A601E',
                          x: rect.left + rect.width / 2,
                          y: rect.top,
                        });
                      }}
                      onMouseLeave={() => setHovered(null)}
                      className="absolute top-1.5 -translate-x-1/2 px-1 text-[9.5px] font-medium text-[#8A601E] bg-[#FAF9F5]/90 hover:underline whitespace-nowrap cursor-pointer"
                    >
                      {m.shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* Background gridlines + historical vertical rules */}
              <div className="relative">
                {ticks.map((y) => (
                  <div
                    key={`grid-${y}`}
                    style={{left: `${pctAtYear(y)}%`}}
                    className="absolute top-0 bottom-0 w-px bg-[#ECE8DF] pointer-events-none"
                  />
                ))}
                {visibleMilestones.map((m) => (
                  <div
                    key={`hm-${m.id}`}
                    style={{left: `${pctAtYear(m.year)}%`}}
                    className="absolute top-0 bottom-0 border-l border-dashed border-[#D6C5A4] pointer-events-none"
                  />
                ))}

                {/* Person swimlanes */}
                {activePeople.map((p) => {
                  const c = resolveColor(p);
                  const evYears = events
                    .filter((ev) => ev.personIds.includes(p.id))
                    .map((ev) => parseDateToDecimalYear(ev.startDate))
                    .filter((y): y is number => y !== null);
                  const lifeStart = hasKnownYear(p.birthYear)
                    ? p.birthYear
                    : evYears.length > 0
                    ? Math.floor(Math.min(...evYears))
                    : hasKnownYear(p.deathYear)
                    ? p.deathYear - 65
                    : minYear;
                  const lifeEnd = hasKnownYear(p.deathYear)
                    ? p.deathYear
                    : hasKnownYear(p.birthYear)
                    ? Math.max(p.birthYear + 65, maxYear - 4)
                    : evYears.length > 0
                    ? Math.ceil(Math.max(...evYears))
                    : maxYear;
                  const startPct = Math.max(0, Math.min(100, pctAtYear(lifeStart)));
                  const endPct = Math.max(startPct + 1, Math.min(100, pctAtYear(lifeEnd)));

                  const personEvents = events
                    .filter((ev) => ev.personIds.includes(p.id))
                    .sort(
                      (a, b) =>
                        (parseDateToDecimalYear(a.startDate) ?? 0) -
                        (parseDateToDecimalYear(b.startDate) ?? 0)
                    );

                  const rangeEvents = personEvents.filter((ev) => {
                    const s = parseDateToDecimalYear(ev.startDate);
                    const e = parseDateToDecimalYear(ev.endDate);
                    return s !== null && e !== null && e > s;
                  });

                  return (
                    <div
                      key={p.id}
                      onDoubleClick={(e) => {
                        if (role !== 'editor' || !onAddEventAt) return;
                        if (e.target !== e.currentTarget) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = Math.max(
                          0,
                          Math.min(1, (e.clientX - rect.left) / rect.width)
                        );
                        const yr = Math.round(minYear + ratio * spanYears);
                        onAddEventAt(p.id, yr);
                      }}
                      className={`relative border-b border-[#EFECE5] ${
                        expanded ? 'h-[68px]' : 'h-[58px]'
                      }`}
                    >

                      {/* Lifespan baseline bar */}
                      <div
                        style={{
                          left: `${startPct}%`,
                          width: `${endPct - startPct}%`,
                          backgroundColor: c,
                        }}
                        className="absolute top-1/2 -translate-y-1/2 h-[3px] rounded-full opacity-35 pointer-events-none"
                      />

                      {/* Birth & death terminal ticks */}
                      <div
                        style={{left: `${startPct}%`, backgroundColor: c}}
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-3 rounded-full opacity-75"
                      />
                      {p.deathYear && (
                        <div
                          style={{left: `${endPct}%`, backgroundColor: c}}
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-3 rounded-full opacity-75"
                        />
                      )}

                      {/* Duration range bars */}
                      {rangeEvents.map((ev, rIdx) => {
                        const s = parseDateToDecimalYear(ev.startDate)!;
                        const e = parseDateToDecimalYear(ev.endDate)!;
                        const left = pctAtYear(s);
                        const width = Math.max(0.6, pctAtYear(e) - left);
                        const isSelected = ev.id === selectedEventId;
                        const offsetY = rIdx % 2 === 0 ? -12 : 12;
                        const place = ev.placeId ? placeMap.get(ev.placeId) : undefined;
                        return (
                          <button
                            key={`range-${ev.id}`}
                            type="button"
                            onClick={() => onSelectEvent(ev.id)}
                            onDoubleClick={() => onInspectEvent(ev.id)}
                            onMouseEnter={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setHovered({
                                title: `${ev.title} (${formatEventDate(ev.startDate, ev.endDate)})`,
                                subtitle: place ? place.name : EVENT_TYPE_META[ev.type].label,
                                color: c,
                                x: rect.left + rect.width / 2,
                                y: rect.top,
                              });
                            }}
                            onMouseLeave={() => setHovered(null)}
                            style={{
                              left: `${left}%`,
                              width: `${width}%`,
                              transform: `translateY(calc(-50% + ${offsetY}px))`,
                              backgroundColor: c,
                              opacity: isSelected ? 0.92 : 0.24,
                              borderColor: c,
                            }}
                            className={`absolute top-1/2 h-[7px] rounded-full border cursor-pointer transition-opacity ${
                              isSelected
                                ? 'ring-2 ring-offset-1 ring-[#1E3A5F]'
                                : dossierKeys?.has(`event:${ev.id}`)
                                  ? 'ring-2 ring-offset-1 ring-[#B08D57]'
                                  : 'hover:opacity-55'
                            }`}
                            aria-label={`${ev.title} (${formatEventDate(ev.startDate, ev.endDate)})`}
                          />
                        );
                      })}

                      {/* Point event markers along lifespan line */}
                      {personEvents.map((ev) => {
                        const sy = parseDateToDecimalYear(ev.startDate);
                        if (sy === null) return null;
                        const left = pctAtYear(sy);
                        const meta = EVENT_TYPE_META[ev.type] || EVENT_TYPE_META.other;
                        const isSelected = ev.id === selectedEventId;
                        const place = ev.placeId ? placeMap.get(ev.placeId) : undefined;
                        const hasCoords = Boolean(
                          place && place.lat !== null && place.lon !== null
                        );

                        return (
                          <button
                            key={`pt-${p.id}-${ev.id}`}
                            type="button"
                            onClick={() => onSelectEvent(ev.id)}
                            onDoubleClick={() => onInspectEvent(ev.id)}
                            onMouseEnter={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setHovered({
                                title: `${ev.title} (${formatEventDate(ev.startDate, ev.endDate)})`,
                                subtitle: place
                                  ? `${place.name}${hasCoords ? '' : ' · no coordinates'}`
                                  : meta.label,
                                color: c,
                                x: rect.left + rect.width / 2,
                                y: rect.top,
                              });
                            }}
                            onMouseLeave={() => setHovered(null)}
                            style={{
                              left: `${left}%`,
                              borderColor: c,
                              backgroundColor: hasCoords ? '#FFFFFF' : '#F4EFE6',
                            }}
                            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 cursor-pointer transition-transform flex items-center justify-center ${
                              isSelected
                                ? 'w-[14px] h-[14px] scale-110 z-10 ring-4 ring-[#1E3A5F]/20'
                                : dossierKeys?.has(`event:${ev.id}`)
                                  ? 'w-[12px] h-[12px] z-[5] ring-2 ring-[#B08D57] ring-offset-1 hover:scale-125'
                                  : 'w-[10px] h-[10px] hover:scale-125 z-0'
                            } ${!hasCoords ? 'border-dashed' : ''}`}
                            aria-label={`${ev.title} (${formatEventDate(ev.startDate)})`}
                          >
                            <span
                              className="w-[4px] h-[4px] rounded-full"
                              style={{backgroundColor: meta.accent}}
                            />
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Floating tooltip anchored right beside the hovered event */}
          {hovered && (() => {
            const maxW = 280;
            const left =
              typeof window === 'undefined'
                ? hovered.x
                : Math.max(12, Math.min(window.innerWidth - maxW - 12, hovered.x - maxW / 2));
            const placeBelow = hovered.y < 88;
            return (
              <div
                style={{
                  left,
                  top: placeBelow ? hovered.y + 24 : hovered.y - 10,
                  maxWidth: maxW,
                  transform: placeBelow ? undefined : 'translateY(-100%)',
                }}
                className="pointer-events-none fixed z-[900] bg-white border border-[#D8D4C9] rounded-md shadow-lg px-3 py-2 text-xs"
              >
                <div className="font-medium leading-snug" style={{color: hovered.color}}>
                  {hovered.title}
                </div>
                <div className="text-[#5C616B] mt-0.5 leading-snug">
                  {hovered.subtitle}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Floating Color Picker Popover (unclipped fixed positioning) */}
      {colorMenu && colorMenuPerson && (
        <div
          ref={floatingMenuRef}
          style={{top: colorMenu.top, left: colorMenu.left}}
          className="fixed z-[950] w-[220px] bg-white border border-[#D8D4C9] rounded-lg shadow-xl p-3 text-xs space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[#1B1E23] truncate">
              {colorMenuPerson.givenName}’s color
            </span>
            <button
              type="button"
              onClick={() => setColorMenu(null)}
              className="text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
              aria-label="Close color menu"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {PERSON_PALETTE.map((swatch) => {
              const selected =
                (colorMenuPerson.colorOverride || resolveColor(colorMenuPerson)) ===
                swatch;
              return (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => {
                    onUpdatePersonColor?.(colorMenuPerson.id, swatch);
                    setColorMenu(null);
                  }}
                  style={{backgroundColor: swatch}}
                  className={`w-6 h-6 rounded-full cursor-pointer flex items-center justify-center transition-transform ${
                    selected
                      ? 'ring-2 ring-offset-2 ring-[#1E3A5F] scale-110'
                      : 'hover:scale-110 border border-black/10'
                  }`}
                  aria-label={`Set color ${swatch}`}
                >
                  {selected && <Check className="w-3.5 h-3.5 text-white" />}
                </button>
              );
            })}
          </div>
          <div className="pt-1.5 border-t border-[#EFECE5] flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#5C616B] hover:text-[#1B1E23] cursor-pointer">
              <input
                type="color"
                value={resolveColor(colorMenuPerson)}
                onChange={(e) =>
                  onUpdatePersonColor?.(colorMenuPerson.id, e.target.value)
                }
                className="w-4 h-4 p-0 border-0 bg-transparent cursor-pointer"
              />
              <span>Custom</span>
            </label>
            {colorMenuPerson.colorOverride && (
              <button
                type="button"
                onClick={() => {
                  onUpdatePersonColor?.(colorMenuPerson.id, undefined);
                  setColorMenu(null);
                }}
                className="text-[11px] text-[#1E3A5F] hover:underline cursor-pointer"
              >
                Reset color
              </button>
            )}
          </div>
        </div>
      )}

      {/* Floating Family Compass Popover: Parents (left) · Spouse (top) · All Children + Children (right) */}
      {familyMenu && familyMenuPerson && (() => {
        const parents = familyMenuPerson.parentIds
          .map((id) => personById.get(id))
          .filter((p): p is Person => Boolean(p));
        const spouses = familyMenuPerson.spouseIds
          .map((id) => personById.get(id))
          .filter((p): p is Person => Boolean(p));
        const children = familyMenuPerson.childIds
          .map((id) => personById.get(id))
          .filter((p): p is Person => Boolean(p));
        const allChildrenShown =
          children.length > 0 &&
          children.every((c) => activePersonIds.includes(c.id));

        const parentSlots: Array<Person | null> = [
          parents[0] || null,
          parents[1] || null,
        ];

        const renderRelNode = (rel: Person, roleHint: string) => {
          const isShown = activePersonIds.includes(rel.id);
          return (
            <button
              key={rel.id}
              type="button"
              onClick={() => onTogglePerson(rel.id)}
              title={`${isShown ? 'Remove' : 'Add'} ${rel.fullName} (${roleHint})`}
              className={`w-full px-2 py-1 rounded-md border text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                isShown
                  ? 'bg-[#1E3A5F] border-[#1E3A5F] text-white'
                  : 'bg-[#FAF9F5] border-[#D8D4C9] text-[#1B1E23] hover:border-[#1E3A5F] hover:bg-[#EEF2F6]'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${isShown ? 'bg-white' : ''}`}
                style={isShown ? undefined : {backgroundColor: resolveColor(rel)}}
              />
              <span className="truncate">{rel.givenName}</span>
            </button>
          );
        };

        return (
          <div
            ref={floatingMenuRef}
            style={{top: familyMenu.top, left: familyMenu.left}}
            className="fixed z-[950] w-[308px] bg-white border border-[#D8D4C9] rounded-lg shadow-xl p-3 text-xs space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#EFECE5]">
              <span className="font-semibold text-[#1B1E23] truncate">
                Family of {familyMenuPerson.givenName}
              </span>
              <button
                type="button"
                onClick={() => setFamilyMenu(null)}
                className="text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
                aria-label="Close family menu"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Compass grid: Left = 2 Parents | Center = Spouse above focus person | Right = All Children + individual children */}
            <div className="grid grid-cols-[1fr_1fr_1fr] gap-2 items-start">
              {/* Left: Parents (2 slots) */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-medium text-[#8A8F99] text-center">
                  Parents
                </div>
                {parentSlots.map((par, idx) =>
                  par ? (
                    renderRelNode(par, 'parent')
                  ) : (
                    <div
                      key={`empty-parent-${idx}`}
                      className="w-full px-2 py-1 rounded-md border border-dashed border-[#DFDCD3] text-[10px] text-[#B0AAA0] text-center select-none"
                    >
                      —
                    </div>
                  )
                )}
              </div>

              {/* Center: Spouse above Focus Person */}
              <div className="space-y-1.5 flex flex-col items-center">
                <div className="text-[10px] font-medium text-[#8A8F99] text-center">
                  Spouse
                </div>
                {spouses.length > 0 ? (
                  <div className="w-full space-y-1">
                    {spouses.map((sp) => renderRelNode(sp, 'spouse'))}
                  </div>
                ) : (
                  <div className="w-full px-2 py-1 rounded-md border border-dashed border-[#DFDCD3] text-[10px] text-[#B0AAA0] text-center select-none">
                    —
                  </div>
                )}

                <div className="w-px h-2 bg-[#D8D4C9]" aria-hidden="true" />
                <div className="w-full px-2 py-1 rounded-md bg-[#F2F0EA] text-[10px] font-medium text-[#5C616B] text-center truncate">
                  {familyMenuPerson.givenName}
                </div>
              </div>

              {/* Right: All children button at top + individual children */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-medium text-[#8A8F99] text-center">
                  Children
                </div>
                {children.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleAddAllChildren(familyMenuPerson)}
                      title={`Add all ${children.length} children to timeline`}
                      className={`w-full px-2 py-1 rounded-md border text-[10px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        allChildrenShown
                          ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                          : 'bg-white border-[#1E3A5F]/50 text-[#1E3A5F] hover:bg-[#EEF2F6]'
                      }`}
                    >
                      <Users className="w-3 h-3 shrink-0" />
                      <span>All ({children.length})</span>
                    </button>
                    <div className="max-h-28 overflow-y-auto space-y-1 pr-0.5">
                      {children.map((ch) => renderRelNode(ch, 'child'))}
                    </div>
                  </>
                ) : (
                  <div className="w-full px-2 py-1 rounded-md border border-dashed border-[#DFDCD3] text-[10px] text-[#B0AAA0] text-center select-none">
                    None
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Quiet bottom bar */}
      <div className="shrink-0 border-t border-[#E4E1D9] bg-white px-4 py-1.5 flex items-center justify-between gap-4 text-[11px] text-[#5C616B]">
        <span className="truncate">
          Double-click name to {role === 'editor' ? 'edit person' : 'view person'} ·
          Click color dot to tint ·{' '}
          {role === 'editor'
            ? 'Double-click empty lane to add event'
            : 'Double-click event to inspect'}
        </span>
        {selectedEvent && (
          <div className="flex items-center gap-2 shrink-0 min-w-0">
            {onOpenDossier && (
              <button
                type="button"
                onClick={() => onOpenDossier({kind: 'event', id: selectedEvent.id})}
                className={`px-2 py-0.5 rounded border inline-flex items-center gap-1 font-medium cursor-pointer ${
                  dossierKeys?.has(`event:${selectedEvent.id}`)
                    ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                    : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#7A5416]'
                }`}
                title="Open event dossier"
              >
                <BookOpen className="w-3 h-3 text-[#B08D57]" />
                <span>Dossier</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onInspectEvent(selectedEvent.id)}
              className="text-[#1E3A5F] font-medium hover:underline truncate max-w-[260px] cursor-pointer shrink-0"
            >
              {formatEventDate(selectedEvent.startDate)} · {selectedEvent.title}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
