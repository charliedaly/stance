import {useEffect, useMemo, useRef, useState} from 'react';
import L from 'leaflet';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Compass,
  Edit3,
  Layers,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  GrampsSession,
  HistoricMapLayer,
  HistoricalMilestone,
  LifeEvent,
  MediaAttachment,
  Person,
  Place,
  Story,
  StoryStop,
  HistoryPackPrefs,
  UserRole,
} from '../types/genealogy';
import {extractYear} from '../utils/eventIcons';
import {selectBestHistoricMap} from '../utils/geoTiles';
import {buildStreetSignHtml} from '../utils/streetSign';
import {LinearTimeline} from './LinearTimeline';
import {GrampsMediaImage} from './GrampsMediaImage';

interface StoryViewProps {
  stories: Story[];
  people: Person[];
  events: LifeEvent[];
  places: Place[];
  historicMaps: HistoricMapLayer[];
  milestones: HistoricalMilestone[];
  historyPacks?: HistoryPackPrefs;
  onChangeHistoryPacks?: (next: HistoryPackPrefs) => void;
  historySourceCounts?: Record<keyof HistoryPackPrefs, number>;
  role: UserRole;
  grampsSession?: GrampsSession | null;
  grampsMedia?: MediaAttachment[];
  onUpdateStories: (stories: Story[]) => void;
  onInspectEvent: (eventId: string) => void;
  onOpenInAtlas: (personIds: string[], eventId?: string) => void;
}

const STORAGE_STORY_VIEW_KEY = 'chronoatlas_story_view_prefs_v1';
const DEFAULT_SIDEBAR_WIDTH = 440;
const MIN_SIDEBAR_WIDTH = 320;
const MAX_SIDEBAR_WIDTH = 760;
const MIN_LEFT_STAGE_WIDTH = 360;

function clampSidebarWidth(w: number, containerWidth?: number): number {
  const maxAllowed = containerWidth
    ? Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, containerWidth - MIN_LEFT_STAGE_WIDTH))
    : MAX_SIDEBAR_WIDTH;
  return Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxAllowed, w)));
}

interface StoryViewPrefs {
  selectedStoryId: string;
  stopIndex: number;
  mode: 'present' | 'edit';
  showHistoricOverlay: boolean;
  sidebarWidth: number;
}

function loadStoryViewPrefs(stories: Story[]): StoryViewPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_STORY_VIEW_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<StoryViewPrefs>;
      const validStory =
        typeof p.selectedStoryId === 'string' &&
        stories.some((s) => s.id === p.selectedStoryId)
          ? p.selectedStoryId
          : stories[0]?.id || '';
      const validWidth =
        typeof p.sidebarWidth === 'number' && Number.isFinite(p.sidebarWidth)
          ? clampSidebarWidth(p.sidebarWidth)
          : DEFAULT_SIDEBAR_WIDTH;
      return {
        selectedStoryId: validStory,
        stopIndex:
          typeof p.stopIndex === 'number' && Number.isFinite(p.stopIndex) && p.stopIndex >= 0
            ? Math.floor(p.stopIndex)
            : 0,
        mode: p.mode === 'edit' ? 'edit' : 'present',
        showHistoricOverlay:
          typeof p.showHistoricOverlay === 'boolean' ? p.showHistoricOverlay : true,
        sidebarWidth: validWidth,
      };
    }
  } catch {
    // ignore invalid cache
  }
  return {
    selectedStoryId: stories[0]?.id || '',
    stopIndex: 0,
    mode: 'present',
    showHistoricOverlay: true,
    sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  };
}

export function StoryView({
  stories,
  people,
  events,
  places,
  historicMaps,
  milestones,
  historyPacks,
  onChangeHistoryPacks,
  historySourceCounts,
  role,
  grampsSession = null,
  grampsMedia = [],
  onUpdateStories,
  onInspectEvent,
  onOpenInAtlas,
}: StoryViewProps) {
  const initialStoryPrefs = useMemo(() => loadStoryViewPrefs(stories), []);
  const [selectedStoryId, setSelectedStoryId] = useState<string>(
    initialStoryPrefs.selectedStoryId
  );
  const [stopIndex, setStopIndex] = useState(initialStoryPrefs.stopIndex);
  const [mode, setMode] = useState<'present' | 'edit'>(initialStoryPrefs.mode);
  const [showHistoricOverlay, setShowHistoricOverlay] = useState(
    initialStoryPrefs.showHistoricOverlay
  );
  const [sidebarWidth, setSidebarWidth] = useState<number>(
    initialStoryPrefs.sidebarWidth
  );
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isDesktopSplit, setIsDesktopSplit] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null);
  const [editingCropIdx, setEditingCropIdx] = useState<number | null>(null);

  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setEditingCropIdx(null);
  }, [stopIndex, selectedStoryId]);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktopSplit(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    try {
      const prefs: StoryViewPrefs = {
        selectedStoryId,
        stopIndex,
        mode,
        showHistoricOverlay,
        sidebarWidth,
      };
      localStorage.setItem(STORAGE_STORY_VIEW_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage quota errors
    }
  }, [selectedStoryId, stopIndex, mode, showHistoricOverlay, sidebarWidth]);

  useEffect(() => {
    if (!isDraggingSplit) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (e: PointerEvent) => {
      const rect = splitContainerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const desired = rect.right - e.clientX;
      setSidebarWidth(clampSidebarWidth(desired, rect.width));
    };
    const onUp = () => setIsDraggingSplit(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isDraggingSplit]);

  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeGroupRef = useRef<L.LayerGroup | null>(null);
  const historicRef = useRef<L.ImageOverlay | L.TileLayer | null>(null);

  const placeMap = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const eventMap = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);

  const sortedPlaces = useMemo(
    () =>
      [...places].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, {sensitivity: 'base'})
      ),
    [places]
  );

  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        a.fullName.localeCompare(b.fullName, undefined, {sensitivity: 'base'})
      ),
    [people]
  );

  const activeStory = useMemo(
    () => stories.find((s) => s.id === selectedStoryId) || stories[0] || null,
    [stories, selectedStoryId]
  );

  const safeStopIndex = activeStory
    ? Math.max(0, Math.min(activeStory.stops.length - 1, stopIndex))
    : 0;
  const activeStop: StoryStop | null = activeStory?.stops[safeStopIndex] || null;

  const activePlace = useMemo(() => {
    if (!activeStop) return null;
    if (activeStop.placeId) return placeMap.get(activeStop.placeId) || null;
    if (activeStop.eventId) {
      const ev = eventMap.get(activeStop.eventId);
      return ev?.placeId ? placeMap.get(ev.placeId) || null : null;
    }
    return null;
  }, [activeStop, placeMap, eventMap]);

  const activeYear = useMemo(() => {
    if (activeStop?.yearLabel) {
      const y = extractYear(activeStop.yearLabel);
      if (y) return y;
    }
    if (activeStop?.eventId) {
      const ev = eventMap.get(activeStop.eventId);
      return extractYear(ev?.startDate);
    }
    return 1890;
  }, [activeStop, eventMap]);

  const matchedHistoricMap = useMemo(() => {
    if (!showHistoricOverlay) return null;
    const targetPoint =
      activePlace && activePlace.lat !== null && activePlace.lon !== null
        ? {lat: activePlace.lat, lon: activePlace.lon}
        : null;
    return selectBestHistoricMap(historicMaps, activeYear, targetPoint);
  }, [showHistoricOverlay, historicMaps, activeYear, activePlace]);

  // Keyboard arrows step through story chapters in Present mode
  useEffect(() => {
    if (mode !== 'present' || !activeStory || activeStory.stops.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        setStopIndex((i) => Math.min(activeStory.stops.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setStopIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, activeStory]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapDivRef.current || mapRef.current) return;
    const map = L.map(mapDivRef.current, {
      center: [51.512, -0.12],
      zoom: 13,
      zoomControl: false,
      attributionControl: true,
    });
    L.control.zoom({position: 'bottomright'}).addTo(map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    routeGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const obs = new ResizeObserver(() => map.invalidateSize({animate: false}));
    obs.observe(mapDivRef.current);

    return () => {
      obs.disconnect();
      map.remove();
      mapRef.current = null;
      routeGroupRef.current = null;
      historicRef.current = null;
    };
  }, []);

  // Update date-matched historic overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (historicRef.current) {
      map.removeLayer(historicRef.current);
      historicRef.current = null;
    }
    if (!matchedHistoricMap) return;
    const {bounds} = matchedHistoricMap;
    const latLngBounds = L.latLngBounds(
      [bounds.south, bounds.west],
      [bounds.north, bounds.east]
    );
    if (matchedHistoricMap.tileUrlTemplate) {
      historicRef.current = L.tileLayer(matchedHistoricMap.tileUrlTemplate, {
        opacity: 0.65,
        minZoom: matchedHistoricMap.minZoom,
        maxZoom: matchedHistoricMap.maxZoom,
        bounds: latLngBounds,
        tms: Boolean(matchedHistoricMap.tms),
        attribution: matchedHistoricMap.attribution,
      }).addTo(map);
    } else {
      historicRef.current = L.imageOverlay(
        matchedHistoricMap.imageUrl,
        latLngBounds,
        {opacity: 0.65, interactive: false, crossOrigin: true}
      ).addTo(map);
    }
  }, [matchedHistoricMap]);

  // Draw numbered story route markers & smoothly fly to active stop
  useEffect(() => {
    const map = mapRef.current;
    const group = routeGroupRef.current;
    if (!map || !group || !activeStory) return;

    group.clearLayers();
    const pts: L.LatLngExpression[] = [];

    activeStory.stops.forEach((stop, idx) => {
      const pid =
        stop.placeId || (stop.eventId ? eventMap.get(stop.eventId)?.placeId : undefined);
      const pl = pid ? placeMap.get(pid) : undefined;
      if (!pl || pl.lat === null || pl.lon === null) return;
      pts.push([pl.lat, pl.lon]);

      const isCurrent = idx === safeStopIndex;
      const size = isCurrent ? 34 : 26;
      const iconHtml = `<div style="width:${size}px;height:${size}px;border-radius:999px;background:${
        isCurrent ? '#1E3A5F' : '#FFFFFF'
      };color:${
        isCurrent ? '#FFFFFF' : '#1E3A5F'
      };border:2px solid #1E3A5F;display:flex;align-items:center;justify-content:center;font-family:'IBM Plex Mono',monospace;font-size:${
        isCurrent ? 13 : 11
      }px;font-weight:600;box-shadow:${
        isCurrent
          ? '0 4px 16px rgba(30,58,95,0.4)'
          : '0 2px 6px rgba(27,30,35,0.18)'
      };cursor:pointer;">${idx + 1}</div>`;

      const marker = L.marker([pl.lat, pl.lon], {
        icon: L.divIcon({
          className: 'chronoatlas-marker',
          html: iconHtml,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
        zIndexOffset: isCurrent ? 500 : 100,
        title: `${idx + 1}. ${stop.title}`,
      });
      if (isCurrent) {
        marker.bindTooltip(buildStreetSignHtml(pl.name, 'primary'), {
          permanent: true,
          direction: 'top',
          offset: [0, -22],
          className: 'chronoatlas-street-sign-tooltip',
        });
      }
      marker.on('click', () => setStopIndex(idx));
      marker.addTo(group);
    });

    if (pts.length >= 2) {
      L.polyline(pts, {
        color: '#1E3A5F',
        weight: 2.5,
        opacity: 0.6,
        dashArray: '6 6',
      }).addTo(group);
    }

    // Secondary mentioned landmark pins for the active stop (e.g. Strand & King's College School)
    const activeFramePts: L.LatLngExpression[] = [];
    if (activePlace && activePlace.lat !== null && activePlace.lon !== null) {
      activeFramePts.push([activePlace.lat, activePlace.lon]);
    }
    const secondaryIds = activeStop?.secondaryPlaceIds || [];
    secondaryIds.forEach((secId) => {
      const secPlace = placeMap.get(secId);
      if (!secPlace || secPlace.lat === null || secPlace.lon === null) return;
      activeFramePts.push([secPlace.lat, secPlace.lon]);

      const secHtml = `<div style="width:22px;height:22px;border-radius:999px;background:#FFFDF7;border:2.5px dashed #8A601E;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(27,30,35,0.24);"><span style="width:7px;height:7px;border-radius:999px;background:#8A601E;"></span></div>`;
      const secMarker = L.marker([secPlace.lat, secPlace.lon], {
        icon: L.divIcon({
          className: 'chronoatlas-marker',
          html: secHtml,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        }),
        zIndexOffset: 460,
        title: secPlace.name,
      });
      secMarker.bindTooltip(buildStreetSignHtml(secPlace.name, 'secondary'), {
        permanent: true,
        direction: 'bottom',
        offset: [0, 12],
        className: 'chronoatlas-street-sign-tooltip',
      });
      secMarker.addTo(group);
    });

    if (activeFramePts.length >= 2) {
      map.flyToBounds(L.latLngBounds(activeFramePts), {
        padding: [68, 68],
        maxZoom: activeStop?.mapZoom || 14,
        duration: 0.75,
      });
    } else if (activePlace && activePlace.lat !== null && activePlace.lon !== null) {
      map.flyTo([activePlace.lat, activePlace.lon], activeStop?.mapZoom || 14, {
        duration: 0.75,
      });
    } else if (pts.length > 0) {
      map.fitBounds(L.latLngBounds(pts), {padding: [48, 48], maxZoom: 14});
    }
  }, [activeStory, safeStopIndex, activePlace, activeStop, placeMap, eventMap]);

  const mutateStory = (updater: (story: Story) => Story) => {
    if (!activeStory) return;
    const next = stories.map((s) => (s.id === activeStory.id ? updater(s) : s));
    onUpdateStories(next);
  };

  const handleCreateStory = () => {
    const newStory: Story = {
      id: `story-${Date.now()}`,
      title: 'New Family Journey',
      subtitle: 'A guided sequence of places, dates, and family stories.',
      createdAt: new Date().toISOString().slice(0, 10),
      stops: [],
    };
    onUpdateStories([...stories, newStory]);
    setSelectedStoryId(newStory.id);
    setStopIndex(0);
    setMode('edit');
  };

  const handleAddStop = () => {
    const prevStop =
      activeStory && activeStory.stops.length > 0
        ? activeStory.stops[activeStory.stops.length - 1]
        : null;
    const newStop: StoryStop = {
      id: `stop-${Date.now()}`,
      title: `Stop ${(activeStory?.stops.length || 0) + 1}`,
      narrative: '',
      personIds: prevStop?.personIds ? [...prevStop.personIds] : [],
      mapZoom: prevStop?.mapZoom || 14,
    };
    mutateStory((s) => ({...s, stops: [...s.stops, newStop]}));
    setStopIndex(activeStory?.stops.length || 0);
  };

  const handleUpdateStop = (idx: number, patch: Partial<StoryStop>) => {
    mutateStory((s) => ({
      ...s,
      stops: s.stops.map((st, i) => (i === idx ? {...st, ...patch} : st)),
    }));
  };

  const handleMoveStop = (idx: number, dir: -1 | 1) => {
    if (!activeStory) return;
    const target = idx + dir;
    if (target < 0 || target >= activeStory.stops.length) return;
    mutateStory((s) => {
      const copy = [...s.stops];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return {...s, stops: copy};
    });
    setStopIndex(target);
  };

  const handleDeleteStop = (idx: number) => {
    mutateStory((s) => ({
      ...s,
      stops: s.stops.filter((_, i) => i !== idx),
    }));
    setStopIndex((prev) => Math.max(0, prev - 1));
  };

  const stopPeopleIds = activeStop?.personIds || [];
  const stopPeople = stopPeopleIds
    .map((id) => personMap.get(id))
    .filter((p): p is Person => Boolean(p));

  const handleToggleStopPerson = (personId: string) => {
    if (!activeStop) return;
    const prev = activeStop.personIds || [];
    const next = prev.includes(personId)
      ? prev.filter((id) => id !== personId)
      : [...prev, personId];
    handleUpdateStop(safeStopIndex, {personIds: next});
  };

  const handleReorderStopPeople = (nextIds: string[]) => {
    if (!activeStop) return;
    handleUpdateStop(safeStopIndex, {personIds: nextIds});
  };

  const sortedEvents = useMemo(
    () => [...events].sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [events]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#F7F6F2] overflow-hidden">
      {/* Compact story toolbar */}
      <div className="shrink-0 bg-white border-b border-[#E4E1D9] px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 z-20">
        <div className="flex items-center gap-3 flex-wrap min-w-0">
          <select
            value={activeStory?.id || ''}
            onChange={(e) => {
              setSelectedStoryId(e.target.value);
              setStopIndex(0);
            }}
            className="h-8 px-2.5 bg-[#FAF9F5] border border-[#D8D4C9] rounded-md text-xs font-medium text-[#1B1E23] max-w-[280px] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
          >
            {stories.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.stops.length} stops)
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleCreateStory}
            className="h-8 px-3 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-xs font-medium text-[#1B1E23] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-[#1E3A5F]" />
            <span>New story</span>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {activeStop && (
            <button
              type="button"
              onClick={() => onOpenInAtlas(stopPeopleIds, activeStop.eventId)}
              className="h-8 px-2.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-xs font-medium text-[#1B1E23] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="Open this stop's people and event in the main Atlas view"
            >
              <Compass className="w-3.5 h-3.5 text-[#1E3A5F]" />
              <span className="hidden sm:inline">Open in Atlas</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowHistoricOverlay((v) => !v)}
            className={`h-8 px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              showHistoricOverlay
                ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                : 'bg-white border-[#D8D4C9] text-[#5C616B]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              {showHistoricOverlay && matchedHistoricMap
                ? `${matchedHistoricMap.year} Map`
                : 'Historic map'}
            </span>
          </button>

          <div className="flex items-center p-0.5 bg-[#F2F0EA] rounded-md text-[11px]">
            <button
              type="button"
              onClick={() => setMode('present')}
              className={`px-2.5 py-1 rounded font-medium inline-flex items-center gap-1 cursor-pointer ${
                mode === 'present'
                  ? 'bg-white text-[#1E3A5F] shadow-xs'
                  : 'text-[#5C616B]'
              }`}
            >
              <Play className="w-3 h-3" />
              <span>Present</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('edit')}
              className={`px-2.5 py-1 rounded font-medium inline-flex items-center gap-1 cursor-pointer ${
                mode === 'edit'
                  ? 'bg-white text-[#1E3A5F] shadow-xs'
                  : 'text-[#5C616B]'
              }`}
            >
              <Edit3 className="w-3 h-3" />
              <span>Edit</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main split: Map + synchronized Linear Timeline on left, resizable divider, fixed Story Narrative / Editor on right */}
      <div
        ref={splitContainerRef}
        className="flex-1 min-h-0 min-w-0 flex flex-col lg:flex-row overflow-hidden"
      >
        {/* Left stage */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden divide-y divide-[#E4E1D9]">
          <div className="relative flex-[1.35] min-w-0 min-h-[240px] bg-[#ECEAE3] overflow-hidden">
            <div ref={mapDivRef} className="w-full h-full" />
            {activeStory && activeStory.stops.length > 0 && (
              <div className="absolute top-3 left-3 z-[400] max-w-[calc(100%-24px)] truncate bg-white/95 border border-[#D8D4C9] rounded-md px-3 py-1.5 text-xs text-[#5C616B] shadow-xs">
                Stop <span className="font-mono-nums font-semibold text-[#1E3A5F]">{safeStopIndex + 1}</span> of{' '}
                <span className="font-mono-nums">{activeStory.stops.length}</span>
                {activePlace ? ` · ${activePlace.name}` : ''}
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0 min-h-[190px] max-h-[300px] bg-[#FAF9F5] overflow-hidden">
            <LinearTimeline
              people={people}
              activePersonIds={stopPeopleIds}
              events={events}
              places={places}
              milestones={milestones}
              historyPacks={historyPacks}
              onChangeHistoryPacks={onChangeHistoryPacks}
              historySourceCounts={historySourceCounts}
              selectedEventId={activeStop?.eventId || null}
              role={role}
              allowRowControls={mode === 'edit'}
              onSelectEvent={() => {}}
              onInspectEvent={onInspectEvent}
              onTogglePerson={handleToggleStopPerson}
              onReorderPeople={handleReorderStopPeople}
            />
          </div>
        </div>

        {/* Draggable vertical resize divider (desktop) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize story panel"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="Drag to resize story panel (double-click to reset)"
          onPointerDown={(e) => {
            e.preventDefault();
            setIsDraggingSplit(true);
          }}
          onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          onKeyDown={(e) => {
            const rect = splitContainerRef.current?.getBoundingClientRect();
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setSidebarWidth((w) => clampSidebarWidth(w + 24, rect?.width));
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              setSidebarWidth((w) => clampSidebarWidth(w - 24, rect?.width));
            }
          }}
          className={`hidden lg:flex w-2 shrink-0 cursor-col-resize items-center justify-center border-x border-[#E4E1D9] transition-colors select-none focus:outline-none focus:bg-[#DCE4EE] ${
            isDraggingSplit
              ? 'bg-[#C6D2E0]'
              : 'bg-[#F2F0EA] hover:bg-[#E4E0D5]'
          }`}
        >
          <span
            className={`w-0.5 h-10 rounded-full transition-colors ${
              isDraggingSplit ? 'bg-[#1E3A5F]' : 'bg-[#B9B4A6]'
            }`}
          />
        </div>

        {/* Right panel: Present or Edit (locked to chosen pixel width on desktop) */}
        <aside
          style={
            isDesktopSplit
              ? {width: `${clampSidebarWidth(sidebarWidth, splitContainerRef.current?.clientWidth || undefined)}px`}
              : undefined
          }
          className="shrink-0 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white border-t lg:border-t-0 border-[#E4E1D9]"
        >
          {!activeStory ? (
            <div className="p-6 text-center text-sm text-[#5C616B]">
              Create a story to start planning your journey.
            </div>
          ) : mode === 'present' ? (
            <>
              {/* Story title header & chapter stepper dots */}
              <div className="px-6 py-4 border-b border-[#E4E1D9] space-y-2">
                <h1 className="font-display text-lg font-semibold text-[#1B1E23] leading-snug">
                  {activeStory.title}
                </h1>
                {activeStory.subtitle && (
                  <p className="text-xs text-[#5C616B] leading-relaxed">
                    {activeStory.subtitle}
                  </p>
                )}

                {activeStory.stops.length > 0 && (
                  <div className="pt-2 flex items-center gap-1.5 flex-wrap">
                    {activeStory.stops.map((st, idx) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setStopIndex(idx)}
                        className={`h-6 px-2 rounded text-[11px] font-mono-nums font-medium cursor-pointer transition-colors ${
                          idx === safeStopIndex
                            ? 'bg-[#1E3A5F] text-white'
                            : 'bg-[#F2F0EA] text-[#5C616B] hover:text-[#1B1E23]'
                        }`}
                        title={st.title}
                      >
                        {idx + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Active stop prose */}
              <div className="flex-1 overflow-y-auto px-6 py-6">
                {!activeStop ? (
                  <div className="text-center py-8 space-y-3">
                    <p className="text-sm text-[#5C616B]">
                      This story has no stops yet.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('edit');
                        handleAddStop();
                      }}
                      className="px-4 py-2 rounded-md bg-[#1E3A5F] text-white text-xs font-medium cursor-pointer"
                    >
                      Add first stop
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="text-xs text-[#5C616B] flex items-center gap-2 flex-wrap">
                      <span className="font-mono-nums font-medium text-[#1E3A5F]">
                        Stop {safeStopIndex + 1}
                      </span>
                      {activeStop.yearLabel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-nums">{activeStop.yearLabel}</span>
                        </>
                      )}
                      {activePlace && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{activePlace.name}</span>
                        </>
                      )}
                    </div>

                    <h2 className="font-display text-2xl font-semibold text-[#1B1E23] leading-tight">
                      {activeStop.title}
                    </h2>

                    <p className="text-[15px] text-[#2A2D34] leading-[1.7] whitespace-pre-wrap">
                      {activeStop.narrative || 'No story text added yet. Switch to Edit to write what happened here.'}
                    </p>

                    {(activeStop.media?.length || 0) > 0 && (
                      <div className="pt-2 space-y-3">
                        {activeStop.media!.map((m, mIdx) => (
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

                    {stopPeople.length > 0 && (
                      <div className="pt-4 border-t border-[#EFECE5] space-y-2">
                        <div className="text-xs font-medium text-[#5C616B]">
                          People in this stop
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                          {stopPeople.map((p) => (
                            <span key={p.id} className="inline-flex items-center gap-1.5 text-[#1B1E23]">
                              <span
                                className="w-2 h-2 rounded-full"
                                style={{backgroundColor: p.colorOverride || p.color}}
                              />
                              <span>{p.fullName}</span>
                              <span className="font-mono-nums text-[#8A8F99]">
                                {p.birthYear}–{p.deathYear ?? '…'}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {(activeStop.secondaryPlaceIds?.length || 0) > 0 && (
                      <div className="pt-3 border-t border-[#EFECE5] space-y-1.5">
                        <div className="text-xs font-medium text-[#5C616B]">
                          Also highlighted on map
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#8A601E]">
                          {activeStop.secondaryPlaceIds!.map((sid) => {
                            const sp = placeMap.get(sid);
                            if (!sp) return null;
                            return (
                              <span key={sid} className="inline-flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full border border-dashed border-[#8A601E] bg-white" />
                                <span>{sp.name}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {activeStop.eventId && (
                      <div className="pt-2 text-xs">
                        <button
                          type="button"
                          onClick={() => onInspectEvent(activeStop.eventId!)}
                          className="text-[#1E3A5F] font-medium hover:underline cursor-pointer"
                        >
                          View linked event details
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Big comfortable Previous / Next (or explicit Start over on final stop) */}
              <div className="shrink-0 px-6 py-3.5 border-t border-[#E4E1D9] bg-[#FAF9F5] flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={safeStopIndex <= 0}
                  onClick={() => setStopIndex((i) => Math.max(0, i - 1))}
                  className="h-9 px-3.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#F7F6F2] disabled:opacity-40 text-xs font-medium text-[#1B1E23] inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>
                <span className="text-[11px] text-[#8A8F99]">
                  {activeStory.stops.length > 0 && safeStopIndex >= activeStory.stops.length - 1
                    ? 'End of story'
                    : 'Use ← / → keys'}
                </span>
                {activeStory.stops.length > 0 && safeStopIndex >= activeStory.stops.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setStopIndex(0)}
                    className="h-9 px-4 rounded-md border border-[#1E3A5F] bg-white hover:bg-[#EEF2F6] text-xs font-medium text-[#1E3A5F] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Start over</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!activeStory.stops.length}
                    onClick={() =>
                      setStopIndex((i) => Math.min(activeStory.stops.length - 1, i + 1))
                    }
                    className="h-9 px-4 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </>
          ) : (
            /* Story Editor Mode */
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              <div className="space-y-2.5 pb-4 border-b border-[#E4E1D9]">
                <label className="block font-medium text-[#5C616B]">Story title</label>
                <input
                  type="text"
                  value={activeStory.title}
                  onChange={(e) => mutateStory((s) => ({...s, title: e.target.value}))}
                  className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
                <label className="block font-medium text-[#5C616B]">Trip summary</label>
                <input
                  type="text"
                  value={activeStory.subtitle}
                  onChange={(e) => mutateStory((s) => ({...s, subtitle: e.target.value}))}
                  className="w-full h-8 px-3 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-[#1B1E23]">
                    Stops ({activeStory.stops.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleAddStop}
                    className="h-7 px-2.5 rounded bg-[#1E3A5F] text-white font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add stop</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  {activeStory.stops.map((st, idx) => (
                    <div
                      key={st.id}
                      onClick={() => setStopIndex(idx)}
                      className={`px-3 py-2 rounded-md border flex items-center justify-between gap-2 cursor-pointer ${
                        idx === safeStopIndex
                          ? 'bg-[#EEF2F6] border-[#1E3A5F] text-[#1B1E23]'
                          : 'bg-white border-[#E4E1D9] text-[#5C616B] hover:bg-[#FAF9F5]'
                      }`}
                    >
                      <span className="truncate font-medium">
                        <span className="font-mono-nums mr-1.5">{idx + 1}.</span>
                        {st.title}
                      </span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveStop(idx, -1);
                          }}
                          className="p-1 hover:text-[#1B1E23] cursor-pointer"
                          aria-label="Move stop up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveStop(idx, 1);
                          }}
                          className="p-1 hover:text-[#1B1E23] cursor-pointer"
                          aria-label="Move stop down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteStop(idx);
                          }}
                          className="p-1 hover:text-[#8C3B3B] cursor-pointer"
                          aria-label="Delete stop"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {activeStop && (
                <div className="space-y-3 pt-4 border-t border-[#E4E1D9]">
                  <div className="font-semibold text-sm text-[#1B1E23]">
                    Editing stop {safeStopIndex + 1}
                  </div>

                  <div>
                    <label className="block text-[#5C616B] mb-1">
                      Link an event (auto-fills date, place & people)
                    </label>
                    <select
                      value={activeStop.eventId || ''}
                      onChange={(e) => {
                        const ev = events.find((x) => x.id === e.target.value);
                        if (!ev) {
                          handleUpdateStop(safeStopIndex, {eventId: undefined});
                          return;
                        }
                        handleUpdateStop(safeStopIndex, {
                          eventId: ev.id,
                          placeId: ev.placeId || activeStop.placeId,
                          personIds: Array.from(
                            new Set([...(activeStop.personIds || []), ...ev.personIds])
                          ),
                          yearLabel: ev.startDate.slice(0, 4),
                          title:
                            activeStop.title.startsWith('Stop ')
                              ? ev.title
                              : activeStop.title,
                        });
                      }}
                      className="w-full h-8 px-2 border border-[#D8D4C9] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    >
                      <option value="">None (custom stop)</option>
                      {sortedEvents.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.startDate.slice(0, 4)} · {ev.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-[#5C616B] mb-1">Chapter title</label>
                      <input
                        type="text"
                        value={activeStop.title}
                        onChange={(e) =>
                          handleUpdateStop(safeStopIndex, {title: e.target.value})
                        }
                        className="w-full h-8 px-2.5 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#5C616B] mb-1">Year label</label>
                      <input
                        type="text"
                        value={activeStop.yearLabel || ''}
                        onChange={(e) =>
                          handleUpdateStop(safeStopIndex, {yearLabel: e.target.value})
                        }
                        placeholder="1874"
                        className="w-full h-8 px-2.5 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[#5C616B] mb-1">Stop location</label>
                    <select
                      value={activeStop.placeId || ''}
                      onChange={(e) =>
                        handleUpdateStop(safeStopIndex, {
                          placeId: e.target.value || undefined,
                        })
                      }
                      className="w-full h-8 px-2 border border-[#D8D4C9] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    >
                      <option value="">No map location</option>
                      {sortedPlaces.map((pl) => (
                        <option key={pl.id} value={pl.id}>
                          {pl.name}
                          {pl.lat === null ? ' (no coords)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[#5C616B] mb-1">
                      People on timeline ({stopPeople.length})
                    </label>
                    {stopPeople.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-1.5">
                        {stopPeople.map((p) => (
                          <span
                            key={p.id}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#F2F0EA] border border-[#DFDCD2] text-[#1B1E23] text-[11px]"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{backgroundColor: p.colorOverride || p.color}}
                            />
                            <span className="truncate max-w-[160px]">{p.fullName}</span>
                            <button
                              type="button"
                              onClick={() => handleToggleStopPerson(p.id)}
                              className="text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                              aria-label={`Remove ${p.fullName}`}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <select
                      value=""
                      onChange={(e) => {
                        const pid = e.target.value;
                        if (!pid) return;
                        const prev = activeStop.personIds || [];
                        if (!prev.includes(pid)) {
                          handleUpdateStop(safeStopIndex, {personIds: [...prev, pid]});
                        }
                      }}
                      className="w-full h-8 px-2 border border-[#D8D4C9] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    >
                      <option value="">+ Add person to timeline…</option>
                      {sortedPeople
                        .filter((p) => !(activeStop.personIds || []).includes(p.id))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.fullName} ({p.birthYear}–{p.deathYear ?? '…'})
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[#5C616B] mb-1">
                      Mentioned places (secondary pins on map)
                    </label>
                    {(activeStop.secondaryPlaceIds?.length || 0) > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-1.5">
                        {activeStop.secondaryPlaceIds!.map((sid) => {
                          const sp = placeMap.get(sid);
                          if (!sp) return null;
                          return (
                            <span
                              key={sid}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FAF3E6] border border-[#E5D2AE] text-[#8A601E] text-[11px]"
                            >
                              <span className="truncate max-w-[180px]">{sp.name}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateStop(safeStopIndex, {
                                    secondaryPlaceIds: (
                                      activeStop.secondaryPlaceIds || []
                                    ).filter((id) => id !== sid),
                                  })
                                }
                                className="hover:text-[#1B1E23] cursor-pointer"
                                aria-label={`Remove ${sp.name}`}
                              >
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <select
                      value=""
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        const prev = activeStop.secondaryPlaceIds || [];
                        if (!prev.includes(val)) {
                          handleUpdateStop(safeStopIndex, {
                            secondaryPlaceIds: [...prev, val],
                          });
                        }
                      }}
                      className="w-full h-8 px-2 border border-[#D8D4C9] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    >
                      <option value="">+ Highlight another landmark…</option>
                      {sortedPlaces
                        .filter(
                          (pl) =>
                            pl.lat !== null &&
                            pl.id !== activeStop.placeId &&
                            !(activeStop.secondaryPlaceIds || []).includes(pl.id)
                        )
                        .map((pl) => (
                          <option key={pl.id} value={pl.id}>
                            {pl.name}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[#5C616B] mb-1">Story text</label>
                    <textarea
                      rows={5}
                      value={activeStop.narrative}
                      onChange={(e) =>
                        handleUpdateStop(safeStopIndex, {narrative: e.target.value})
                      }
                      placeholder="Write what happened here for your cousin or reader…"
                      className="w-full px-3 py-2 border border-[#D8D4C9] rounded-md leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>

                  {/* Photos & Gramps certificate crops */}
                  <div className="pt-3 border-t border-[#E4E1D9] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-medium text-[#1B1E23]">
                        Photos & certificate crops ({activeStop.media?.length || 0})
                      </label>
                      {!grampsSession && grampsMedia.length > 0 && (
                        <span className="text-[10px] text-[#8A601E]">
                          Reconnect Gramps to view
                        </span>
                      )}
                    </div>

                    {(activeStop.media || []).map((m, mIdx) => {
                      const rect = m.rect || [0, 0, 100, 100];
                      const cropOpen = editingCropIdx === mIdx;
                      return (
                        <div
                          key={`${m.id}-${mIdx}`}
                          className="p-2.5 rounded-md border border-[#E4E1D9] bg-[#FAF9F5] space-y-2"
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
                                  const next = [...(activeStop.media || [])];
                                  next[mIdx] = {...m, title: e.target.value};
                                  handleUpdateStop(safeStopIndex, {media: next});
                                }}
                                className="w-full h-7 px-2 bg-white border border-[#D8D4C9] rounded text-[11px] focus:outline-none focus:ring-1 focus:ring-[#1E3A5F]"
                              />
                              <div className="flex items-center gap-3 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingCropIdx(cropOpen ? null : mIdx)
                                  }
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
                                    const next = (activeStop.media || []).filter(
                                      (_, i) => i !== mIdx
                                    );
                                    handleUpdateStop(safeStopIndex, {media: next});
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
                            <div className="pt-2 border-t border-[#E4E1D9] space-y-2 text-[10px]">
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
                                      const next = [...(activeStop.media || [])];
                                      next[mIdx] = {...m, rect: preset.r};
                                      handleUpdateStop(safeStopIndex, {media: next});
                                    }}
                                    className="px-2 py-0.5 rounded border border-[#D8D4C9] bg-white hover:bg-[#EEF2F6] text-[#5C616B] cursor-pointer"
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
                                          const nr: [number, number, number, number] = [
                                            ...rect,
                                          ] as [number, number, number, number];
                                          nr[rIdx] = val;
                                          if (nr[2] <= nr[0] + 4) {
                                            if (rIdx === 0) nr[2] = Math.min(100, nr[0] + 5);
                                            else nr[0] = Math.max(0, nr[2] - 5);
                                          }
                                          if (nr[3] <= nr[1] + 4) {
                                            if (rIdx === 1) nr[3] = Math.min(100, nr[1] + 5);
                                            else nr[1] = Math.max(0, nr[3] - 5);
                                          }
                                          const next = [...(activeStop.media || [])];
                                          next[mIdx] = {...m, rect: nr};
                                          handleUpdateStop(safeStopIndex, {media: next});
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
                            const linkedEv = activeStop.eventId
                              ? eventMap.get(activeStop.eventId)
                              : undefined;
                            const eventRef = linkedEv?.mediaRefs?.find(
                              (r) => r.id === mid
                            );
                            const nextItem: MediaAttachment = {
                              ...chosen,
                              rect: eventRef?.rect,
                            };
                            handleUpdateStop(safeStopIndex, {
                              media: [...(activeStop.media || []), nextItem],
                            });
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
                        <Plus className="w-3 h-3 text-[#1E3A5F]" />
                        <span>Upload</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = () => {
                              if (typeof reader.result !== 'string') return;
                              const nextItem: MediaAttachment = {
                                id: `local-${Date.now()}`,
                                title: file.name.replace(/\.[^.]+$/, ''),
                                mime: file.type || 'image/jpeg',
                                url: reader.result,
                              };
                              handleUpdateStop(safeStopIndex, {
                                media: [...(activeStop.media || []), nextItem],
                              });
                            };
                            reader.readAsDataURL(file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Lightbox for inspecting attached story photos & certificate scans */}
      {lightboxMedia && (
        <div
          className="fixed inset-0 z-[1100] bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-6"
          onClick={() => setLightboxMedia(null)}
        >
          <div
            className="max-w-4xl max-h-[88vh] bg-white rounded-xl overflow-hidden shadow-2xl border border-[#D8D4C9] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-[#E4E1D9] flex items-center justify-between gap-4 text-xs">
              <span className="font-medium text-[#1B1E23] truncate">
                {lightboxMedia.title}
                {lightboxMedia.rect ? ' (cropped region)' : ''}
              </span>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                className="text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-3 bg-[#FAF9F5] overflow-auto flex items-center justify-center">
              <GrampsMediaImage
                media={lightboxMedia}
                session={grampsSession}
                className="max-h-[76vh] max-w-full object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
