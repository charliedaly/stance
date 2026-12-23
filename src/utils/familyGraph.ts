import type {Person} from '../types/genealogy';

export interface UnionNode {
  id: string;
  spouseA: string;
  spouseB: string;
  childIds: string[];
  isMixedReligion: boolean;
}

export interface SingleParentEdge {
  parentId: string;
  childId: string;
}

export interface FamilyGraphData {
  peopleById: Map<string, Person>;
  unions: UnionNode[];
  singleParentEdges: SingleParentEdge[];
  adjacency: Map<string, Array<{neighborId: string; relation: 'parent' | 'child' | 'spouse'}>>;
  generations: Map<string, number>;
}

export interface GraphPoint {
  x: number;
  y: number;
}

export interface TimeRingBand {
  year: number;
  endYear: number;
  innerR: number;
  outerR: number;
  count: number;
  label: string;
}

export interface GraphLayoutResult {
  personPos: Map<string, GraphPoint>;
  unionPos: Map<string, GraphPoint>;
  width: number;
  height: number;
  center?: GraphPoint;
  rings?: TimeRingBand[];
}

export interface RelationshipPathResult {
  nodeIds: Set<string>;
  shortestPath: string[];
  pathEdges: Set<string>; // normalized edge keys "min|max"
  stepCount: number;
  relationshipLabel: string;
  pathCount: number;
}

export function edgeKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function normalizeReligion(raw?: string): string {
  const val = raw?.trim();
  return val ? val : 'Unknown';
}

export function normalizeSurname(person: Person): string {
  const s = person.surname?.trim();
  if (s) return s;
  const parts = person.fullName.trim().split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1] : 'Unknown';
}

export function buildFamilyGraph(people: Person[]): FamilyGraphData {
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const adjacency = new Map<
    string,
    Array<{neighborId: string; relation: 'parent' | 'child' | 'spouse'}>
  >();

  const ensureAdj = (id: string) => {
    let list = adjacency.get(id);
    if (!list) {
      list = [];
      adjacency.set(id, list);
    }
    return list;
  };
  const addAdj = (
    from: string,
    to: string,
    relation: 'parent' | 'child' | 'spouse'
  ) => {
    if (!peopleById.has(from) || !peopleById.has(to) || from === to) return;
    const list = ensureAdj(from);
    if (!list.some((x) => x.neighborId === to)) {
      list.push({neighborId: to, relation});
    }
  };

  for (const p of people) {
    ensureAdj(p.id);
    for (const sid of p.spouseIds) addAdj(p.id, sid, 'spouse');
    for (const pid of p.parentIds) addAdj(p.id, pid, 'parent');
    for (const cid of p.childIds) addAdj(p.id, cid, 'child');
  }

  // Deduplicated spouse union nodes
  const unionMap = new Map<string, UnionNode>();
  for (const p of people) {
    for (const sid of p.spouseIds) {
      const other = peopleById.get(sid);
      if (!other || sid === p.id) continue;
      const key = `u:${edgeKey(p.id, sid)}`;
      if (!unionMap.has(key)) {
        const [a, b] = p.id < sid ? [p.id, sid] : [sid, p.id];
        const pa = peopleById.get(a)!;
        const pb = peopleById.get(b)!;
        const ra = pa.religion?.trim().toLowerCase() || '';
        const rb = pb.religion?.trim().toLowerCase() || '';
        unionMap.set(key, {
          id: key,
          spouseA: a,
          spouseB: b,
          childIds: [],
          isMixedReligion: Boolean(ra && rb && ra !== rb),
        });
      }
    }
  }

  // Assign children to shared parent union when both parents form a union
  const singleParentEdges: SingleParentEdge[] = [];
  const childAssignedToUnion = new Set<string>();
  for (const child of people) {
    const validParents = child.parentIds.filter((pid) => peopleById.has(pid));
    let matchedUnion: UnionNode | null = null;
    for (let i = 0; i < validParents.length && !matchedUnion; i++) {
      for (let j = i + 1; j < validParents.length; j++) {
        const key = `u:${edgeKey(validParents[i], validParents[j])}`;
        const u = unionMap.get(key);
        if (u) {
          matchedUnion = u;
          break;
        }
      }
    }
    if (matchedUnion) {
      if (!matchedUnion.childIds.includes(child.id)) {
        matchedUnion.childIds.push(child.id);
      }
      childAssignedToUnion.add(child.id);
    } else {
      for (const pid of validParents) {
        singleParentEdges.push({parentId: pid, childId: child.id});
      }
    }
  }

  // Infer relative generations (0 = oldest ancestor in component)
  const generations = new Map<string, number>();
  for (const p of people) generations.set(p.id, 0);

  // Relax parent -> child and align spouses across a few passes
  const maxPasses = Math.min(20, Math.max(6, people.length));
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (const p of people) {
      const gp = generations.get(p.id) ?? 0;
      for (const cid of p.childIds) {
        if (!peopleById.has(cid)) continue;
        const gc = generations.get(cid) ?? 0;
        if (gc < gp + 1) {
          generations.set(cid, gp + 1);
          changed = true;
        }
      }
    }
    for (const u of unionMap.values()) {
      const ga = generations.get(u.spouseA) ?? 0;
      const gb = generations.get(u.spouseB) ?? 0;
      if (ga !== gb) {
        const target = Math.max(ga, gb);
        generations.set(u.spouseA, target);
        generations.set(u.spouseB, target);
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Re-normalize each connected component so oldest starts at generation 0
  const visited = new Set<string>();
  for (const p of people) {
    if (visited.has(p.id)) continue;
    const comp: string[] = [];
    const queue = [p.id];
    visited.add(p.id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const e of adjacency.get(cur) || []) {
        if (!visited.has(e.neighborId)) {
          visited.add(e.neighborId);
          queue.push(e.neighborId);
        }
      }
    }
    const minGen = Math.min(...comp.map((id) => generations.get(id) ?? 0));
    if (minGen > 0) {
      for (const id of comp) {
        generations.set(id, (generations.get(id) ?? 0) - minGen);
      }
    }
  }

  return {
    peopleById,
    unions: Array.from(unionMap.values()),
    singleParentEdges,
    adjacency,
    generations,
  };
}

function describeRelationship(
  path: string[],
  graph: FamilyGraphData
): string {
  if (path.length <= 1) return 'Same person';
  const steps: Array<'parent' | 'child' | 'spouse'> = [];
  for (let i = 0; i < path.length - 1; i++) {
    const cur = path[i];
    const next = path[i + 1];
    const rel = graph.adjacency.get(cur)?.find((x) => x.neighborId === next)?.relation;
    if (rel) steps.push(rel);
  }
  const key = steps.join('-');
  if (key === 'spouse') return 'Spouses';
  if (key === 'parent') return 'Parent of start';
  if (key === 'child') return 'Child of start';
  if (key === 'parent-child') return 'Siblings';
  if (key === 'parent-parent') return 'Grandparent of start';
  if (key === 'child-child') return 'Grandchild of start';
  if (key === 'parent-parent-child') return 'Aunt / uncle';
  if (key === 'parent-child-child') return 'Niece / nephew';
  if (key === 'parent-parent-child-child') return 'First cousins';
  if (key === 'parent-parent-parent-child-child-child') return 'Second cousins';
  if (key === 'spouse-parent') return 'Parent-in-law';
  if (key === 'child-spouse') return 'Child-in-law';
  if (key === 'parent-child-spouse' || key === 'spouse-parent-child') return 'Sibling-in-law';
  if (steps.every((s) => s === 'parent')) return `${steps.length - 2}× great-grandparent`;
  if (steps.every((s) => s === 'child')) return `${steps.length - 2}× great-grandchild`;
  return `Connected in ${path.length - 1} steps`;
}

export function findRelationshipPath(
  graph: FamilyGraphData,
  startId: string,
  endId: string,
  options: {includeAlternatePaths?: boolean; expandOneStep?: boolean} = {}
): RelationshipPathResult | null {
  if (!graph.peopleById.has(startId) || !graph.peopleById.has(endId)) return null;
  if (startId === endId) {
    return {
      nodeIds: new Set([startId]),
      shortestPath: [startId],
      pathEdges: new Set(),
      stepCount: 0,
      relationshipLabel: 'Same person',
      pathCount: 1,
    };
  }

  // BFS for shortest distance
  const distFromStart = new Map<string, number>([[startId, 0]]);
  const parentMap = new Map<string, string>();
  const q = [startId];
  while (q.length > 0) {
    const cur = q.shift()!;
    const d = distFromStart.get(cur)!;
    if (cur === endId) break;
    for (const e of graph.adjacency.get(cur) || []) {
      if (!distFromStart.has(e.neighborId)) {
        distFromStart.set(e.neighborId, d + 1);
        parentMap.set(e.neighborId, cur);
        q.push(e.neighborId);
      }
    }
  }

  if (!distFromStart.has(endId)) return null;

  const shortestPath: string[] = [];
  let cursor: string | undefined = endId;
  while (cursor) {
    shortestPath.unshift(cursor);
    cursor = parentMap.get(cursor);
  }
  const shortestLen = shortestPath.length - 1;

  const nodeIds = new Set<string>(shortestPath);
  const pathEdges = new Set<string>();
  for (let i = 0; i < shortestPath.length - 1; i++) {
    pathEdges.add(edgeKey(shortestPath[i], shortestPath[i + 1]));
  }
  let pathCount = 1;

  // Optional alternate near-shortest paths (capped so large dense graphs stay instantaneous)
  if (options.includeAlternatePaths) {
    const maxLen = Math.min(shortestLen + 2, 9);
    const foundPaths: string[][] = [];
    const dfs = (cur: string, path: string[], visited: Set<string>) => {
      if (foundPaths.length >= 16) return;
      if (path.length - 1 > maxLen) return;
      if (cur === endId) {
        foundPaths.push([...path]);
        return;
      }
      const remainingBudget = maxLen - (path.length - 1);
      if (remainingBudget <= 0) return;
      for (const e of graph.adjacency.get(cur) || []) {
        if (visited.has(e.neighborId)) continue;
        visited.add(e.neighborId);
        path.push(e.neighborId);
        dfs(e.neighborId, path, visited);
        path.pop();
        visited.delete(e.neighborId);
      }
    };
    dfs(startId, [startId], new Set([startId]));
    if (foundPaths.length > 0) {
      pathCount = foundPaths.length;
      for (const fp of foundPaths) {
        for (let i = 0; i < fp.length; i++) {
          nodeIds.add(fp[i]);
          if (i < fp.length - 1) pathEdges.add(edgeKey(fp[i], fp[i + 1]));
        }
      }
    }
  }

  // Optional +1 context ring (direct parents/spouses/children of path nodes)
  if (options.expandOneStep) {
    const base = Array.from(nodeIds);
    for (const id of base) {
      for (const e of graph.adjacency.get(id) || []) {
        nodeIds.add(e.neighborId);
      }
    }
  }

  return {
    nodeIds,
    shortestPath,
    pathEdges,
    stepCount: shortestLen,
    relationshipLabel: describeRelationship(shortestPath, graph),
    pathCount,
  };
}

export function computeGenerationLayout(
  people: Person[],
  graph: FamilyGraphData,
  compact: boolean
): GraphLayoutResult {
  const personPos = new Map<string, GraphPoint>();
  const unionPos = new Map<string, GraphPoint>();
  if (people.length === 0) return {personPos, unionPos, width: 800, height: 500};

  const xStep = compact ? 74 : 118;
  const yStep = compact ? 92 : 124;
  const marginX = 90;
  const marginY = 82;

  const visibleIds = new Set(people.map((p) => p.id));

  // Group into connected components so families stay grouped horizontally
  const visited = new Set<string>();
  const components: Person[][] = [];
  for (const p of people) {
    if (visited.has(p.id)) continue;
    const comp: Person[] = [];
    const queue = [p.id];
    visited.add(p.id);
    while (queue.length > 0) {
      const id = queue.shift()!;
      const person = graph.peopleById.get(id);
      if (person) comp.push(person);
      for (const e of graph.adjacency.get(id) || []) {
        if (visibleIds.has(e.neighborId) && !visited.has(e.neighborId)) {
          visited.add(e.neighborId);
          queue.push(e.neighborId);
        }
      }
    }
    components.push(comp);
  }
  components.sort((a, b) => b.length - a.length);

  let cursorX = marginX;
  let maxY = marginY + yStep;

  for (const comp of components) {
    const byGen = new Map<number, Person[]>();
    const minGen = Math.min(...comp.map((p) => graph.generations.get(p.id) ?? 0));
    let maxGen = 0;

    for (const p of comp) {
      const g = (graph.generations.get(p.id) ?? 0) - minGen;
      if (g > maxGen) maxGen = g;
      const row = byGen.get(g) || [];
      row.push(p);
      byGen.set(g, row);
    }

    // Order each row to keep spouses adjacent and sort by surname / birthYear
    let compMaxRowWidth = 1;
    for (let g = 0; g <= maxGen; g++) {
      const row = (byGen.get(g) || []).sort((a, b) => {
        const sa = normalizeSurname(a);
        const sb = normalizeSurname(b);
        if (sa !== sb) return sa.localeCompare(sb);
        return a.birthYear - b.birthYear;
      });
      const placed = new Set<string>();
      const ordered: Person[] = [];
      for (const p of row) {
        if (placed.has(p.id)) continue;
        ordered.push(p);
        placed.add(p.id);
        for (const sid of p.spouseIds) {
          if (placed.has(sid)) continue;
          const spouse = row.find((x) => x.id === sid);
          if (spouse) {
            ordered.push(spouse);
            placed.add(spouse.id);
          }
        }
      }
      if (ordered.length > compMaxRowWidth) compMaxRowWidth = ordered.length;
      const rowWidth = Math.max(0, ordered.length - 1) * xStep;
      const compWidth = Math.max(0, compMaxRowWidth - 1) * xStep;
      const startX = cursorX + (compWidth - rowWidth) / 2;
      const y = marginY + g * yStep;
      ordered.forEach((person, idx) => {
        personPos.set(person.id, {x: startX + idx * xStep, y});
      });
      if (y > maxY) maxY = y;
    }

    // Center rows relative to the final widest row in this component
    const finalCompWidth = Math.max(0, compMaxRowWidth - 1) * xStep;
    const compCenter = cursorX + finalCompWidth / 2;
    for (let g = 0; g <= maxGen; g++) {
      const row = byGen.get(g) || [];
      if (row.length === 0) continue;
      const xs = row.map((p) => personPos.get(p.id)!.x);
      const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
      const shift = compCenter - mid;
      for (const p of row) {
        const pt = personPos.get(p.id)!;
        personPos.set(p.id, {x: pt.x + shift, y: pt.y});
      }
    }

    cursorX += finalCompWidth + (compact ? 110 : 150);
  }

  for (const u of graph.unions) {
    const pa = personPos.get(u.spouseA);
    const pb = personPos.get(u.spouseB);
    if (!pa || !pb) continue;
    unionPos.set(u.id, {
      x: (pa.x + pb.x) / 2,
      y: (pa.y + pb.y) / 2 + 16,
    });
  }

  return {
    personPos,
    unionPos,
    width: Math.max(800, cursorX + marginX - 60),
    height: Math.max(520, maxY + marginY),
  };
}

function hashUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/**
 * Normalizes two angles into [-PI, PI] shortest signed delta (b - a).
 */
function angleDelta(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function computeForceLayout(
  people: Person[],
  graph: FamilyGraphData,
  compact: boolean
): GraphLayoutResult {
  const personPos = new Map<string, GraphPoint>();
  const unionPos = new Map<string, GraphPoint>();
  const n = people.length;
  if (n === 0) return {personPos, unionPos, width: 800, height: 500};

  const visibleIds = new Set(people.map((p) => p.id));

  // 1. Infer plausible birth years (smooth over Gramps missing-date fallbacks using relatives)
  const inferredYear = new Map<string, number>();
  for (const p of people) {
    if (p.birthYear && p.birthYear > 1100 && p.birthYear < 2035) {
      inferredYear.set(p.id, p.birthYear);
    }
  }
  for (let pass = 0; pass < 4; pass++) {
    for (const p of people) {
      const cur = inferredYear.get(p.id);
      const needsSmooth = !cur || (cur === 1850 && p.parentIds.length + p.childIds.length > 0);
      if (!needsSmooth) continue;
      const hints: number[] = [];
      for (const pid of p.parentIds) {
        const py = inferredYear.get(pid);
        if (py && py !== 1850) hints.push(py + 28);
      }
      for (const cid of p.childIds) {
        const cy = inferredYear.get(cid);
        if (cy && cy !== 1850) hints.push(cy - 28);
      }
      for (const sid of p.spouseIds) {
        const sy = inferredYear.get(sid);
        if (sy && sy !== 1850) hints.push(sy);
      }
      if (hints.length > 0) {
        const avg = Math.round(hints.reduce((a, b) => a + b, 0) / hints.length);
        inferredYear.set(p.id, avg);
      } else if (!cur) {
        inferredYear.set(p.id, 1850);
      }
    }
  }

  // 2. Compute adaptive chronological time bands:
  //    - Sparse early periods merge into wider bands
  //    - Crowded recent periods split into shorter spans
  //    - Each band's radial thickness scales with the number of people inside it
  const sortedYears = people
    .map((p) => inferredYear.get(p.id) ?? 1850)
    .sort((a, b) => a - b);
  const rawMinY = sortedYears[0];
  const rawMaxY = sortedYears[sortedYears.length - 1];
  const totalSpan = Math.max(15, rawMaxY - rawMinY);

  const desiredBands =
    n <= 14 ? 3 : n <= 35 ? 4 : n <= 80 ? 5 : n <= 160 ? 6 : 7;
  const snapUnit = totalSpan <= 60 ? 5 : totalSpan <= 160 ? 5 : 10;

  const rawStart = Math.floor(rawMinY / snapUnit) * snapUnit;
  const rawEnd = Math.max(rawStart + snapUnit, Math.ceil((rawMaxY + 1) / snapUnit) * snapUnit);

  // Pick quantile breakpoints so bands balance naturally by population density
  const boundaries: number[] = [rawStart];
  for (let i = 1; i < desiredBands; i++) {
    const qIdx = Math.min(n - 1, Math.floor((i / desiredBands) * n));
    const qYear = sortedYears[qIdx];
    const snapped = Math.round(qYear / 5) * 5;
    if (snapped > boundaries[boundaries.length - 1] + 4 && snapped < rawEnd - 4) {
      boundaries.push(snapped);
    }
  }
  boundaries.push(rawEnd);

  // Count members in each band and merge very sparse bands into neighbors
  const rawRanges: Array<{y0: number; y1: number; count: number}> = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const y0 = boundaries[i];
    const y1 = boundaries[i + 1];
    const isLast = i === boundaries.length - 2;
    const count = sortedYears.filter((yr) => (isLast ? yr >= y0 && yr <= y1 : yr >= y0 && yr < y1)).length;
    rawRanges.push({y0, y1, count});
  }

  // Merge leading ultra-sparse early bands so the center stays meaningful
  while (rawRanges.length > 2 && rawRanges[0].count < Math.max(2, Math.floor(n * 0.04))) {
    const first = rawRanges.shift()!;
    rawRanges[0].y0 = first.y0;
    rawRanges[0].count += first.count;
  }

  // Assign radial thickness proportional to node count inside each band
  const innerRadius = compact ? Math.max(66, Math.sqrt(n) * 6.5) : 64;
  const rings: TimeRingBand[] = [];
  let cursorR = innerRadius;
  let totalBandThick = 0;

  for (const r of rawRanges) {
    const minThick = compact ? 46 : 58;
    const maxThick = compact ? 185 : 138;
    const thick = Math.max(
      minThick,
      Math.min(maxThick, 30 + Math.sqrt(Math.max(1, r.count)) * (compact ? 14 : 18))
    );
    rings.push({
      year: r.y0,
      endYear: r.y1,
      innerR: cursorR,
      outerR: cursorR + thick,
      count: r.count,
      label: r.count > 0 ? `${r.y0}–${r.y1} · ${r.count}` : `${r.y0}–${r.y1}`,
    });
    cursorR += thick;
    totalBandThick += thick;
  }

  const avgBandThickness = totalBandThick / Math.max(1, rings.length);
  const outerRadius = cursorR;
  const pad = 110;
  const size = (outerRadius + pad) * 2;
  const cx = size / 2;
  const cy = size / 2;

  const yearToRadius = (year: number): number => {
    for (let i = 0; i < rings.length; i++) {
      const band = rings[i];
      const isLast = i === rings.length - 1;
      if (isLast || (year >= band.year && year < band.endYear)) {
        const span = Math.max(1, band.endYear - band.year);
        const t = Math.max(0, Math.min(1, (year - band.year) / span));
        const innerPad = Math.min(14, (band.outerR - band.innerR) * 0.16);
        return band.innerR + innerPad + t * Math.max(8, band.outerR - band.innerR - innerPad * 2);
      }
    }
    return innerRadius;
  };

  // 3. Group into connected family components and assign proportional angular sectors
  const visited = new Set<string>();
  const components: Person[][] = [];
  for (const p of people) {
    if (visited.has(p.id)) continue;
    const comp: Person[] = [];
    const q = [p.id];
    visited.add(p.id);
    while (q.length > 0) {
      const id = q.shift()!;
      const person = graph.peopleById.get(id);
      if (person) comp.push(person);
      for (const e of graph.adjacency.get(id) || []) {
        if (visibleIds.has(e.neighborId) && !visited.has(e.neighborId)) {
          visited.add(e.neighborId);
          q.push(e.neighborId);
        }
      }
    }
    components.push(comp);
  }
  components.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return normalizeSurname(a[0]).localeCompare(normalizeSurname(b[0]));
  });

  const idxById = new Map<string, number>();
  const targetR = new Float64Array(n);
  const angle = new Float64Array(n);
  const radius = new Float64Array(n);

  people.forEach((p, i) => {
    idxById.set(p.id, i);
    const yr = inferredYear.get(p.id) ?? 1850;
    targetR[i] = yearToRadius(yr);
    radius[i] = targetR[i];
  });

  // Allocate angular wedges proportional to component size, with small gap between disconnected families
  const totalGap = components.length > 1 ? Math.min(0.45, components.length * 0.03) : 0;
  const usableCircle = Math.PI * 2 - totalGap;
  let curAngle = -Math.PI / 2;

  for (const comp of components) {
    const wedge = (comp.length / n) * usableCircle;
    const compSorted = [...comp].sort((a, b) => {
      const sa = normalizeSurname(a);
      const sb = normalizeSurname(b);
      if (sa !== sb) return sa.localeCompare(sb);
      const ya = inferredYear.get(a.id) ?? 1850;
      const yb = inferredYear.get(b.id) ?? 1850;
      return ya - yb || a.id.localeCompare(b.id);
    });
    compSorted.forEach((p, j) => {
      const idx = idxById.get(p.id)!;
      const frac = compSorted.length === 1 ? 0.5 : (j + 0.5) / compSorted.length;
      angle[idx] = curAngle + frac * wedge;
    });
    curAngle += wedge + (components.length > 1 ? totalGap / components.length : 0);
  }

  // 4. Polar force-directed angular refinement:
  //    - Keeps every person accurately inside their birth-year time ring
  //    - Pulls spouses tightly side-by-side at almost the exact same angle
  //    - Pulls parents & children tightly together along the same angular spoke
  //    - Gently separates neighbors sharing the same era band so nodes never overlap
  const iterations = n > 280 ? 85 : n > 120 ? 130 : 180;
  const angVel = new Float64Array(n);

  // Build neighbor index lists once for fast inner loops
  const spousePairs: Array<[number, number]> = [];
  const parentChildPairs: Array<[number, number]> = [];
  const seenSpouse = new Set<string>();
  const seenPC = new Set<string>();

  for (const p of people) {
    const i = idxById.get(p.id)!;
    for (const sid of p.spouseIds) {
      const j = idxById.get(sid);
      if (j === undefined || i === j) continue;
      const key = i < j ? `${i}|${j}` : `${j}|${i}`;
      if (!seenSpouse.has(key)) {
        seenSpouse.add(key);
        spousePairs.push([i, j]);
      }
    }
    for (const cid of p.childIds) {
      const j = idxById.get(cid);
      if (j === undefined || i === j) continue;
      const key = `${i}>${j}`;
      if (!seenPC.has(key)) {
        seenPC.add(key);
        parentChildPairs.push([i, j]);
      }
    }
  }

  // Minimum desired arc spacing between two nodes on the same ring
  const minArcSpacing = compact ? 26 : 44;

  for (let it = 0; it < iterations; it++) {
    const cool = 1 - it / iterations;
    angVel.fill(0);

    // Pull spouses tightly together
    for (const [a, b] of spousePairs) {
      const dTheta = angleDelta(angle[a], angle[b]);
      const avgR = Math.max(60, (radius[a] + radius[b]) * 0.5);
      const targetDTheta = (compact ? 18 : 30) / avgR;
      if (Math.abs(dTheta) > targetDTheta) {
        const pull = (dTheta - Math.sign(dTheta) * targetDTheta) * 0.28;
        angVel[a] += pull;
        angVel[b] -= pull;
      }
    }

    // Pull parents and children strongly into the same angular wedge
    for (const [parentIdx, childIdx] of parentChildPairs) {
      const dTheta = angleDelta(angle[parentIdx], angle[childIdx]);
      const pull = dTheta * 0.16;
      // Children align smoothly under parents while parents nudge gently toward their family center
      angVel[childIdx] -= pull * 0.72;
      angVel[parentIdx] += pull * 0.28;
    }

    // Same-era angular repulsion to keep rings crisp and readable without scattering families
    for (let i = 0; i < n; i++) {
      const ri = radius[i];
      for (let j = i + 1; j < n; j++) {
        const dr = Math.abs(ri - radius[j]);
        if (dr > avgBandThickness * 0.9) continue;
        const avgR = Math.max(60, (ri + radius[j]) * 0.5);
        const dTheta = angleDelta(angle[i], angle[j]);
        const arcDist = Math.abs(dTheta) * avgR;
        const needed = minArcSpacing * (1 - (dr / (avgBandThickness * 1.15)) * 0.55);
        if (arcDist < needed) {
          const pushArc = (needed - arcDist) * 0.24;
          const dir =
            Math.abs(dTheta) < 0.0001
              ? (hashUnit(`${i}-${j}`) > 0.5 ? 1 : -1)
              : dTheta > 0
              ? -1
              : 1;
          const dA = (pushArc / avgR) * dir;
          angVel[i] += dA;
          angVel[j] -= dA;
        }
      }
    }

    // Integrate bounded angular steps
    const maxAngleStep = 0.09 * (0.3 + 0.7 * cool);
    for (let i = 0; i < n; i++) {
      const stepA = Math.max(-maxAngleStep, Math.min(maxAngleStep, angVel[i]));
      angle[i] += stepA;
    }
  }

  // Slight radial nudge inside each band for spouses so married couples line up harmoniously
  for (const [a, b] of spousePairs) {
    const avg = (radius[a] + radius[b]) * 0.5;
    radius[a] = radius[a] * 0.55 + avg * 0.45;
    radius[b] = radius[b] * 0.55 + avg * 0.45;
  }

  // Convert polar (radius, angle) to Cartesian (x, y)
  people.forEach((p, i) => {
    personPos.set(p.id, {
      x: cx + Math.cos(angle[i]) * radius[i],
      y: cy + Math.sin(angle[i]) * radius[i],
    });
  });

  // Place union dot right between spouses, nudged slightly outward when they have children
  for (const u of graph.unions) {
    const pa = personPos.get(u.spouseA);
    const pb = personPos.get(u.spouseB);
    if (!pa || !pb) continue;
    let mx = (pa.x + pb.x) / 2;
    let my = (pa.y + pb.y) / 2;
    if (u.childIds.length > 0) {
      const dx = mx - cx;
      const dy = my - cy;
      const len = Math.max(1, Math.hypot(dx, dy));
      mx += (dx / len) * 10;
      my += (dy / len) * 10;
    }
    unionPos.set(u.id, {x: mx, y: my});
  }

  return {
    personPos,
    unionPos,
    width: size,
    height: size,
    center: {x: cx, y: cy},
    rings,
  };
}

interface RadialTreeUnit {
  id: string;
  members: string[]; // 1 primary person, optionally + 1 marrying-in spouse
  unionId?: string;
  depth: number;
  weight: number;
  children: RadialTreeUnit[];
}

/**
 * Circular top-down pedigree layout:
 * - Oldest ancestors (Gen 1) sit on the innermost concentric ring around the center.
 * - Each parent or couple owns an exclusive angular wedge proportional to their descendants.
 * - Children sit directly outside their parents inside that exact same wedge, eliminating
 *   intra-family edge crossings and keeping parents & children tightly aligned.
 */
export function computeRadialGenerationLayout(
  people: Person[],
  graph: FamilyGraphData,
  compact: boolean
): GraphLayoutResult {
  const personPos = new Map<string, GraphPoint>();
  const unionPos = new Map<string, GraphPoint>();
  const n = people.length;
  if (n === 0) return {personPos, unionPos, width: 800, height: 500};

  const visibleIds = new Set(people.map((p) => p.id));

  const getVisibleParents = (id: string): string[] => {
    const p = graph.peopleById.get(id);
    if (!p) return [];
    return p.parentIds.filter((pid) => visibleIds.has(pid));
  };

  const getValidBirthYear = (id: string): number | null => {
    const y = graph.peopleById.get(id)?.birthYear;
    if (y && y > 1100 && y < 2035) return y;
    return null;
  };

  const sortByBirth = (ids: string[]): string[] =>
    [...ids].sort((a, b) => {
      const ya = getValidBirthYear(a) ?? 9999;
      const yb = getValidBirthYear(b) ?? 9999;
      if (ya !== yb) return ya - yb;
      return a.localeCompare(b);
    });

  // Lookup all visible unions involving a given person
  const unionsByPerson = new Map<string, UnionNode[]>();
  for (const u of graph.unions) {
    if (!visibleIds.has(u.spouseA) || !visibleIds.has(u.spouseB)) continue;
    const listA = unionsByPerson.get(u.spouseA) || [];
    listA.push(u);
    unionsByPerson.set(u.spouseA, listA);
    const listB = unionsByPerson.get(u.spouseB) || [];
    listB.push(u);
    unionsByPerson.set(u.spouseB, listB);
  }

  // 1. Group visible people into connected components
  const visitedComp = new Set<string>();
  const components: Person[][] = [];
  for (const p of people) {
    if (visitedComp.has(p.id)) continue;
    const comp: Person[] = [];
    const q = [p.id];
    visitedComp.add(p.id);
    while (q.length > 0) {
      const id = q.shift()!;
      const person = graph.peopleById.get(id);
      if (person) comp.push(person);
      for (const e of graph.adjacency.get(id) || []) {
        if (visibleIds.has(e.neighborId) && !visitedComp.has(e.neighborId)) {
          visitedComp.add(e.neighborId);
          q.push(e.neighborId);
        }
      }
    }
    components.push(comp);
  }

  components.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return normalizeSurname(a[0]).localeCompare(normalizeSurname(b[0]));
  });

  // 2. Build a spanning family tree forest per component with spouses paired cleanly
  const placedInTree = new Set<string>();
  const componentRoots: RadialTreeUnit[][] = [];

  const pickMarryingInSpouse = (personId: string): {spouseId: string; unionId: string} | null => {
    const unions = unionsByPerson.get(personId) || [];
    // Prefer a spouse who has no visible parents (marries into this branch) and shares children
    const candidates = unions
      .map((u) => {
        const spouseId = u.spouseA === personId ? u.spouseB : u.spouseA;
        return {u, spouseId, hasParents: getVisibleParents(spouseId).length > 0};
      })
      .filter((c) => !placedInTree.has(c.spouseId) && !c.hasParents)
      .sort((a, b) => b.u.childIds.length - a.u.childIds.length);
    if (candidates.length > 0) {
      return {spouseId: candidates[0].spouseId, unionId: candidates[0].u.id};
    }
    return null;
  };

  const buildUnit = (primaryId: string, depth: number): RadialTreeUnit => {
    placedInTree.add(primaryId);
    const members = [primaryId];
    let unionId: string | undefined;

    const pairing = pickMarryingInSpouse(primaryId);
    if (pairing && !placedInTree.has(pairing.spouseId)) {
      placedInTree.add(pairing.spouseId);
      members.push(pairing.spouseId);
      unionId = pairing.unionId;
    }

    // Gather all unique child IDs from unions involving unit members, then direct single-parent edges
    const childIdSet = new Set<string>();
    const orderedChildIds: string[] = [];
    const addChild = (cid: string) => {
      if (!visibleIds.has(cid) || placedInTree.has(cid) || childIdSet.has(cid)) return;
      childIdSet.add(cid);
      orderedChildIds.push(cid);
    };

    // Prioritize children from this unit's shared union first
    if (unionId) {
      const u = graph.unions.find((x) => x.id === unionId);
      if (u) {
        for (const cid of sortByBirth(u.childIds)) addChild(cid);
      }
    }
    // Then any children from other marriages or single-parent links of members
    for (const mid of members) {
      for (const u of unionsByPerson.get(mid) || []) {
        if (u.id === unionId) continue;
        for (const cid of sortByBirth(u.childIds)) addChild(cid);
      }
      const p = graph.peopleById.get(mid);
      if (p) {
        for (const cid of sortByBirth(p.childIds)) addChild(cid);
      }
    }

    const children: RadialTreeUnit[] = [];
    for (const cid of orderedChildIds) {
      if (!placedInTree.has(cid)) {
        children.push(buildUnit(cid, depth + 1));
      }
    }

    return {
      id: members.join('+'),
      members,
      unionId,
      depth,
      weight: 1,
      children,
    };
  };

  for (const comp of components) {
    const compIds = new Set(comp.map((p) => p.id));
    const minGen = Math.min(...comp.map((p) => graph.generations.get(p.id) ?? 0));

    // Candidates with no visible parents inside this component
    const noParentCandidates = comp
      .filter((p) => getVisibleParents(p.id).filter((pid) => compIds.has(pid)).length === 0)
      .sort((a, b) => {
        const ga = graph.generations.get(a.id) ?? 0;
        const gb = graph.generations.get(b.id) ?? 0;
        if (ga !== gb) return ga - gb;
        const ya = getValidBirthYear(a.id) ?? 9999;
        const yb = getValidBirthYear(b.id) ?? 9999;
        if (ya !== yb) return ya - yb;
        return normalizeSurname(a).localeCompare(normalizeSurname(b));
      });

    // Skip root candidates who marry into someone who DOES have visible parents in this tree —
    // they'll be attached right beside their spouse under that spouse's parents!
    const primaryRoots = noParentCandidates.filter((p) => {
      const unions = unionsByPerson.get(p.id) || [];
      const marriesIntoDescendant = unions.some((u) => {
        const sp = u.spouseA === p.id ? u.spouseB : u.spouseA;
        return getVisibleParents(sp).some((pid) => compIds.has(pid));
      });
      return !marriesIntoDescendant;
    });

    const roots: RadialTreeUnit[] = [];
    for (const r of primaryRoots) {
      if (!placedInTree.has(r.id)) {
        roots.push(buildUnit(r.id, 0));
      }
    }

    // Fallback for any remaining people (e.g., marriage-only loops, cycles, or skipped spouses)
    const remaining = [...comp]
      .sort((a, b) => {
        const ga = (graph.generations.get(a.id) ?? 0) - minGen;
        const gb = (graph.generations.get(b.id) ?? 0) - minGen;
        if (ga !== gb) return ga - gb;
        return (getValidBirthYear(a.id) ?? 9999) - (getValidBirthYear(b.id) ?? 9999);
      });
    for (const r of remaining) {
      if (!placedInTree.has(r.id)) {
        // Place at their relative generation depth if possible so bands remain meaningful
        const relDepth = Math.max(0, (graph.generations.get(r.id) ?? minGen) - minGen);
        roots.push(buildUnit(r.id, relDepth));
      }
    }

    if (roots.length > 0) componentRoots.push(roots);
  }

  // 3. Compute subtree leaf weights & track depth stats
  let maxDepth = 0;
  const peopleAtDepth = new Map<number, string[]>();

  const computeWeights = (unit: RadialTreeUnit): number => {
    if (unit.depth > maxDepth) maxDepth = unit.depth;
    const list = peopleAtDepth.get(unit.depth) || [];
    for (const mid of unit.members) list.push(mid);
    peopleAtDepth.set(unit.depth, list);

    const ownWeight = unit.members.length === 2 ? 1.85 : 1.0;
    if (unit.children.length === 0) {
      unit.weight = ownWeight;
      return unit.weight;
    }
    let childSum = 0;
    for (const ch of unit.children) {
      childSum += computeWeights(ch);
    }
    unit.weight = Math.max(ownWeight, childSum);
    return unit.weight;
  };

  let totalWeight = 0;
  const compWeights: number[] = [];
  for (const roots of componentRoots) {
    let cw = 0;
    for (const r of roots) cw += computeWeights(r);
    compWeights.push(cw);
    totalWeight += cw;
  }

  // 4. Compute adaptive concentric generation ring radii so no ring crowds or overlaps
  const minPersonArc = compact ? 30 : 52;
  const ringMidR = new Float64Array(maxDepth + 1);
  const ringThick = new Float64Array(maxDepth + 1);

  for (let d = 0; d <= maxDepth; d++) {
    const count = peopleAtDepth.get(d)?.length ?? 0;
    const minT = compact ? 54 : 68;
    const maxT = compact ? 132 : 146;
    const thick = Math.max(
      minT,
      Math.min(maxT, (compact ? 38 : 48) + Math.sqrt(Math.max(1, count)) * (compact ? 11 : 13))
    );
    ringThick[d] = thick;

    const neededCircumferenceR =
      count <= 1 ? 0 : (count * minPersonArc) / (Math.PI * 2);

    if (d === 0) {
      const baseR = maxDepth === 0 ? (compact ? 84 : 112) : compact ? 64 : 84;
      ringMidR[d] = Math.max(baseR, neededCircumferenceR);
    } else {
      const minStep = (ringThick[d - 1] + thick) * 0.52;
      ringMidR[d] = Math.max(ringMidR[d - 1] + minStep, neededCircumferenceR);
    }
  }

  const rings: TimeRingBand[] = [];
  for (let d = 0; d <= maxDepth; d++) {
    const ids = peopleAtDepth.get(d) || [];
    const years = ids
      .map((id) => getValidBirthYear(id))
      .filter((y): y is number => y !== null)
      .sort((a, b) => a - b);
    const y0 = years.length > 0 ? years[0] : 0;
    const y1 = years.length > 0 ? years[years.length - 1] : 0;

    const innerR =
      d === 0
        ? Math.max(26, ringMidR[0] - ringThick[0] * 0.5)
        : (ringMidR[d - 1] + ringMidR[d]) * 0.5;
    const outerR =
      d === maxDepth
        ? ringMidR[d] + ringThick[d] * 0.55
        : (ringMidR[d] + ringMidR[d + 1]) * 0.5;

    const yearText =
      years.length === 0 ? '' : y0 === y1 ? ` · ${y0}` : ` · ${y0}–${y1}`;
    const countText = ids.length > 0 ? ` · ${ids.length}` : '';

    rings.push({
      year: y0,
      endYear: y1,
      innerR,
      outerR,
      count: ids.length,
      label: `Gen ${d + 1}${yearText}${countText}`,
    });
  }

  const outerRadius = rings[rings.length - 1]?.outerR ?? 180;
  const pad = 118;
  const size = (outerRadius + pad) * 2;
  const cx = size / 2;
  const cy = size / 2;

  // 5. Recursively place each unit inside its exclusive angular wedge [startA, endA]
  const spouseSpacingPx = compact ? 22 : 38;

  const placeUnit = (unit: RadialTreeUnit, startA: number, endA: number) => {
    const midA = (startA + endA) * 0.5;
    const r = ringMidR[unit.depth];

    if (unit.members.length === 2) {
      const halfSpan = Math.min(
        (endA - startA) * 0.28,
        spouseSpacingPx / 2 / Math.max(40, r)
      );
      const a0 = midA - halfSpan;
      const a1 = midA + halfSpan;
      personPos.set(unit.members[0], {
        x: cx + Math.cos(a0) * r,
        y: cy + Math.sin(a0) * r,
      });
      personPos.set(unit.members[1], {
        x: cx + Math.cos(a1) * r,
        y: cy + Math.sin(a1) * r,
      });
    } else {
      personPos.set(unit.members[0], {
        x: cx + Math.cos(midA) * r,
        y: cy + Math.sin(midA) * r,
      });
    }

    if (unit.children.length > 0) {
      const totalChildWeight = unit.children.reduce((acc, ch) => acc + ch.weight, 0);
      let cursorA = startA;
      for (const ch of unit.children) {
        const share = ((endA - startA) * ch.weight) / Math.max(0.001, totalChildWeight);
        placeUnit(ch, cursorA, cursorA + share);
        cursorA += share;
      }
    }
  };

  // Single root with no siblings gets the full 360° circle; multiple components share wedges with clean gaps
  const numComps = componentRoots.length;
  const totalGap = numComps > 1 ? Math.min(0.45, numComps * 0.045) : 0;
  const usableCircle = Math.PI * 2 - totalGap;
  let curA = -Math.PI / 2;

  componentRoots.forEach((roots, ci) => {
    const compW = compWeights[ci];
    const compSpan = (compW / Math.max(0.001, totalWeight)) * usableCircle;
    let rootCursor = curA;
    for (const r of roots) {
      const rSpan = (r.weight / Math.max(0.001, compW)) * compSpan;
      placeUnit(r, rootCursor, rootCursor + rSpan);
      rootCursor += rSpan;
    }
    curA += compSpan + (numComps > 1 ? totalGap / numComps : 0);
  });

  // 6. Place explicit marriage / union dots right between spouses (nudged slightly outward when parents)
  for (const u of graph.unions) {
    const pa = personPos.get(u.spouseA);
    const pb = personPos.get(u.spouseB);
    if (!pa || !pb) continue;
    const ra = Math.hypot(pa.x - cx, pa.y - cy);
    const rb = Math.hypot(pb.x - cx, pb.y - cy);
    const aa = Math.atan2(pa.y - cy, pa.x - cx);
    const ab = Math.atan2(pb.y - cy, pb.x - cx);
    const dA = angleDelta(aa, ab);
    let mx: number;
    let my: number;
    if (Math.abs(dA) < Math.PI * 0.65) {
      const midA = aa + dA * 0.5;
      let midR = (ra + rb) * 0.5;
      if (u.childIds.length > 0) midR += 12;
      mx = cx + Math.cos(midA) * midR;
      my = cy + Math.sin(midA) * midR;
    } else {
      mx = (pa.x + pb.x) / 2;
      my = (pa.y + pb.y) / 2;
    }
    unionPos.set(u.id, {x: mx, y: my});
  }

  return {
    personPos,
    unionPos,
    width: size,
    height: size,
    center: {x: cx, y: cy},
    rings,
  };
}

