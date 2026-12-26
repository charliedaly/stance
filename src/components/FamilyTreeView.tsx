import {useEffect, useMemo, useRef, useState} from 'react';
import {
  BookOpen,
  Check,
  CircleDot,
  Compass,
  GitBranch,
  Maximize2,
  Minus,
  Network,
  Plus,
  RotateCcw,
  Route,
  Search,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  DossierTarget,
  Person,
  Story,
  TreeColorMode,
  TreeLayoutMode,
  TreeScopeMode,
  TreeViewPrefs,
} from '../types/genealogy';
import {
  buildFamilyGraph,
  computeForceLayout,
  computeGenerationLayout,
  computeRadialGenerationLayout,
  edgeKey,
  findRelationshipPath,
  normalizeReligion,
  normalizeSurname,
} from '../utils/familyGraph';
import {formatLifeYears, hasKnownYear} from '../utils/eventIcons';

interface FamilyTreeViewProps {
  people: Person[];
  activePersonIds: string[];
  treePersonIds: string[];
  onChangeTreePeople: (personIds: string[]) => void;
  onTogglePerson: (personId: string) => void;
  onAddPeople?: (personIds: string[]) => void;
  onInspectPerson: (personId: string) => void;
  onShowInAtlas: (personIds: string[]) => void;
  stories?: Story[];
  onSaveTreeToStory?: (storyId: string, personIds: string[]) => void;
  treePrefs?: TreeViewPrefs;
  onChangeTreePrefs?: (next: TreeViewPrefs) => void;
  embeddedInStory?: {
    storyTitle: string;
    onEditInTreeTab: () => void;
  };
  dossierKeys?: Set<string>;
  onOpenDossier?: (target: DossierTarget) => void;
}

const ARCHIVAL_PALETTE = [
  '#1E3A5F', // Deep Navy
  '#8C3B3B', // Oxblood Crimson
  '#2B6247', // Forest Green
  '#8A601E', // Aged Brass
  '#554073', // Plum Ink
  '#2A6B78', // Slate Teal
  '#6B4A35', // Sepia Umber
  '#B0602B', // Terracotta
  '#4B5E73', // Steel Blue
  '#6C6A36', // Olive Ochre
];

const GENERATION_RAMP = [
  '#1E3A5F',
  '#2F5278',
  '#456E94',
  '#688AA8',
  '#8A601E',
  '#A67B34',
  '#8C3B3B',
  '#6B4A35',
];

function getBranchLabel(p: Person): string {
  return p.branch?.trim() || normalizeSurname(p);
}

function getStackedNameLines(p: Person): string[] {
  const surname = normalizeSurname(p);
  const rawGiven = (p.givenName || '').trim();
  const givenParts = rawGiven ? rawGiven.split(/\s+/).filter(Boolean) : [];
  if (givenParts.length === 0) {
    const fallback = (p.fullName || '').trim().split(/\s+/).filter(Boolean);
    return fallback.length > 0 ? fallback : [surname];
  }
  const last = givenParts[givenParts.length - 1];
  if (surname && surname !== 'Unknown' && last.toLowerCase() !== surname.toLowerCase()) {
    return [...givenParts, surname];
  }
  return givenParts;
}

function getLifeYearsLabel(p: Person): string {
  const hasBirth = Boolean(p.birthYear && p.birthYear > 1000 && p.birthYear < 2100);
  const hasDeath = Boolean(p.deathYear && p.deathYear > 1000 && p.deathYear < 2100);
  if (hasBirth && hasDeath) return `${p.birthYear}–${p.deathYear}`;
  if (hasBirth) return `${p.birthYear}`;
  if (hasDeath) return `?–${p.deathYear}`;
  return '';
}

function countAllDescendants(
  rootId: string,
  peopleById: Map<string, Person>
): number {
  const visited = new Set<string>([rootId]);
  const q = [rootId];
  let count = 0;
  while (q.length > 0) {
    const cur = q.shift()!;
    const p = peopleById.get(cur);
    if (!p) continue;
    for (const cid of p.childIds) {
      if (!peopleById.has(cid) || visited.has(cid)) continue;
      visited.add(cid);
      count++;
      q.push(cid);
    }
  }
  return count;
}

export function FamilyTreeView({
  people,
  activePersonIds,
  treePersonIds,
  onChangeTreePeople,
  onTogglePerson,
  onAddPeople,
  onInspectPerson,
  onShowInAtlas,
  stories = [],
  onSaveTreeToStory,
  treePrefs,
  onChangeTreePrefs,
  embeddedInStory,
  dossierKeys,
  onOpenDossier,
}: FamilyTreeViewProps) {
  const isEmbedded = Boolean(embeddedInStory);
  const [localLayoutMode, setLocalLayoutMode] = useState<TreeLayoutMode>(
    treePrefs?.layoutMode || 'generations'
  );
  const [localColorMode, setLocalColorMode] = useState<TreeColorMode>(
    treePrefs?.colorMode || 'surname'
  );
  const [localScopeMode, setLocalScopeMode] = useState<TreeScopeMode>(() =>
    isEmbedded
      ? 'selected'
      : treePrefs?.scopeMode || (treePersonIds.length > 0 ? 'selected' : 'all')
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [pinnedGroup, setPinnedGroup] = useState<string | null>(null);
  const [highlightMixedOnly, setHighlightMixedOnly] = useState(false);
  const [localLensEnabled, setLocalLensEnabled] = useState(
    treePrefs?.lensEnabled ?? true
  );

  // Tree People picker popover (edits decoupled treePersonIds cohort)
  const [showPeoplePicker, setShowPeoplePicker] = useState(false);
  const [peopleSearch, setPeopleSearch] = useState('');
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const pickerInputRef = useRef<HTMLInputElement | null>(null);

  // "Save to story" dropdown menu
  const [showStorySaveMenu, setShowStorySaveMenu] = useState(false);
  const storyMenuRef = useRef<HTMLDivElement | null>(null);

  // Floating "+ add children / spouse" chooser popover anchored to a tree node
  const [childMenu, setChildMenu] = useState<{
    personId: string;
    top: number;
    left: number;
  } | null>(null);
  const childMenuRef = useRef<HTMLDivElement | null>(null);

  // Branch editing state: default OFF so Tree list displays the exact edited cohort.
  // Clicking + below a person adds a single layer (all children or chosen child).
  const [localIncludeDescendants, setLocalIncludeDescendants] = useState(
    isEmbedded ? false : (treePrefs?.includeDescendants ?? false)
  );

  const isControlledPrefs = Boolean(!isEmbedded && treePrefs && onChangeTreePrefs);
  const layoutMode: TreeLayoutMode = isControlledPrefs
    ? treePrefs!.layoutMode
    : localLayoutMode;
  const colorMode: TreeColorMode = isControlledPrefs
    ? treePrefs!.colorMode
    : localColorMode;
  const scopeMode: TreeScopeMode = isEmbedded
    ? 'selected'
    : isControlledPrefs
    ? treePrefs!.scopeMode
    : localScopeMode;
  const lensEnabled: boolean = isControlledPrefs
    ? treePrefs!.lensEnabled
    : localLensEnabled;
  const includeDescendants: boolean = isEmbedded
    ? false
    : isControlledPrefs
    ? treePrefs!.includeDescendants
    : localIncludeDescendants;

  const updateTreePref = <K extends keyof TreeViewPrefs>(
    key: K,
    value: TreeViewPrefs[K]
  ) => {
    if (isControlledPrefs && treePrefs && onChangeTreePrefs) {
      onChangeTreePrefs({...treePrefs, [key]: value});
    }
  };
  const setLayoutMode = (next: TreeLayoutMode) => {
    setLocalLayoutMode(next);
    updateTreePref('layoutMode', next);
  };
  const setColorMode = (next: TreeColorMode) => {
    setLocalColorMode(next);
    updateTreePref('colorMode', next);
  };
  const setScopeMode = (next: TreeScopeMode) => {
    setLocalScopeMode(next);
    updateTreePref('scopeMode', next);
  };
  const setLensEnabled = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(lensEnabled) : next;
    setLocalLensEnabled(resolved);
    updateTreePref('lensEnabled', resolved);
  };
  const setIncludeDescendants = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(includeDescendants) : next;
    setLocalIncludeDescendants(resolved);
    updateTreePref('includeDescendants', resolved);
  };
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [extraAncestorIds, setExtraAncestorIds] = useState<Set<string>>(() => new Set());
  const [forceExpandIds, setForceExpandIds] = useState<Set<string>>(() => new Set());

  // Path finder state
  const [startPersonId, setStartPersonId] = useState<string>(() => people[0]?.id || '');
  const [endPersonId, setEndPersonId] = useState<string>(() =>
    people.length > 1 ? people[people.length - 1].id : people[0]?.id || ''
  );
  const [includeAlternatePaths, setIncludeAlternatePaths] = useState(false);
  const [expandOneStep, setExpandOneStep] = useState(false);

  // Selection & hover state
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [hoveredPersonId, setHoveredPersonId] = useState<string | null>(null);
  const [pointerPos, setPointerPos] = useState<{x: number; y: number}>({x: 0, y: 0});

  // Pan & zoom transform
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const [transform, setTransform] = useState<{x: number; y: number; k: number}>({
    x: 40,
    y: 40,
    k: 1,
  });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  // Keep default Start/End valid if dataset swaps (e.g. connecting to Gramps)
  useEffect(() => {
    if (people.length === 0) return;
    if (!people.some((p) => p.id === startPersonId)) {
      setStartPersonId(people[0].id);
    }
    if (!people.some((p) => p.id === endPersonId)) {
      setEndPersonId(people[Math.min(1, people.length - 1)].id);
    }
  }, [people, startPersonId, endPersonId]);

  // Close People picker on outside click or Escape
  useEffect(() => {
    if (!showPeoplePicker) return;
    window.setTimeout(() => pickerInputRef.current?.focus(), 0);
    const onDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setShowPeoplePicker(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPeoplePicker(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showPeoplePicker]);

  // Close Save to story menu on outside click or Escape
  useEffect(() => {
    if (!showStorySaveMenu) return;
    const onDown = (e: MouseEvent) => {
      if (storyMenuRef.current && !storyMenuRef.current.contains(e.target as Node)) {
        setShowStorySaveMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowStorySaveMenu(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showStorySaveMenu]);

  // Close floating node child/spouse chooser popover on outside click or Escape
  useEffect(() => {
    if (!childMenu) return;
    const onDown = (e: MouseEvent) => {
      if (childMenuRef.current && !childMenuRef.current.contains(e.target as Node)) {
        setChildMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChildMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [childMenu]);

  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        a.fullName.localeCompare(b.fullName, undefined, {sensitivity: 'base'})
      ),
    [people]
  );

  const activeSet = useMemo(() => new Set(activePersonIds), [activePersonIds]);
  const treeSet = useMemo(() => new Set(treePersonIds), [treePersonIds]);

  const activePeopleCount = useMemo(
    () => people.reduce((acc, p) => acc + (activeSet.has(p.id) ? 1 : 0), 0),
    [people, activeSet]
  );

  const treePeopleCount = useMemo(
    () => people.reduce((acc, p) => acc + (treeSet.has(p.id) ? 1 : 0), 0),
    [people, treeSet]
  );

  const filteredPeoplePicker = useMemo(() => {
    const q = peopleSearch.trim().toLowerCase();
    if (!q) return sortedPeople;
    return sortedPeople.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        normalizeSurname(p).toLowerCase().includes(q) ||
        (p.branch || '').toLowerCase().includes(q) ||
        (hasKnownYear(p.birthYear) && String(p.birthYear).includes(q)) ||
        p.id.toLowerCase().includes(q)
    );
  }, [sortedPeople, peopleSearch]);

  const fullGraph = useMemo(() => buildFamilyGraph(people), [people]);

  const mixedUnionCount = useMemo(
    () => fullGraph.unions.filter((u) => u.isMixedReligion).length,
    [fullGraph.unions]
  );

  const hasAnyReligionData = useMemo(
    () => people.some((p) => Boolean(p.religion?.trim())),
    [people]
  );

  // Compute relationship path when in Path mode
  const pathResult = useMemo(() => {
    if (scopeMode !== 'path') return null;
    if (!startPersonId || !endPersonId) return null;
    return findRelationshipPath(fullGraph, startPersonId, endPersonId, {
      includeAlternatePaths,
      expandOneStep,
    });
  }, [scopeMode, fullGraph, startPersonId, endPersonId, includeAlternatePaths, expandOneStep]);

  const visiblePeople = useMemo(() => {
    if (scopeMode === 'path') {
      if (!pathResult) return [];
      return people.filter((p) => pathResult.nodeIds.has(p.id));
    }

    const byId = fullGraph.peopleById;
    const isBlockedByCollapse = (parentId: string, childId: string): boolean => {
      if (collapsedIds.has(parentId)) return true;
      const child = byId.get(childId);
      if (!child) return false;
      return child.parentIds.some((pid) => collapsedIds.has(pid));
    };

    if (scopeMode === 'selected') {
      // Exact-cohort mode (default): show strictly treePersonIds (no auto-pulled spouses/descendants)
      if (!includeDescendants || isEmbedded) {
        const exactIds = new Set(treePersonIds);
        return people.filter((p) => exactIds.has(p.id));
      }

      const visible = new Set<string>();
      const queue: string[] = [];

      // Seed from decoupled Tree list
      for (const id of treePersonIds) {
        if (!byId.has(id)) continue;
        visible.add(id);
        if (!collapsedIds.has(id)) {
          queue.push(id);
        }
      }

      // Include any ancestors added via upward "+" handles
      for (const id of extraAncestorIds) {
        if (!byId.has(id)) continue;
        visible.add(id);
        if (forceExpandIds.has(id) && !collapsedIds.has(id)) {
          queue.push(id);
        }
      }

      // Expand descendants recursively unless stopped by collapsedIds
      const expanded = new Set<string>(queue);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (collapsedIds.has(cur)) continue;
        const p = byId.get(cur);
        if (!p) continue;
        for (const cid of p.childIds) {
          if (!byId.has(cid)) continue;
          if (isBlockedByCollapse(cur, cid)) continue;
          visible.add(cid);
          if (!collapsedIds.has(cid) && !expanded.has(cid)) {
            expanded.add(cid);
            queue.push(cid);
          }
        }
      }

      // Bring in spouses of visible people so couples stay joined by union dots
      const baseList = Array.from(visible);
      for (const id of baseList) {
        const p = byId.get(id);
        if (!p) continue;
        if (extraAncestorIds.has(id) && !treeSet.has(id) && !forceExpandIds.has(id)) {
          continue;
        }
        for (const sid of p.spouseIds) {
          if (byId.has(sid)) visible.add(sid);
        }
      }

      return people.filter((p) => visible.has(p.id));
    }

    // Scope: 'all' (Everyone) — honor any collapsed branch toggles cleanly
    if (collapsedIds.size === 0) return people;

    const candidateHidden = new Set<string>();
    const hideQ: string[] = [];
    for (const cid of collapsedIds) {
      const cp = byId.get(cid);
      if (!cp) continue;
      for (const ch of cp.childIds) {
        if (byId.has(ch) && !candidateHidden.has(ch)) {
          candidateHidden.add(ch);
          hideQ.push(ch);
        }
      }
    }
    while (hideQ.length > 0) {
      const cur = hideQ.shift()!;
      const p = byId.get(cur);
      if (!p) continue;
      for (const ch of p.childIds) {
        if (byId.has(ch) && !candidateHidden.has(ch)) {
          candidateHidden.add(ch);
          hideQ.push(ch);
        }
      }
    }

    // Rescue descendants reachable from any non-collapsed line
    const kept = new Set<string>();
    const rescueQ: string[] = [];
    for (const p of people) {
      if (!candidateHidden.has(p.id)) {
        kept.add(p.id);
        if (!collapsedIds.has(p.id)) rescueQ.push(p.id);
      }
    }
    while (rescueQ.length > 0) {
      const cur = rescueQ.shift()!;
      if (collapsedIds.has(cur)) continue;
      const p = byId.get(cur);
      if (!p) continue;
      for (const ch of p.childIds) {
        if (!byId.has(ch) || kept.has(ch)) continue;
        if (isBlockedByCollapse(cur, ch)) continue;
        kept.add(ch);
        if (!collapsedIds.has(ch)) rescueQ.push(ch);
      }
    }

    // Prune marrying-in spouses (no parents in dataset) who are solely attached to hidden people
    for (const p of [...people]) {
      if (!kept.has(p.id)) continue;
      if (p.parentIds.some((pid) => byId.has(pid))) continue;
      if (p.spouseIds.length === 0) continue;
      const hasKeptSpouse = p.spouseIds.some((sid) => kept.has(sid));
      const hasKeptChild = p.childIds.some((cid) => kept.has(cid));
      if (!hasKeptSpouse && !hasKeptChild) {
        kept.delete(p.id);
      }
    }

    return people.filter((p) => kept.has(p.id));
  }, [
    scopeMode,
    pathResult,
    people,
    treePersonIds,
    treeSet,
    isEmbedded,
    fullGraph.peopleById,
    includeDescendants,
    collapsedIds,
    extraAncestorIds,
    forceExpandIds,
  ]);

  const visibleIds = useMemo(
    () => new Set(visiblePeople.map((p) => p.id)),
    [visiblePeople]
  );

  // Exact tree cohort editors (decoupled from Timeline activePersonIds)
  const toggleTreePerson = (personId: string) => {
    if (!fullGraph.peopleById.has(personId)) return;
    if (treeSet.has(personId)) {
      onChangeTreePeople(treePersonIds.filter((id) => id !== personId));
    } else {
      onChangeTreePeople([...treePersonIds, personId]);
    }
  };

  const addTreePeople = (ids: string[]) => {
    const next = new Set(treePersonIds);
    for (const id of ids) {
      if (fullGraph.peopleById.has(id)) next.add(id);
    }
    onChangeTreePeople(Array.from(next));
  };

  const getAllDescendantIds = (rootId: string): string[] => {
    const visited = new Set<string>([rootId]);
    const out: string[] = [];
    const q = [rootId];
    while (q.length > 0) {
      const cur = q.shift()!;
      const p = fullGraph.peopleById.get(cur);
      if (!p) continue;
      for (const cid of p.childIds) {
        if (!fullGraph.peopleById.has(cid) || visited.has(cid)) continue;
        visited.add(cid);
        out.push(cid);
        q.push(cid);
      }
    }
    return out;
  };

  const removeTreeDescendants = (personId: string) => {
    const descSet = new Set(getAllDescendantIds(personId));
    if (descSet.size === 0) return;
    onChangeTreePeople(treePersonIds.filter((id) => !descSet.has(id)));
  };

  const handleLoadFromTimeline = () => {
    const next = activePersonIds.filter((id) => fullGraph.peopleById.has(id));
    onChangeTreePeople(next);
    setIncludeDescendants(false);
    setCollapsedIds(new Set());
    setExtraAncestorIds(new Set());
    setForceExpandIds(new Set());
    setChildMenu(null);
  };

  // Branch editing handlers
  const hasBranchEdits =
    collapsedIds.size > 0 || extraAncestorIds.size > 0 || forceExpandIds.size > 0;

  const resetBranchEdits = () => {
    setCollapsedIds(new Set());
    setExtraAncestorIds(new Set());
    setForceExpandIds(new Set());
  };

  const getHiddenParentIds = (personId: string): string[] => {
    const p = fullGraph.peopleById.get(personId);
    if (!p) return [];
    return p.parentIds.filter(
      (pid) => fullGraph.peopleById.has(pid) && !visibleIds.has(pid)
    );
  };

  const getHiddenChildIds = (personId: string): string[] => {
    const p = fullGraph.peopleById.get(personId);
    if (!p) return [];
    return p.childIds.filter(
      (cid) => fullGraph.peopleById.has(cid) && !visibleIds.has(cid)
    );
  };

  const isExactCohortEdit = scopeMode === 'selected' && !includeDescendants && !isEmbedded;

  const handleExtendParents = (personId: string) => {
    const hiddenParents = getHiddenParentIds(personId);
    if (hiddenParents.length === 0) return;
    if (isExactCohortEdit) {
      addTreePeople(hiddenParents);
      return;
    }
    setExtraAncestorIds((prev) => {
      const next = new Set(prev);
      for (const pid of hiddenParents) next.add(pid);
      return next;
    });
  };

  const openChildMenuForNode = (personId: string, target: Element) => {
    const rect = target.getBoundingClientRect();
    const menuW = 286;
    const estH = 320;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const left = Math.max(12, Math.min(vw - menuW - 12, rect.left + rect.width / 2 - menuW / 2));
    const spaceBelow = vh - rect.bottom;
    const top =
      spaceBelow >= estH + 12 || rect.top < estH
        ? Math.min(vh - 140, rect.bottom + 8)
        : Math.max(12, rect.top - estH - 8);
    setChildMenu((cur) => (cur?.personId === personId ? null : {personId, top, left}));
  };

  const handleToggleDescendants = (personId: string) => {
    const hiddenChildren = getHiddenChildIds(personId);
    if (isExactCohortEdit) {
      if (hiddenChildren.length > 0) {
        addTreePeople(hiddenChildren);
      } else {
        removeTreeDescendants(personId);
      }
      return;
    }

    const isCollapsed = collapsedIds.has(personId);
    if (isCollapsed || hiddenChildren.length > 0) {
      setCollapsedIds((prev) => {
        if (!prev.has(personId)) return prev;
        const next = new Set(prev);
        next.delete(personId);
        return next;
      });
      setForceExpandIds((prev) => {
        const next = new Set(prev);
        next.add(personId);
        return next;
      });
    } else {
      setCollapsedIds((prev) => {
        const next = new Set(prev);
        next.add(personId);
        return next;
      });
      setForceExpandIds((prev) => {
        if (!prev.has(personId)) return prev;
        const next = new Set(prev);
        next.delete(personId);
        return next;
      });
    }
  };

  // Compute layout for the visible subset
  const isCompact = visiblePeople.length > 55;
  const layout = useMemo(() => {
    if (layoutMode === 'radial') {
      return computeRadialGenerationLayout(visiblePeople, fullGraph, isCompact);
    }
    if (layoutMode === 'force') {
      return computeForceLayout(visiblePeople, fullGraph, isCompact);
    }
    return computeGenerationLayout(visiblePeople, fullGraph, isCompact);
  }, [layoutMode, visiblePeople, fullGraph, isCompact]);

  // Fit graph nicely inside viewport.
  // On automatic updates in Top-down mode, keep zoom readable (>= 0.82) so users can
  // read every name comfortably and pan/scroll to explore wider or deeper branches.
  // Clicking the explicit Fit button passes forceFitAll=true to view the whole graph.
  const fitToView = (forceFitAll = false) => {
    const el = canvasWrapRef.current;
    if (!el || visiblePeople.length === 0) return;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    if (!vw || !vh) return;
    const pad = 48;
    const kx = (vw - pad * 2) / Math.max(1, layout.width);
    const ky = (vh - pad * 2) / Math.max(1, layout.height);
    const rawFit = Math.min(kx, ky);
    const minAutoK = !forceFitAll && layoutMode === 'generations' ? 0.82 : 0.18;
    const nextK = Math.max(minAutoK, Math.min(1.35, rawFit));
    const scaledW = layout.width * nextK;
    const scaledH = layout.height * nextK;
    const nextX = (vw - scaledW) / 2;
    const nextY = scaledH <= vh ? (vh - scaledH) / 2 : 24;
    if (Number.isFinite(nextX) && Number.isFinite(nextY) && Number.isFinite(nextK)) {
      setTransform({x: nextX, y: nextY, k: nextK});
    }
  };

  useEffect(() => {
    const id = window.requestAnimationFrame(() => fitToView(isEmbedded));
    return () => window.cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    layoutMode,
    scopeMode,
    visiblePeople.length,
    treePersonIds.length,
    includeDescendants,
    isEmbedded,
    startPersonId,
    endPersonId,
    includeAlternatePaths,
    expandOneStep,
  ]);

  // Group counts & colors for current colorMode
  const {groupKeyOf, legendItems, colorOfPerson} = useMemo(() => {
    const getGroupKey = (p: Person): string => {
      if (colorMode === 'surname') return normalizeSurname(p);
      if (colorMode === 'religion') return normalizeReligion(p.religion);
      if (colorMode === 'branch') return getBranchLabel(p);
      return `Gen ${(fullGraph.generations.get(p.id) ?? 0) + 1}`;
    };

    const counts = new Map<string, number>();
    for (const p of visiblePeople) {
      const k = getGroupKey(p);
      counts.set(k, (counts.get(k) || 0) + 1);
    }

    const ordered = Array.from(counts.entries()).sort((a, b) => {
      if (colorMode === 'generation') {
        const na = parseInt(a[0].replace(/\D/g, ''), 10) || 0;
        const nb = parseInt(b[0].replace(/\D/g, ''), 10) || 0;
        return na - nb;
      }
      if (a[0] === 'Unknown') return 1;
      if (b[0] === 'Unknown') return -1;
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    });

    const colorMap = new Map<string, string>();
    ordered.forEach(([key], idx) => {
      if (key === 'Unknown') {
        colorMap.set(key, '#B8B3A7');
      } else if (colorMode === 'generation') {
        colorMap.set(key, GENERATION_RAMP[idx % GENERATION_RAMP.length]);
      } else {
        colorMap.set(key, ARCHIVAL_PALETTE[idx % ARCHIVAL_PALETTE.length]);
      }
    });

    const items = ordered.slice(0, 14).map(([key, count]) => ({
      key,
      count,
      color: colorMap.get(key) || '#6B7280',
    }));

    return {
      groupKeyOf: getGroupKey,
      legendItems: items,
      colorOfPerson: (p: Person) => colorMap.get(getGroupKey(p)) || '#9CA3AF',
    };
  }, [colorMode, visiblePeople, fullGraph.generations]);

  // Reset pinned group when switching colorMode
  useEffect(() => {
    setPinnedGroup(null);
    if (colorMode !== 'religion') setHighlightMixedOnly(false);
  }, [colorMode]);

  // Precompute people inside mixed-religion marriages
  const mixedMemberIds = useMemo(() => {
    const s = new Set<string>();
    for (const u of fullGraph.unions) {
      if (u.isMixedReligion) {
        s.add(u.spouseA);
        s.add(u.spouseB);
      }
    }
    return s;
  }, [fullGraph.unions]);

  // Search matches (for highlighting & quick jump)
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return new Set<string>();
    const s = new Set<string>();
    for (const p of visiblePeople) {
      if (
        p.fullName.toLowerCase().includes(q) ||
        normalizeSurname(p).toLowerCase().includes(q) ||
        (p.religion || '').toLowerCase().includes(q) ||
        (hasKnownYear(p.birthYear) && String(p.birthYear).includes(q))
      ) {
        s.add(p.id);
      }
    }
    return s;
  }, [searchQuery, visiblePeople]);

  // Determine active focus (hovered or selected) neighbors for crisp edge highlighting
  const activeFocusId = hoveredPersonId || selectedPersonId;
  const neighborIds = useMemo(() => {
    if (!activeFocusId) return null;
    const s = new Set<string>([activeFocusId]);
    for (const e of fullGraph.adjacency.get(activeFocusId) || []) {
      s.add(e.neighborId);
    }
    return s;
  }, [activeFocusId, fullGraph.adjacency]);

  const hasFilterHighlight = Boolean(
    pinnedGroup || highlightMixedOnly || searchMatches.size > 0
  );

  const isPersonHighlighted = (p: Person): boolean => {
    if (highlightMixedOnly && !mixedMemberIds.has(p.id)) return false;
    if (pinnedGroup && groupKeyOf(p) !== pinnedGroup) return false;
    if (searchMatches.size > 0 && !searchMatches.has(p.id)) return false;
    return true;
  };

  // Visible unions & single-parent edges.
  // Always draw a direct parent->child line when both parent and child are visible
  // even if the other spouse isn't in the current Tree/Story cohort.
  const {visibleUnions, visibleSingleEdges} = useMemo(() => {
    const unions = fullGraph.unions.filter(
      (u) => visibleIds.has(u.spouseA) && visibleIds.has(u.spouseB)
    );
    const coveredParentsByChild = new Map<string, Set<string>>();
    for (const u of unions) {
      for (const cid of u.childIds) {
        if (!visibleIds.has(cid)) continue;
        let ps = coveredParentsByChild.get(cid);
        if (!ps) {
          ps = new Set<string>();
          coveredParentsByChild.set(cid, ps);
        }
        ps.add(u.spouseA);
        ps.add(u.spouseB);
      }
    }
    const singles: Array<{parentId: string; childId: string}> = [];
    const seen = new Set<string>();
    for (const p of visiblePeople) {
      const covered = coveredParentsByChild.get(p.id);
      for (const pid of p.parentIds) {
        if (!visibleIds.has(pid)) continue;
        if (covered?.has(pid)) continue;
        const key = `${pid}->${p.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        singles.push({parentId: pid, childId: p.id});
      }
    }
    return {visibleUnions: unions, visibleSingleEdges: singles};
  }, [fullGraph.unions, visibleIds, visiblePeople]);

  const panToPerson = (personId: string) => {
    const pt = layout.personPos.get(personId);
    const el = canvasWrapRef.current;
    if (!pt || !el) return;
    const targetK = Math.max(transform.k, 1.05);
    setTransform({
      k: targetK,
      x: el.clientWidth / 2 - pt.x * targetK,
      y: el.clientHeight / 2 - pt.y * targetK,
    });
    setSelectedPersonId(personId);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = canvasWrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    setTransform((prev) => {
      const nextK = Math.max(0.15, Math.min(3.5, prev.k * factor));
      const wx = (mx - prev.x) / prev.k;
      const wy = (my - prev.y) / prev.k;
      return {
        k: nextK,
        x: mx - wx * nextK,
        y: my - wy * nextK,
      };
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as Element).closest('button, input, select, [data-tree-action]')) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: transform.x,
      originY: transform.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    setPointerPos({x: e.clientX, y: e.clientY});
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;
    setTransform((prev) => ({
      ...prev,
      x: d.originX + dx,
      y: d.originY + dy,
    }));
  };

  const handlePointerUp = () => {
    if (dragRef.current && !dragRef.current.moved) {
      setSelectedPersonId(null);
    }
    dragRef.current = null;
  };

  const hoveredPerson = hoveredPersonId ? fullGraph.peopleById.get(hoveredPersonId) || null : null;
  const selectedPerson = selectedPersonId ? fullGraph.peopleById.get(selectedPersonId) || null : null;

  const peopleMatchingHighlight = useMemo(() => {
    if (!hasFilterHighlight) return visiblePeople;
    return visiblePeople.filter(isPersonHighlighted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visiblePeople, hasFilterHighlight, pinnedGroup, highlightMixedOnly, searchMatches, colorMode]);

  const showNodeLabels = transform.k >= (isCompact ? 0.52 : 0.36);
  const nodeRadius = isCompact ? 10 : 13;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#F7F6F2] overflow-hidden">
      {/* Compact top control bar */}
      <div className="shrink-0 bg-white border-b border-[#E4E1D9] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        {/* Left: Scope + Layout */}
        <div className="flex items-center gap-2 flex-wrap">
          {isEmbedded ? (
            <div className="flex items-center gap-2 pr-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F]">
                <GitBranch className="w-3.5 h-3.5" />
                <span>{visiblePeople.length} people in story tree</span>
              </span>
            </div>
          ) : (
            <div className="flex items-center p-0.5 bg-[#EAE7DF] rounded-md">
              <button
                type="button"
                onClick={() => setScopeMode('all')}
                className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                  scopeMode === 'all'
                    ? 'bg-white text-[#1B1E23] shadow-xs'
                    : 'text-[#5C616B] hover:text-[#1B1E23]'
                }`}
              >
                <Network className="w-3.5 h-3.5" />
                <span>Everyone ({people.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setScopeMode('selected')}
                className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                  scopeMode === 'selected'
                    ? 'bg-white text-[#1E3A5F] shadow-xs'
                    : 'text-[#5C616B] hover:text-[#1B1E23]'
                }`}
                title="Show your custom Tree list (decoupled from the Timeline)"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Tree list ({treePeopleCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setScopeMode('path')}
                className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                  scopeMode === 'path'
                    ? 'bg-white text-[#1E3A5F] shadow-xs'
                    : 'text-[#5C616B] hover:text-[#1B1E23]'
                }`}
              >
                <Route className="w-3.5 h-3.5" />
                <span>Connect two</span>
              </button>
            </div>
          )}

          <div className="flex items-center p-0.5 bg-[#EAE7DF] rounded-md">
            <button
              type="button"
              onClick={() => setLayoutMode('generations')}
              className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                layoutMode === 'generations'
                  ? 'bg-white text-[#1E3A5F] shadow-xs'
                  : 'text-[#5C616B] hover:text-[#1B1E23]'
              }`}
              title="Standard top-down generations layout"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Top-down</span>
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('radial')}
              className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                layoutMode === 'radial'
                  ? 'bg-white text-[#1E3A5F] shadow-xs'
                  : 'text-[#5C616B] hover:text-[#1B1E23]'
              }`}
              title="Circular top-down layout starting with oldest ancestors at the center"
            >
              <CircleDot className="w-3.5 h-3.5" />
              <span>Circular</span>
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('force')}
              className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                layoutMode === 'force'
                  ? 'bg-white text-[#1E3A5F] shadow-xs'
                  : 'text-[#5C616B] hover:text-[#1B1E23]'
              }`}
              title="Adaptive time-period cluster web"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Cluster web</span>
            </button>
          </div>
        </div>

        {/* Center/Right: Color mode + Search + Lens + Atlas */}
        <div className="flex items-center gap-2 flex-wrap">
          <label className="inline-flex items-center gap-1.5 text-[#5C616B]">
            <span>Colour by</span>
            <select
              value={colorMode}
              onChange={(e) => setColorMode(e.target.value as TreeColorMode)}
              className="h-7 px-2 bg-[#FAF9F5] border border-[#D8D4C9] rounded text-xs font-medium text-[#1B1E23] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
            >
              <option value="surname">Surname</option>
              <option value="religion">Religion</option>
              <option value="branch">Branch</option>
              <option value="generation">Generation</option>
            </select>
          </label>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8A8F99] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchMatches.size > 0) {
                  const first = Array.from(searchMatches)[0];
                  panToPerson(first);
                }
              }}
              placeholder="Find name, surname, year…"
              className="w-44 h-7 pl-7 pr-6 bg-[#FAF9F5] border border-[#D8D4C9] rounded text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Decoupled Tree People picker popover */}
          {!isEmbedded && (
            <div ref={pickerRef} className="relative">
              <button
                type="button"
                onClick={() => setShowPeoplePicker((v) => !v)}
                className={`h-7 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                  showPeoplePicker || scopeMode === 'selected'
                    ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                    : 'bg-white border-[#D8D4C9] text-[#1B1E23] hover:bg-[#FAF9F5]'
                }`}
                title="Add or remove people in the Tree list (independent of the Timeline)"
              >
                <UserPlus className="w-3.5 h-3.5 text-[#1E3A5F]" />
                <span>People ({treePeopleCount})</span>
              </button>

              {showPeoplePicker && (
                <div className="absolute right-0 top-8 z-40 w-72 bg-white border border-[#D8D4C9] rounded-lg shadow-xl p-3 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#1B1E23]">
                      Tree list ({treePeopleCount})
                    </span>
                    <div className="flex items-center gap-2">
                      {activePeopleCount > 0 && (
                        <button
                          type="button"
                          onClick={handleLoadFromTimeline}
                          className="text-[11px] text-[#1E3A5F] hover:underline cursor-pointer"
                          title="Replace Tree list with current Timeline people"
                        >
                          Use Timeline ({activePeopleCount})
                        </button>
                      )}
                      {treePeopleCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onChangeTreePeople([])}
                          className="text-[11px] text-[#8C3B3B] hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#8A8F99] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={pickerInputRef}
                      type="text"
                      value={peopleSearch}
                      onChange={(e) => setPeopleSearch(e.target.value)}
                      placeholder="Search name, surname, year…"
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
                        const active = treeSet.has(p.id);
                        const c = colorOfPerson(p);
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
                                onChange={() => {
                                  toggleTreePerson(p.id);
                                  if (scopeMode !== 'selected') setScopeMode('selected');
                                }}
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
          )}

          <button
            type="button"
            onClick={() => setLensEnabled((v) => !v)}
            className={`h-7 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
              lensEnabled
                ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
            }`}
            title="Show magnifying detail card when hovering over any person"
          >
            <Search className="w-3 h-3" />
            <span>Lens</span>
          </button>

          {isEmbedded && embeddedInStory && (
            <button
              type="button"
              onClick={embeddedInStory.onEditInTreeTab}
              className="h-7 px-2.5 rounded border border-[#1E3A5F] bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title="Open these story people in the Tree tab to add or remove branches"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Edit in Tree tab</span>
            </button>
          )}

          {!isEmbedded && peopleMatchingHighlight.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onShowInAtlas(peopleMatchingHighlight.slice(0, 12).map((p) => p.id))
              }
              className="h-7 px-2.5 rounded border border-[#1E3A5F] bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title="Open the highlighted or connected people on the Atlas map & timeline"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>
                Open in Atlas
                {peopleMatchingHighlight.length <= 12
                  ? ` (${peopleMatchingHighlight.length})`
                  : ' (top 12)'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Tree cohort control strip */}
      {!isEmbedded && scopeMode === 'selected' && (
        <div className="shrink-0 bg-[#FAF9F5] border-b border-[#E4E1D9] px-4 py-1.5 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-mono-nums text-[#5C616B]">
            <strong className="text-[#1B1E23]">{visiblePeople.length}</strong>{' '}
            {visiblePeople.length === 1 ? 'person' : 'people'} in tree
          </span>
          <label className="inline-flex items-center gap-1.5 text-[#1B1E23] cursor-pointer">
            <input
              type="checkbox"
              checked={includeDescendants}
              onChange={(e) => setIncludeDescendants(e.target.checked)}
              className="accent-[#1E3A5F]"
            />
            <span>Auto-show all descendants</span>
          </label>
          <span className="text-[#8A8F99] hidden lg:inline">
            {includeDescendants
              ? 'Click + above for parents, − / + below to hide or show descendants.'
              : 'Click + above for parents, + below to add children (all or one by one) or spouses.'}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {activePeopleCount > 0 && (
              <button
                type="button"
                onClick={handleLoadFromTimeline}
                className="h-6 px-2 rounded border border-[#D8D4C9] bg-white hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                title="Reset the Tree list to match the people currently on the Timeline"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset to Timeline ({activePeopleCount})</span>
              </button>
            )}
            {stories.length > 0 && onSaveTreeToStory && (
              <div ref={storyMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowStorySaveMenu((v) => !v)}
                  className="h-6 px-2.5 rounded border border-[#1E3A5F] bg-[#1E3A5F] hover:bg-[#162C49] text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  title="Save these exact people as a story's Family Tree view"
                >
                  <BookOpen className="w-3 h-3" />
                  <span>Save to story</span>
                </button>
                {showStorySaveMenu && (
                  <div className="absolute right-0 top-7 z-40 w-64 bg-white border border-[#D8D4C9] rounded-lg shadow-xl p-2 space-y-1 text-xs">
                    <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#8A8F99] border-b border-[#EFECE5]">
                      Save {visiblePeople.length} tree people to…
                    </div>
                    <div className="max-h-52 overflow-y-auto space-y-0.5">
                      {stories.map((st) => {
                        const targetIds = visiblePeople.map((p) => p.id);
                        const savedIds = st.treePersonIds || [];
                        const isSame =
                          savedIds.length === targetIds.length &&
                          targetIds.every((id) => savedIds.includes(id));
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => {
                              onSaveTreeToStory(st.id, targetIds);
                              setShowStorySaveMenu(false);
                            }}
                            className="w-full px-2 py-1.5 rounded hover:bg-[#EEF2F6] text-left flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="min-w-0 truncate font-medium text-[#1B1E23]">
                              {st.title}
                            </span>
                            <span className="text-[10px] font-mono-nums text-[#5C616B] shrink-0 inline-flex items-center gap-1">
                              {isSame ? (
                                <Check className="w-3 h-3 text-[#2B6247]" />
                              ) : savedIds.length > 0 ? (
                                `${savedIds.length}`
                              ) : (
                                '—'
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            {hasBranchEdits && (
              <button
                type="button"
                onClick={resetBranchEdits}
                className="h-6 px-2 rounded border border-[#D8D4C9] bg-white hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium cursor-pointer"
              >
                Reset branch edits
              </button>
            )}
          </div>
        </div>
      )}

      {/* Subtle reset bar when collapsing branches in Everyone mode */}
      {scopeMode === 'all' && collapsedIds.size > 0 && (
        <div className="shrink-0 bg-[#FAF9F5] border-b border-[#E4E1D9] px-4 py-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="text-[#5C616B]">
            {collapsedIds.size} {collapsedIds.size === 1 ? 'branch' : 'branches'} collapsed ({visiblePeople.length} of {people.length} shown).
          </span>
          <button
            type="button"
            onClick={resetBranchEdits}
            className="h-6 px-2 rounded border border-[#D8D4C9] bg-white hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium cursor-pointer"
          >
            Show all branches
          </button>
        </div>
      )}

      {/* Path Finder control strip */}
      {scopeMode === 'path' && (
        <div className="shrink-0 bg-[#FAF9F5] border-b border-[#E4E1D9] px-4 py-2 flex flex-wrap items-center gap-3 text-xs">
          <label className="inline-flex items-center gap-1.5">
            <span className="text-[#5C616B] font-medium">Start</span>
            <select
              value={startPersonId}
              onChange={(e) => setStartPersonId(e.target.value)}
              className="h-7 px-2 bg-white border border-[#D8D4C9] rounded max-w-[200px] text-[#1B1E23]"
            >
              {sortedPeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName}
                  {hasKnownYear(p.birthYear) ? ` (${p.birthYear})` : ''}
                </option>
              ))}
            </select>
          </label>

          <span className="text-[#8A8F99]">→</span>

          <label className="inline-flex items-center gap-1.5">
            <span className="text-[#5C616B] font-medium">End</span>
            <select
              value={endPersonId}
              onChange={(e) => setEndPersonId(e.target.value)}
              className="h-7 px-2 bg-white border border-[#D8D4C9] rounded max-w-[200px] text-[#1B1E23]"
            >
              {sortedPeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName}
                  {hasKnownYear(p.birthYear) ? ` (${p.birthYear})` : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 text-[#5C616B] cursor-pointer">
            <input
              type="checkbox"
              checked={includeAlternatePaths}
              onChange={(e) => setIncludeAlternatePaths(e.target.checked)}
              className="accent-[#1E3A5F]"
            />
            <span>Alternate paths</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-[#5C616B] cursor-pointer">
            <input
              type="checkbox"
              checked={expandOneStep}
              onChange={(e) => setExpandOneStep(e.target.checked)}
              className="accent-[#1E3A5F]"
            />
            <span>+1 step context</span>
          </label>

          {pathResult ? (
            <span className="ml-auto px-2.5 py-0.5 rounded bg-[#EEF2F6] border border-[#C6D2E0] text-[#1E3A5F] font-medium">
              {pathResult.relationshipLabel}
              {pathResult.pathCount > 1 ? ` · ${pathResult.pathCount} paths` : ''}
            </span>
          ) : (
            <span className="ml-auto px-2.5 py-0.5 rounded bg-[#FDF2F2] border border-[#F2D1D1] text-[#8C3B3B]">
              No family link found between those two people.
            </span>
          )}
        </div>
      )}

      {/* Main interactive canvas + legend + optional inspector card */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        <div
          ref={canvasWrapRef}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            dragRef.current = null;
            setHoveredPersonId(null);
          }}
          className="relative flex-1 min-w-0 min-h-0 overflow-hidden cursor-grab active:cursor-grabbing select-none"
          style={{
            backgroundImage: 'radial-gradient(#DDD9CE 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        >
          {visiblePeople.length === 0 ? (
            <div className="w-full h-full flex items-center justify-center p-8 text-center">
              <div className="max-w-sm bg-white border border-[#E4E1D9] rounded-lg p-6 shadow-xs space-y-3">
                <p className="font-display text-base font-semibold text-[#1B1E23]">
                  {scopeMode === 'path'
                    ? 'No connection found'
                    : scopeMode === 'selected'
                    ? 'No people on your Timeline list yet'
                    : 'No people loaded'}
                </p>
                <p className="text-xs text-[#5C616B]">
                  {scopeMode === 'path'
                    ? 'Pick a different start or end person, or switch back to Everyone to explore separate family groups.'
                    : scopeMode === 'selected'
                    ? 'Use the People button above to add people (they stay synced with the Timeline and Atlas).'
                    : 'Connect to Gramps Web or import a JSON dataset to view the family tree.'}
                </p>
                {scopeMode === 'selected' && people.length > 0 && (
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowPeoplePicker(true)}
                      className="h-7 px-3 rounded bg-[#1E3A5F] text-white text-xs font-medium hover:bg-[#162C49] cursor-pointer"
                    >
                      Add people
                    </button>
                    <button
                      type="button"
                      onClick={() => setScopeMode('all')}
                      className="h-7 px-3 rounded border border-[#D8D4C9] bg-white text-[#1B1E23] text-xs font-medium hover:bg-[#FAF9F5] cursor-pointer"
                    >
                      Show everyone
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <svg className="w-full h-full block">
              <g transform={`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
                {/* Horizontal era guide lines for Top-down time alignment */}
                {layoutMode === 'generations' && layout.rowBands && layout.rowBands.length > 0 && (
                  <g className="pointer-events-none">
                    {layout.rowBands.map((band, idx) => (
                      <g key={`rowband-${idx}`}>
                        <line
                          x1={16}
                          y1={band.y}
                          x2={layout.width - 24}
                          y2={band.y}
                          stroke={band.hasPeople ? '#E0DBD0' : '#EAE6DC'}
                          strokeWidth={1}
                          strokeDasharray="4 6"
                        />
                        {band.label && (
                          <text
                            x={20}
                            y={band.y - 6}
                            fontSize={10}
                            fontWeight={band.hasPeople ? 600 : 400}
                            fill={band.hasPeople ? '#7A7263' : '#A9A294'}
                            className="font-mono-nums"
                          >
                            {band.label}
                          </text>
                        )}
                      </g>
                    ))}
                  </g>
                )}

                {/* Concentric rings for Circular top-down and Cluster web */}
                {(layoutMode === 'force' || layoutMode === 'radial') && layout.center && layout.rings && (
                  <g className="pointer-events-none">
                    {/* Draw from outermost inward so alternating subtle bands stack cleanly */}
                    {[...layout.rings].reverse().map((band, revIdx) => {
                      const bandIdx = layout.rings!.length - 1 - revIdx;
                      const isAlt = bandIdx % 2 === 0;
                      return (
                        <g key={`band-${bandIdx}-${band.label}`}>
                          <circle
                            cx={layout.center!.x}
                            cy={layout.center!.y}
                            r={band.outerR}
                            fill={isAlt ? '#F1EEE5' : '#F8F7F3'}
                            stroke="#DCD6C8"
                            strokeWidth={1}
                            strokeDasharray="4 4"
                          />
                        </g>
                      );
                    })}
                    {/* Innermost ancestor ring center */}
                    <circle
                      cx={layout.center.x}
                      cy={layout.center.y}
                      r={layout.rings[0]?.innerR ?? 75}
                      fill="#EAE5D8"
                      fillOpacity={0.5}
                      stroke="#D4CEC0"
                      strokeWidth={1}
                    />
                    <text
                      x={layout.center.x}
                      y={layout.center.y + 4}
                      textAnchor="middle"
                      fontSize={Math.max(10, Math.min(13, 11 / Math.max(0.4, transform.k)))}
                      fill="#7D7667"
                      className="font-mono-nums"
                    >
                      {layoutMode === 'radial' ? 'Gen 1' : layout.rings[0]?.year || ''}
                    </text>
                    {/* Crisp band labels at top and bottom axes */}
                    {layout.rings.map((band, bandIdx) => {
                      const midR = (band.innerR + band.outerR) / 2;
                      const labelSize = Math.max(10, Math.min(18, 11 / Math.max(0.35, transform.k)));
                      return (
                        <g key={`lbl-${bandIdx}-${band.label}`}>
                          <text
                            x={layout.center!.x}
                            y={layout.center!.y - midR}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={labelSize}
                            fontWeight={600}
                            fill="#736B5C"
                            className="font-mono-nums"
                            style={{
                              paintOrder: 'stroke',
                              stroke: '#F7F6F2',
                              strokeWidth: 5,
                              strokeLinejoin: 'round',
                            }}
                          >
                            {band.label}
                          </text>
                          <text
                            x={layout.center!.x}
                            y={layout.center!.y + midR}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={labelSize}
                            fontWeight={600}
                            fill="#736B5C"
                            className="font-mono-nums"
                            style={{
                              paintOrder: 'stroke',
                              stroke: '#F7F6F2',
                              strokeWidth: 5,
                              strokeLinejoin: 'round',
                            }}
                          >
                            {band.label}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Single-parent edges */}
                {visibleSingleEdges.map((edge) => {
                  const p1 = layout.personPos.get(edge.parentId);
                  const p2 = layout.personPos.get(edge.childId);
                  if (!p1 || !p2) return null;
                  const isPathEdge = Boolean(
                    pathResult?.pathEdges.has(edgeKey(edge.parentId, edge.childId))
                  );
                  const isFocusEdge =
                    activeFocusId === edge.parentId || activeFocusId === edge.childId;
                  const edgeParent = fullGraph.peopleById.get(edge.parentId);
                  const edgeChild = fullGraph.peopleById.get(edge.childId);
                  const dim =
                    (activeFocusId && !isFocusEdge) ||
                    (hasFilterHighlight &&
                      !isFocusEdge &&
                      (!edgeParent || !isPersonHighlighted(edgeParent)) &&
                      (!edgeChild || !isPersonHighlighted(edgeChild)));
                  return (
                    <path
                      key={`sp-${edge.parentId}-${edge.childId}`}
                      d={
                        layoutMode === 'generations'
                          ? `M ${p1.x} ${p1.y} C ${p1.x} ${(p1.y + p2.y) / 2}, ${p2.x} ${
                              (p1.y + p2.y) / 2
                            }, ${p2.x} ${p2.y}`
                          : layout.center
                          ? (() => {
                              const cx = layout.center.x;
                              const cy = layout.center.y;
                              const a1 = Math.atan2(p1.y - cy, p1.x - cx);
                              const r1 = Math.hypot(p1.x - cx, p1.y - cy);
                              const r2 = Math.hypot(p2.x - cx, p2.y - cy);
                              const rm = (r1 + r2) * 0.5;
                              const mx = cx + Math.cos(a1) * rm;
                              const my = cy + Math.sin(a1) * rm;
                              return `M ${p1.x} ${p1.y} Q ${mx} ${my} ${p2.x} ${p2.y}`;
                            })()
                          : `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`
                      }
                      fill="none"
                      stroke={isPathEdge || isFocusEdge ? '#1E3A5F' : '#B9B3A6'}
                      strokeWidth={isPathEdge ? 2.8 : isFocusEdge ? 2 : 1.1}
                      opacity={dim ? 0.16 : isPathEdge || isFocusEdge ? 0.95 : 0.65}
                    />
                  );
                })}

                {/* Union spouse & child edges */}
                {visibleUnions.map((u) => {
                  const pa = layout.personPos.get(u.spouseA);
                  const pb = layout.personPos.get(u.spouseB);
                  const up = layout.unionPos.get(u.id);
                  if (!pa || !pb || !up) return null;
                  const isSpousePath = Boolean(
                    pathResult?.pathEdges.has(edgeKey(u.spouseA, u.spouseB))
                  );
                  const isUnionFocused =
                    activeFocusId === u.spouseA ||
                    activeFocusId === u.spouseB ||
                    u.childIds.includes(activeFocusId || '');
                  const mixedHighlight =
                    u.isMixedReligion && (colorMode === 'religion' || highlightMixedOnly);
                  const unionColor = mixedHighlight
                    ? '#B4690E'
                    : isSpousePath || isUnionFocused
                    ? '#1E3A5F'
                    : '#A59E90';
                  const spA = fullGraph.peopleById.get(u.spouseA);
                  const spB = fullGraph.peopleById.get(u.spouseB);
                  const dimSpouse =
                    (activeFocusId &&
                      activeFocusId !== u.spouseA &&
                      activeFocusId !== u.spouseB &&
                      !isUnionFocused) ||
                    (hasFilterHighlight &&
                      !mixedHighlight &&
                      !isUnionFocused &&
                      (!spA || !isPersonHighlighted(spA)) &&
                      (!spB || !isPersonHighlighted(spB)));

                  return (
                    <g key={u.id}>
                      <line
                        x1={pa.x}
                        y1={pa.y}
                        x2={up.x}
                        y2={up.y}
                        stroke={unionColor}
                        strokeWidth={mixedHighlight || isSpousePath ? 2.6 : isUnionFocused ? 1.8 : 1.2}
                        strokeDasharray={mixedHighlight ? '4 3' : undefined}
                        opacity={dimSpouse ? 0.16 : 0.9}
                      />
                      <line
                        x1={pb.x}
                        y1={pb.y}
                        x2={up.x}
                        y2={up.y}
                        stroke={unionColor}
                        strokeWidth={mixedHighlight || isSpousePath ? 2.6 : isUnionFocused ? 1.8 : 1.2}
                        strokeDasharray={mixedHighlight ? '4 3' : undefined}
                        opacity={dimSpouse ? 0.16 : 0.9}
                      />
                      {u.childIds.map((cid) => {
                        if (!visibleIds.has(cid)) return null;
                        const pc = layout.personPos.get(cid);
                        if (!pc) return null;
                        const isChildPath =
                          Boolean(pathResult?.pathEdges.has(edgeKey(u.spouseA, cid))) ||
                          Boolean(pathResult?.pathEdges.has(edgeKey(u.spouseB, cid)));
                        const isChildFocus =
                          activeFocusId === cid ||
                          activeFocusId === u.spouseA ||
                          activeFocusId === u.spouseB;
                        const childNode = fullGraph.peopleById.get(cid);
                        const dimChild =
                          (activeFocusId && !isChildFocus) ||
                          (hasFilterHighlight &&
                            !isChildFocus &&
                            (!childNode || !isPersonHighlighted(childNode)));
                        return (
                          <path
                            key={`${u.id}-${cid}`}
                            d={
                              layoutMode === 'generations'
                                ? `M ${up.x} ${up.y} C ${up.x} ${(up.y + pc.y) / 2}, ${pc.x} ${
                                    (up.y + pc.y) / 2
                                  }, ${pc.x} ${pc.y}`
                                : layout.center
                                ? (() => {
                                    const cx = layout.center.x;
                                    const cy = layout.center.y;
                                    const a1 = Math.atan2(up.y - cy, up.x - cx);
                                    const r1 = Math.hypot(up.x - cx, up.y - cy);
                                    const r2 = Math.hypot(pc.x - cx, pc.y - cy);
                                    const rm = (r1 + r2) * 0.5;
                                    const mx = cx + Math.cos(a1) * rm;
                                    const my = cy + Math.sin(a1) * rm;
                                    return `M ${up.x} ${up.y} Q ${mx} ${my} ${pc.x} ${pc.y}`;
                                  })()
                                : `M ${up.x} ${up.y} L ${pc.x} ${pc.y}`
                            }
                            fill="none"
                            stroke={isChildPath || isChildFocus ? '#1E3A5F' : '#B9B3A6'}
                            strokeWidth={isChildPath ? 2.6 : isChildFocus ? 1.9 : 1.05}
                            opacity={dimChild ? 0.14 : isChildPath || isChildFocus ? 0.95 : 0.6}
                          />
                        );
                      })}
                      {/* Explicit marriage / union dot */}
                      <circle
                        cx={up.x}
                        cy={up.y}
                        r={mixedHighlight ? 5.5 : 3.2}
                        fill={mixedHighlight ? '#FFF7E6' : '#FFFFFF'}
                        stroke={unionColor}
                        strokeWidth={mixedHighlight ? 2.2 : 1.2}
                        opacity={dimSpouse ? 0.18 : 1}
                      >
                        <title>
                          {mixedHighlight ? 'Mixed-religion marriage' : 'Marriage / union'}
                        </title>
                      </circle>
                    </g>
                  );
                })}

                {/* Person nodes */}
                {visiblePeople.map((p) => {
                  const pt = layout.personPos.get(p.id);
                  if (!pt) return null;
                  const fill = colorOfPerson(p);
                  const isSelected = p.id === selectedPersonId;
                  const isHovered = p.id === hoveredPersonId;
                  const isStartOrEnd =
                    scopeMode === 'path' && (p.id === startPersonId || p.id === endPersonId);
                  const isNeighbor = neighborIds ? neighborIds.has(p.id) : true;
                  const passesFilter = !hasFilterHighlight || isPersonHighlighted(p);
                  const opacity = activeFocusId
                    ? isNeighbor
                      ? 1
                      : 0.2
                    : passesFilter
                    ? 1
                    : 0.14;
                  const r =
                    isHovered || isSelected
                      ? nodeRadius + 3
                      : isStartOrEnd
                      ? nodeRadius + 2
                      : nodeRadius;

                  const hiddenParentIds =
                    !isEmbedded && scopeMode !== 'path' ? getHiddenParentIds(p.id) : [];
                  const hiddenChildIds =
                    !isEmbedded && scopeMode !== 'path' ? getHiddenChildIds(p.id) : [];
                  const totalChildrenCount = p.childIds.filter((cid) =>
                    fullGraph.peopleById.has(cid)
                  ).length;
                  const descendantCount =
                    totalChildrenCount > 0
                      ? countAllDescendants(p.id, fullGraph.peopleById)
                      : 0;
                  const hasCollapsedChildren =
                    !isEmbedded &&
                    scopeMode !== 'path' &&
                    totalChildrenCount > 0 &&
                    (collapsedIds.has(p.id) || hiddenChildIds.length > 0);
                  const showDescendantToggle =
                    !isEmbedded &&
                    scopeMode !== 'path' &&
                    totalChildrenCount > 0 &&
                    (hasCollapsedChildren || isHovered || isSelected || showNodeLabels);

                  // Place upward (+) on the parent side and downward (-/+) on the child side:
                  // - Top-down: straight above / below
                  // - Circular / Cluster web: radially inward / outward
                  let ux = 0;
                  let uy = 1;
                  if (layoutMode !== 'generations' && layout.center) {
                    const dx = pt.x - layout.center.x;
                    const dy = pt.y - layout.center.y;
                    const len = Math.hypot(dx, dy);
                    if (len > 1) {
                      ux = dx / len;
                      uy = dy / len;
                    }
                  }
                  const btnR = isCompact ? 6.2 : 7.5;
                  const parentOffset = r + btnR + 3;
                  const childOffset = r + btnR + 3;
                  const labelOffsetY =
                    layoutMode === 'generations' && showDescendantToggle
                      ? r + btnR * 2 + 13
                      : r + 12;

                  return (
                    <g
                      key={p.id}
                      transform={`translate(${pt.x},${pt.y})`}
                      opacity={opacity}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredPersonId(p.id)}
                      onMouseLeave={() =>
                        setHoveredPersonId((cur) => (cur === p.id ? null : cur))
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedPersonId(p.id);
                        if (
                          embeddedInStory &&
                          onOpenDossier &&
                          dossierKeys?.has(`person:${p.id}`)
                        ) {
                          onOpenDossier({kind: 'person', id: p.id});
                        }
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (onOpenDossier && dossierKeys?.has(`person:${p.id}`)) {
                          onOpenDossier({kind: 'person', id: p.id});
                        } else {
                          onInspectPerson(p.id);
                        }
                      }}
                    >
                      {(isSelected || isStartOrEnd || (searchMatches.has(p.id) && searchQuery.trim())) && (
                        <circle
                          r={r + 5}
                          fill="none"
                          stroke={isStartOrEnd ? '#8A601E' : '#1E3A5F'}
                          strokeWidth={2}
                          strokeDasharray={isStartOrEnd ? '3 2' : undefined}
                        />
                      )}
                      {dossierKeys?.has(`person:${p.id}`) && !isSelected && !isStartOrEnd && (
                        <circle
                          r={r + 3.5}
                          fill="none"
                          stroke="#B08D57"
                          strokeWidth={1.75}
                        />
                      )}
                      <circle
                        r={r}
                        fill={passesFilter ? fill : '#D8D4C9'}
                        stroke="#FFFFFF"
                        strokeWidth={isCompact ? 1.5 : 2.2}
                      />

                      {/* Upward "+" handle to reveal hidden parents */}
                      {hiddenParentIds.length > 0 && (
                        <g
                          data-tree-action="true"
                          transform={`translate(${-ux * parentOffset}, ${-uy * parentOffset})`}
                          className="cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleExtendParents(p.id);
                          }}
                        >
                          <title>
                            {`Show ${hiddenParentIds.length} hidden ${
                              hiddenParentIds.length === 1 ? 'parent' : 'parents'
                            } (${hiddenParentIds
                              .map((pid) => fullGraph.peopleById.get(pid)?.fullName)
                              .filter(Boolean)
                              .join(', ')})`}
                          </title>
                          <line
                            x1={ux * btnR}
                            y1={uy * btnR}
                            x2={ux * (btnR + 4)}
                            y2={uy * (btnR + 4)}
                            stroke="#1E3A5F"
                            strokeWidth={1.2}
                          />
                          <circle
                            r={btnR}
                            fill="#FAF9F5"
                            stroke="#1E3A5F"
                            strokeWidth={1.3}
                          />
                          <path
                            d={`M ${-btnR * 0.45} 0 H ${btnR * 0.45} M 0 ${-btnR * 0.45} V ${btnR * 0.45}`}
                            stroke="#1E3A5F"
                            strokeWidth={1.5}
                            strokeLinecap="round"
                          />
                        </g>
                      )}

                      {/* Downward "− / +" handle to collapse or expand descendants */}
                      {showDescendantToggle && (
                        <g
                          data-tree-action="true"
                          transform={`translate(${ux * childOffset}, ${uy * childOffset})`}
                          className="cursor-pointer"
                          opacity={hasCollapsedChildren || isHovered || isSelected ? 1 : 0.72}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isExactCohortEdit) {
                              openChildMenuForNode(p.id, e.currentTarget);
                            } else {
                              handleToggleDescendants(p.id);
                            }
                          }}
                        >
                          <title>
                            {isExactCohortEdit
                              ? hasCollapsedChildren
                                ? `Add children of ${p.givenName} (${totalChildrenCount - hiddenChildIds.length}/${totalChildrenCount} shown)`
                                : `Manage children of ${p.givenName} (${totalChildrenCount} shown)`
                              : hasCollapsedChildren
                              ? `Show ${descendantCount} ${descendantCount === 1 ? 'descendant' : 'descendants'}`
                              : `Hide ${descendantCount} ${descendantCount === 1 ? 'descendant' : 'descendants'}`}
                          </title>
                          <line
                            x1={-ux * btnR}
                            y1={-uy * btnR}
                            x2={-ux * (btnR + 4)}
                            y2={-uy * (btnR + 4)}
                            stroke={hasCollapsedChildren ? '#1E3A5F' : '#8A8F99'}
                            strokeWidth={1.1}
                          />
                          <circle
                            r={btnR}
                            fill={hasCollapsedChildren ? '#EEF2F6' : '#FFFFFF'}
                            stroke={hasCollapsedChildren ? '#1E3A5F' : '#A59E90'}
                            strokeWidth={1.25}
                          />
                          <path
                            d={
                              hasCollapsedChildren
                                ? `M ${-btnR * 0.45} 0 H ${btnR * 0.45} M 0 ${-btnR * 0.45} V ${btnR * 0.45}`
                                : `M ${-btnR * 0.45} 0 H ${btnR * 0.45}`
                            }
                            stroke={hasCollapsedChildren ? '#1E3A5F' : '#5C616B'}
                            strokeWidth={1.5}
                            strokeLinecap="round"
                          />
                        </g>
                      )}

                      {showNodeLabels && (() => {
                        const nameLines = getStackedNameLines(p);
                        const yearsLabel = getLifeYearsLabel(p);
                        const fontSize = isCompact ? 10 : 11;
                        const lineHeight = isCompact ? 11.5 : 13;
                        const hasSurnameLine =
                          nameLines.length > 1 &&
                          nameLines[nameLines.length - 1].toLowerCase() ===
                            normalizeSurname(p).toLowerCase();
                        return (
                          <g className="pointer-events-none">
                            {nameLines.map((word, idx) => (
                              <text
                                key={`${p.id}-ln-${idx}`}
                                y={labelOffsetY + idx * lineHeight}
                                textAnchor="middle"
                                fontSize={fontSize}
                                fontWeight={
                                  isSelected || isHovered || isStartOrEnd
                                    ? 700
                                    : hasSurnameLine && idx === nameLines.length - 1
                                    ? 600
                                    : 500
                                }
                                fill="#1B1E23"
                                style={{
                                  paintOrder: 'stroke',
                                  stroke: '#F7F6F2',
                                  strokeWidth: 3.2,
                                  strokeLinejoin: 'round',
                                }}
                              >
                                {word}
                              </text>
                            ))}
                            {yearsLabel && (
                              <text
                                y={labelOffsetY + nameLines.length * lineHeight - 1}
                                textAnchor="middle"
                                fontSize={isCompact ? 9 : 9.5}
                                fill="#5C616B"
                                className="font-mono-nums"
                                style={{
                                  paintOrder: 'stroke',
                                  stroke: '#F7F6F2',
                                  strokeWidth: 2.8,
                                }}
                              >
                                {yearsLabel}
                              </text>
                            )}
                          </g>
                        );
                      })()}
                    </g>
                  );
                })}
              </g>
            </svg>
          )}

          {/* Top-left floating legend chips (interactive surname / religion highlighting) */}
          {legendItems.length > 0 && (
            <div className="absolute top-3 left-3 z-10 max-w-[230px] max-h-[calc(100%-80px)] overflow-y-auto bg-white/95 border border-[#E4E1D9] rounded-lg shadow-xs p-2.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#EFECE5]">
                <span className="font-semibold text-[#1B1E23] capitalize">
                  {colorMode}
                </span>
                {(pinnedGroup || highlightMixedOnly) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedGroup(null);
                      setHighlightMixedOnly(false);
                    }}
                    className="text-[10.5px] text-[#1E3A5F] hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              {colorMode === 'religion' && !hasAnyReligionData && (
                <p className="text-[10.5px] text-[#5C616B] leading-snug bg-[#FAF9F5] border border-[#E4E1D9] rounded p-1.5">
                  No religion recorded in this dataset yet. Gramps imports religion from{' '}
                  <strong>Person Attributes</strong> (“Religion”) or <strong>Religion</strong> events.
                </p>
              )}

              {colorMode === 'religion' && mixedUnionCount > 0 && (
                <button
                  type="button"
                  onClick={() => setHighlightMixedOnly((v) => !v)}
                  className={`w-full px-2 py-1 rounded border text-left flex items-center justify-between gap-1.5 cursor-pointer ${
                    highlightMixedOnly
                      ? 'bg-[#FFF7E6] border-[#D9A74A] text-[#7A4A0B] font-medium'
                      : 'bg-[#FAF9F5] border-[#E4E1D9] text-[#5C616B] hover:text-[#1B1E23]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full border-2 border-[#B4690E] bg-[#FFF7E6]" />
                    <span>Mixed marriages</span>
                  </span>
                  <span className="font-mono-nums text-[10px]">{mixedUnionCount}</span>
                </button>
              )}

              <div className="space-y-0.5">
                {legendItems.map((item) => {
                  const active = pinnedGroup === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        setPinnedGroup((cur) => (cur === item.key ? null : item.key))
                      }
                      className={`w-full px-1.5 py-1 rounded flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#EEF2F6] text-[#1E3A5F] font-semibold'
                          : 'hover:bg-[#FAF9F5] text-[#1B1E23]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{backgroundColor: item.color}}
                        />
                        <span className="truncate">{item.key}</span>
                      </span>
                      <span className="font-mono-nums text-[10px] text-[#5C616B] shrink-0">
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bottom-left zoom controls */}
          <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1 bg-white/95 border border-[#D8D4C9] rounded-md shadow-xs p-1">
            <button
              type="button"
              onClick={() =>
                setTransform((prev) => ({
                  ...prev,
                  k: Math.min(3.5, prev.k * 1.2),
                }))
              }
              className="p-1 rounded hover:bg-[#F7F6F2] text-[#1B1E23] cursor-pointer"
              aria-label="Zoom in"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <span className="px-1 font-mono-nums text-[10.5px] text-[#5C616B] min-w-[38px] text-center">
              {Math.round(transform.k * 100)}%
            </span>
            <button
              type="button"
              onClick={() =>
                setTransform((prev) => ({
                  ...prev,
                  k: Math.max(0.15, prev.k * 0.82),
                }))
              }
              className="p-1 rounded hover:bg-[#F7F6F2] text-[#1B1E23] cursor-pointer"
              aria-label="Zoom out"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fitToView(true)}
              className="p-1 rounded hover:bg-[#F7F6F2] text-[#1B1E23] cursor-pointer"
              title="Fit whole tree in view"
              aria-label="Fit to screen"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Selected person side detail card */}
        {selectedPerson && (
          <aside className="w-72 shrink-0 bg-white border-l border-[#E4E1D9] p-4 overflow-y-auto space-y-4 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-display text-base font-semibold text-[#1B1E23] leading-tight">
                  {selectedPerson.fullName}
                </h3>
                <p className="font-mono-nums text-[11px] text-[#5C616B] mt-0.5">
                  {formatLifeYears(selectedPerson.birthYear, selectedPerson.deathYear, {
                    unknownDeath: 'present',
                    unknownBoth: 'Dates unknown',
                  })}{' '}
                  · Gen{' '}
                  {(fullGraph.generations.get(selectedPerson.id) ?? 0) + 1}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPersonId(null)}
                className="p-1 text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                aria-label="Close person panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setColorMode('surname');
                  setPinnedGroup(normalizeSurname(selectedPerson));
                }}
                className="px-2 py-1 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EEF2F6] text-[#1B1E23] font-medium cursor-pointer"
              >
                Surname: {normalizeSurname(selectedPerson)}
              </button>
              {selectedPerson.religion && (
                <button
                  type="button"
                  onClick={() => {
                    setColorMode('religion');
                    setPinnedGroup(normalizeReligion(selectedPerson.religion));
                  }}
                  className="px-2 py-1 rounded border border-[#E2CFA8] bg-[#FFFBF2] text-[#7A5316] font-medium cursor-pointer"
                >
                  {selectedPerson.religion}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onShowInAtlas([selectedPerson.id])}
                className="h-8 px-2.5 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>In Atlas</span>
              </button>
              <button
                type="button"
                onClick={() => onInspectPerson(selectedPerson.id)}
                className="h-8 px-2.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[#1B1E23] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Details</span>
              </button>
              {onOpenDossier && (
                <button
                  type="button"
                  onClick={() => onOpenDossier({kind: 'person', id: selectedPerson.id})}
                  className={`col-span-2 h-8 px-2.5 rounded-md border font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    dossierKeys?.has(`person:${selectedPerson.id}`)
                      ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                      : 'bg-white border-[#D8D4C9] text-[#1B1E23] hover:bg-[#FAF9F5]'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5 text-[#B08D57]" />
                  <span>
                    {dossierKeys?.has(`person:${selectedPerson.id}`)
                      ? 'Open dossier'
                      : 'Dossier'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setStartPersonId(selectedPerson.id);
                  setScopeMode('path');
                }}
                className="h-7 px-2 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium cursor-pointer"
              >
                Set as Start
              </button>
              <button
                type="button"
                onClick={() => {
                  setEndPersonId(selectedPerson.id);
                  setScopeMode('path');
                }}
                className="h-7 px-2 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium cursor-pointer"
              >
                Set as End
              </button>
              {!isEmbedded && (
                <>
                  <button
                    type="button"
                    onClick={() => toggleTreePerson(selectedPerson.id)}
                    className={`col-span-2 h-7 px-2 rounded border text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                      treeSet.has(selectedPerson.id)
                        ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                        : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:bg-[#FAF9F5] hover:text-[#1B1E23]'
                    }`}
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    <span>
                      {treeSet.has(selectedPerson.id)
                        ? 'On Tree list (click to remove)'
                        : 'Add to Tree list'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onTogglePerson(selectedPerson.id)}
                    className={`col-span-2 h-7 px-2 rounded border text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                      activeSet.has(selectedPerson.id)
                        ? 'bg-[#FAF9F5] border-[#D8D4C9] text-[#1B1E23]'
                        : 'bg-white border-[#E4E1D9] text-[#5C616B] hover:bg-[#FAF9F5] hover:text-[#1B1E23]'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>
                      {activeSet.has(selectedPerson.id)
                        ? 'On Timeline (click to remove)'
                        : 'Also add to Timeline'}
                    </span>
                  </button>
                </>
              )}
              {!isEmbedded && (() => {
                const hiddenParents = getHiddenParentIds(selectedPerson.id);
                const hiddenChildren = getHiddenChildIds(selectedPerson.id);
                const totalChildren = selectedPerson.childIds.filter((cid) =>
                  fullGraph.peopleById.has(cid)
                ).length;
                const descCount =
                  totalChildren > 0
                    ? countAllDescendants(selectedPerson.id, fullGraph.peopleById)
                    : 0;
                const isCollapsed =
                  totalChildren > 0 &&
                  (collapsedIds.has(selectedPerson.id) || hiddenChildren.length > 0);
                return (
                  <>
                    {hiddenParents.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleExtendParents(selectedPerson.id)}
                        className="col-span-2 h-7 px-2 rounded border border-[#C6D2E0] bg-[#EEF2F6] hover:bg-[#DFE7F0] text-[#1E3A5F] text-[11px] font-medium cursor-pointer"
                      >
                        ↑ Add parents ({hiddenParents.length})
                      </button>
                    )}
                    {totalChildren > 0 && (
                      <button
                        type="button"
                        onClick={() => handleToggleDescendants(selectedPerson.id)}
                        className={`col-span-2 h-7 px-2 rounded border text-[11px] font-medium cursor-pointer ${
                          isCollapsed
                            ? 'border-[#C6D2E0] bg-[#EEF2F6] hover:bg-[#DFE7F0] text-[#1E3A5F]'
                            : 'border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EFECE5] text-[#5C616B]'
                        }`}
                      >
                        {isExactCohortEdit
                          ? isCollapsed
                            ? `↓ Add all children (${hiddenChildren.length})`
                            : `↓ Remove descendants (${descCount})`
                          : isCollapsed
                          ? `↓ Show descendants (${descCount})`
                          : `↓ Hide descendants (${descCount})`}
                      </button>
                    )}
                  </>
                );
              })()}
              {!isEmbedded && (() => {
                const familyMissing = Array.from(
                  new Set([
                    ...selectedPerson.parentIds,
                    ...selectedPerson.spouseIds,
                    ...selectedPerson.childIds,
                  ])
                ).filter((id) => fullGraph.peopleById.has(id) && !treeSet.has(id));
                if (familyMissing.length === 0) return null;
                return (
                  <button
                    type="button"
                    onClick={() => addTreePeople([selectedPerson.id, ...familyMissing])}
                    className="col-span-2 h-7 px-2 rounded border border-[#E4E1D9] bg-[#FAF9F5] hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium cursor-pointer"
                  >
                    + Add immediate family ({familyMissing.length}) to Tree
                  </button>
                );
              })()}
              {!isEmbedded && onAddPeople && activePeopleCount === 0 && (
                <button
                  type="button"
                  onClick={() => onAddPeople([selectedPerson.id])}
                  className="col-span-2 h-7 px-2 rounded border border-[#E4E1D9] bg-white hover:bg-[#FAF9F5] text-[#5C616B] text-[11px] cursor-pointer"
                >
                  + Add to Timeline
                </button>
              )}
            </div>

            {/* Immediate family links (sorted oldest-first) */}
            {(
              [
                {label: 'Parents', ids: selectedPerson.parentIds},
                {label: 'Spouses', ids: selectedPerson.spouseIds},
                {label: 'Children', ids: selectedPerson.childIds},
              ] as const
            ).map((grp) => {
              const rawCount = grp.ids.length;
              const items = grp.ids
                .map((id) => fullGraph.peopleById.get(id))
                .filter((x): x is Person => Boolean(x))
                .sort((a, b) => {
                  const ya = a.birthYear && a.birthYear > 1000 ? a.birthYear : 9999;
                  const yb = b.birthYear && b.birthYear > 1000 ? b.birthYear : 9999;
                  if (ya !== yb) return ya - yb;
                  return a.fullName.localeCompare(b.fullName);
                });
              const missingCount = Math.max(0, rawCount - items.length);
              if (items.length === 0 && missingCount === 0) return null;
              const hiddenInGroup = items.filter((rel) => !visibleIds.has(rel.id));
              return (
                <div key={grp.label} className="space-y-1 pt-2 border-t border-[#EFECE5]">
                  <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wide text-[#8A8F99]">
                    <span>{grp.label}</span>
                    <span className="inline-flex items-center gap-2">
                      {!isEmbedded && grp.label === 'Children' && hiddenInGroup.length > 0 && (
                        <button
                          type="button"
                          onClick={() => addTreePeople(hiddenInGroup.map((c) => c.id))}
                          className="normal-case font-medium text-[#1E3A5F] hover:underline cursor-pointer"
                        >
                          + Add all
                        </button>
                      )}
                      <span className="font-mono-nums">{items.length}</span>
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {items.map((rel) => {
                      const inView = visibleIds.has(rel.id);
                      return (
                        <div key={rel.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (inView) {
                                panToPerson(rel.id);
                              } else if (!isEmbedded) {
                                addTreePeople([rel.id]);
                                if (scopeMode !== 'selected') setScopeMode('selected');
                              }
                            }}
                            disabled={!inView && isEmbedded}
                            className={`flex-1 min-w-0 px-2 py-1 rounded text-left flex items-center justify-between gap-2 ${
                              inView
                                ? 'hover:bg-[#FAF9F5] cursor-pointer'
                                : !isEmbedded
                                ? 'hover:bg-[#EEF2F6] opacity-75 hover:opacity-100 cursor-pointer'
                                : 'opacity-55 cursor-default'
                            }`}
                            title={
                              inView
                                ? 'Center tree on this person'
                                : !isEmbedded
                                ? 'Add this person to the Tree list'
                                : 'Not included in this story tree'
                            }
                          >
                            <span className="truncate font-medium text-[#1B1E23]">
                              {!inView && !isEmbedded && (
                                <span className="mr-1 text-[#1E3A5F] font-semibold">+</span>
                              )}
                              {rel.fullName}
                              {!inView && isEmbedded && (
                                <span className="ml-1 text-[10px] font-normal text-[#8A8F99]">
                                  (hidden)
                                </span>
                              )}
                            </span>
                            <span className="font-mono-nums text-[10px] text-[#5C616B] shrink-0">
                              {hasKnownYear(rel.birthYear) ? rel.birthYear : '—'}
                            </span>
                          </button>
                          {inView && isExactCohortEdit && treeSet.has(rel.id) && (
                            <button
                              type="button"
                              onClick={() => toggleTreePerson(rel.id)}
                              className="p-1 text-[#A59E90] hover:text-[#8C3B3B] cursor-pointer shrink-0"
                              title={`Remove ${rel.fullName} from Tree list`}
                              aria-label={`Remove ${rel.fullName} from Tree list`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {missingCount > 0 && (
                      <p className="px-2 pt-0.5 text-[10.5px] text-[#8A8F99]">
                        {missingCount} linked {missingCount === 1 ? 'record' : 'records'} not in loaded dataset (e.g. private or omitted in Gramps).
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </aside>
        )}
      </div>

      {/* Floating single-layer "+ add children / spouse" chooser popover */}
      {childMenu && (() => {
        const focusPerson = fullGraph.peopleById.get(childMenu.personId);
        if (!focusPerson) return null;
        const sortByBirth = (a: Person, b: Person) => {
          const ya = hasKnownYear(a.birthYear) ? a.birthYear : 9999;
          const yb = hasKnownYear(b.birthYear) ? b.birthYear : 9999;
          if (ya !== yb) return ya - yb;
          return a.fullName.localeCompare(b.fullName);
        };
        const spouses = focusPerson.spouseIds
          .map((id) => fullGraph.peopleById.get(id))
          .filter((p): p is Person => Boolean(p))
          .sort(sortByBirth);
        const children = focusPerson.childIds
          .map((id) => fullGraph.peopleById.get(id))
          .filter((p): p is Person => Boolean(p))
          .sort(sortByBirth);
        const hiddenChildren = children.filter((c) => !treeSet.has(c.id));
        const allChildrenShown = children.length > 0 && hiddenChildren.length === 0;
        const shownDescendants = getAllDescendantIds(focusPerson.id).filter((id) =>
          treeSet.has(id)
        );

        return (
          <div
            ref={childMenuRef}
            style={{top: childMenu.top, left: childMenu.left}}
            className="fixed z-[950] w-[286px] bg-white border border-[#D8D4C9] rounded-lg shadow-xl p-3 text-xs space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#EFECE5]">
              <span className="font-semibold text-[#1B1E23] truncate">
                {focusPerson.givenName}’s family layer
              </span>
              <button
                type="button"
                onClick={() => setChildMenu(null)}
                className="text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
                aria-label="Close family chooser"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {spouses.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[#8A8F99]">
                  Spouse{spouses.length === 1 ? '' : 's'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {spouses.map((sp) => {
                    const shown = treeSet.has(sp.id);
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => toggleTreePerson(sp.id)}
                        className={`px-2 py-1 rounded-md border text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          shown
                            ? 'bg-[#1E3A5F] border-[#1E3A5F] text-white'
                            : 'bg-[#FAF9F5] border-[#D8D4C9] text-[#1B1E23] hover:border-[#1E3A5F] hover:bg-[#EEF2F6]'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${shown ? 'bg-white' : ''}`}
                          style={shown ? undefined : {backgroundColor: colorOfPerson(sp)}}
                        />
                        <span className="truncate max-w-[190px]">{sp.fullName}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[#8A8F99]">
                  Children ({children.length - hiddenChildren.length}/{children.length})
                </span>
                {children.length > 0 && !allChildrenShown && (
                  <button
                    type="button"
                    onClick={() => {
                      addTreePeople(children.map((c) => c.id));
                      setChildMenu(null);
                    }}
                    className="px-2 py-0.5 rounded bg-[#EEF2F6] border border-[#C6D2E0] text-[#1E3A5F] text-[10.5px] font-medium hover:bg-[#DFE7F0] cursor-pointer"
                  >
                    Add all ({hiddenChildren.length})
                  </button>
                )}
              </div>

              <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
                {children.map((ch) => {
                  const shown = treeSet.has(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => toggleTreePerson(ch.id)}
                      className={`w-full px-2 py-1.5 rounded-md border text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        shown
                          ? 'bg-[#1E3A5F] border-[#1E3A5F] text-white'
                          : 'bg-[#FAF9F5] border-[#D8D4C9] text-[#1B1E23] hover:border-[#1E3A5F] hover:bg-[#EEF2F6]'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${shown ? 'bg-white' : ''}`}
                          style={shown ? undefined : {backgroundColor: colorOfPerson(ch)}}
                        />
                        <span className="truncate">{ch.fullName}</span>
                      </span>
                      <span
                        className={`font-mono-nums text-[10px] shrink-0 ${
                          shown ? 'text-white/80' : 'text-[#5C616B]'
                        }`}
                      >
                        {hasKnownYear(ch.birthYear) ? ch.birthYear : '—'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {shownDescendants.length > 0 && (
              <div className="pt-1.5 border-t border-[#EFECE5]">
                <button
                  type="button"
                  onClick={() => {
                    removeTreeDescendants(focusPerson.id);
                    setChildMenu(null);
                  }}
                  className="w-full h-7 px-2 rounded border border-[#E8D5D5] bg-[#FDF6F6] hover:bg-[#F9EAEA] text-[#8C3B3B] text-[11px] font-medium cursor-pointer"
                >
                  Remove shown descendants ({shownDescendants.length})
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* Magnifying-glass hover lens card */}
      {lensEnabled && hoveredPerson && (() => {
        const cardW = 248;
        const left =
          typeof window === 'undefined'
            ? pointerPos.x + 18
            : Math.min(window.innerWidth - cardW - 14, pointerPos.x + 18);
        const top =
          typeof window === 'undefined'
            ? pointerPos.y + 18
            : Math.max(64, Math.min(window.innerHeight - 170, pointerPos.y + 18));
        const pColor = colorOfPerson(hoveredPerson);
        const spouseNames = hoveredPerson.spouseIds
          .map((id) => fullGraph.peopleById.get(id)?.fullName)
          .filter(Boolean)
          .slice(0, 2);
        const parentNames = hoveredPerson.parentIds
          .map((id) => fullGraph.peopleById.get(id)?.fullName)
          .filter(Boolean)
          .slice(0, 2);
        return (
          <div
            style={{left, top, width: cardW}}
            className="pointer-events-none fixed z-[900] bg-white border border-[#D8D4C9] rounded-lg shadow-xl p-3 text-xs space-y-1.5"
          >
            <div className="flex items-center gap-2.5">
              <div
                className="w-9 h-9 rounded-full shrink-0 border-2 border-white shadow-sm flex items-center justify-center text-white font-display font-semibold text-xs"
                style={{backgroundColor: pColor}}
              >
                {(hoveredPerson.givenName || '').charAt(0)}
                {normalizeSurname(hoveredPerson).charAt(0)}
              </div>
              <div className="min-w-0">
                <div className="font-display text-sm font-semibold text-[#1B1E23] truncate">
                  {hoveredPerson.fullName}
                </div>
                <div className="font-mono-nums text-[10.5px] text-[#5C616B]">
                  {formatLifeYears(hoveredPerson.birthYear, hoveredPerson.deathYear)
                    ? `${formatLifeYears(hoveredPerson.birthYear, hoveredPerson.deathYear)} · `
                    : ''}
                  Gen {(fullGraph.generations.get(hoveredPerson.id) ?? 0) + 1}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap text-[10.5px]">
              <span className="px-1.5 py-0.5 rounded bg-[#FAF9F5] border border-[#E4E1D9] text-[#1B1E23]">
                {normalizeSurname(hoveredPerson)}
              </span>
              {hoveredPerson.religion && (
                <span className="px-1.5 py-0.5 rounded bg-[#FFFBF2] border border-[#E2CFA8] text-[#7A5316]">
                  {hoveredPerson.religion}
                </span>
              )}
              {hoveredPerson.childIds.length > 0 && (() => {
                const loadedChildren = hoveredPerson.childIds.filter((cid) =>
                  fullGraph.peopleById.has(cid)
                );
                const shownChildren = loadedChildren.filter((cid) => visibleIds.has(cid));
                const missing = hoveredPerson.childIds.length - loadedChildren.length;
                return (
                  <span className="text-[#5C616B]">
                    {shownChildren.length}
                    {shownChildren.length !== loadedChildren.length
                      ? `/${loadedChildren.length}`
                      : ''}{' '}
                    {loadedChildren.length === 1 ? 'child' : 'children'}
                    {missing > 0 ? ` (+${missing} unavailable)` : ''}
                  </span>
                );
              })()}
            </div>
            {spouseNames.length > 0 && (
              <div className="text-[10.5px] text-[#5C616B] truncate">
                <strong className="text-[#1B1E23]">Spouse:</strong> {spouseNames.join(', ')}
              </div>
            )}
            {parentNames.length > 0 && (
              <div className="text-[10.5px] text-[#5C616B] truncate">
                <strong className="text-[#1B1E23]">Parents:</strong> {parentNames.join(', ')}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
