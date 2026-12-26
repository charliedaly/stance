import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeftRight,
  Columns2,
  Edit3,
  Eye,
  Plus,
  Rows2,
  Search,
  X,
} from 'lucide-react';
import type {
  AtlasLayout,
  DossierTarget,
  EntityDossier,
  GenealogyDataset,
  GrampsNote,
  GrampsSession,
  HistoricMapLayer,
  LifeEvent,
  MediaAttachment,
  PendingGrampsChange,
  Person,
  Place,
  HistoricalMilestone,
  Story,
  TreeViewPrefs,
  UserRole,
  ViewTab,
  WorkspacePrefs,
} from './types/genealogy';
import {
  deleteDossierFromGramps,
  deleteEventFromGramps,
  deleteStoryFromGramps,
  DOSSIER_NOTE_TYPE,
  extractDossiersFromNotes,
  extractHistoryMilestonesFromNotes,
  extractStoriesFromNotes,
  extractWorkspaceStateFromNotes,
  fetchFromGrampsWeb,
  HISTORY_NOTE_TYPE,
  clearSavedGrampsSession,
  loadSavedGrampsPrefs,
  loadSavedGrampsSession,
  refreshGrampsAccessToken,
  saveDossierToGramps,
  saveEventToGramps,
  saveGrampsPrefs,
  saveHistoryMilestonesToGramps,
  saveMediaToGramps,
  saveNoteToGramps,
  savePersonToGramps,
  savePlaceToGramps,
  saveStoryToGramps,
  saveWorkspaceStateToGramps,
  STORY_NOTE_TYPE,
  syncMediaLinkInGramps,
  syncPersonNoteLinkInGramps,
  WORKSPACE_NOTE_TYPE,
} from './services/grampsClient';
import {
  clearCachedDataset,
  loadCachedDataset,
  saveCachedDataset,
} from './services/datasetCache';
import {buildWrittenDossierKeySet} from './utils/dossierMentions';
import {DossierDrawer} from './components/DossierDrawer';
import type {DraftNoteItem} from './components/NotesEditor';
import {MediaInspector, type SaveMediaPayload} from './components/MediaInspector';
import {
  BUILTIN_HISTORIC_MAPS,
  CORK_MILESTONES,
  HISTORICAL_MILESTONES,
  IRELAND_MILESTONES,
  SAMPLE_DATASET,
  SAMPLE_STORIES,
} from './data/sampleFamily';
import {
  EVENT_TYPE_META,
  formatEventDate,
  parseDateToDecimalYear,
} from './utils/eventIcons';
import {Header} from './components/Header';
import {AtlasMap} from './components/AtlasMap';
import {LinearTimeline} from './components/LinearTimeline';
import {StoryView} from './components/StoryView';
import {FamilyTreeView} from './components/FamilyTreeView';
import {EventModal} from './components/EventModal';
import {PersonModal} from './components/PersonModal';
import {PlaceModal} from './components/PlaceModal';
import {MapPrepStudio} from './components/MapPrepStudio';
import {ArchiveView, type HistoryPackPrefs} from './components/ArchiveView';
import {GrampsModal} from './components/GrampsModal';

const STORAGE_DATASET_KEY = 'chronoatlas_dataset_v2';
const STORAGE_MAPS_KEY = 'chronoatlas_custom_maps_v1';
const STORAGE_LAYOUT_KEY = 'chronoatlas_layout_v1';
const STORAGE_STORIES_KEY = 'chronoatlas_stories_v1';
const STORAGE_ACTIVE_PEOPLE_KEY = 'chronoatlas_active_people_v1';
const STORAGE_TREE_PEOPLE_KEY = 'chronoatlas_tree_people_v1';
const STORAGE_PENDING_KEY = 'chronoatlas_pending_changes_v1';
const STORAGE_VIEW_STATE_KEY = 'chronoatlas_session_view_v1';
const STORAGE_HISTORY_PACKS_KEY = 'chronoatlas_history_packs_v1';
const STORAGE_CUSTOM_HISTORY_KEY = 'chronoatlas_custom_history_v1';
const STORAGE_TREE_PREFS_KEY = 'chronoatlas_tree_prefs_v1';
const STORAGE_SHOW_HISTORY_KEY = 'chronoatlas_show_history_v1';
const STORAGE_ATLAS_OVERLAY_KEY = 'chronoatlas_atlas_overlay_v1';
const STORAGE_DOSSIERS_KEY = 'chronoatlas_dossiers_v1';

const DEFAULT_TREE_PREFS: TreeViewPrefs = {
  layoutMode: 'generations',
  colorMode: 'surname',
  scopeMode: 'selected',
  includeDescendants: false,
  lensEnabled: true,
};

function loadInitialTreePrefs(): TreeViewPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_TREE_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<TreeViewPrefs>;
      return {
        layoutMode:
          p.layoutMode === 'generations' || p.layoutMode === 'radial' || p.layoutMode === 'force'
            ? p.layoutMode
            : DEFAULT_TREE_PREFS.layoutMode,
        colorMode:
          p.colorMode === 'surname' ||
          p.colorMode === 'religion' ||
          p.colorMode === 'branch' ||
          p.colorMode === 'generation'
            ? p.colorMode
            : DEFAULT_TREE_PREFS.colorMode,
        scopeMode:
          p.scopeMode === 'all' || p.scopeMode === 'selected' || p.scopeMode === 'path'
            ? p.scopeMode
            : DEFAULT_TREE_PREFS.scopeMode,
        includeDescendants:
          typeof p.includeDescendants === 'boolean'
            ? p.includeDescendants
            : DEFAULT_TREE_PREFS.includeDescendants,
        lensEnabled:
          typeof p.lensEnabled === 'boolean' ? p.lensEnabled : DEFAULT_TREE_PREFS.lensEnabled,
      };
    }
  } catch {
    // ignore invalid cache
  }
  return DEFAULT_TREE_PREFS;
}

function loadInitialShowHistorical(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_SHOW_HISTORY_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    // Migrate from existing LinearTimeline prefs on first upgrade
    const legacy = localStorage.getItem('chronoatlas_timeline_prefs_v1');
    if (legacy) {
      const parsed = JSON.parse(legacy) as {showHistorical?: unknown};
      if (typeof parsed.showHistorical === 'boolean') return parsed.showHistorical;
    }
  } catch {
    // ignore invalid cache
  }
  return true;
}

function loadInitialAtlasOverlayMode(): string {
  try {
    const raw = localStorage.getItem(STORAGE_ATLAS_OVERLAY_KEY);
    if (raw && raw.trim()) return raw;
  } catch {
    // ignore invalid cache
  }
  return 'auto';
}

function loadInitialHistoryPacks(): HistoryPackPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_HISTORY_PACKS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<HistoryPackPrefs>;
      return {
        general: typeof p.general === 'boolean' ? p.general : true,
        ireland: typeof p.ireland === 'boolean' ? p.ireland : true,
        cork: typeof p.cork === 'boolean' ? p.cork : true,
        custom: typeof p.custom === 'boolean' ? p.custom : true,
      };
    }
  } catch {
    // ignore invalid cache
  }
  return {general: true, ireland: true, cork: true, custom: true};
}

function loadInitialCustomMilestones(): HistoricalMilestone[] {
  try {
    const raw = localStorage.getItem(STORAGE_CUSTOM_HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as HistoricalMilestone[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore invalid cache
  }
  return [];
}

interface SavedViewState {
  activeTab: ViewTab;
  anchorPersonId: string;
  selectedEventId: string | null;
}

const VALID_TABS = new Set<ViewTab>([
  'atlas',
  'spiral',
  'stories',
  'tree',
  'mapprep',
  'archive',
]);

function loadInitialViewState(ds: GenealogyDataset): SavedViewState {
  const defaultAnchor = ds.people.some((p) => p.id === 'I0001')
    ? 'I0001'
    : ds.people[0]?.id || '';
  const defaultEvent = ds.events.some((e) => e.id === 'E006')
    ? 'E006'
    : ds.events[0]?.id || null;
  try {
    const raw = localStorage.getItem(STORAGE_VIEW_STATE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<SavedViewState>;
      const activeTab: ViewTab =
        p.activeTab && VALID_TABS.has(p.activeTab) ? p.activeTab : 'atlas';
      const anchorPersonId =
        typeof p.anchorPersonId === 'string' &&
        ds.people.some((person) => person.id === p.anchorPersonId)
          ? p.anchorPersonId
          : defaultAnchor;
      const selectedEventId =
        p.selectedEventId === null
          ? null
          : typeof p.selectedEventId === 'string' &&
            ds.events.some((ev) => ev.id === p.selectedEventId)
          ? p.selectedEventId
          : defaultEvent;
      return {activeTab, anchorPersonId, selectedEventId};
    }
  } catch {
    // ignore invalid cache
  }
  return {
    activeTab: 'atlas',
    anchorPersonId: defaultAnchor,
    selectedEventId: defaultEvent,
  };
}

interface QueuedEventSavePayload {
  event: LifeEvent;
  isNew: boolean;
  newPlace?: Place;
  draftNotes?: DraftNoteItem[];
  prevLinkedByNote?: Record<string, string[]>;
}

interface QueuedPersonSavePayload {
  person: Person;
  draftNotes?: DraftNoteItem[];
  prevLinkedByNote?: Record<string, string[]>;
}

interface QueuedEventDeletePayload {
  eventId: string;
}

interface QueuedMediaSavePayload {
  media: MediaAttachment;
  draftNotes?: DraftNoteItem[];
  prevLinkedByNote?: Record<string, string[]>;
  linkedEventIds: string[];
  linkedPersonIds: string[];
  prevEventIds: string[];
  prevPersonIds: string[];
  applyCropToLinks: boolean;
}

interface QueuedStorySavePayload {
  story: Story;
}

interface QueuedStoryDeletePayload {
  grampsNoteHandle: string;
  title: string;
}

function loadInitialPendingChanges(): PendingGrampsChange[] {
  try {
    const raw = localStorage.getItem(STORAGE_PENDING_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PendingGrampsChange[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore invalid cache
  }
  return [];
}

interface SavedLayoutPrefs {
  atlasLayout: AtlasLayout;
  swapped: boolean;
  splitRatio: number;
}

const DEFAULT_LAYOUT: SavedLayoutPrefs = {
  atlasLayout: 'stacked',
  swapped: false,
  splitRatio: 0.56,
};

function loadInitialDataset(): GenealogyDataset {
  try {
    const raw = localStorage.getItem(STORAGE_DATASET_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as GenealogyDataset;
      if (parsed?.people?.length && parsed?.events?.length) {
        return parsed;
      }
    }
  } catch {
    // ignore invalid cache
  }
  return SAMPLE_DATASET;
}

function loadInitialCustomMaps(): HistoricMapLayer[] {
  try {
    const raw = localStorage.getItem(STORAGE_MAPS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as HistoricMapLayer[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore invalid cache
  }
  return [];
}

function loadLayoutPrefs(): SavedLayoutPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_LAYOUT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedLayoutPrefs>;
      return {
        atlasLayout:
          parsed.atlasLayout === 'side' || parsed.atlasLayout === 'stacked'
            ? parsed.atlasLayout
            : DEFAULT_LAYOUT.atlasLayout,
        swapped: Boolean(parsed.swapped),
        splitRatio:
          typeof parsed.splitRatio === 'number' &&
          parsed.splitRatio >= 0.22 &&
          parsed.splitRatio <= 0.78
            ? parsed.splitRatio
            : DEFAULT_LAYOUT.splitRatio,
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_LAYOUT;
}

function loadInitialDossiers(): Record<string, EntityDossier> {
  try {
    const raw = localStorage.getItem(STORAGE_DOSSIERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, EntityDossier>;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

function loadInitialStories(): Story[] {
  try {
    const raw = localStorage.getItem(STORAGE_STORIES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Story[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Hydrate newly added secondaryPlaceIds onto cached sample Stop 2 without overwriting user edits
        const sampleStop2 = SAMPLE_STORIES[0]?.stops.find((s) => s.id === 'stop-2');
        return parsed.map((story) => {
          if (story.id !== 'story-london-walk' || !sampleStop2?.secondaryPlaceIds) {
            return story;
          }
          return {
            ...story,
            stops: story.stops.map((st) =>
              st.id === 'stop-2' && !st.secondaryPlaceIds?.length
                ? {...st, secondaryPlaceIds: sampleStop2.secondaryPlaceIds}
                : st
            ),
          };
        });
      }
    }
  } catch {
    // ignore
  }
  return SAMPLE_STORIES;
}

function loadInitialActivePersonIds(ds: GenealogyDataset): string[] {
  const validSet = new Set(ds.people.map((p) => p.id));
  try {
    const raw = localStorage.getItem(STORAGE_ACTIVE_PEOPLE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((id) => validSet.has(id));
        if (filtered.length > 0) return filtered;
      }
    }
  } catch {
    // ignore
  }
  const defaults = ['I0001', 'I0002', 'I0003', 'I0009'].filter((id) =>
    validSet.has(id)
  );
  if (defaults.length > 0) return defaults;
  // Pick up to 3 people who have the most recorded events so real Gramps trees open usefully
  const eventCounts = new Map<string, number>();
  for (const ev of ds.events) {
    for (const pid of ev.personIds) {
      eventCounts.set(pid, (eventCounts.get(pid) || 0) + 1);
    }
  }
  return [...ds.people]
    .sort((a, b) => (eventCounts.get(b.id) || 0) - (eventCounts.get(a.id) || 0))
    .slice(0, 3)
    .map((p) => p.id);
}

function loadInitialTreePersonIds(
  ds: GenealogyDataset,
  fallbackActive: string[]
): string[] {
  const validSet = new Set(ds.people.map((p) => p.id));
  try {
    const raw = localStorage.getItem(STORAGE_TREE_PEOPLE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed)) {
        return parsed.filter((id) => validSet.has(id));
      }
    }
  } catch {
    // ignore
  }
  return fallbackActive;
}

export default function App() {
  const initialDataset = useMemo(loadInitialDataset, []);
  const [dataset, setDataset] = useState<GenealogyDataset>(initialDataset);
  const [customMaps, setCustomMaps] = useState<HistoricMapLayer[]>(
    loadInitialCustomMaps
  );
  const [stories, setStories] = useState<Story[]>(loadInitialStories);
  const storiesRef = useRef<Story[]>(stories);
  useEffect(() => {
    storiesRef.current = stories;
  }, [stories]);
  const [dossiers, setDossiers] = useState<Record<string, EntityDossier>>(
    loadInitialDossiers
  );
  const dossiersRef = useRef<Record<string, EntityDossier>>(dossiers);
  useEffect(() => {
    dossiersRef.current = dossiers;
  }, [dossiers]);
  const dossierSaveTimersRef = useRef<Map<string, number>>(new Map());
  const dossierKeys = useMemo(() => buildWrittenDossierKeySet(dossiers), [dossiers]);
  const [dossierStack, setDossierStack] = useState<DossierTarget[]>([]);
  const [storyJumpRequest, setStoryJumpRequest] = useState<{
    storyId: string;
    stopIndex: number;
    nonce: number;
  } | null>(null);
  const handleOpenDossier = useCallback((target: DossierTarget) => {
    setDossierStack([target]);
  }, []);
  const handleNavigateDossier = useCallback((target: DossierTarget) => {
    setDossierStack((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.kind === target.kind && last.id === target.id) return prev;
      return [...prev, target];
    });
  }, []);
  const [historyPacks, setHistoryPacks] = useState<HistoryPackPrefs>(
    loadInitialHistoryPacks
  );
  const [showHistoricalTimeline, setShowHistoricalTimeline] = useState<boolean>(
    loadInitialShowHistorical
  );
  const [treePrefs, setTreePrefs] = useState<TreeViewPrefs>(loadInitialTreePrefs);
  const [customMilestones, setCustomMilestones] = useState<HistoricalMilestone[]>(
    loadInitialCustomMilestones
  );
  const [historyNoteHandle, setHistoryNoteHandle] = useState<string | null>(null);
  const historyNoteHandleRef = useRef<string | null>(null);
  useEffect(() => {
    historyNoteHandleRef.current = historyNoteHandle;
  }, [historyNoteHandle]);
  const historySaveTimerRef = useRef<number | null>(null);
  const [workspaceNoteHandle, setWorkspaceNoteHandle] = useState<string | null>(() =>
    extractWorkspaceStateFromNotes(initialDataset.notesCatalog).noteHandle
  );
  const workspaceNoteHandleRef = useRef<string | null>(workspaceNoteHandle);
  useEffect(() => {
    workspaceNoteHandleRef.current = workspaceNoteHandle;
  }, [workspaceNoteHandle]);
  const workspaceSaveTimerRef = useRef<number | null>(null);
  const skipNextWorkspaceSyncRef = useRef(true);
  const workspaceReadyToSyncRef = useRef(false);
  const oversizedMapWarnedRef = useRef(false);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HISTORY_PACKS_KEY, JSON.stringify(historyPacks));
    } catch {
      // ignore storage quota errors
    }
  }, [historyPacks]);
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_SHOW_HISTORY_KEY,
        String(showHistoricalTimeline)
      );
    } catch {
      // ignore storage quota errors
    }
  }, [showHistoricalTimeline]);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TREE_PREFS_KEY, JSON.stringify(treePrefs));
    } catch {
      // ignore storage quota errors
    }
  }, [treePrefs]);
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_CUSTOM_HISTORY_KEY,
        JSON.stringify(customMilestones)
      );
    } catch {
      // ignore storage quota errors
    }
  }, [customMilestones]);
  const historySourceCounts = useMemo<Record<keyof HistoryPackPrefs, number>>(
    () => ({
      cork:
        CORK_MILESTONES.length +
        customMilestones.filter((m) => m.pack === 'cork').length,
      ireland:
        IRELAND_MILESTONES.length +
        customMilestones.filter((m) => m.pack === 'ireland').length,
      general:
        HISTORICAL_MILESTONES.length +
        customMilestones.filter((m) => m.pack === 'general').length,
      custom: customMilestones.filter((m) => !m.pack || m.pack === 'custom').length,
    }),
    [customMilestones]
  );
  const activeMilestones = useMemo(() => {
    const list: HistoricalMilestone[] = [
      ...(historyPacks.general ? HISTORICAL_MILESTONES : []),
      ...(historyPacks.ireland ? IRELAND_MILESTONES : []),
      ...(historyPacks.cork ? CORK_MILESTONES : []),
      ...customMilestones.filter((m) => historyPacks[m.pack || 'custom']),
    ];
    return list.sort((a, b) => a.year - b.year);
  }, [historyPacks, customMilestones]);
  const storySaveTimersRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    const timers = storySaveTimersRef.current;
    return () => {
      for (const id of timers.values()) {
        window.clearTimeout(id);
      }
      timers.clear();
    };
  }, []);
  const initialViewState = useMemo(
    () => loadInitialViewState(initialDataset),
    [initialDataset]
  );
  const [activeTab, setActiveTab] = useState<ViewTab>(initialViewState.activeTab);
  const [role, setRole] = useState<UserRole>('editor');
  // Gramps live session tokens are kept strictly in React memory (never persisted to browser storage)
  const [grampsSession, setGrampsSession] = useState<GrampsSession | null>(null);
  const grampsSessionRef = useRef<GrampsSession | null>(null);
  useEffect(() => {
    grampsSessionRef.current = grampsSession;
  }, [grampsSession]);

  // Pending unsynced edits queue (stores only non-sensitive record diffs — never tokens/passwords)
  const [pendingChanges, setPendingChanges] = useState<PendingGrampsChange[]>(
    loadInitialPendingChanges
  );
  const pendingChangesRef = useRef<PendingGrampsChange[]>(pendingChanges);
  useEffect(() => {
    pendingChangesRef.current = pendingChanges;
  }, [pendingChanges]);

  const [toast, setToast] = useState<{
    kind: 'ok' | 'err';
    text: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);

  const showToast = useCallback(
    (
      kind: 'ok' | 'err',
      text: string,
      action?: {label: string; onAction: () => void}
    ) => {
      setToast({
        kind,
        text,
        actionLabel: action?.label,
        onAction: action?.onAction,
      });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const ms = toast.kind === 'err' ? 8500 : 3200;
    const id = window.setTimeout(() => setToast(null), ms);
    return () => window.clearTimeout(id);
  }, [toast]);

  const isDemoDataset = (ds: GenealogyDataset): boolean =>
    ds.sourceLabel === SAMPLE_DATASET.sourceLabel;
  const datasetRef = useRef<GenealogyDataset>(dataset);
  useEffect(() => {
    datasetRef.current = dataset;
  }, [dataset]);
  const expectSavedArchiveRef = useRef<boolean>(
    isDemoDataset(initialDataset) &&
      Boolean(loadSavedGrampsSession() || loadSavedGrampsPrefs()?.wasConnected)
  );
  const idbHydrateDoneRef = useRef<boolean>(!isDemoDataset(initialDataset));
  const [idbHydrated, setIdbHydrated] = useState<boolean>(!isDemoDataset(initialDataset));

  // If localStorage couldn't hold a large Gramps tree (5MB quota), restore from IndexedDB
  useEffect(() => {
    if (!isDemoDataset(initialDataset)) return;
    let cancelled = false;
    loadCachedDataset().then((cached) => {
      if (cancelled) return;
      idbHydrateDoneRef.current = true;
      setIdbHydrated(true);
      if (!cached) return;
      // Don't clobber a freshly synced live session
      if (!isDemoDataset(datasetRef.current)) return;
      const validIds = new Set(cached.people.map((p) => p.id));
      let nextActive: string[] = [];
      let nextTree: string[] = [];
      let savedAnchor = '';
      let savedEventId: string | null | undefined;
      try {
        const rawA = localStorage.getItem(STORAGE_ACTIVE_PEOPLE_KEY);
        if (rawA) {
          const parsed = JSON.parse(rawA);
          if (Array.isArray(parsed)) nextActive = parsed.filter((id) => validIds.has(id));
        }
        const rawT = localStorage.getItem(STORAGE_TREE_PEOPLE_KEY);
        if (rawT) {
          const parsed = JSON.parse(rawT);
          if (Array.isArray(parsed)) nextTree = parsed.filter((id) => validIds.has(id));
        }
        const rawV = localStorage.getItem(STORAGE_VIEW_STATE_KEY);
        if (rawV) {
          const parsed = JSON.parse(rawV) as Partial<SavedViewState>;
          if (typeof parsed.anchorPersonId === 'string' && validIds.has(parsed.anchorPersonId)) {
            savedAnchor = parsed.anchorPersonId;
          }
          if (
            parsed.selectedEventId === null ||
            (typeof parsed.selectedEventId === 'string' &&
              cached.events.some((ev) => ev.id === parsed.selectedEventId))
          ) {
            savedEventId = parsed.selectedEventId;
          }
        }
      } catch {
        // ignore
      }
      const grampsStories = extractStoriesFromNotes(cached.notesCatalog);
      if (grampsStories.length > 0) {
        const grampsIds = new Set(grampsStories.map((s) => s.id));
        const localOnly = storiesRef.current.filter(
          (s) => !grampsIds.has(s.id) && s.id !== 'story-london-walk'
        );
        setStories([...grampsStories, ...localOnly]);
      }
      const grampsDossiers = extractDossiersFromNotes(cached.notesCatalog);
      if (Object.keys(grampsDossiers).length > 0) {
        setDossiers((prev) => ({...prev, ...grampsDossiers}));
      }
      const grampsHistory = extractHistoryMilestonesFromNotes(cached.notesCatalog);
      if (grampsHistory.noteHandle) {
        setHistoryNoteHandle(grampsHistory.noteHandle);
        setCustomMilestones(grampsHistory.milestones);
      }
      const ws = extractWorkspaceStateFromNotes(cached.notesCatalog);
      if (ws.noteHandle) setWorkspaceNoteHandle(ws.noteHandle);
      if (ws.customMaps) {
        setCustomMaps((prev) => {
          const remoteIds = new Set(ws.customMaps!.map((m) => m.id));
          const localOversized = prev.filter(
            (m) =>
              !remoteIds.has(m.id) &&
              typeof m.imageUrl === 'string' &&
              m.imageUrl.startsWith('data:') &&
              !m.tileUrlTemplate
          );
          return [...ws.customMaps!, ...localOversized];
        });
      }
      if (nextActive.length === 0 && ws.activePersonIds) {
        nextActive = ws.activePersonIds.filter((id) => validIds.has(id));
      }
      if (nextActive.length === 0) {
        const eventCounts = new Map<string, number>();
        for (const ev of cached.events) {
          for (const pid of ev.personIds) {
            eventCounts.set(pid, (eventCounts.get(pid) || 0) + 1);
          }
        }
        nextActive = [...cached.people]
          .sort((a, b) => (eventCounts.get(b.id) || 0) - (eventCounts.get(a.id) || 0))
          .slice(0, 3)
          .map((p) => p.id);
      }
      if (nextTree.length === 0 && ws.treePersonIds) {
        nextTree = ws.treePersonIds.filter((id) => validIds.has(id));
      }
      skipNextWorkspaceSyncRef.current = true;
      setDataset(cached);
      if (nextActive.length > 0) setActivePersonIds(nextActive);
      if (nextTree.length > 0) setTreePersonIds(nextTree);
      setAnchorPersonId(
        savedAnchor || nextActive[0] || cached.people[0]?.id || ''
      );
      setSelectedEventId(
        savedEventId !== undefined ? savedEventId : cached.events[0]?.id || null
      );
      if (grampsSessionRef.current) {
        workspaceReadyToSyncRef.current = true;
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialDataset]);

  // Auto-reconnect on reload when user explicitly opted in to saving a refresh token
  useEffect(() => {
    const saved = loadSavedGrampsSession();
    if (!saved || grampsSessionRef.current) return;
    let cancelled = false;
    refreshGrampsAccessToken(saved.baseUrl, saved.refreshToken)
      .then(async (freshToken) => {
        if (cancelled) return;
        const restored: GrampsSession = {
          baseUrl: saved.baseUrl,
          token: freshToken,
          refreshToken: saved.refreshToken,
          lastRefreshedAt: Date.now(),
        };
        grampsSessionRef.current = restored;
        setGrampsSession(restored);

        // If our local cache missed (still on demo sample), pull the real Gramps archive right away
        // and do NOT enable workspace sync until the real archive is loaded.
        const currentIsDemo = isDemoDataset(datasetRef.current);
        if (currentIsDemo) {
          const cached = await loadCachedDataset();
          if (cancelled) return;
          if (cached) {
            handleLoadDataset(cached, restored);
            showToast('ok', 'Reconnected to Gramps Web automatically.');
            return;
          }
          try {
            showToast('ok', 'Reconnected to Gramps Web — restoring your archive…');
            const freshDs = await fetchFromGrampsWeb(
              restored.baseUrl,
              restored.token,
              () => {},
              restored.refreshToken,
              (nextTok) => {
                restored.token = nextTok;
                restored.lastRefreshedAt = Date.now();
              }
            );
            if (cancelled) return;
            handleLoadDataset(freshDs, restored);
            showToast('ok', 'Restored your Gramps Web archive.');
          } catch (err) {
            if (cancelled) return;
            const msg = err instanceof Error ? err.message : 'Unable to fetch Gramps archive.';
            showToast('err', `Reconnected, but couldn't load archive — ${msg}`);
          }
          return;
        }

        workspaceReadyToSyncRef.current = true;
        skipNextWorkspaceSyncRef.current = false;
        showToast('ok', 'Reconnected to Gramps Web automatically.');
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to reach Gramps Web.';
        if (/401|403|rejected/i.test(msg)) {
          clearSavedGrampsSession();
          const prefs = loadSavedGrampsPrefs();
          if (prefs) {
            saveGrampsPrefs({...prefs, wasConnected: false});
          }
          showToast(
            'err',
            'Saved Gramps sign-in expired — please reconnect.',
            {label: 'Reconnect', onAction: () => setShowGrampsModal(true)}
          );
        } else {
          showToast(
            'err',
            `Couldn't auto-reconnect to Gramps Web — ${msg}`,
            {label: 'Reconnect', onAction: () => setShowGrampsModal(true)}
          );
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showToast]);

  // Proactively refresh Gramps access token every 12 minutes while a refresh token is held in memory
  useEffect(() => {
    if (!grampsSession?.refreshToken) return;
    const intervalMs = 12 * 60 * 1000;
    const timer = window.setInterval(() => {
      const current = grampsSessionRef.current;
      if (!current?.refreshToken) return;
      refreshGrampsAccessToken(current.baseUrl, current.refreshToken)
        .then((freshToken) => {
          setGrampsSession((prev) =>
            prev
              ? {...prev, token: freshToken, lastRefreshedAt: Date.now()}
              : prev
          );
        })
        .catch(() => {
          // Silent on background failure; 401 retry on next real request handles recovery
        });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [grampsSession?.baseUrl, grampsSession?.refreshToken]);

  const handleTokenRefreshed = useCallback((freshToken: string) => {
    setGrampsSession((prev) => {
      if (!prev) return prev;
      const next = {...prev, token: freshToken, lastRefreshedAt: Date.now()};
      grampsSessionRef.current = next;
      return next;
    });
  }, []);

  const initialLayout = useMemo(loadLayoutPrefs, []);
  const [atlasLayout, setAtlasLayout] = useState<AtlasLayout>(
    initialLayout.atlasLayout
  );
  const [swapped, setSwapped] = useState<boolean>(initialLayout.swapped);
  const [splitRatio, setSplitRatio] = useState<number>(initialLayout.splitRatio);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const initialActivePersonIds = useMemo(
    () => loadInitialActivePersonIds(initialDataset),
    [initialDataset]
  );
  const [activePersonIds, setActivePersonIds] = useState<string[]>(
    initialActivePersonIds
  );
  const [treePersonIds, setTreePersonIds] = useState<string[]>(() =>
    loadInitialTreePersonIds(initialDataset, initialActivePersonIds)
  );

  const [anchorPersonId, setAnchorPersonId] = useState<string>(
    initialViewState.anchorPersonId
  );

  const [selectedEventId, setSelectedEventId] = useState<string | null>(
    initialViewState.selectedEventId
  );

  useEffect(() => {
    if (!idbHydrated) return;
    try {
      const state: SavedViewState = {
        activeTab,
        anchorPersonId,
        selectedEventId,
      };
      localStorage.setItem(STORAGE_VIEW_STATE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }, [activeTab, anchorPersonId, selectedEventId, idbHydrated]);

  const [inspectedEventId, setInspectedEventId] = useState<string | null>(null);
  const [inspectedPersonId, setInspectedPersonId] = useState<string | null>(null);
  const [inspectedMediaId, setInspectedMediaId] = useState<string | null>(null);
  const [editingPlaceId, setEditingPlaceId] = useState<string | null>(null);
  const [fitPersonRequest, setFitPersonRequest] = useState<{
    personId: string;
    nonce: number;
  } | null>(null);
  const [atlasOverlayMode, setAtlasOverlayMode] = useState<string>(
    loadInitialAtlasOverlayMode
  );
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ATLAS_OVERLAY_KEY, atlasOverlayMode);
    } catch {
      // ignore storage quota errors
    }
  }, [atlasOverlayMode]);
  const [focusMapLayerRequest, setFocusMapLayerRequest] = useState<{
    layerId: string;
    nonce: number;
  } | null>(null);
  const [isCreatingEvent, setIsCreatingEvent] = useState(false);
  const [createEventDraft, setCreateEventDraft] = useState<{
    personId?: string;
    year?: string;
  }>({});
  const [showGrampsModal, setShowGrampsModal] = useState(false);

  // Search autocomplete state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const historicMaps = useMemo(
    () => [...BUILTIN_HISTORIC_MAPS, ...customMaps],
    [customMaps]
  );

  useEffect(() => {
    // Wait until IndexedDB hydration check finishes before overwriting persisted dataset cache
    if (!idbHydrated && isDemoDataset(dataset)) return;
    if (!isDemoDataset(dataset)) {
      saveCachedDataset(dataset);
    }
    try {
      localStorage.setItem(STORAGE_DATASET_KEY, JSON.stringify(dataset));
    } catch {
      // Retry without large inline base64 data URLs so notesCatalog & records still stay cached offline
      try {
        const slimmed: GenealogyDataset = {
          ...dataset,
          grampsMedia: dataset.grampsMedia?.map((m) =>
            m.url?.startsWith('data:') ? {...m, url: undefined} : m
          ),
        };
        localStorage.setItem(STORAGE_DATASET_KEY, JSON.stringify(slimmed));
      } catch {
        // Larger than 5MB localStorage quota; IndexedDB above holds the full archive offline
      }
    }
  }, [dataset, idbHydrated]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STORIES_KEY, JSON.stringify(stories));
    } catch {
      // ignore storage quota errors
    }
  }, [stories]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DOSSIERS_KEY, JSON.stringify(dossiers));
    } catch {
      // ignore storage quota errors
    }
  }, [dossiers]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MAPS_KEY, JSON.stringify(customMaps));
    } catch {
      // ignore storage quota errors
    }
  }, [customMaps]);

  useEffect(() => {
    try {
      const prefs: SavedLayoutPrefs = {
        atlasLayout,
        swapped,
        splitRatio,
      };
      localStorage.setItem(STORAGE_LAYOUT_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }, [atlasLayout, swapped, splitRatio]);

  useEffect(() => {
    if (!idbHydrated) return;
    try {
      localStorage.setItem(
        STORAGE_ACTIVE_PEOPLE_KEY,
        JSON.stringify(activePersonIds)
      );
    } catch {
      // ignore
    }
  }, [activePersonIds, idbHydrated]);

  useEffect(() => {
    if (!idbHydrated) return;
    try {
      localStorage.setItem(
        STORAGE_TREE_PEOPLE_KEY,
        JSON.stringify(treePersonIds)
      );
    } catch {
      // ignore
    }
  }, [treePersonIds, idbHydrated]);

  useEffect(() => {
    try {
      if (pendingChanges.length === 0) {
        localStorage.removeItem(STORAGE_PENDING_KEY);
      } else {
        localStorage.setItem(STORAGE_PENDING_KEY, JSON.stringify(pendingChanges));
      }
    } catch {
      // ignore
    }
  }, [pendingChanges]);

  // Close search dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (
        searchWrapRef.current &&
        !searchWrapRef.current.contains(e.target as Node)
      ) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Drag-to-resize splitter logic (works both stacked vertical and side-by-side horizontal)
  useEffect(() => {
    if (!isDraggingSplit) return;

    const handleMove = (e: PointerEvent) => {
      const rect = splitContainerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const raw =
        atlasLayout === 'stacked'
          ? (e.clientY - rect.top) / rect.height
          : (e.clientX - rect.left) / rect.width;
      const clamped = Math.max(0.22, Math.min(0.78, raw));
      setSplitRatio(Number(clamped.toFixed(3)));
    };

    const handleUp = () => setIsDraggingSplit(false);

    document.body.style.userSelect = 'none';
    document.body.style.cursor =
      atlasLayout === 'stacked' ? 'row-resize' : 'col-resize';
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);

    return () => {
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [isDraggingSplit, atlasLayout]);

  const personMap = useMemo(
    () => new Map(dataset.people.map((p) => [p.id, p])),
    [dataset.people]
  );
  const placeMap = useMemo(
    () => new Map(dataset.places.map((p) => [p.id, p])),
    [dataset.places]
  );

  const anchorPerson = useMemo(
    () =>
      personMap.get(anchorPersonId) ||
      personMap.get(activePersonIds[0] || '') ||
      null,
    [personMap, anchorPersonId, activePersonIds]
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? dataset.people.filter(
          (p) =>
            p.fullName.toLowerCase().includes(q) ||
            (p.branch || '').toLowerCase().includes(q) ||
            (p.occupation || '').toLowerCase().includes(q) ||
            String(p.birthYear).includes(q)
        )
      : dataset.people;
    return list.slice(0, 9);
  }, [dataset.people, searchQuery]);

  const handleAddPerson = (personId: string) => {
    setActivePersonIds((prev) => {
      if (prev.includes(personId)) return prev;
      return [...prev, personId];
    });
    if (!anchorPersonId || activePersonIds.length === 0) {
      setAnchorPersonId(personId);
    }
    setSearchQuery('');
    setSearchFocused(false);
  };

  const handleRemovePerson = (personId: string) => {
    setActivePersonIds((prev) => {
      const next = prev.filter((id) => id !== personId);
      if (anchorPersonId === personId) {
        setAnchorPersonId(next[0] || '');
      }
      return next;
    });
  };

  const handleAddPeople = (personIds: string[]) => {
    setActivePersonIds((prev) => {
      const set = new Set(prev);
      for (const id of personIds) {
        if (personMap.has(id)) set.add(id);
      }
      return Array.from(set);
    });
  };

  const buildPrevLinkedByNote = (
    draftNotes: DraftNoteItem[] | undefined,
    people: Person[]
  ): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    if (!draftNotes) return out;
    for (const item of draftNotes) {
      out[item.note.id] = people
        .filter((p) => p.noteHandles?.includes(item.note.id))
        .map((p) => p.id);
    }
    return out;
  };

  const applyNotesLocally = (
    prev: GenealogyDataset,
    ownerKind: 'event' | 'person' | 'media',
    ownerId: string,
    savedNotes: GrampsNote[],
    draftNotes: DraftNoteItem[],
    idMap: Record<string, string>
  ): GenealogyDataset => {
    const catalogMap = new Map((prev.notesCatalog || []).map((n) => [n.id, n]));
    for (const saved of savedNotes) {
      catalogMap.set(saved.id, saved);
    }
    const ownerHandles = draftNotes.map((d) => idMap[d.note.id] || d.note.id);
    const previewText = savedNotes
      .map((n) => n.text.trim())
      .filter(Boolean)
      .join('\n\n');

    // Track desired person links per draft note (mapping local temp IDs -> real handles)
    const linkTargetsByHandle = new Map<string, Set<string>>();
    for (const item of draftNotes) {
      const realHandle = idMap[item.note.id] || item.note.id;
      const set = new Set(item.linkedPersonIds);
      if (ownerKind === 'person') {
        set.add(ownerId);
      }
      linkTargetsByHandle.set(realHandle, set);
    }

    const nextPeople = prev.people.map((p) => {
      let handles = [...(p.noteHandles || [])];
      // Replace any temp local note IDs that received real handles
      if (Object.keys(idMap).length > 0) {
        handles = handles.map((h) => idMap[h] || h);
      }
      const handleSet = new Set(handles);

      if (ownerKind === 'person' && p.id === ownerId) {
        const deduped = Array.from(new Set(ownerHandles));
        return {
          ...p,
          noteHandles: deduped,
          bio: previewText,
        };
      }

      let changed = handles.length !== (p.noteHandles || []).length ||
        handles.some((h, i) => h !== (p.noteHandles || [])[i]);
      for (const [noteHandle, targetPeople] of linkTargetsByHandle.entries()) {
        const shouldLink = targetPeople.has(p.id);
        const hasLink = handleSet.has(noteHandle);
        if (shouldLink && !hasLink) {
          handleSet.add(noteHandle);
          changed = true;
        } else if (!shouldLink && hasLink) {
          handleSet.delete(noteHandle);
          changed = true;
        }
      }

      return changed ? {...p, noteHandles: Array.from(handleSet)} : p;
    });

    const nextEvents =
      ownerKind === 'event'
        ? prev.events.map((ev) =>
            ev.id === ownerId
              ? {
                  ...ev,
                  noteHandles: Array.from(new Set(ownerHandles)),
                  notes: previewText,
                }
              : ev
          )
        : prev.events;

    const nextMedia =
      ownerKind === 'media'
        ? (prev.grampsMedia || []).map((m) =>
            m.id === ownerId
              ? {
                  ...m,
                  noteHandles: Array.from(new Set(ownerHandles)),
                }
              : m
          )
        : prev.grampsMedia;

    return {
      ...prev,
      people: nextPeople,
      events: nextEvents,
      grampsMedia: nextMedia,
      notesCatalog: Array.from(catalogMap.values()),
    };
  };

  const syncDraftNotesToGramps = useCallback(
    async (
      session: GrampsSession,
      ownerKind: 'event' | 'person' | 'media',
      ownerId: string,
      draftNotes: DraftNoteItem[],
      prevLinkedByNote: Record<string, string[]>
    ): Promise<{
      savedNotes: GrampsNote[];
      idMap: Record<string, string>;
      updatedNoteHandles: string[];
    }> => {
      const savedNotes: GrampsNote[] = [];
      const idMap: Record<string, string> = {};

      for (const item of draftNotes) {
        const saved = await saveNoteToGramps(
          session,
          item.note,
          handleTokenRefreshed
        );
        savedNotes.push(saved);
        if (saved.id !== item.note.id) {
          idMap[item.note.id] = saved.id;
        }
      }

      const updatedNoteHandles = draftNotes.map(
        (d) => idMap[d.note.id] || d.note.id
      );

      // Sync shared person links for each note in Gramps
      for (const item of draftNotes) {
        const realHandle = idMap[item.note.id] || item.note.id;
        const isBrandNew = realHandle !== item.note.id;
        const prevSet = new Set(isBrandNew ? [] : prevLinkedByNote[item.note.id] || []);
        const nextSet = new Set(item.linkedPersonIds);
        if (ownerKind === 'person') {
          nextSet.add(ownerId);
        }

        for (const pid of nextSet) {
          if (ownerKind === 'person' && pid === ownerId) continue;
          if (!prevSet.has(pid)) {
            await syncPersonNoteLinkInGramps(
              session,
              pid,
              realHandle,
              'add',
              handleTokenRefreshed
            );
          }
        }
        for (const pid of prevSet) {
          if (ownerKind === 'person' && pid === ownerId) continue;
          if (!nextSet.has(pid)) {
            await syncPersonNoteLinkInGramps(
              session,
              pid,
              realHandle,
              'remove',
              handleTokenRefreshed
            );
          }
        }
      }

      return {savedNotes, idMap, updatedNoteHandles};
    },
    [handleTokenRefreshed]
  );

  const enqueuePendingChange = useCallback(
    (change: Omit<PendingGrampsChange, 'id' | 'timestamp'>) => {
      const entry: PendingGrampsChange = {
        ...change,
        id: `chg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
      };
      setPendingChanges((prev) => [...prev, entry]);
    },
    []
  );

  const handlePushPending = useCallback(
    async (sessionOverride?: GrampsSession) => {
      const session = sessionOverride || grampsSessionRef.current;
      const queue = pendingChangesRef.current;
      if (!session || queue.length === 0) return;

      const remaining: PendingGrampsChange[] = [];
      let succeeded = 0;
      let stoppedByAuth = false;

      for (let i = 0; i < queue.length; i++) {
        const chg = queue[i];
        if (stoppedByAuth) {
          remaining.push(chg);
          continue;
        }
        try {
          if (chg.kind === 'person-save') {
            const p = chg.payload as QueuedPersonSavePayload;
            let personToSave = p.person;
            if (p.draftNotes) {
              const {savedNotes, idMap, updatedNoteHandles} =
                await syncDraftNotesToGramps(
                  session,
                  'person',
                  p.person.id,
                  p.draftNotes,
                  p.prevLinkedByNote || {}
                );
              personToSave = {...p.person, noteHandles: updatedNoteHandles};
              setDataset((prev) =>
                applyNotesLocally(
                  prev,
                  'person',
                  p.person.id,
                  savedNotes,
                  p.draftNotes!,
                  idMap
                )
              );
            }
            const saved = await savePersonToGramps(
              session,
              personToSave,
              handleTokenRefreshed
            );
            setDataset((prev) => ({
              ...prev,
              people: prev.people.map((x) => (x.id === saved.id ? saved : x)),
            }));
            succeeded++;
          } else if (chg.kind === 'event-save') {
            const e = chg.payload as QueuedEventSavePayload;
            let eventToSave = e.event;
            if (e.draftNotes) {
              const {savedNotes, idMap, updatedNoteHandles} =
                await syncDraftNotesToGramps(
                  session,
                  'event',
                  e.event.id,
                  e.draftNotes,
                  e.prevLinkedByNote || {}
                );
              eventToSave = {...e.event, noteHandles: updatedNoteHandles};
              setDataset((prev) =>
                applyNotesLocally(
                  prev,
                  'event',
                  e.event.id,
                  savedNotes,
                  e.draftNotes!,
                  idMap
                )
              );
            }
            const {event: savedEv, createdPlace} = await saveEventToGramps(
              session,
              eventToSave,
              e.isNew,
              e.newPlace,
              handleTokenRefreshed
            );
            setDataset((prev) => ({
              ...prev,
              places: createdPlace
                ? prev.places.map((pl) =>
                    pl.id === e.newPlace?.id ? createdPlace : pl
                  )
                : prev.places,
              events: prev.events.map((ev) =>
                ev.id === e.event.id ? savedEv : ev
              ),
            }));
            succeeded++;
          } else if (chg.kind === 'event-delete') {
            const d = chg.payload as QueuedEventDeletePayload;
            await deleteEventFromGramps(
              session,
              d.eventId,
              handleTokenRefreshed
            );
            succeeded++;
          } else if (chg.kind === 'media-save') {
            const mp = chg.payload as QueuedMediaSavePayload;
            let mediaToSave = mp.media;
            if (mp.draftNotes) {
              const {savedNotes, idMap, updatedNoteHandles} =
                await syncDraftNotesToGramps(
                  session,
                  'media',
                  mp.media.id,
                  mp.draftNotes,
                  mp.prevLinkedByNote || {}
                );
              mediaToSave = {...mp.media, noteHandles: updatedNoteHandles};
              setDataset((prev) =>
                applyNotesLocally(
                  prev,
                  'media',
                  mp.media.id,
                  savedNotes,
                  mp.draftNotes!,
                  idMap
                )
              );
            }
            await saveMediaToGramps(session, mediaToSave, handleTokenRefreshed);

            const prevEvSet = new Set(mp.prevEventIds);
            const nextEvSet = new Set(mp.linkedEventIds);
            for (const eid of nextEvSet) {
              if (!prevEvSet.has(eid)) {
                await syncMediaLinkInGramps(
                  session,
                  'event',
                  eid,
                  mediaToSave.id,
                  'add',
                  mediaToSave.rect,
                  handleTokenRefreshed
                );
              } else if (mp.applyCropToLinks) {
                await syncMediaLinkInGramps(
                  session,
                  'event',
                  eid,
                  mediaToSave.id,
                  'update-rect',
                  mediaToSave.rect,
                  handleTokenRefreshed
                );
              }
            }
            for (const eid of prevEvSet) {
              if (!nextEvSet.has(eid)) {
                await syncMediaLinkInGramps(
                  session,
                  'event',
                  eid,
                  mediaToSave.id,
                  'remove',
                  undefined,
                  handleTokenRefreshed
                );
              }
            }

            const prevPSet = new Set(mp.prevPersonIds);
            const nextPSet = new Set(mp.linkedPersonIds);
            for (const pid of nextPSet) {
              if (!prevPSet.has(pid)) {
                await syncMediaLinkInGramps(
                  session,
                  'person',
                  pid,
                  mediaToSave.id,
                  'add',
                  mediaToSave.rect,
                  handleTokenRefreshed
                );
              } else if (mp.applyCropToLinks) {
                await syncMediaLinkInGramps(
                  session,
                  'person',
                  pid,
                  mediaToSave.id,
                  'update-rect',
                  mediaToSave.rect,
                  handleTokenRefreshed
                );
              }
            }
            for (const pid of prevPSet) {
              if (!nextPSet.has(pid)) {
                await syncMediaLinkInGramps(
                  session,
                  'person',
                  pid,
                  mediaToSave.id,
                  'remove',
                  undefined,
                  handleTokenRefreshed
                );
              }
            }
            succeeded++;
          } else if (chg.kind === 'story-save') {
            const sp = chg.payload as QueuedStorySavePayload;
            const savedStory = await saveStoryToGramps(
              session,
              sp.story,
              handleTokenRefreshed
            );
            setStories((prev) =>
              prev.map((s) =>
                s.id === savedStory.id
                  ? {...s, grampsNoteHandle: savedStory.grampsNoteHandle}
                  : s
              )
            );
            succeeded++;
          } else if (chg.kind === 'story-delete') {
            const sd = chg.payload as QueuedStoryDeletePayload;
            await deleteStoryFromGramps(
              session,
              sd.grampsNoteHandle,
              handleTokenRefreshed
            );
            succeeded++;
          } else if (chg.kind === 'place-save') {
            const pp = chg.payload as {place: Place};
            const savedPlace = await savePlaceToGramps(
              session,
              pp.place,
              handleTokenRefreshed
            );
            setDataset((prev) => ({
              ...prev,
              places: prev.places.map((pl) =>
                pl.id === savedPlace.id ? savedPlace : pl
              ),
            }));
            succeeded++;
          } else if (chg.kind === 'history-save') {
            const hp = chg.payload as {
              milestones: HistoricalMilestone[];
              noteHandle: string | null;
            };
            const savedHandle = await saveHistoryMilestonesToGramps(
              session,
              hp.milestones,
              hp.noteHandle || historyNoteHandleRef.current,
              handleTokenRefreshed
            );
            setHistoryNoteHandle(savedHandle);
            succeeded++;
          } else if (chg.kind === 'workspace-save') {
            const wp = chg.payload as {
              activePersonIds: string[];
              treePersonIds?: string[];
              customMaps: HistoricMapLayer[];
              prefs?: WorkspacePrefs;
              noteHandle: string | null;
            };
            const result = await saveWorkspaceStateToGramps(
              session,
              {
                activePersonIds: wp.activePersonIds,
                treePersonIds: wp.treePersonIds,
                customMaps: wp.customMaps,
                prefs: wp.prefs,
              },
              wp.noteHandle || workspaceNoteHandleRef.current,
              handleTokenRefreshed
            );
            setWorkspaceNoteHandle(result.noteHandle);
            succeeded++;
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Sync failed.';
          remaining.push({...chg, error: message});
          if (message.includes('401') || message.toLowerCase().includes('session expired')) {
            stoppedByAuth = true;
          }
        }
      }

      setPendingChanges(remaining);
      if (remaining.length === 0 && succeeded > 0) {
        showToast(
          'ok',
          `Pushed ${succeeded} pending ${succeeded === 1 ? 'change' : 'changes'} to Gramps Web.`
        );
      } else if (remaining.length > 0) {
        showToast(
          'err',
          `${succeeded} synced, ${remaining.length} still pending. ${remaining[0].error || ''}`.trim(),
          {label: 'Reconnect', onAction: () => setShowGrampsModal(true)}
        );
      }
    },
    [handleTokenRefreshed, showToast, syncDraftNotesToGramps]
  );

  const handleSavePerson = (updated: Person, draftNotes?: DraftNoteItem[]) => {
    const prevLinkedByNote = buildPrevLinkedByNote(draftNotes, dataset.people);
    const localNotes = (draftNotes || []).map((d) => d.note);
    const localHandles = draftNotes
      ? draftNotes.map((d) => d.note.id)
      : updated.noteHandles;
    const optimisticPerson: Person = {
      ...updated,
      noteHandles: localHandles,
      bio: draftNotes
        ? localNotes
            .map((n) => n.text.trim())
            .filter(Boolean)
            .join('\n\n')
        : updated.bio,
    };

    setDataset((prev) => {
      const withPerson = {
        ...prev,
        people: prev.people.map((p) =>
          p.id === optimisticPerson.id ? optimisticPerson : p
        ),
      };
      return draftNotes
        ? applyNotesLocally(
            withPerson,
            'person',
            optimisticPerson.id,
            localNotes,
            draftNotes,
            {}
          )
        : withPerson;
    });

    const session = grampsSessionRef.current;
    if (session) {
      (async () => {
        let personToSave = optimisticPerson;
        if (draftNotes) {
          const {savedNotes, idMap, updatedNoteHandles} =
            await syncDraftNotesToGramps(
              session,
              'person',
              optimisticPerson.id,
              draftNotes,
              prevLinkedByNote
            );
          personToSave = {...optimisticPerson, noteHandles: updatedNoteHandles};
          setDataset((prev) =>
            applyNotesLocally(
              prev,
              'person',
              optimisticPerson.id,
              savedNotes,
              draftNotes,
              idMap
            )
          );
        }
        const saved = await savePersonToGramps(
          session,
          personToSave,
          handleTokenRefreshed
        );
        setDataset((prev) => ({
          ...prev,
          people: prev.people.map((p) => (p.id === saved.id ? saved : p)),
        }));
        showToast('ok', `Saved ${saved.fullName} and notes to Gramps Web.`);
      })().catch((err) => {
        const message =
          err instanceof Error
            ? err.message
            : 'Gramps write-back failed.';
        enqueuePendingChange({
          kind: 'person-save',
          label: `Person: ${optimisticPerson.fullName}`,
          error: message,
          payload: {
            person: optimisticPerson,
            draftNotes,
            prevLinkedByNote,
          } satisfies QueuedPersonSavePayload,
        });
        showToast('err', `Queued locally (will retry on reconnect) — ${message}`, {
          label: 'Reconnect',
          onAction: () => setShowGrampsModal(true),
        });
      });
    }
  };

  const handleUpdatePersonColor = (personId: string, colorOverride?: string) => {
    setDataset((prev) => ({
      ...prev,
      people: prev.people.map((p) =>
        p.id === personId ? {...p, colorOverride} : p
      ),
    }));
  };

  const handleFitPersonEvents = (personId: string) => {
    setFitPersonRequest((prev) => ({
      personId,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  };

  const handleToggleTrackPerson = (personId: string) => {
    if (activePersonIds.includes(personId)) {
      handleRemovePerson(personId);
    } else {
      handleAddPerson(personId);
    }
  };

  const handleSetAnchor = (personId: string) => {
    setAnchorPersonId(personId);
    if (!activePersonIds.includes(personId)) {
      setActivePersonIds((prev) => [personId, ...prev]);
    }
  };

  const handleSaveEvent = (
    updatedEvent: LifeEvent,
    newPlace?: Place,
    draftNotes?: DraftNoteItem[]
  ) => {
    const isNew = !dataset.events.some((e) => e.id === updatedEvent.id);
    const prevLinkedByNote = buildPrevLinkedByNote(draftNotes, dataset.people);
    const localNotes = (draftNotes || []).map((d) => d.note);
    const localHandles = draftNotes
      ? draftNotes.map((d) => d.note.id)
      : updatedEvent.noteHandles;
    const optimisticEvent: LifeEvent = {
      ...updatedEvent,
      noteHandles: localHandles,
      notes: draftNotes
        ? localNotes
            .map((n) => n.text.trim())
            .filter(Boolean)
            .join('\n\n')
        : updatedEvent.notes,
    };

    setDataset((prev) => {
      const nextPlaces = newPlace ? [...prev.places, newPlace] : prev.places;
      const exists = prev.events.some((e) => e.id === optimisticEvent.id);
      const nextEvents = exists
        ? prev.events.map((e) => (e.id === optimisticEvent.id ? optimisticEvent : e))
        : [...prev.events, optimisticEvent];
      const base = {
        ...prev,
        places: nextPlaces,
        events: nextEvents,
      };
      return draftNotes
        ? applyNotesLocally(
            base,
            'event',
            optimisticEvent.id,
            localNotes,
            draftNotes,
            {}
          )
        : base;
    });
    setSelectedEventId(optimisticEvent.id);

    const session = grampsSessionRef.current;
    if (session) {
      (async () => {
        let eventToSave = optimisticEvent;
        if (draftNotes) {
          const {savedNotes, idMap, updatedNoteHandles} =
            await syncDraftNotesToGramps(
              session,
              'event',
              optimisticEvent.id,
              draftNotes,
              prevLinkedByNote
            );
          eventToSave = {...optimisticEvent, noteHandles: updatedNoteHandles};
          setDataset((prev) =>
            applyNotesLocally(
              prev,
              'event',
              optimisticEvent.id,
              savedNotes,
              draftNotes,
              idMap
            )
          );
        }
        const {event: savedEv, createdPlace} = await saveEventToGramps(
          session,
          eventToSave,
          isNew,
          newPlace,
          handleTokenRefreshed
        );
        setDataset((prev) => ({
          ...prev,
          places: createdPlace
            ? prev.places.map((pl) =>
                pl.id === newPlace?.id ? createdPlace : pl
              )
            : prev.places,
          events: prev.events.map((ev) =>
            ev.id === optimisticEvent.id ? savedEv : ev
          ),
        }));
        setSelectedEventId(savedEv.id);
        showToast(
          'ok',
          isNew
            ? `Created "${savedEv.title}" in Gramps Web.`
            : `Saved "${savedEv.title}" and notes to Gramps Web.`
        );
      })().catch((err) => {
        const message =
          err instanceof Error ? err.message : 'Gramps write-back failed.';
        enqueuePendingChange({
          kind: 'event-save',
          label: `${isNew ? 'New event' : 'Event'}: ${optimisticEvent.title}`,
          error: message,
          payload: {
            event: optimisticEvent,
            isNew,
            newPlace,
            draftNotes,
            prevLinkedByNote,
          } satisfies QueuedEventSavePayload,
        });
        showToast('err', `Queued locally (will retry on reconnect) — ${message}`, {
          label: 'Reconnect',
          onAction: () => setShowGrampsModal(true),
        });
      });
    }
  };

  const handleDeleteEvent = (eventId: string) => {
    const existing = dataset.events.find((e) => e.id === eventId);
    setDataset((prev) => ({
      ...prev,
      events: prev.events.filter((e) => e.id !== eventId),
    }));
    if (selectedEventId === eventId) setSelectedEventId(null);

    const session = grampsSessionRef.current;
    if (session) {
      deleteEventFromGramps(session, eventId, handleTokenRefreshed)
        .then(() => showToast('ok', 'Deleted event from Gramps Web.'))
        .catch((err) => {
          const message =
            err instanceof Error ? err.message : 'Gramps delete failed.';
          enqueuePendingChange({
            kind: 'event-delete',
            label: `Delete: ${existing?.title || eventId}`,
            error: message,
            payload: {eventId} satisfies QueuedEventDeletePayload,
          });
          showToast(
            'err',
            `Queued locally (will retry on reconnect) — ${message}`,
            {label: 'Reconnect', onAction: () => setShowGrampsModal(true)}
          );
        });
    }
  };

  const handleUpdateStories = useCallback(
    (nextStories: Story[]) => {
      const prevStories = storiesRef.current;
      storiesRef.current = nextStories;
      setStories(nextStories);

      const session = grampsSessionRef.current;
      if (!session) return;

      const prevById = new Map(prevStories.map((s) => [s.id, s]));
      const nextById = new Map(nextStories.map((s) => [s.id, s]));

      // Handle deleted stories immediately
      for (const oldStory of prevStories) {
        if (!nextById.has(oldStory.id)) {
          const pendingTimer = storySaveTimersRef.current.get(oldStory.id);
          if (pendingTimer) {
            window.clearTimeout(pendingTimer);
            storySaveTimersRef.current.delete(oldStory.id);
          }
          if (oldStory.grampsNoteHandle) {
            deleteStoryFromGramps(
              session,
              oldStory.grampsNoteHandle,
              handleTokenRefreshed
            ).catch((err) => {
              const message =
                err instanceof Error ? err.message : 'Story delete failed.';
              enqueuePendingChange({
                kind: 'story-delete',
                label: `Delete story: ${oldStory.title}`,
                error: message,
                payload: {
                  grampsNoteHandle: oldStory.grampsNoteHandle!,
                  title: oldStory.title,
                } satisfies QueuedStoryDeletePayload,
              });
              showToast(
                'err',
                `Queued locally (will retry on reconnect) — ${message}`,
                {label: 'Reconnect', onAction: () => setShowGrampsModal(true)}
              );
            });
          }
        }
      }

      // Debounce created/updated stories (900ms) so typing doesn't spam Gramps
      for (const nextStory of nextStories) {
        const oldStory = prevById.get(nextStory.id);
        if (oldStory && JSON.stringify(oldStory) === JSON.stringify(nextStory)) {
          continue;
        }
        const existingTimer = storySaveTimersRef.current.get(nextStory.id);
        if (existingTimer) window.clearTimeout(existingTimer);
        const timerId = window.setTimeout(() => {
          storySaveTimersRef.current.delete(nextStory.id);
          const currentSession = grampsSessionRef.current;
          const latestStory =
            storiesRef.current.find((s) => s.id === nextStory.id) || nextStory;
          if (!currentSession) {
            enqueuePendingChange({
              kind: 'story-save',
              label: `Story: ${latestStory.title}`,
              payload: {story: latestStory} satisfies QueuedStorySavePayload,
            });
            return;
          }
          saveStoryToGramps(currentSession, latestStory, handleTokenRefreshed)
            .then((savedStory) => {
              if (savedStory.grampsNoteHandle) {
                setStories((curr) =>
                  curr.map((s) =>
                    s.id === savedStory.id
                      ? {...s, grampsNoteHandle: savedStory.grampsNoteHandle}
                      : s
                  )
                );
                setDataset((prevDs) => {
                  const catalog = prevDs.notesCatalog || [];
                  const noteEntry: GrampsNote = {
                    id: savedStory.grampsNoteHandle!,
                    type: STORY_NOTE_TYPE,
                    text: JSON.stringify(
                      {schema: 'chronoatlas-story-v1', story: savedStory},
                      null,
                      2
                    ),
                    private: false,
                  };
                  const idx = catalog.findIndex((n) => n.id === noteEntry.id);
                  return {
                    ...prevDs,
                    notesCatalog:
                      idx >= 0
                        ? catalog.map((n, i) => (i === idx ? noteEntry : n))
                        : [...catalog, noteEntry],
                  };
                });
              }
            })
            .catch((err) => {
              const message =
                err instanceof Error ? err.message : 'Story sync failed.';
              enqueuePendingChange({
                kind: 'story-save',
                label: `Story: ${latestStory.title}`,
                error: message,
                payload: {story: latestStory} satisfies QueuedStorySavePayload,
              });
              showToast(
                'err',
                `Story queued locally (will retry on reconnect) — ${message}`,
                {label: 'Reconnect', onAction: () => setShowGrampsModal(true)}
              );
            });
        }, 900);
        storySaveTimersRef.current.set(nextStory.id, timerId);
      }
    },
    [enqueuePendingChange, handleTokenRefreshed, showToast]
  );

  const handleSaveDossier = useCallback(
    (dossier: EntityDossier) => {
      setDossiers((prev) => {
        const next = {...prev, [dossier.key]: dossier};
        dossiersRef.current = next;
        return next;
      });
      const session = grampsSessionRef.current;
      if (!session) return;
      const existingTimer = dossierSaveTimersRef.current.get(dossier.key);
      if (existingTimer) window.clearTimeout(existingTimer);
      const timerId = window.setTimeout(() => {
        dossierSaveTimersRef.current.delete(dossier.key);
        const currentSession = grampsSessionRef.current;
        const latest = dossiersRef.current[dossier.key] || dossier;
        if (!currentSession) return;
        saveDossierToGramps(currentSession, latest, handleTokenRefreshed)
          .then((saved) => {
            if (saved.grampsNoteHandle) {
              setDossiers((curr) =>
                curr[saved.key]
                  ? {
                      ...curr,
                      [saved.key]: {
                        ...curr[saved.key],
                        grampsNoteHandle: saved.grampsNoteHandle,
                      },
                    }
                  : curr
              );
              const {grampsNoteHandle: _h, ...payload} = saved;
              void _h;
              setDataset((prevDs) => {
                const catalog = prevDs.notesCatalog || [];
                const noteEntry: GrampsNote = {
                  id: saved.grampsNoteHandle!,
                  type: DOSSIER_NOTE_TYPE,
                  text: JSON.stringify(
                    {schema: 'chronoatlas-dossier-v1', dossier: payload},
                    null,
                    2
                  ),
                  private: false,
                };
                const idx = catalog.findIndex((n) => n.id === noteEntry.id);
                return {
                  ...prevDs,
                  notesCatalog:
                    idx >= 0
                      ? catalog.map((n, i) => (i === idx ? noteEntry : n))
                      : [...catalog, noteEntry],
                };
              });
            }
          })
          .catch((err) => {
            const message =
              err instanceof Error ? err.message : 'Dossier sync failed.';
            showToast('err', `Dossier saved locally — ${message}`);
          });
      }, 900);
      dossierSaveTimersRef.current.set(dossier.key, timerId);
    },
    [handleTokenRefreshed, showToast]
  );

  const handleDeleteDossier = useCallback(
    (key: string) => {
      const existing = dossiersRef.current[key];
      const pendingTimer = dossierSaveTimersRef.current.get(key);
      if (pendingTimer) {
        window.clearTimeout(pendingTimer);
        dossierSaveTimersRef.current.delete(key);
      }
      setDossiers((prev) => {
        const next = {...prev};
        delete next[key];
        dossiersRef.current = next;
        return next;
      });
      const session = grampsSessionRef.current;
      if (session && existing?.grampsNoteHandle) {
        deleteDossierFromGramps(
          session,
          existing.grampsNoteHandle,
          handleTokenRefreshed
        ).catch((err) => {
          const message =
            err instanceof Error ? err.message : 'Dossier delete failed.';
          showToast('err', `Removed locally — ${message}`);
        });
      }
    },
    [handleTokenRefreshed, showToast]
  );

  const handleLoadDataset = (
    nextDataset: GenealogyDataset,
    session?: GrampsSession
  ) => {
    setDataset(nextDataset);
    setGrampsSession(session || null);
    const grampsStories = extractStoriesFromNotes(nextDataset.notesCatalog);
    if (session) {
      const grampsIds = new Set(grampsStories.map((s) => s.id));
      const localOnly = storiesRef.current.filter(
        (s) =>
          !grampsIds.has(s.id) &&
          !(grampsStories.length > 0 && s.id === 'story-london-walk')
      );
      setStories([...grampsStories, ...localOnly]);
    } else if (grampsStories.length > 0) {
      setStories(grampsStories);
    }
    const grampsDossiers = extractDossiersFromNotes(nextDataset.notesCatalog);
    if (session) {
      setDossiers((prev) => ({...prev, ...grampsDossiers}));
    } else if (Object.keys(grampsDossiers).length > 0) {
      setDossiers(grampsDossiers);
    }
    const grampsHistory = extractHistoryMilestonesFromNotes(
      nextDataset.notesCatalog
    );
    if (grampsHistory.noteHandle) {
      setHistoryNoteHandle(grampsHistory.noteHandle);
      setCustomMilestones(grampsHistory.milestones);
    } else if (!session) {
      setHistoryNoteHandle(null);
    }
    const grampsWorkspace = extractWorkspaceStateFromNotes(
      nextDataset.notesCatalog
    );
    const validIds = new Set(nextDataset.people.map((p) => p.id));
    if (grampsWorkspace.noteHandle) {
      setWorkspaceNoteHandle(grampsWorkspace.noteHandle);
      if (grampsWorkspace.customMaps) {
        setCustomMaps((prev) => {
          const remoteIds = new Set(grampsWorkspace.customMaps!.map((m) => m.id));
          const localOversized = prev.filter(
            (m) =>
              !remoteIds.has(m.id) &&
              typeof m.imageUrl === 'string' &&
              m.imageUrl.startsWith('data:') &&
              !m.tileUrlTemplate
          );
          return [...grampsWorkspace.customMaps!, ...localOversized];
        });
      }
    } else if (!session) {
      setWorkspaceNoteHandle(null);
    }
    const remoteActive = grampsWorkspace.activePersonIds
      ? grampsWorkspace.activePersonIds.filter((id) => validIds.has(id))
      : [];
    const preserved = activePersonIds.filter((id) => validIds.has(id));
    let nextActive = remoteActive.length > 0 ? remoteActive : preserved;
    if (nextActive.length === 0) {
      const eventCounts = new Map<string, number>();
      for (const ev of nextDataset.events) {
        for (const pid of ev.personIds) {
          eventCounts.set(pid, (eventCounts.get(pid) || 0) + 1);
        }
      }
      nextActive = [...nextDataset.people]
        .sort((a, b) => (eventCounts.get(b.id) || 0) - (eventCounts.get(a.id) || 0))
        .slice(0, 3)
        .map((p) => p.id);
    }
    const remoteTree = Array.isArray(grampsWorkspace.treePersonIds)
      ? grampsWorkspace.treePersonIds.filter((id) => validIds.has(id))
      : null;
    const preservedTree = treePersonIds.filter((id) => validIds.has(id));
    const nextTree =
      remoteTree !== null
        ? remoteTree
        : preservedTree.length > 0
        ? preservedTree
        : nextActive;
    if (grampsWorkspace.prefs) {
      const rp = grampsWorkspace.prefs;
      if (rp.activeTab) setActiveTab(rp.activeTab);
      if (rp.historyPacks) setHistoryPacks(rp.historyPacks);
      if (typeof rp.showHistoricalTimeline === 'boolean') {
        setShowHistoricalTimeline(rp.showHistoricalTimeline);
      }
      if (rp.atlasOverlayMode) setAtlasOverlayMode(rp.atlasOverlayMode);
      if (rp.tree) setTreePrefs(rp.tree);
    }
    skipNextWorkspaceSyncRef.current = true;
    workspaceReadyToSyncRef.current = Boolean(session);
    setActivePersonIds(nextActive);
    setTreePersonIds(nextTree);
    setAnchorPersonId((prev) =>
      prev && validIds.has(prev) ? prev : nextActive[0] || ''
    );
    setSelectedEventId((prev) =>
      prev && nextDataset.events.some((e) => e.id === prev)
        ? prev
        : nextDataset.events[0]?.id || null
    );
  };

  useEffect(() => {
    if (!workspaceReadyToSyncRef.current) return;
    if (skipNextWorkspaceSyncRef.current) {
      skipNextWorkspaceSyncRef.current = false;
      return;
    }
    const session = grampsSessionRef.current;
    if (!session) return;

    if (workspaceSaveTimerRef.current !== null) {
      window.clearTimeout(workspaceSaveTimerRef.current);
    }
    const snapshotActive = [...activePersonIds];
    const snapshotTree = [...treePersonIds];
    const snapshotMaps = [...customMaps];
    const snapshotPrefs: WorkspacePrefs = {
      activeTab,
      historyPacks,
      showHistoricalTimeline,
      atlasOverlayMode,
      tree: treePrefs,
    };
    workspaceSaveTimerRef.current = window.setTimeout(() => {
      const currentSession = grampsSessionRef.current;
      if (!currentSession) return;
      saveWorkspaceStateToGramps(
        currentSession,
        {
          activePersonIds: snapshotActive,
          treePersonIds: snapshotTree,
          customMaps: snapshotMaps,
          prefs: snapshotPrefs,
        },
        workspaceNoteHandleRef.current,
        handleTokenRefreshed
      )
        .then(({noteHandle, skippedMaps, serialized}) => {
          setWorkspaceNoteHandle(noteHandle);
          setDataset((prevDs) => {
            const catalog = prevDs.notesCatalog || [];
            const noteEntry: GrampsNote = {
              id: noteHandle,
              type: WORKSPACE_NOTE_TYPE,
              text: serialized,
              private: false,
            };
            const idx = catalog.findIndex((n) => n.id === noteHandle);
            return {
              ...prevDs,
              notesCatalog:
                idx >= 0
                  ? catalog.map((n, i) => (i === idx ? noteEntry : n))
                  : [...catalog, noteEntry],
            };
          });
          if (skippedMaps > 0 && !oversizedMapWarnedRef.current) {
            oversizedMapWarnedRef.current = true;
            showToast(
              'ok',
              `Workspace synced to Gramps (${skippedMaps} large uploaded map image kept local only).`
            );
          }
        })
        .catch((err) => {
          const message =
            err instanceof Error ? err.message : 'Workspace note sync failed.';
          enqueuePendingChange({
            kind: 'workspace-save',
            label: 'Workspace (people, maps & settings)',
            error: message,
            payload: {
              activePersonIds: snapshotActive,
              treePersonIds: snapshotTree,
              customMaps: snapshotMaps,
              prefs: snapshotPrefs,
              noteHandle: workspaceNoteHandleRef.current,
            },
          });
        });
    }, 1200);
  }, [
    activePersonIds,
    treePersonIds,
    customMaps,
    activeTab,
    historyPacks,
    showHistoricalTimeline,
    atlasOverlayMode,
    treePrefs,
    enqueuePendingChange,
    handleTokenRefreshed,
    showToast,
  ]);

  const handleResetSample = () => {
    for (const id of storySaveTimersRef.current.values()) {
      window.clearTimeout(id);
    }
    storySaveTimersRef.current.clear();
    if (workspaceSaveTimerRef.current !== null) {
      window.clearTimeout(workspaceSaveTimerRef.current);
      workspaceSaveTimerRef.current = null;
    }
    workspaceReadyToSyncRef.current = false;
    skipNextWorkspaceSyncRef.current = true;
    setWorkspaceNoteHandle(null);
    clearSavedGrampsSession();
    clearCachedDataset();
    const prevGrampsPrefs = loadSavedGrampsPrefs();
    if (prevGrampsPrefs) {
      saveGrampsPrefs({...prevGrampsPrefs, wasConnected: false});
    }
    setDataset(SAMPLE_DATASET);
    setGrampsSession(null);
    setPendingChanges([]);
    setActivePersonIds(['I0001', 'I0002', 'I0003', 'I0009']);
    setTreePersonIds(['I0001', 'I0002', 'I0003', 'I0009']);
    setAnchorPersonId('I0001');
    setSelectedEventId('E006');
    setStories(SAMPLE_STORIES);
  };

  const handleSaveTreeToStory = useCallback(
    (storyId: string, personIds: string[]) => {
      const target = storiesRef.current.find((s) => s.id === storyId);
      if (!target) return;
      const uniqueIds = Array.from(new Set(personIds));
      handleUpdateStories(
        storiesRef.current.map((s) =>
          s.id === storyId ? {...s, treePersonIds: uniqueIds} : s
        )
      );
      showToast(
        'ok',
        `Saved ${uniqueIds.length} ${uniqueIds.length === 1 ? 'person' : 'people'} to "${target.title}".`
      );
    },
    [handleUpdateStories, showToast]
  );

  const handleEditStoryTreeInTab = useCallback((personIds: string[]) => {
    if (personIds.length > 0) {
      setTreePersonIds(Array.from(new Set(personIds)));
    }
    setActiveTab('tree');
  }, []);

  const handlePublishHistoricMap = (layer: HistoricMapLayer) => {
    setCustomMaps((prev) => {
      const idx = prev.findIndex((m) => m.id === layer.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = layer;
        return next;
      }
      return [...prev, layer];
    });
  };

  const handleDeleteHistoricMap = (id: string) => {
    setCustomMaps((prev) => prev.filter((m) => m.id !== id));
    setAtlasOverlayMode((prev) => (prev === id ? 'auto' : prev));
  };

  const handleViewHistoricMapInAtlas = (id: string) => {
    setAtlasOverlayMode(id);
    setFocusMapLayerRequest({layerId: id, nonce: Date.now()});
    setActiveTab('atlas');
  };

  const handleSavePlace = (updated: Place) => {
    setDataset((prev) => ({
      ...prev,
      places: prev.places.map((pl) => (pl.id === updated.id ? updated : pl)),
    }));
    setEditingPlaceId(null);

    const session = grampsSessionRef.current;
    if (session) {
      savePlaceToGramps(session, updated, handleTokenRefreshed)
        .then(() => {
          showToast('ok', `Saved coordinates for "${updated.name}" to Gramps Web.`);
        })
        .catch((err) => {
          const message =
            err instanceof Error ? err.message : 'Place update failed.';
          enqueuePendingChange({
            kind: 'place-save',
            label: `Place: ${updated.name}`,
            error: message,
            payload: {place: updated},
          });
          showToast(
            'err',
            `Coordinates saved locally (queued for Gramps) — ${message}`,
            {label: 'Reconnect', onAction: () => setShowGrampsModal(true)}
          );
        });
    } else {
      showToast('ok', `Saved coordinates for "${updated.name}" locally.`);
    }
  };

  const handleChangeCustomMilestones = useCallback(
    (next: HistoricalMilestone[]) => {
      setCustomMilestones(next);
      if (historySaveTimerRef.current !== null) {
        window.clearTimeout(historySaveTimerRef.current);
      }
      const session = grampsSessionRef.current;
      if (!session) return;
      historySaveTimerRef.current = window.setTimeout(() => {
        const currentSession = grampsSessionRef.current;
        if (!currentSession) return;
        saveHistoryMilestonesToGramps(
          currentSession,
          next,
          historyNoteHandleRef.current,
          handleTokenRefreshed
        )
          .then((savedHandle) => {
            setHistoryNoteHandle(savedHandle);
            setDataset((prevDs) => {
              const catalog = prevDs.notesCatalog || [];
              const noteEntry: GrampsNote = {
                id: savedHandle,
                type: HISTORY_NOTE_TYPE,
                text: JSON.stringify(
                  {schema: 'chronoatlas-history-v1', milestones: next},
                  null,
                  2
                ),
                private: false,
              };
              const idx = catalog.findIndex((n) => n.id === savedHandle);
              return {
                ...prevDs,
                notesCatalog:
                  idx >= 0
                    ? catalog.map((n, i) => (i === idx ? noteEntry : n))
                    : [...catalog, noteEntry],
              };
            });
            showToast('ok', 'Saved custom history events to Gramps note.');
          })
          .catch((err) => {
            const message =
              err instanceof Error ? err.message : 'History note sync failed.';
            enqueuePendingChange({
              kind: 'history-save',
              label: 'Custom history milestones',
              error: message,
              payload: {
                milestones: next,
                noteHandle: historyNoteHandleRef.current,
              },
            });
            showToast(
              'err',
              `History events saved locally (queued for Gramps) — ${message}`,
              {label: 'Reconnect', onAction: () => setShowGrampsModal(true)}
            );
          });
      }, 900);
    },
    [enqueuePendingChange, handleTokenRefreshed, showToast]
  );

  const handleFocusEventInAtlas = (eventId: string) => {
    const ev = dataset.events.find((e) => e.id === eventId);
    if (ev) {
      setActivePersonIds((prev) => {
        const next = new Set(prev);
        ev.personIds.forEach((pid) => next.add(pid));
        return Array.from(next);
      });
      if (!anchorPersonId && ev.personIds[0]) {
        setAnchorPersonId(ev.personIds[0]);
      }
    }
    setSelectedEventId(eventId);
    setActiveTab('atlas');
  };

  const handleAddLocalMedia = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      const newId = `M-local-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const item: MediaAttachment = {
        id: newId,
        title: cleanName || file.name,
        mime: file.type || 'image/jpeg',
        url: dataUrl,
        private: false,
      };
      setDataset((prev) => ({
        ...prev,
        grampsMedia: [item, ...(prev.grampsMedia || [])],
      }));
      setInspectedMediaId(newId);
      showToast('ok', `Added "${item.title}" to your local archive.`);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveMedia = (payload: SaveMediaPayload) => {
    const {media, draftNotes, linkedEventIds, linkedPersonIds, applyCropToLinks} = payload;
    const prevEventIds = dataset.events
      .filter((ev) => ev.mediaRefs?.some((r) => r.id === media.id))
      .map((ev) => ev.id);
    const prevPersonIds = dataset.people
      .filter((p) => p.mediaRefs?.some((r) => r.id === media.id))
      .map((p) => p.id);
    const prevLinkedByNote = buildPrevLinkedByNote(draftNotes, dataset.people);
    const localNotes = draftNotes.map((d) => d.note);
    const optimisticMedia: MediaAttachment = {
      ...media,
      noteHandles: draftNotes.map((d) => d.note.id),
    };

    const nextEvSet = new Set(linkedEventIds);
    const nextPSet = new Set(linkedPersonIds);

    const mergeMediaRefList = (
      existingRefs: MediaAttachment[] | undefined,
      shouldHave: boolean
    ): MediaAttachment[] | undefined => {
      const list = existingRefs ? [...existingRefs] : [];
      const idx = list.findIndex((r) => r.id === optimisticMedia.id);
      if (!shouldHave) {
        const filtered = list.filter((r) => r.id !== optimisticMedia.id);
        return filtered.length ? filtered : undefined;
      }
      if (idx >= 0) {
        list[idx] = {
          ...list[idx],
          title: optimisticMedia.title,
          date: optimisticMedia.date,
          private: optimisticMedia.private,
          url: optimisticMedia.url || list[idx].url,
          rect: applyCropToLinks ? optimisticMedia.rect : list[idx].rect,
        };
      } else {
        list.push({...optimisticMedia});
      }
      return list;
    };

    setDataset((prev) => {
      const base: GenealogyDataset = {
        ...prev,
        grampsMedia: (prev.grampsMedia || []).map((m) =>
          m.id === optimisticMedia.id ? optimisticMedia : m
        ),
        events: prev.events.map((ev) => ({
          ...ev,
          mediaRefs: mergeMediaRefList(ev.mediaRefs, nextEvSet.has(ev.id)),
        })),
        people: prev.people.map((p) => ({
          ...p,
          mediaRefs: mergeMediaRefList(p.mediaRefs, nextPSet.has(p.id)),
        })),
      };
      return applyNotesLocally(
        base,
        'media',
        optimisticMedia.id,
        localNotes,
        draftNotes,
        {}
      );
    });

    const isLocal = optimisticMedia.id.startsWith('M-local-');
    const session = grampsSessionRef.current;
    if (session && !isLocal) {
      (async () => {
        const {savedNotes, idMap, updatedNoteHandles} =
          await syncDraftNotesToGramps(
            session,
            'media',
            optimisticMedia.id,
            draftNotes,
            prevLinkedByNote
          );
        const mediaToSave: MediaAttachment = {
          ...optimisticMedia,
          noteHandles: updatedNoteHandles,
        };
        setDataset((prev) =>
          applyNotesLocally(
            prev,
            'media',
            optimisticMedia.id,
            savedNotes,
            draftNotes,
            idMap
          )
        );
        await saveMediaToGramps(session, mediaToSave, handleTokenRefreshed);

        const prevEvSet = new Set(prevEventIds);
        for (const eid of nextEvSet) {
          if (!prevEvSet.has(eid)) {
            await syncMediaLinkInGramps(
              session,
              'event',
              eid,
              mediaToSave.id,
              'add',
              mediaToSave.rect,
              handleTokenRefreshed
            );
          } else if (applyCropToLinks) {
            await syncMediaLinkInGramps(
              session,
              'event',
              eid,
              mediaToSave.id,
              'update-rect',
              mediaToSave.rect,
              handleTokenRefreshed
            );
          }
        }
        for (const eid of prevEvSet) {
          if (!nextEvSet.has(eid)) {
            await syncMediaLinkInGramps(
              session,
              'event',
              eid,
              mediaToSave.id,
              'remove',
              undefined,
              handleTokenRefreshed
            );
          }
        }

        const prevPSet = new Set(prevPersonIds);
        for (const pid of nextPSet) {
          if (!prevPSet.has(pid)) {
            await syncMediaLinkInGramps(
              session,
              'person',
              pid,
              mediaToSave.id,
              'add',
              mediaToSave.rect,
              handleTokenRefreshed
            );
          } else if (applyCropToLinks) {
            await syncMediaLinkInGramps(
              session,
              'person',
              pid,
              mediaToSave.id,
              'update-rect',
              mediaToSave.rect,
              handleTokenRefreshed
            );
          }
        }
        for (const pid of prevPSet) {
          if (!nextPSet.has(pid)) {
            await syncMediaLinkInGramps(
              session,
              'person',
              pid,
              mediaToSave.id,
              'remove',
              undefined,
              handleTokenRefreshed
            );
          }
        }
        showToast('ok', `Saved "${mediaToSave.title}" to Gramps Web.`);
      })().catch((err) => {
        const message =
          err instanceof Error ? err.message : 'Gramps media write-back failed.';
        enqueuePendingChange({
          kind: 'media-save',
          label: `Media: ${optimisticMedia.title}`,
          error: message,
          payload: {
            media: optimisticMedia,
            draftNotes,
            prevLinkedByNote,
            linkedEventIds,
            linkedPersonIds,
            prevEventIds,
            prevPersonIds,
            applyCropToLinks,
          } satisfies QueuedMediaSavePayload,
        });
        showToast('err', `Queued locally (will retry on reconnect) — ${message}`, {
          label: 'Reconnect',
          onAction: () => setShowGrampsModal(true),
        });
      });
    } else {
      showToast('ok', `Saved "${optimisticMedia.title}" locally.`);
    }
  };

  const inspectedEvent = inspectedEventId
    ? dataset.events.find((e) => e.id === inspectedEventId) || null
    : null;

  const inspectedPerson = inspectedPersonId
    ? dataset.people.find((p) => p.id === inspectedPersonId) || null
    : null;

  const handleMergeLoadedNotes = useCallback((loadedNotes: GrampsNote[]) => {
    if (!loadedNotes.length) return;
    setDataset((prev) => {
      const map = new Map((prev.notesCatalog || []).map((n) => [n.id, n]));
      for (const n of loadedNotes) {
        map.set(n.id, n);
      }
      return {
        ...prev,
        notesCatalog: Array.from(map.values()),
      };
    });
  }, []);

  const inspectedMedia = useMemo(() => {
    if (!inspectedMediaId) return null;
    const fromCatalog = (dataset.grampsMedia || []).find(
      (m) => m.id === inspectedMediaId
    );
    if (fromCatalog) return fromCatalog;
    for (const ev of dataset.events) {
      const hit = ev.mediaRefs?.find((m) => m.id === inspectedMediaId);
      if (hit) return hit;
    }
    for (const p of dataset.people) {
      const hit = p.mediaRefs?.find((m) => m.id === inspectedMediaId);
      if (hit) return hit;
    }
    return null;
  }, [inspectedMediaId, dataset.grampsMedia, dataset.events, dataset.people]);

  const sidebarEvents = useMemo(() => {
    const activeSet = new Set(activePersonIds);
    return dataset.events
      .filter((e) => e.personIds.some((pid) => activeSet.has(pid)))
      .sort(
        (a, b) =>
          (parseDateToDecimalYear(a.startDate) ?? 0) -
          (parseDateToDecimalYear(b.startDate) ?? 0)
      );
  }, [dataset.events, activePersonIds]);

  const showWorkspaceBar = activeTab === 'atlas' || activeTab === 'spiral';

  const mapPane = (
    <AtlasMap
      people={dataset.people}
      activePersonIds={activePersonIds}
      events={dataset.events}
      places={dataset.places}
      historicMaps={historicMaps}
      selectedEventId={selectedEventId}
      fitPersonRequest={fitPersonRequest}
      overlayMode={atlasOverlayMode}
      onOverlayModeChange={setAtlasOverlayMode}
      focusMapLayerRequest={focusMapLayerRequest}
      role={role}
      onSelectEvent={setSelectedEventId}
      onInspectEvent={setInspectedEventId}
      onAddPersonToMap={handleAddPerson}
      dossierKeys={dossierKeys}
      onOpenDossier={handleOpenDossier}
    />
  );

  const timelinePane = (expanded = false) => (
    <LinearTimeline
      people={dataset.people}
      activePersonIds={activePersonIds}
      events={dataset.events}
      places={dataset.places}
      milestones={activeMilestones}
      historyPacks={historyPacks}
      onChangeHistoryPacks={setHistoryPacks}
      historySourceCounts={historySourceCounts}
      showHistorical={showHistoricalTimeline}
      onChangeShowHistorical={setShowHistoricalTimeline}
      selectedEventId={selectedEventId}
      role={role}
      expanded={expanded}
      onSelectEvent={setSelectedEventId}
      onInspectEvent={setInspectedEventId}
      onTogglePerson={handleToggleTrackPerson}
      onAddPeople={handleAddPeople}
      onReorderPeople={setActivePersonIds}
      onInspectPerson={setInspectedPersonId}
      onUpdatePersonColor={handleUpdatePersonColor}
      onFitPersonEvents={handleFitPersonEvents}
      onAddNewEvent={() => {
        setCreateEventDraft({personId: anchorPerson?.id});
        setIsCreatingEvent(true);
      }}
      onAddEventAt={(personId, year) => {
        setCreateEventDraft({personId, year: String(year)});
        setIsCreatingEvent(true);
      }}
      dossierKeys={dossierKeys}
      onOpenDossier={handleOpenDossier}
    />
  );

  const firstPane = swapped ? timelinePane(false) : mapPane;
  const secondPane = swapped ? mapPane : timelinePane(false);

  return (
    <div className="h-full flex flex-col bg-[#F7F6F2] text-[#1B1E23] overflow-hidden">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenConnect={() => setShowGrampsModal(true)}
        isGrampsConnected={Boolean(grampsSession)}
      />

      {/* Unified ancestor search, timeline mode, and window layout bar */}
      {showWorkspaceBar && (
        <div className="shrink-0 bg-white border-b border-[#E4E1D9] px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2.5 z-20">
          <div className="flex items-center gap-2.5 flex-wrap min-w-0 flex-1">
            {/* Live ancestor autocomplete */}
            <div ref={searchWrapRef} className="relative w-full sm:w-56 shrink-0">
              <Search className="w-3.5 h-3.5 text-[#8A8F99] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchFocused(true);
                }}
                placeholder="Search person or branch…"
                className="w-full h-8 pl-8 pr-2.5 bg-[#FAF9F5] border border-[#D8D4C9] rounded-md text-xs text-[#1B1E23] placeholder:text-[#8A8F99] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1E3A5F]"
              />

              {searchFocused && (
                <div className="absolute left-0 right-0 top-9 bg-white border border-[#D8D4C9] rounded-lg shadow-xl overflow-hidden z-50 max-h-72 overflow-y-auto divide-y divide-[#F2F0EA]">
                  {searchResults.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-[#5C616B]">
                      No records match “{searchQuery}”.
                    </div>
                  ) : (
                    searchResults.map((person) => {
                      const alreadyAdded = activePersonIds.includes(person.id);
                      return (
                        <button
                          key={person.id}
                          type="button"
                          onClick={() => handleAddPerson(person.id)}
                          className="w-full px-3 py-2 text-left hover:bg-[#F7F6F2] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs font-medium text-[#1B1E23]">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{backgroundColor: person.colorOverride || person.color}}
                              />
                              <span className="truncate">{person.fullName}</span>
                            </div>
                            <div className="text-[11px] text-[#5C616B] pl-4 truncate">
                              <span className="font-mono-nums">
                                {person.birthYear}–{person.deathYear ?? '…'}
                              </span>
                              {person.branch ? ` · ${person.branch}` : ''}
                              {person.occupation ? ` · ${person.occupation}` : ''}
                            </div>
                          </div>
                          <span className="text-[11px] font-medium text-[#1E3A5F] shrink-0">
                            {alreadyAdded ? 'Shown' : 'Add'}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Active people strip */}
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              {activePersonIds.map((pid) => {
                const p = personMap.get(pid);
                if (!p) return null;
                return (
                  <div
                    key={pid}
                    className="h-7 pl-2 pr-1 rounded-md border text-xs inline-flex items-center gap-1 whitespace-nowrap transition-colors bg-white border-[#D8D4C9] text-[#5C616B]"
                  >
                    <button
                      type="button"
                      onClick={() => handleSetAnchor(pid)}
                      onDoubleClick={() => setInspectedPersonId(pid)}
                      className="inline-flex items-center gap-1.5 cursor-pointer"
                      title={`${p.fullName} (${p.branch || p.surname}) · Double-click to edit`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{backgroundColor: p.colorOverride || p.color}}
                      />
                      <span className="font-medium text-[#1B1E23]">
                        {p.givenName} {p.surname}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemovePerson(pid)}
                      className="p-0.5 text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
                      aria-label={`Remove ${p.fullName} from view`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right controls: Layout arrangement + Role + Add */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">

            {/* Window arrangement controls (Atlas tab only) */}
            {activeTab === 'atlas' && (
              <div
                className="flex items-center border border-[#D8D4C9] rounded-md bg-white overflow-hidden"
                role="group"
                aria-label="Window layout"
              >
                <button
                  type="button"
                  onClick={() => setAtlasLayout('stacked')}
                  className={`h-7 px-2 flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                    atlasLayout === 'stacked'
                      ? 'bg-[#EEF2F6] text-[#1E3A5F]'
                      : 'text-[#5C616B] hover:bg-[#FAF9F5]'
                  }`}
                  title="Stack map above timeline"
                >
                  <Rows2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setAtlasLayout('side')}
                  className={`h-7 px-2 flex items-center gap-1 text-[11px] font-medium border-l border-[#E4E1D9] cursor-pointer ${
                    atlasLayout === 'side'
                      ? 'bg-[#EEF2F6] text-[#1E3A5F]'
                      : 'text-[#5C616B] hover:bg-[#FAF9F5]'
                  }`}
                  title="Place map and timeline side by side"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSwapped((v) => !v)}
                  className={`h-7 px-2 flex items-center gap-1 text-[11px] font-medium border-l border-[#E4E1D9] cursor-pointer ${
                    swapped
                      ? 'bg-[#EEF2F6] text-[#1E3A5F]'
                      : 'text-[#5C616B] hover:bg-[#FAF9F5]'
                  }`}
                  title={
                    atlasLayout === 'stacked'
                      ? 'Swap top and bottom panes'
                      : 'Swap left and right panes'
                  }
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Privilege switch */}
            <div
              className="flex items-center p-0.5 bg-[#F2F0EA] rounded-md text-[11px]"
              role="group"
              aria-label="Access privileges"
            >
              <button
                type="button"
                onClick={() => setRole('viewer')}
                className={`px-2 py-1 rounded flex items-center gap-1 font-medium cursor-pointer ${
                  role === 'viewer'
                    ? 'bg-white text-[#1B1E23] shadow-xs'
                    : 'text-[#5C616B]'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span className="hidden sm:inline">Viewer</span>
              </button>
              <button
                type="button"
                onClick={() => setRole('editor')}
                className={`px-2 py-1 rounded flex items-center gap-1 font-medium cursor-pointer ${
                  role === 'editor'
                    ? 'bg-white text-[#1E3A5F] shadow-xs'
                    : 'text-[#5C616B]'
                }`}
              >
                <Edit3 className="w-3 h-3" />
                <span className="hidden sm:inline">Editor</span>
              </button>
            </div>

            {role === 'editor' && (
              <button
                type="button"
                onClick={() => setIsCreatingEvent(true)}
                className="h-7 px-2.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-xs font-medium text-[#1B1E23] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#1E3A5F]" />
                <span className="hidden sm:inline">Add event</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main content area */}
      <main className="flex-1 min-h-0 flex flex-col">
        {!idbHydrated && expectSavedArchiveRef.current ? (
          <div className="flex-1 flex items-center justify-center p-8 text-center">
            <div className="bg-white border border-[#E4E1D9] rounded-lg px-6 py-4 shadow-xs text-xs text-[#5C616B]">
              Restoring your family archive…
            </div>
          </div>
        ) : (
          <>
        {activeTab === 'atlas' && (
          <div
            ref={splitContainerRef}
            className={`flex-1 min-h-0 flex ${
              atlasLayout === 'stacked' ? 'flex-col' : 'flex-col lg:flex-row'
            }`}
          >
            {/* First resizable pane */}
            <section
              style={
                atlasLayout === 'stacked'
                  ? {height: `${splitRatio * 100}%`}
                  : {flexBasis: `${splitRatio * 100}%`}
              }
              className={`min-h-[200px] min-w-[260px] shrink-0 overflow-hidden ${
                atlasLayout === 'side' ? 'lg:h-full' : 'w-full'
              }`}
            >
              {firstPane}
            </section>

            {/* Draggable splitter handle */}
            <div
              role="separator"
              aria-orientation={atlasLayout === 'stacked' ? 'horizontal' : 'vertical'}
              onPointerDown={(e) => {
                e.preventDefault();
                setIsDraggingSplit(true);
              }}
              title="Drag to resize panes"
              className={`shrink-0 bg-[#E4E1D9] hover:bg-[#1E3A5F]/60 transition-colors flex items-center justify-center z-10 ${
                atlasLayout === 'stacked'
                  ? 'h-[6px] w-full cursor-row-resize'
                  : 'h-[6px] lg:h-full lg:w-[6px] cursor-row-resize lg:cursor-col-resize'
              } ${isDraggingSplit ? 'bg-[#1E3A5F]' : ''}`}
            >
              <span
                aria-hidden="true"
                className={`rounded-full bg-[#B5AFA3] ${
                  atlasLayout === 'stacked' ? 'w-10 h-[2px]' : 'w-10 h-[2px] lg:w-[2px] lg:h-10'
                }`}
              />
            </div>

            {/* Second resizable pane */}
            <section className="flex-1 min-h-[180px] min-w-[260px] overflow-hidden">
              {secondPane}
            </section>
          </div>
        )}

        {activeTab === 'spiral' && (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_340px] divide-y lg:divide-y-0 lg:divide-x divide-[#E4E1D9]">
            <section className="min-h-[460px] lg:min-h-0 h-full">
              {timelinePane(true)}
            </section>
            <aside className="bg-white flex flex-col min-h-0 overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E4E1D9]">
                <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                  Chronology
                </h2>
                <p className="text-xs text-[#5C616B]">
                  {sidebarEvents.length} events across {activePersonIds.length}{' '}
                  {activePersonIds.length === 1 ? 'person' : 'people'}
                </p>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-[#F1EFE9]">
                {sidebarEvents.map((ev) => {
                  const meta = EVENT_TYPE_META[ev.type] || EVENT_TYPE_META.other;
                  const place = ev.placeId ? placeMap.get(ev.placeId) : undefined;
                  const isSelected = ev.id === selectedEventId;
                  return (
                    <div
                      key={ev.id}
                      onClick={() => setSelectedEventId(ev.id)}
                      onDoubleClick={() => setInspectedEventId(ev.id)}
                      className={`px-4 py-3 cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#F0F4F8]' : 'hover:bg-[#FAF9F5]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#5C616B]">
                        <span className="font-medium" style={{color: meta.accent}}>
                          {meta.label}
                        </span>
                        <span className="font-mono-nums">
                          {formatEventDate(ev.startDate, ev.endDate)}
                        </span>
                      </div>
                      <div className="text-sm font-medium text-[#1B1E23] mt-0.5 leading-snug">
                        {ev.title}
                      </div>
                      {place && (
                        <div className="text-xs text-[#5C616B] mt-0.5 truncate">
                          {place.name}
                          {place.lat === null ? ' · no coordinates' : ''}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </aside>
          </div>
        )}

        {activeTab === 'stories' && (
          <StoryView
            stories={stories}
            people={dataset.people}
            events={dataset.events}
            places={dataset.places}
            historicMaps={historicMaps}
            milestones={activeMilestones}
            historyPacks={historyPacks}
            onChangeHistoryPacks={setHistoryPacks}
            historySourceCounts={historySourceCounts}
            showHistorical={showHistoricalTimeline}
            onChangeShowHistorical={setShowHistoricalTimeline}
            treePrefs={treePrefs}
            role={role}
            grampsSession={grampsSession}
            grampsMedia={dataset.grampsMedia || []}
            onUpdateStories={handleUpdateStories}
            onInspectEvent={setInspectedEventId}
            onInspectPerson={setInspectedPersonId}
            defaultTreePersonIds={treePersonIds}
            onEditTreeInTab={handleEditStoryTreeInTab}
            dossierKeys={dossierKeys}
            dossiers={dossiers}
            notesCatalog={dataset.notesCatalog || []}
            onSaveDossier={handleSaveDossier}
            onOpenDossier={handleOpenDossier}
            jumpToStop={storyJumpRequest}
            onOpenInAtlas={(pids, evId) => {
              if (pids.length > 0) {
                setActivePersonIds(pids);
                setAnchorPersonId(pids[0]);
              }
              if (evId) setSelectedEventId(evId);
              setActiveTab('atlas');
            }}
          />
        )}

        {activeTab === 'tree' && (
          <FamilyTreeView
            people={dataset.people}
            activePersonIds={activePersonIds}
            treePersonIds={treePersonIds}
            onChangeTreePeople={setTreePersonIds}
            onTogglePerson={handleToggleTrackPerson}
            onAddPeople={handleAddPeople}
            onInspectPerson={setInspectedPersonId}
            stories={stories}
            onSaveTreeToStory={handleSaveTreeToStory}
            treePrefs={treePrefs}
            onChangeTreePrefs={setTreePrefs}
            dossierKeys={dossierKeys}
            onOpenDossier={handleOpenDossier}
            onShowInAtlas={(pids) => {
              if (pids.length > 0) {
                setActivePersonIds(pids);
                setAnchorPersonId(pids[0]);
              }
              setActiveTab('atlas');
            }}
          />
        )}

        {activeTab === 'mapprep' && (
          <MapPrepStudio
            historicMaps={historicMaps}
            onPublishHistoricMap={handlePublishHistoricMap}
            onDeleteHistoricMap={handleDeleteHistoricMap}
            onViewInAtlas={handleViewHistoricMapInAtlas}
          />
        )}

        {activeTab === 'archive' && (
          <ArchiveView
            dataset={dataset}
            historicMaps={historicMaps}
            activePersonIds={activePersonIds}
            stories={stories}
            role={role}
            grampsSession={grampsSession}
            historyPacks={historyPacks}
            onChangeHistoryPacks={setHistoryPacks}
            builtInMilestones={{
              general: HISTORICAL_MILESTONES,
              ireland: IRELAND_MILESTONES,
              cork: CORK_MILESTONES,
            }}
            customMilestones={customMilestones}
            onChangeCustomMilestones={handleChangeCustomMilestones}
            onAddPersonAndOpenAtlas={(pid) => {
              handleAddPerson(pid);
              setAnchorPersonId(pid);
              setActiveTab('atlas');
            }}
            onFocusEventInAtlas={handleFocusEventInAtlas}
            onInspectEvent={setInspectedEventId}
            onEditPlace={setEditingPlaceId}
            onInspectMedia={setInspectedMediaId}
            onAddLocalMedia={handleAddLocalMedia}
            onOpenConnect={() => setShowGrampsModal(true)}
            onAddNewEvent={() => {
              setCreateEventDraft({personId: anchorPerson?.id});
              setIsCreatingEvent(true);
            }}
            dossierKeys={dossierKeys}
            onOpenDossier={handleOpenDossier}
          />
        )}
          </>
        )}
      </main>

      {/* Event detail / edit modal */}
      {(inspectedEvent || isCreatingEvent) && (
        <EventModal
          event={inspectedEvent}
          isNew={isCreatingEvent}
          people={dataset.people}
          places={dataset.places}
          allEvents={dataset.events}
          allNotes={dataset.notesCatalog || []}
          role={role}
          defaultPersonId={createEventDraft.personId || anchorPerson?.id}
          defaultStartDate={createEventDraft.year}
          grampsSession={grampsSession}
          activePersonIds={activePersonIds}
          onClose={() => {
            setInspectedEventId(null);
            setIsCreatingEvent(false);
            setCreateEventDraft({});
          }}
          onSave={handleSaveEvent}
          onDelete={handleDeleteEvent}
          onAddPersonToMap={handleAddPerson}
          onInspectMedia={setInspectedMediaId}
          onMissingNotesLoaded={handleMergeLoadedNotes}
          hasDossier={Boolean(inspectedEvent && dossierKeys.has(`event:${inspectedEvent.id}`))}
          onOpenDossier={
            inspectedEvent
              ? () => {
                  const id = inspectedEvent.id;
                  setInspectedEventId(null);
                  handleOpenDossier({kind: 'event', id});
                }
              : undefined
          }
        />
      )}

      {/* Person detail / edit modal (opened by double-clicking person name) */}
      {inspectedPerson && (
        <PersonModal
          person={inspectedPerson}
          allPeople={dataset.people}
          allEvents={dataset.events}
          allNotes={dataset.notesCatalog || []}
          eventCount={
            dataset.events.filter((e) => e.personIds.includes(inspectedPerson.id))
              .length
          }
          role={role}
          grampsSession={grampsSession}
          onInspectMedia={setInspectedMediaId}
          onMissingNotesLoaded={handleMergeLoadedNotes}
          hasDossier={dossierKeys.has(`person:${inspectedPerson.id}`)}
          onOpenDossier={() => {
            const id = inspectedPerson.id;
            setInspectedPersonId(null);
            handleOpenDossier({kind: 'person', id});
          }}
          onClose={() => setInspectedPersonId(null)}
          onSave={handleSavePerson}
        />
      )}

      {/* Media Inspector modal (drag-to-crop, metadata, privacy, notes, links) */}
      {inspectedMedia && (
        <MediaInspector
          media={inspectedMedia}
          allPeople={dataset.people}
          allEvents={dataset.events}
          allNotes={dataset.notesCatalog || []}
          stories={stories}
          role={role}
          grampsSession={grampsSession}
          onSave={handleSaveMedia}
          onInspectEvent={(eid) => {
            setInspectedMediaId(null);
            setInspectedEventId(eid);
          }}
          hasDossier={dossierKeys.has(`media:${inspectedMedia.id}`)}
          onOpenDossier={() => {
            const id = inspectedMedia.id;
            setInspectedMediaId(null);
            handleOpenDossier({kind: 'media', id});
          }}
          onClose={() => setInspectedMediaId(null)}
        />
      )}

      {/* Gramps Web API & JSON import modal */}
      {showGrampsModal && (
        <GrampsModal
          sourceLabel={dataset.sourceLabel}
          role={role}
          activeSession={grampsSession}
          pendingCount={pendingChanges.length}
          onPushPending={handlePushPending}
          onChangeRole={setRole}
          onLoadDataset={handleLoadDataset}
          onDisconnect={() => {
            clearSavedGrampsSession();
            setGrampsSession(null);
          }}
          onResetSample={handleResetSample}
          onClose={() => setShowGrampsModal(false)}
        />
      )}

      {/* Interactive Place coordinate editor modal */}
      {editingPlaceId && (() => {
        const targetPlace = dataset.places.find((p) => p.id === editingPlaceId);
        if (!targetPlace) return null;
        return (
          <PlaceModal
            place={targetPlace}
            historicMaps={historicMaps}
            isGrampsConnected={Boolean(grampsSession)}
            hasDossier={dossierKeys.has(`place:${targetPlace.id}`)}
            onOpenDossier={() => {
              const id = targetPlace.id;
              setEditingPlaceId(null);
              handleOpenDossier({kind: 'place', id});
            }}
            onSave={handleSavePlace}
            onClose={() => setEditingPlaceId(null)}
          />
        );
      })()}

      {/* Universal slide-over Entity Dossier drawer (breadcrumb back-stack) */}
      <DossierDrawer
        stack={dossierStack}
        people={dataset.people}
        places={dataset.places}
        events={dataset.events}
        stories={stories}
        historicMaps={historicMaps}
        dossiers={dossiers}
        dossierKeys={dossierKeys}
        role={role}
        grampsSession={grampsSession}
        grampsMedia={dataset.grampsMedia || []}
        notesCatalog={dataset.notesCatalog || []}
        onNavigate={handleNavigateDossier}
        onBack={() =>
          setDossierStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : []))
        }
        onJumpToBreadcrumb={(idx) =>
          setDossierStack((prev) => prev.slice(0, idx + 1))
        }
        onClose={() => setDossierStack([])}
        onSaveDossier={handleSaveDossier}
        onDeleteDossier={handleDeleteDossier}
        onOpenInAtlas={(target) => {
          setDossierStack([]);
          if (target.kind === 'person') {
            handleAddPerson(target.id);
            setAnchorPersonId(target.id);
            setActiveTab('atlas');
          } else if (target.kind === 'event') {
            handleFocusEventInAtlas(target.id);
          } else if (target.kind === 'place') {
            const firstEv = dataset.events.find((e) => e.placeId === target.id);
            if (firstEv) {
              handleFocusEventInAtlas(firstEv.id);
            } else {
              setActiveTab('atlas');
            }
          } else if (target.kind === 'story') {
            setStoryJumpRequest({storyId: target.id, stopIndex: 0, nonce: Date.now()});
            setActiveTab('stories');
          } else if (target.kind === 'map') {
            handleViewHistoricMapInAtlas(target.id);
          }
        }}
        onOpenRecord={(target) => {
          setDossierStack([]);
          if (target.kind === 'person') setInspectedPersonId(target.id);
          else if (target.kind === 'event') setInspectedEventId(target.id);
          else if (target.kind === 'place') setEditingPlaceId(target.id);
          else if (target.kind === 'media') setInspectedMediaId(target.id);
          else if (target.kind === 'story') {
            setStoryJumpRequest({storyId: target.id, stopIndex: 0, nonce: Date.now()});
            setActiveTab('stories');
          } else if (target.kind === 'map') {
            setActiveTab('mapprep');
          }
        }}
        onOpenStoryStop={(storyId, stopIdx) => {
          setDossierStack([]);
          setStoryJumpRequest({storyId, stopIndex: stopIdx, nonce: Date.now()});
          setActiveTab('stories');
        }}
      />

      {/* Subtle sync toast notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-4 right-4 z-[1200] max-w-md px-4 py-2.5 rounded-lg shadow-lg border text-xs font-medium flex items-center justify-between gap-3 ${
            toast.kind === 'ok'
              ? 'bg-white border-[#C5DDD0] text-[#2B6247]'
              : 'bg-[#FDF2F2] border-[#E8B8B8] text-[#8C3B3B]'
          }`}
        >
          <span>{toast.text}</span>
          <div className="flex items-center gap-2 shrink-0">
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                onClick={() => {
                  const fn = toast.onAction;
                  setToast(null);
                  fn?.();
                }}
                className="px-2 py-1 rounded bg-[#8C3B3B] text-white hover:bg-[#722F2F] text-[11px] font-medium cursor-pointer"
              >
                {toast.actionLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => setToast(null)}
              className="opacity-60 hover:opacity-100 cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
