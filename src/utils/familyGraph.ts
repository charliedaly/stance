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

export interface EraRowBand {
  y: number;
  label: string;
  hasPeople: boolean;
}

export interface GraphLayoutResult {
  personPos: Map<string, GraphPoint>;
  unionPos: Map<string, GraphPoint>;
  width: number;
  height: number;
  center?: GraphPoint;
  rings?: TimeRingBand[];
  rowBands?: EraRowBand[];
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

  // Sort each union's children oldest-first so all layouts inherit chronological birth order
  for (const u of unionMap.values()) {
    u.childIds.sort((a, b) => {
      const pa = peopleById.get(a);
      const pb = peopleById.get(b);
      const ya = pa?.birthYear && pa.birthYear > 1000 ? pa.birthYear : 9999;
      const yb = pb?.birthYear && pb.birthYear > 1000 ? pb.birthYear : 9999;
      if (ya !== yb) return ya - yb;
      return (pa?.givenName || '').localeCompare(pb?.givenName || '') || a.localeCompare(b);
    });
  }

  // Infer relative generations (0 = oldest ancestor in component)
  const generations = new Map<string, number>();
  for (const p of people) generations.set(p.id, 0);

  // Relax parent -> child depth first (never let spouse links drag a child away from parents)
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
    if (!changed) break;
  }

  // Align marrying-in spouses (those with NO visible parents) to their partner's generation
  // so couples sit together without pulling anyone down away from their own siblings.
  for (const u of unionMap.values()) {
    const aHasParents = (peopleById.get(u.spouseA)?.parentIds || []).some((pid) =>
      peopleById.has(pid)
    );
    const bHasParents = (peopleById.get(u.spouseB)?.parentIds || []).some((pid) =>
      peopleById.has(pid)
    );
    const ga = generations.get(u.spouseA) ?? 0;
    const gb = generations.get(u.spouseB) ?? 0;
    if (ga === gb) continue;
    if (!aHasParents && bHasParents) {
      generations.set(u.spouseA, gb);
    } else if (!bHasParents && aHasParents) {
      generations.set(u.spouseB, ga);
    } else if (!aHasParents && !bHasParents) {
      const target = Math.max(ga, gb);
      generations.set(u.spouseA, target);
      generations.set(u.spouseB, target);
    }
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

  // Generous spacing so stacked multi-line names, years, and +/- handles stay crisp and readable
  const xStep = compact ? 106 : 132;
  const yStep = compact ? 152 : 172;
  const marginX = 112;
  const marginY = 82;

  const visibleIds = new Set(people.map((p) => p.id));

  // Infer plausible birth years so undated relatives (birthYear === 0) align cleanly with their era
  const inferredYear = new Map<string, number>();
  for (const p of people) {
    if (p.birthYear && p.birthYear > 1100 && p.birthYear < 2035) {
      inferredYear.set(p.id, p.birthYear);
    }
  }
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const p of people) {
      if (inferredYear.has(p.id)) continue;
      const hints: number[] = [];
      for (const pid of p.parentIds) {
        if (!visibleIds.has(pid)) continue;
        const py = inferredYear.get(pid);
        if (py !== undefined) hints.push(py + 28);
      }
      for (const cid of p.childIds) {
        if (!visibleIds.has(cid)) continue;
        const cy = inferredYear.get(cid);
        if (cy !== undefined) hints.push(cy - 28);
      }
      for (const sid of p.spouseIds) {
        if (!visibleIds.has(sid)) continue;
        const sy = inferredYear.get(sid);
        if (sy !== undefined) hints.push(sy);
      }
      if (hints.length > 0) {
        inferredYear.set(
          p.id,
          Math.round(hints.reduce((a, b) => a + b, 0) / hints.length)
        );
        changed = true;
      }
    }
    if (!changed) break;
  }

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

  // Assign strict topological generations inside each connected component:
  // 1. Every child sits EXACTLY one row below their parents (fixed-point convergence,
  //    so cousins and siblings ALWAYS share the same horizontal level).
  // 2. Parentless marrying-in spouses match their partner's generation row.
  // 3. Cross-generation marriages (where both spouses have visible parents at different depths)
  //    keep each spouse on their own generation row cleanly.
  // 4. Across separate disconnected families, align component top rows by real birth year (~28 yrs/gen).
  const YEARS_PER_GEN = 28;
  const allInferredYears = people
    .map((p) => inferredYear.get(p.id))
    .filter((y): y is number => y !== undefined);
  const globalMinYear =
    allInferredYears.length > 0 ? Math.min(...allInferredYears) : null;

  const localRow = new Map<string, number>();

  for (const comp of components) {
    const compIds = new Set(comp.map((p) => p.id));
    const gen = new Map<string, number>();
    for (const p of comp) gen.set(p.id, 0);

    const visParents = (p: Person) => p.parentIds.filter((pid) => compIds.has(pid));
    const visChildren = (p: Person) => p.childIds.filter((cid) => compIds.has(cid));
    const visSpouses = (p: Person) => p.spouseIds.filter((sid) => compIds.has(sid));

    // Longest-path depth from visible ancestors (cycle-safe)
    for (let pass = 0; pass < 32; pass++) {
      let changed = false;
      for (const p of comp) {
        const parents = visParents(p);
        if (parents.length === 0) continue;
        const needed = Math.max(...parents.map((pid) => gen.get(pid) ?? 0)) + 1;
        const cur = gen.get(p.id) ?? 0;
        if (needed > cur) {
          gen.set(p.id, needed);
          changed = true;
        }
      }
      if (!changed) break;
    }

    // Fixed-point tightening:
    // - Pull every child directly beneath their parents (row = max(parent) + 1)
    // - Align parentless marrying-in spouses to their partner's row (without overlapping their kids)
    // - Pull a childless/shallow parentless couple down so their child matches a deeply-ancestored spouse
    const canPlaceAt = (p: Person, target: number): boolean => {
      for (const cid of visChildren(p)) {
        if (target >= (gen.get(cid) ?? 0)) return false;
      }
      return true;
    };

    for (let pass = 0; pass < 36; pass++) {
      let changed = false;

      // (a) Keep every child at exact max(parent.gen) + 1
      for (const p of comp) {
        const parents = visParents(p);
        if (parents.length === 0) continue;
        const needed = Math.max(...parents.map((pid) => gen.get(pid) ?? 0)) + 1;
        if ((gen.get(p.id) ?? 0) !== needed) {
          gen.set(p.id, needed);
          changed = true;
        }
      }

      // (b) Align marrying-in spouses (no visible parents) to their partner's row
      for (const u of graph.unions) {
        if (!compIds.has(u.spouseA) || !compIds.has(u.spouseB)) continue;
        const pa = graph.peopleById.get(u.spouseA);
        const pb = graph.peopleById.get(u.spouseB);
        if (!pa || !pb) continue;
        const aHasP = visParents(pa).length > 0;
        const bHasP = visParents(pb).length > 0;
        const ga = gen.get(pa.id) ?? 0;
        const gb = gen.get(pb.id) ?? 0;
        if (ga === gb) continue;

        if (!aHasP && bHasP && canPlaceAt(pa, gb)) {
          gen.set(pa.id, gb);
          changed = true;
        } else if (!bHasP && aHasP && canPlaceAt(pb, ga)) {
          gen.set(pb.id, ga);
          changed = true;
        } else if (!aHasP && !bHasP) {
          const target = Math.max(ga, gb);
          if (canPlaceAt(pa, target) && canPlaceAt(pb, target)) {
            if (ga !== target) {
              gen.set(pa.id, target);
              changed = true;
            }
            if (gb !== target) {
              gen.set(pb.id, target);
              changed = true;
            }
          }
        }
      }

      // (c) Shift any parentless root branch down together if one of its children marries someone
      //     with a deeper ancestor chain, so the child & siblings stay level WITH that spouse
      //     (and still stay exactly 1 row beneath their parents).
      for (const p of comp) {
        if (visParents(p).length > 0) continue;
        const kids = visChildren(p);
        if (kids.length === 0) continue;
        let maxDelta = 0;
        for (const cid of kids) {
          const child = graph.peopleById.get(cid);
          if (!child) continue;
          const gc = gen.get(cid) ?? 0;
          for (const sid of visSpouses(child)) {
            const sp = graph.peopleById.get(sid);
            if (!sp || visParents(sp).length === 0) continue;
            const gs = gen.get(sid) ?? 0;
            if (gs > gc) {
              const coParents = visParents(child).map((id) => graph.peopleById.get(id)!);
              if (coParents.every((cp) => visParents(cp).length === 0)) {
                maxDelta = Math.max(maxDelta, gs - gc);
              }
            }
          }
        }
        if (maxDelta > 0) {
          const blocked = visSpouses(p).some(
            (sid) => visParents(graph.peopleById.get(sid)!).length > 0
          );
          if (blocked) continue;
          // Gather the parentless couple + their direct children (who don't have other anchored parents)
          const cluster = new Set<string>([p.id]);
          for (const sid of visSpouses(p)) {
            const sp = graph.peopleById.get(sid);
            if (sp && visParents(sp).length === 0) cluster.add(sp.id);
          }
          for (const cid of kids) {
            const child = graph.peopleById.get(cid);
            if (!child) continue;
            const cpIds = visParents(child);
            if (cpIds.every((id) => cluster.has(id))) {
              cluster.add(cid);
              // Include any marrying-in spouse of child that has no parents
              for (const sid of visSpouses(child)) {
                const csp = graph.peopleById.get(sid);
                if (csp && visParents(csp).length === 0) cluster.add(sid);
              }
            }
          }
          // Only lift if nobody inside cluster has an already-placed descendant that would be inverted
          let safe = true;
          for (const id of cluster) {
            const node = graph.peopleById.get(id)!;
            const nextG = (gen.get(id) ?? 0) + maxDelta;
            for (const cid of visChildren(node)) {
              if (!cluster.has(cid) && nextG >= (gen.get(cid) ?? 0)) {
                safe = false;
                break;
              }
            }
            if (!safe) break;
          }
          if (safe) {
            for (const id of cluster) {
              gen.set(id, (gen.get(id) ?? 0) + maxDelta);
            }
            changed = true;
          }
        }
      }

      if (!changed) break;
    }

    // Enforce spouses-always-same-level rule (overrides sibling-level equality):
    // When two spouses sit on different rows (e.g. someone marries a cousin's child),
    // bring the higher/earlier spouse DOWN to their partner's row and push their
    // descendants below them. Skip only if one spouse is literally a blood descendant
    // of the other (cycle guard).
    const isDescendant = (ancestorId: string, targetId: string): boolean => {
      const seen = new Set<string>([ancestorId]);
      const q = [ancestorId];
      while (q.length > 0) {
        const cur = q.shift()!;
        const node = graph.peopleById.get(cur);
        if (!node) continue;
        for (const cid of visChildren(node)) {
          if (cid === targetId) return true;
          if (!seen.has(cid)) {
            seen.add(cid);
            q.push(cid);
          }
        }
      }
      return false;
    };

    for (let pass = 0; pass < 40; pass++) {
      let changed = false;

      // Keep every child strictly below their parents
      for (const p of comp) {
        const rp = gen.get(p.id) ?? 0;
        for (const cid of visChildren(p)) {
          if ((gen.get(cid) ?? 0) < rp + 1) {
            gen.set(cid, rp + 1);
            changed = true;
          }
        }
      }

      // Level every married couple onto the same row
      for (const u of graph.unions) {
        if (!compIds.has(u.spouseA) || !compIds.has(u.spouseB)) continue;
        const pa = graph.peopleById.get(u.spouseA);
        const pb = graph.peopleById.get(u.spouseB);
        if (!pa || !pb) continue;
        const ga = gen.get(pa.id) ?? 0;
        const gb = gen.get(pb.id) ?? 0;
        if (ga === gb) continue;

        const aHasP = visParents(pa).length > 0;
        const bHasP = visParents(pb).length > 0;
        if (!aHasP && bHasP && canPlaceAt(pa, gb)) {
          gen.set(pa.id, gb);
          changed = true;
        } else if (!bHasP && aHasP && canPlaceAt(pb, ga)) {
          gen.set(pb.id, ga);
          changed = true;
        } else if (ga < gb) {
          if (!isDescendant(pa.id, pb.id)) {
            gen.set(pa.id, gb);
            changed = true;
          }
        } else if (!isDescendant(pb.id, pa.id)) {
          gen.set(pb.id, ga);
          changed = true;
        }
      }

      if (!changed) break;
    }

    // Final guarantee: strict parent -> child vertical ordering (never invert a parent below a child)
    for (let pass = 0; pass < 20; pass++) {
      let changed = false;
      for (const p of comp) {
        const rp = gen.get(p.id) ?? 0;
        for (const cid of visChildren(p)) {
          if ((gen.get(cid) ?? 0) < rp + 1) {
            gen.set(cid, rp + 1);
            changed = true;
          }
        }
      }
      if (!changed) break;
    }

    // Normalize this component to start at 0, then offset by earliest real birth year across components
    const compMinGen = Math.min(...Array.from(gen.values()));
    const compYears = comp
      .map((p) => inferredYear.get(p.id))
      .filter((y): y is number => y !== undefined);
    const compMinYear = compYears.length > 0 ? Math.min(...compYears) : null;
    const eraOffset =
      globalMinYear !== null && compMinYear !== null
        ? Math.max(0, Math.round((compMinYear - globalMinYear) / YEARS_PER_GEN))
        : 0;

    for (const p of comp) {
      localRow.set(p.id, (gen.get(p.id) ?? 0) - compMinGen + eraOffset);
    }
  }

  // Normalize globally so the top occupied row starts at 0
  const minGlobalRow = Math.min(...Array.from(localRow.values()));
  if (minGlobalRow > 0) {
    for (const p of people) {
      localRow.set(p.id, (localRow.get(p.id) ?? 0) - minGlobalRow);
    }
  }

  // Exact O(n) weighted isotonic regression (Pool Adjacent Violators)
  // Minimizes sum_i w_i * (x_i - target_i)^2 subject to x_{i+1} - x_i >= minGap.
  const projectRowWithSpacing = (
    targets: number[],
    weights: number[],
    minGap: number
  ): number[] => {
    const n = targets.length;
    if (n === 0) return [];
    const blocks: Array<{start: number; end: number; sumW: number; sumWA: number}> = [];
    for (let i = 0; i < n; i++) {
      const w = Math.max(0.01, weights[i]);
      const a = targets[i] - i * minGap;
      blocks.push({start: i, end: i, sumW: w, sumWA: w * a});
      while (blocks.length >= 2) {
        const prev = blocks[blocks.length - 2];
        const curr = blocks[blocks.length - 1];
        if (prev.sumWA / prev.sumW > curr.sumWA / curr.sumW) {
          prev.end = curr.end;
          prev.sumW += curr.sumW;
          prev.sumWA += curr.sumWA;
          blocks.pop();
        } else {
          break;
        }
      }
    }
    const xs = new Array<number>(n);
    for (const b of blocks) {
      const y = b.sumWA / b.sumW;
      for (let i = b.start; i <= b.end; i++) {
        xs[i] = y + i * minGap;
      }
    }
    return xs;
  };

  let cursorX = marginX;
  let maxRowIdx = 0;
  const rowYears = new Map<number, number[]>();

  for (const comp of components) {
    const compIds = new Set(comp.map((p) => p.id));
    const compById = new Map(comp.map((p) => [p.id, p]));

    const getSortYear = (p: Person): number => {
      const iy = inferredYear.get(p.id);
      if (iy !== undefined) return iy;
      if (p.birthYear && p.birthYear > 1000 && p.birthYear < 2100) {
        return p.birthYear;
      }
      return 9999;
    };

    const byAge = (a: Person, b: Person): number => {
      const ya = getSortYear(a);
      const yb = getSortYear(b);
      if (ya !== yb) return ya - yb;
      const ga = (a.givenName || '').toLowerCase();
      const gb = (b.givenName || '').toLowerCase();
      if (ga !== gb) return ga.localeCompare(gb);
      return a.id.localeCompare(b.id);
    };

    const compUnions = graph.unions.filter(
      (u) => compIds.has(u.spouseA) && compIds.has(u.spouseB)
    );
    const compChildUnionMap = new Map<string, UnionNode[]>();
    const compParentUnionsMap = new Map<string, UnionNode[]>();
    for (const u of compUnions) {
      for (const cid of u.childIds) {
        if (!compIds.has(cid)) continue;
        const list = compChildUnionMap.get(cid) || [];
        list.push(u);
        compChildUnionMap.set(cid, list);
      }
      const la = compParentUnionsMap.get(u.spouseA) || [];
      la.push(u);
      compParentUnionsMap.set(u.spouseA, la);
      const lb = compParentUnionsMap.get(u.spouseB) || [];
      lb.push(u);
      compParentUnionsMap.set(u.spouseB, lb);
    }

    // --- Step 1: Recursive contour-packed family-subtree layout ---
    // Keeps every family branch (parents + children + grandchildren) tightly together
    // in its own contiguous horizontal column with NO wide empty gaps and NO interleaved cousins!
    interface SubtreeLayout {
      members: Map<string, number>; // id -> local X relative to subtree origin
      leftContour: Map<number, number>; // row -> min X
      rightContour: Map<number, number>; // row -> max X
    }

    const emptySubtree = (): SubtreeLayout => ({
      members: new Map(),
      leftContour: new Map(),
      rightContour: new Map(),
    });

    const mergeInto = (dst: SubtreeLayout, src: SubtreeLayout, shift: number) => {
      for (const [id, x] of src.members.entries()) {
        dst.members.set(id, x + shift);
      }
      for (const [r, lx] of src.leftContour.entries()) {
        const cur = dst.leftContour.get(r);
        if (cur === undefined || lx + shift < cur) dst.leftContour.set(r, lx + shift);
      }
      for (const [r, rx] of src.rightContour.entries()) {
        const cur = dst.rightContour.get(r);
        if (cur === undefined || rx + shift > cur) dst.rightContour.set(r, rx + shift);
      }
    };

    const addNode = (st: SubtreeLayout, id: string, x: number) => {
      const r = localRow.get(id) ?? 0;
      st.members.set(id, x);
      const curL = st.leftContour.get(r);
      if (curL === undefined || x < curL) st.leftContour.set(r, x);
      const curR = st.rightContour.get(r);
      if (curR === undefined || x > curR) st.rightContour.set(r, x);
    };

    const packRightOf = (left: SubtreeLayout, right: SubtreeLayout, gap: number): number => {
      let shift = -Infinity;
      for (const [r, rx] of right.leftContour.entries()) {
        const lx = left.rightContour.get(r);
        if (lx !== undefined) {
          shift = Math.max(shift, lx + gap - rx);
        }
      }
      if (!Number.isFinite(shift)) {
        // No shared row yet — align closely next to overall right edge
        const maxL = Math.max(...Array.from(left.rightContour.values()));
        const minR = Math.min(...Array.from(right.leftContour.values()));
        shift = maxL + gap - minR;
      }
      return shift;
    };

    const owned = new Set<string>();
    const hasVisParents = (p: Person) => p.parentIds.some((pid) => compIds.has(pid));

    const getOwnedChildrenOfGroup = (parentIds: string[]): Person[] => {
      const pSet = new Set(parentIds);
      const kids: Person[] = [];
      const seen = new Set<string>();
      for (const pid of parentIds) {
        const p = compById.get(pid);
        if (!p) continue;
        for (const cid of p.childIds) {
          if (!compIds.has(cid) || owned.has(cid) || seen.has(cid)) continue;
          const child = compById.get(cid)!;
          // Prefer children whose parent(s) belong to this group (full siblings together)
          if (child.parentIds.some((x) => pSet.has(x))) {
            seen.add(cid);
            kids.push(child);
          }
        }
      }
      kids.sort(byAge);
      return kids;
    };

    const claimMarryingInSpouses = (person: Person): Person[] => {
      const r = localRow.get(person.id) ?? 0;
      const res: Person[] = [];
      for (const sid of person.spouseIds) {
        if (!compIds.has(sid) || owned.has(sid)) continue;
        const sp = compById.get(sid);
        if (!sp) continue;
        if (hasVisParents(sp)) continue;
        if ((localRow.get(sid) ?? 0) !== r) continue;
        res.push(sp);
      }
      return res;
    };

    // Recursively build a compact contour-packed subtree for a family unit starting at `head`
    const buildUnitSubtree = (head: Person): SubtreeLayout => {
      if (owned.has(head.id)) return emptySubtree();
      owned.add(head.id);

      const headRow = localRow.get(head.id) ?? 0;
      const spouses = claimMarryingInSpouses(head);
      for (const sp of spouses) owned.add(sp.id);

      // Lay out head's row partners symmetrically if multiple marrying-in spouses: [sp0, head, sp1...]
      const parentLine: Person[] = [head];
      if (spouses.length >= 2) {
        parentLine.unshift(spouses[0]);
        for (const ex of spouses.slice(1)) parentLine.push(ex);
      } else if (spouses.length === 1) {
        parentLine.push(spouses[0]);
      }

      const parentIds = parentLine.map((p) => p.id);
      const children = getOwnedChildrenOfGroup(parentIds);

      // Group children into atomic child blocks (shared-spouse siblings stay [S1, P, S2]!)
      const childSet = new Set(children.map((c) => c.id));
      const sharedSpouseMap = new Map<string, Person[]>();
      for (const child of children) {
        for (const sid of child.spouseIds) {
          if (!compIds.has(sid) || owned.has(sid) || childSet.has(sid)) continue;
          const sp = compById.get(sid);
          if (!sp || hasVisParents(sp)) continue;
          if ((localRow.get(sid) ?? 0) !== (localRow.get(child.id) ?? 0)) continue;
          const list = sharedSpouseMap.get(sid) || [];
          if (!list.some((x) => x.id === child.id)) list.push(child);
          sharedSpouseMap.set(sid, list);
        }
      }

      const childSubtrees: SubtreeLayout[] = [];
      const handledKids = new Set<string>();

      // If parentLine has 2+ spouses (remarriage), group children by which union they came from
      // so each marriage's kids sit right beneath that marriage dot!
      const unionKeyForChild = (child: Person): number => {
        if (parentLine.length <= 2) return 0;
        for (let idx = 0; idx < parentLine.length; idx++) {
          if (parentLine[idx].id === head.id) continue;
          if (child.parentIds.includes(parentLine[idx].id)) return idx;
        }
        return parentLine.length;
      };
      const sortedChildren = [...children].sort((a, b) => {
        const ua = unionKeyForChild(a);
        const ub = unionKeyForChild(b);
        if (ua !== ub) return ua - ub;
        return byAge(a, b);
      });

      for (const child of sortedChildren) {
        if (owned.has(child.id) || handledKids.has(child.id)) continue;

        // Check for shared marrying-in spouse between 2+ siblings (sororate / levirate): [S1, P, S2]
        let matchedSpId: string | null = null;
        for (const sid of child.spouseIds) {
          const sibs = sharedSpouseMap.get(sid);
          if (sibs && sibs.length >= 2 && !owned.has(sid)) {
            matchedSpId = sid;
            break;
          }
        }

        if (matchedSpId) {
          const sp = compById.get(matchedSpId)!;
          const sibs = (sharedSpouseMap.get(matchedSpId) || [])
            .filter((s) => !owned.has(s.id) && !handledKids.has(s.id))
            .sort(byAge);
          if (sibs.length >= 2) {
            owned.add(sp.id);
            for (const s of sibs) {
              owned.add(s.id);
              handledKids.add(s.id);
            }
            const extraLeft = claimMarryingInSpouses(sibs[0]);
            const extraRight = claimMarryingInSpouses(sibs[sibs.length - 1]);
            for (const ex of [...extraLeft, ...extraRight]) owned.add(ex.id);

            const line: Person[] = [...extraLeft, sibs[0], sp, ...sibs.slice(1), ...extraRight];
            const blockSt = emptySubtree();
            const kidsOfCluster = getOwnedChildrenOfGroup(line.map((x) => x.id));
            const subKids: SubtreeLayout[] = [];
            for (const gk of kidsOfCluster) {
              if (!owned.has(gk.id)) subKids.push(buildUnitSubtree(gk));
            }

            if (subKids.length > 0) {
              const packed = emptySubtree();
              mergeInto(packed, subKids[0], 0);
              for (let i = 1; i < subKids.length; i++) {
                const sh = packRightOf(packed, subKids[i], xStep);
                mergeInto(packed, subKids[i], sh);
              }
              const kxs = kidsOfCluster
                .map((gk) => packed.members.get(gk.id))
                .filter((v): v is number => v !== undefined);
              const kCenter =
                kxs.length > 0 ? (Math.min(...kxs) + Math.max(...kxs)) / 2 : 0;
              const startX = kCenter - ((line.length - 1) * xStep) / 2;
              line.forEach((m, idx) => addNode(blockSt, m.id, startX + idx * xStep));
              mergeInto(blockSt, packed, 0);
            } else {
              line.forEach((m, idx) => addNode(blockSt, m.id, idx * xStep));
            }
            childSubtrees.push(blockSt);
            continue;
          }
        }

        handledKids.add(child.id);
        childSubtrees.push(buildUnitSubtree(child));
      }

      const st = emptySubtree();
      if (childSubtrees.length === 0) {
        parentLine.forEach((m, idx) => addNode(st, m.id, idx * xStep));
        return st;
      }

      // Pack child subtrees tightly left-to-right using exact row contours
      const childrenPacked = emptySubtree();
      mergeInto(childrenPacked, childSubtrees[0], 0);
      for (let i = 1; i < childSubtrees.length; i++) {
        const shift = packRightOf(childrenPacked, childSubtrees[i], xStep);
        mergeInto(childrenPacked, childSubtrees[i], shift);
      }

      // Center parentLine directly above the midpoint of their OWN children (same row children!)
      const directChildXs = sortedChildren
        .map((c) => childrenPacked.members.get(c.id))
        .filter((v): v is number => v !== undefined);
      const childMid =
        directChildXs.length > 0
          ? (Math.min(...directChildXs) + Math.max(...directChildXs)) / 2
          : 0;
      const pStartX = childMid - ((parentLine.length - 1) * xStep) / 2;

      parentLine.forEach((m, idx) => addNode(st, m.id, pStartX + idx * xStep));
      mergeInto(st, childrenPacked, 0);

      // Avoid edge case where a parent shares a row with a child (never happens in DAG, safe guard)
      if (parentLine.some((m) => (localRow.get(m.id) ?? 0) !== headRow)) {
        // already handled safely by addNode contour tracking
      }
      return st;
    };

    // Start from the earliest-row unowned roots (prefer roots with largest descendant count)
    const rootCandidates = [...comp].filter((p) => !hasVisParents(p)).sort((a, b) => {
      const ra = localRow.get(a.id) ?? 0;
      const rb = localRow.get(b.id) ?? 0;
      if (ra !== rb) return ra - rb;
      return byAge(a, b);
    });

    const compSubtree = emptySubtree();
    let hasFirst = false;
    const placeRoot = (root: Person) => {
      if (owned.has(root.id)) return;
      const st = buildUnitSubtree(root);
      if (st.members.size === 0) return;
      if (!hasFirst) {
        mergeInto(compSubtree, st, 0);
        hasFirst = true;
      } else {
        const sh = packRightOf(compSubtree, st, xStep * 1.15);
        mergeInto(compSubtree, st, sh);
      }
    };

    for (const rc of rootCandidates) placeRoot(rc);
    // Fallback safety for any cycle-only disconnected nodes
    for (const p of comp) placeRoot(p);

    // Derive initial rowOrders straight from the contour-packed subtree X coordinates
    const byRow = new Map<number, Person[]>();
    for (const p of comp) {
      const r = localRow.get(p.id) ?? 0;
      const list = byRow.get(r) || [];
      list.push(p);
      byRow.set(r, list);
      if (r > maxRowIdx) maxRowIdx = r;
    }

    const activeRowKeys = Array.from(byRow.keys()).sort((a, b) => a - b);
    const rowOrders = new Map<number, Person[]>();
    for (const rk of activeRowKeys) {
      const list = [...byRow.get(rk)!].sort(
        (a, b) => (compSubtree.members.get(a.id) ?? 0) - (compSubtree.members.get(b.id) ?? 0)
      );
      rowOrders.set(rk, list);
    }

    // --- Step 2: Crossing-minimization + sibling-cohesion polish pass ---
    // Priority 1: Avoid crossings (adjacent-row edge crossings, multi-row skip edges & spouse jumps)
    // Priority 2: Keep siblings / family branches together (no cousins wedged between siblings)
    // Priority 3: Keep lines short (parents directly over children, spouses adjacent)
    // Priority 4: Oldest-leftmost preserved on every tie!
    const buildIdxMap = (rk: number): Map<string, number> => {
      const m = new Map<string, number>();
      const list = rowOrders.get(rk) || [];
      list.forEach((p, i) => m.set(p.id, i));
      return m;
    };

    const countCrossingsBetween = (upper: Person[], lower: Person[]): number => {
      if (upper.length <= 1 || lower.length <= 1) return 0;
      const uPos = new Map<string, number>();
      const lPos = new Map<string, number>();
      upper.forEach((p, i) => uPos.set(p.id, i));
      lower.forEach((p, i) => lPos.set(p.id, i));

      const edges: Array<{u: number; v: number; unionId?: string}> = [];
      for (const u of compUnions) {
        const ia = uPos.get(u.spouseA);
        const ib = uPos.get(u.spouseB);
        if (ia !== undefined && ib !== undefined) {
          const mid = (ia + ib) / 2;
          for (const cid of u.childIds) {
            const ic = lPos.get(cid);
            if (ic !== undefined) edges.push({u: mid, v: ic, unionId: u.id});
          }
        } else if (ia !== undefined) {
          for (const cid of u.childIds) {
            const ic = lPos.get(cid);
            if (ic !== undefined) edges.push({u: ia, v: ic, unionId: u.id});
          }
        } else if (ib !== undefined) {
          for (const cid of u.childIds) {
            const ic = lPos.get(cid);
            if (ic !== undefined) edges.push({u: ib, v: ic, unionId: u.id});
          }
        }
      }
      for (const child of lower) {
        const ic = lPos.get(child.id)!;
        const covered = new Set<string>();
        for (const u of compChildUnionMap.get(child.id) || []) {
          covered.add(u.spouseA);
          covered.add(u.spouseB);
        }
        for (const pid of child.parentIds) {
          if (covered.has(pid)) continue;
          const ip = uPos.get(pid);
          if (ip !== undefined) edges.push({u: ip, v: ic});
        }
      }
      // Cross-generation spouse edges
      for (const u of compUnions) {
        const ia = uPos.get(u.spouseA);
        const ib = lPos.get(u.spouseB);
        if (ia !== undefined && ib !== undefined) edges.push({u: ia, v: ib});
        const ia2 = lPos.get(u.spouseA);
        const ib2 = uPos.get(u.spouseB);
        if (ia2 !== undefined && ib2 !== undefined) edges.push({u: ib2, v: ia2});
      }

      let crossings = 0;
      for (let i = 0; i < edges.length; i++) {
        const e1 = edges[i];
        for (let j = i + 1; j < edges.length; j++) {
          const e2 = edges[j];
          if ((e1.u < e2.u && e1.v > e2.v) || (e1.u > e2.u && e1.v < e2.v)) {
            crossings++;
          } else if (
            e1.u === e2.u &&
            e1.unionId &&
            e2.unionId &&
            e1.unionId !== e2.unionId
          ) {
            // Distinct same-row unions sharing the exact same midpoint (nested marriages
            // like [A, B, B', A']) visually collide/cross and must NEVER score 0.
            crossings++;
          }
        }
      }
      return crossings;
    };

    // Precompute multi-row skip edges (spanning >= 2 rows) so scoreRowLocal catches
    // diagonal lines cutting through intermediate rows (e.g. uncle -> nephew crossing
    // a cousin/niece on the middle row) and aligns skip-edge endpoints vertically.
    type CompSkipEdge = {
      id: string;
      rFrom: number;
      rTo: number;
      fromIds: string[];
      toId: string;
      weight: number;
      unionId?: string;
    };
    const compSkipEdges: CompSkipEdge[] = [];
    const seenSkipKeys = new Set<string>();
    const addSkipEdge = (edge: CompSkipEdge) => {
      if (edge.rTo - edge.rFrom < 2) return;
      if (seenSkipKeys.has(edge.id)) return;
      seenSkipKeys.add(edge.id);
      compSkipEdges.push(edge);
    };
    for (const u of compUnions) {
      const rA = localRow.get(u.spouseA);
      const rB = localRow.get(u.spouseB);
      for (const cid of u.childIds) {
        if (!compIds.has(cid)) continue;
        const rC = localRow.get(cid);
        if (rC === undefined) continue;
        if (rA !== undefined && rB !== undefined && rA === rB && rC - rA >= 2) {
          addSkipEdge({
            id: `u:${u.id}:${cid}`,
            rFrom: rA,
            rTo: rC,
            fromIds: [u.spouseA, u.spouseB],
            toId: cid,
            weight: 1.5,
            unionId: u.id,
          });
        } else {
          if (rA !== undefined && rC - rA >= 2) {
            addSkipEdge({
              id: `p:${u.spouseA}:${cid}`,
              rFrom: rA,
              rTo: rC,
              fromIds: [u.spouseA],
              toId: cid,
              weight: 1.5,
              unionId: u.id,
            });
          }
          if (rB !== undefined && rC - rB >= 2) {
            addSkipEdge({
              id: `p:${u.spouseB}:${cid}`,
              rFrom: rB,
              rTo: rC,
              fromIds: [u.spouseB],
              toId: cid,
              weight: 1.5,
              unionId: u.id,
            });
          }
        }
      }
      if (rA !== undefined && rB !== undefined && Math.abs(rA - rB) >= 2) {
        const loR = Math.min(rA, rB);
        const hiR = Math.max(rA, rB);
        addSkipEdge({
          id: `s:${u.id}`,
          rFrom: loR,
          rTo: hiR,
          fromIds: [rA < rB ? u.spouseA : u.spouseB],
          toId: rA < rB ? u.spouseB : u.spouseA,
          weight: 1.8,
        });
      }
    }
    for (const child of comp) {
      const rC = localRow.get(child.id);
      if (rC === undefined) continue;
      const covered = new Set<string>();
      for (const u of compChildUnionMap.get(child.id) || []) {
        covered.add(u.spouseA);
        covered.add(u.spouseB);
      }
      for (const pid of child.parentIds) {
        if (!compIds.has(pid) || covered.has(pid)) continue;
        const rP = localRow.get(pid);
        if (rP !== undefined && rC - rP >= 2) {
          addSkipEdge({
            id: `p:${pid}:${child.id}`,
            rFrom: rP,
            rTo: rC,
            fromIds: [pid],
            toId: child.id,
            weight: 1.5,
          });
        }
      }
    }

    const collectAdjNormEdges = (
      upper: Person[],
      lower: Person[]
    ): Array<{u: number; v: number; unionId?: string}> => {
      if (upper.length === 0 || lower.length === 0) return [];
      const uPos = new Map<string, number>();
      const lPos = new Map<string, number>();
      const norm = (idx: number, len: number) => (len > 1 ? idx / (len - 1) : 0.5);
      upper.forEach((p, i) => uPos.set(p.id, norm(i, upper.length)));
      lower.forEach((p, i) => lPos.set(p.id, norm(i, lower.length)));

      const edges: Array<{u: number; v: number; unionId?: string}> = [];
      for (const u of compUnions) {
        const ia = uPos.get(u.spouseA);
        const ib = uPos.get(u.spouseB);
        if (ia !== undefined && ib !== undefined) {
          const mid = (ia + ib) / 2;
          for (const cid of u.childIds) {
            const ic = lPos.get(cid);
            if (ic !== undefined) edges.push({u: mid, v: ic, unionId: u.id});
          }
        } else if (ia !== undefined) {
          for (const cid of u.childIds) {
            const ic = lPos.get(cid);
            if (ic !== undefined) edges.push({u: ia, v: ic, unionId: u.id});
          }
        } else if (ib !== undefined) {
          for (const cid of u.childIds) {
            const ic = lPos.get(cid);
            if (ic !== undefined) edges.push({u: ib, v: ic, unionId: u.id});
          }
        }
      }
      for (const child of lower) {
        const ic = lPos.get(child.id)!;
        const covered = new Set<string>();
        for (const u of compChildUnionMap.get(child.id) || []) {
          covered.add(u.spouseA);
          covered.add(u.spouseB);
        }
        for (const pid of child.parentIds) {
          if (covered.has(pid)) continue;
          const ip = uPos.get(pid);
          if (ip !== undefined) edges.push({u: ip, v: ic});
        }
      }
      for (const u of compUnions) {
        const ia = uPos.get(u.spouseA);
        const ib = lPos.get(u.spouseB);
        if (ia !== undefined && ib !== undefined) edges.push({u: ia, v: ib});
        const ia2 = lPos.get(u.spouseA);
        const ib2 = uPos.get(u.spouseB);
        if (ia2 !== undefined && ib2 !== undefined) edges.push({u: ib2, v: ia2});
      }
      return edges;
    };

    const scoreRowLocal = (
      rowKey: number,
      list: Person[]
    ): {spouseSplit: number; crossings: number; siblingSplit: number; span: number} => {
      const idxMap = new Map<string, number>();
      list.forEach((p, i) => idxMap.set(p.id, i));

      let spouseSplit = 0;
      let crossings = 0;
      let span = 0;

      // Same-row spouse jumps:
      // - Never let an unrelated person or another couple be wedged between spouses
      //   (e.g. [H, J, M, W] has spouseSplit=2). Co-spouses in remarriages or
      //   sororate/levirate chains ([M1, P, M2] or [S1, P, S2]) stay spouseSplit=0.
      const seenPairs = new Set<string>();
      for (const p of list) {
        const i = idxMap.get(p.id)!;
        for (const sid of p.spouseIds) {
          const j = idxMap.get(sid);
          if (j === undefined) continue;
          const k = i < j ? `${i}|${j}` : `${j}|${i}`;
          if (seenPairs.has(k)) continue;
          seenPairs.add(k);
          const lo = Math.min(i, j);
          const hi = Math.max(i, j);
          const dist = hi - lo;
          if (dist > 1) {
            const pLo = list[lo];
            const pHi = list[hi];
            for (let pos = lo + 1; pos < hi; pos++) {
              const mid = list[pos];
              const isCoSpouse =
                mid.spouseIds.includes(pLo.id) || mid.spouseIds.includes(pHi.id);
              if (!isCoSpouse) spouseSplit += 1;
            }
            crossings += dist - 1;
          }
          span += (dist - 1) * 2.5;
        }
      }

      const upper = rowOrders.get(rowKey - 1);
      const lower = rowOrders.get(rowKey + 1);
      if (upper && upper.length > 0) {
        crossings += countCrossingsBetween(upper, list);
        const uIdx = buildIdxMap(rowKey - 1);
        for (const p of list) {
          const i = idxMap.get(p.id)!;
          const pNorm = list.length > 1 ? i / (list.length - 1) : 0.5;
          for (const pid of p.parentIds) {
            const j = uIdx.get(pid);
            if (j === undefined) continue;
            const uNorm = upper.length > 1 ? j / (upper.length - 1) : 0.5;
            span += Math.abs(pNorm - uNorm);
          }
          for (const sid of p.spouseIds) {
            const j = uIdx.get(sid);
            if (j === undefined) continue;
            const uNorm = upper.length > 1 ? j / (upper.length - 1) : 0.5;
            span += Math.abs(pNorm - uNorm) * 1.4;
          }
        }
      }
      if (lower && lower.length > 0) {
        crossings += countCrossingsBetween(list, lower);
        const lIdx = buildIdxMap(rowKey + 1);
        for (const p of list) {
          const i = idxMap.get(p.id)!;
          const pNorm = list.length > 1 ? i / (list.length - 1) : 0.5;
          for (const cid of p.childIds) {
            const j = lIdx.get(cid);
            if (j === undefined) continue;
            const lNorm = lower.length > 1 ? j / (lower.length - 1) : 0.5;
            span += Math.abs(pNorm - lNorm);
          }
          for (const sid of p.spouseIds) {
            const j = lIdx.get(sid);
            if (j === undefined) continue;
            const lNorm = lower.length > 1 ? j / (lower.length - 1) : 0.5;
            span += Math.abs(pNorm - lNorm) * 1.4;
          }
        }
      }

      // Multi-row skip-edge crossings, intermediate node pass-throughs, and alignment span
      if (compSkipEdges.length > 0) {
        const normPos = (idx: number, len: number) => (len > 1 ? idx / (len - 1) : 0.5);
        const getCandRow = (rk: number): Person[] =>
          rk === rowKey ? list : rowOrders.get(rk) || [];
        const rowNormMaps = new Map<number, Map<string, number>>();
        const getNormMap = (rk: number): Map<string, number> => {
          let m = rowNormMaps.get(rk);
          if (!m) {
            m = new Map<string, number>();
            const rList = getCandRow(rk);
            rList.forEach((p, i) => m!.set(p.id, normPos(i, rList.length)));
            rowNormMaps.set(rk, m);
          }
          return m;
        };
        const getSkipNormX = (s: CompSkipEdge): {xFrom: number; xTo: number} | null => {
          const fromMap = getNormMap(s.rFrom);
          const toMap = getNormMap(s.rTo);
          const toX = toMap.get(s.toId);
          if (toX === undefined) return null;
          let sum = 0;
          let cnt = 0;
          for (const fid of s.fromIds) {
            const fx = fromMap.get(fid);
            if (fx !== undefined) {
              sum += fx;
              cnt++;
            }
          }
          if (cnt === 0) return null;
          return {xFrom: sum / cnt, xTo: toX};
        };

        const touching = compSkipEdges.filter(
          (s) => s.rFrom <= rowKey && rowKey <= s.rTo
        );
        const resolvedAll = new Map<string, {xFrom: number; xTo: number}>();
        for (const s of compSkipEdges) {
          const r = getSkipNormX(s);
          if (r) resolvedAll.set(s.id, r);
        }

        const adjEdgeCache = new Map<number, Array<{u: number; v: number; unionId?: string}>>();
        const getAdjEdges = (r: number) => {
          let arr = adjEdgeCache.get(r);
          if (!arr) {
            arr = collectAdjNormEdges(getCandRow(r), getCandRow(r + 1));
            adjEdgeCache.set(r, arr);
          }
          return arr;
        };

        for (const s of touching) {
          const pts = resolvedAll.get(s.id);
          if (!pts) continue;
          const totalSpan = s.rTo - s.rFrom;
          const interp = (r: number) =>
            pts.xFrom + ((pts.xTo - pts.xFrom) * (r - s.rFrom)) / totalSpan;

          // Pull skip-edge endpoints directly above/below one another
          if (s.rFrom === rowKey || s.rTo === rowKey) {
            span += Math.abs(pts.xFrom - pts.xTo) * s.weight;
          }

          // Penalize cutting straight through an intermediate row's node dot
          for (let r = s.rFrom + 1; r < s.rTo; r++) {
            const rList = getCandRow(r);
            if (rList.length === 0) continue;
            const xMid = interp(r);
            const tol = Math.min(0.12, 0.45 / Math.max(1, rList.length - 1));
            for (let k = 0; k < rList.length; k++) {
              const midP = rList[k];
              if (midP.id === s.toId || s.fromIds.includes(midP.id)) continue;
              const nodeX = normPos(k, rList.length);
              if (Math.abs(xMid - nodeX) <= tol) {
                crossings += 1;
              }
            }
          }

          // Penalize crossing adjacent-row edges on every interval spanned by this skip edge
          for (let r = s.rFrom; r < s.rTo; r++) {
            const sLo = interp(r);
            const sHi = interp(r + 1);
            const adjEdges = getAdjEdges(r);
            for (const e of adjEdges) {
              if (
                (sLo < e.u - 1e-6 && sHi > e.v + 1e-6) ||
                (sLo > e.u + 1e-6 && sHi < e.v - 1e-6)
              ) {
                crossings += 1;
              }
            }
          }
        }

        // Penalize crossings between pairs of skip edges sharing any interval
        for (let i = 0; i < touching.length; i++) {
          const s1 = touching[i];
          const p1 = resolvedAll.get(s1.id);
          if (!p1) continue;
          const span1 = s1.rTo - s1.rFrom;
          for (const s2 of compSkipEdges) {
            if (s2.id <= s1.id) continue;
            const p2 = resolvedAll.get(s2.id);
            if (!p2) continue;
            const overlapStart = Math.max(s1.rFrom, s2.rFrom);
            const overlapEnd = Math.min(s1.rTo, s2.rTo);
            if (overlapStart >= overlapEnd) continue;
            const span2 = s2.rTo - s2.rFrom;
            const x1a = p1.xFrom + ((p1.xTo - p1.xFrom) * (overlapStart - s1.rFrom)) / span1;
            const x1b = p1.xFrom + ((p1.xTo - p1.xFrom) * (overlapEnd - s1.rFrom)) / span1;
            const x2a = p2.xFrom + ((p2.xTo - p2.xFrom) * (overlapStart - s2.rFrom)) / span2;
            const x2b = p2.xFrom + ((p2.xTo - p2.xFrom) * (overlapEnd - s2.rFrom)) / span2;
            if (
              (x1a < x2a - 1e-6 && x1b > x2b + 1e-6) ||
              (x1a > x2a + 1e-6 && x1b < x2b - 1e-6)
            ) {
              crossings += 1;
            }
          }
        }
      }

      // Strong sibling-contiguity score: counts non-siblings wedged between full siblings
      // (a marrying-in spouse of one of the siblings counts softly — cousins/outsiders count strongly!)
      let siblingSplit = 0;
      const parentGroups = new Map<string, Person[]>();
      for (const p of list) {
        const vp = p.parentIds.filter((pid) => compIds.has(pid)).sort();
        if (vp.length === 0) continue;
        const gk = vp.join('|');
        const arr = parentGroups.get(gk) || [];
        arr.push(p);
        parentGroups.set(gk, arr);
      }
      for (const sibs of parentGroups.values()) {
        if (sibs.length <= 1) continue;
        const sibIds = new Set(sibs.map((s) => s.id));
        const idxs = sibs.map((s) => idxMap.get(s.id)!).sort((a, b) => a - b);
        for (let pos = idxs[0] + 1; pos < idxs[idxs.length - 1]; pos++) {
          const mid = list[pos];
          if (sibIds.has(mid.id)) continue;
          const isSpouseOfSib = mid.spouseIds.some((sid) => sibIds.has(sid));
          if (!isSpouseOfSib) siblingSplit += 1;
        }
      }

      return {spouseSplit, crossings, siblingSplit, span};
    };

    const isStrictlyBetter = (
      next: {spouseSplit: number; crossings: number; siblingSplit: number; span: number},
      cur: {spouseSplit: number; crossings: number; siblingSplit: number; span: number}
    ): boolean => {
      if (next.spouseSplit !== cur.spouseSplit) return next.spouseSplit < cur.spouseSplit;
      if (next.crossings !== cur.crossings) return next.crossings < cur.crossings;
      if (next.siblingSplit !== cur.siblingSplit) return next.siblingSplit < cur.siblingSplit;
      return next.span < cur.span - 1e-4;
    };

    const optimizeRowBySwaps = (rowKey: number) => {
      const list = rowOrders.get(rowKey);
      if (!list || list.length <= 1) return;
      let cur = scoreRowLocal(rowKey, list);
      if (
        cur.spouseSplit === 0 &&
        cur.crossings === 0 &&
        cur.siblingSplit === 0 &&
        cur.span < 1e-4
      ) {
        return;
      }

      for (let pass = 0; pass < 5; pass++) {
        let improved = false;
        // Adjacent swaps (also handles flipping any couple [A, B] <-> [B, A])
        for (let i = 0; i < list.length - 1; i++) {
          const a = list[i];
          const b = list[i + 1];
          list[i] = b;
          list[i + 1] = a;
          const next = scoreRowLocal(rowKey, list);
          if (isStrictlyBetter(next, cur)) {
            cur = next;
            improved = true;
          } else {
            list[i] = a;
            list[i + 1] = b;
          }
        }
        // Adjacent couple-block swaps: [A1, A2, B1, B2] <-> [B1, B2, A1, A2]
        // Lets entire couples reorder without ever splitting a marriage apart.
        if (list.length >= 4) {
          for (let i = 0; i <= list.length - 4; i++) {
            const a1 = list[i];
            const a2 = list[i + 1];
            const b1 = list[i + 2];
            const b2 = list[i + 3];
            if (a1.spouseIds.includes(a2.id) && b1.spouseIds.includes(b2.id)) {
              list[i] = b1;
              list[i + 1] = b2;
              list[i + 2] = a1;
              list[i + 3] = a2;
              const next = scoreRowLocal(rowKey, list);
              if (isStrictlyBetter(next, cur)) {
                cur = next;
                improved = true;
              } else {
                list[i] = a1;
                list[i + 1] = a2;
                list[i + 2] = b1;
                list[i + 3] = b2;
              }
            }
          }
        }
        // Try reversing a shared-spouse 3-tuple [S1, P, S2] <-> [S2, P, S1]
        if (cur.crossings > 0 && list.length >= 3) {
          for (let i = 0; i <= list.length - 3; i++) {
            const a = list[i];
            const b = list[i + 1];
            const c = list[i + 2];
            if (b.spouseIds.includes(a.id) && b.spouseIds.includes(c.id)) {
              list[i] = c;
              list[i + 2] = a;
              const next = scoreRowLocal(rowKey, list);
              if (isStrictlyBetter(next, cur)) {
                cur = next;
                improved = true;
              } else {
                list[i] = a;
                list[i + 2] = c;
              }
            }
          }
        }
        // Fast targeted spouse-snap move: even on very wide rows (>48), immediately try
        // placing any separated spouse directly left or right of their partner.
        if (cur.spouseSplit > 0 && list.length >= 3) {
          for (let i = 0; i < list.length; i++) {
            const p = list[i];
            for (const sid of p.spouseIds) {
              const j = list.findIndex((x) => x.id === sid);
              if (j === -1 || Math.abs(i - j) <= 1) continue;
              const lo = Math.min(i, j);
              const hi = Math.max(i, j);
              let hasOutsider = false;
              for (let pos = lo + 1; pos < hi; pos++) {
                const mid = list[pos];
                if (!mid.spouseIds.includes(p.id) && !mid.spouseIds.includes(sid)) {
                  hasOutsider = true;
                  break;
                }
              }
              if (!hasOutsider) continue;

              const tryMove = (fromIdx: number, anchorId: string) => {
                const node = list[fromIdx];
                const temp = [...list];
                temp.splice(fromIdx, 1);
                const anchorPos = temp.findIndex((x) => x.id === anchorId);
                if (anchorPos === -1) return false;
                let bestScore = cur;
                let bestList: Person[] | null = null;
                for (const insertAt of [anchorPos, anchorPos + 1]) {
                  temp.splice(insertAt, 0, node);
                  const candScore = scoreRowLocal(rowKey, temp);
                  if (isStrictlyBetter(candScore, bestScore)) {
                    bestScore = candScore;
                    bestList = [...temp];
                  }
                  temp.splice(insertAt, 1);
                }
                if (bestList) {
                  list.splice(0, list.length, ...bestList);
                  cur = bestScore;
                  improved = true;
                  return true;
                }
                return false;
              };

              if (tryMove(j, p.id) || tryMove(i, sid)) {
                i = -1;
                break;
              }
            }
          }
        }
        // Try relocating a single node if it eliminates a split or crossing
        if (
          (cur.spouseSplit > 0 || cur.crossings > 0 || cur.siblingSplit > 0) &&
          list.length >= 3 &&
          list.length <= 48
        ) {
          for (let from = 0; from < list.length; from++) {
            const node = list[from];
            let bestPos = from;
            let bestScore = cur;
            const temp = [...list];
            temp.splice(from, 1);
            for (let to = 0; to <= temp.length; to++) {
              if (to === from) continue;
              temp.splice(to, 0, node);
              const candidateScore = scoreRowLocal(rowKey, temp);
              if (isStrictlyBetter(candidateScore, bestScore)) {
                bestScore = candidateScore;
                bestPos = to;
              }
              temp.splice(to, 1);
            }
            if (bestPos !== from) {
              list.splice(from, 1);
              list.splice(bestPos, 0, node);
              cur = bestScore;
              improved = true;
            }
          }
        }
        if (!improved) break;
      }
    };

    for (let sweep = 0; sweep < 3; sweep++) {
      for (const rk of activeRowKeys) optimizeRowBySwaps(rk);
      for (let i = activeRowKeys.length - 1; i >= 0; i--) optimizeRowBySwaps(activeRowKeys[i]);
    }

    // --- Step 3: Exact isotonic coordinate relaxation seeded from contour-packed subtrees ---
    // Keeps children directly beneath their parents, parents dead center over their children,
    // couples snug together, and siblings closely packed with zero artificial empty gaps!
    const xPos = new Map<string, number>();
    for (const rk of activeRowKeys) {
      const list = rowOrders.get(rk)!;
      // Start from exact contour X if order matches subtree, while guaranteeing >= xStep spacing
      const initTargets = list.map((p, i) => compSubtree.members.get(p.id) ?? i * xStep);
      const initWeights = list.map(() => 1);
      const solved = projectRowWithSpacing(initTargets, initWeights, xStep);
      list.forEach((p, idx) => xPos.set(p.id, solved[idx]));
    }

    // Map each person to their sibling-group key for gentle cohesion pull
    const sibGroupMembers = new Map<string, string[]>();
    const personSibKey = new Map<string, string>();
    for (const p of comp) {
      const vp = p.parentIds.filter((pid) => compIds.has(pid)).sort();
      if (vp.length === 0) continue;
      const gk = vp.join('|');
      personSibKey.set(p.id, gk);
      const arr = sibGroupMembers.get(gk) || [];
      arr.push(p.id);
      sibGroupMembers.set(gk, arr);
    }

    const relaxRow = (rk: number, direction: 'down' | 'up' | 'both') => {
      const list = rowOrders.get(rk);
      if (!list || list.length === 0) return;
      const rowIdxMap = new Map<string, number>();
      list.forEach((p, i) => rowIdxMap.set(p.id, i));

      const targets = new Array<number>(list.length);
      const weights = new Array<number>(list.length);

      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const curX = xPos.get(p.id) ?? i * xStep;
        let sumWT = 0;
        let sumW = 0;

        const addTarget = (t: number, w: number) => {
          sumWT += t * w;
          sumW += w;
        };

        // Light stability anchor
        addTarget(curX, 0.25);

        // Pull toward parents' union center (so children sit directly beneath their parents)
        if (direction === 'down' || direction === 'both') {
          const cUnions = compChildUnionMap.get(p.id) || [];
          const coveredParents = new Set<string>();
          for (const u of cUnions) {
            const xa = xPos.get(u.spouseA);
            const xb = xPos.get(u.spouseB);
            if (xa !== undefined && xb !== undefined) {
              addTarget((xa + xb) / 2, 3.0);
              coveredParents.add(u.spouseA);
              coveredParents.add(u.spouseB);
            }
          }
          for (const pid of p.parentIds) {
            if (!compIds.has(pid) || coveredParents.has(pid)) continue;
            const xp = xPos.get(pid);
            if (xp !== undefined) addTarget(xp, 3.0);
          }
        }

        // Pull toward children (offset by ±xStep/2 for couples so the marriage dot centers dead above kids)
        if (direction === 'up' || direction === 'both') {
          const pUnions = compParentUnionsMap.get(p.id) || [];
          const coveredKids = new Set<string>();
          for (const u of pUnions) {
            const kids = u.childIds.filter((cid) => compIds.has(cid));
            if (kids.length === 0) continue;
            const otherId = u.spouseA === p.id ? u.spouseB : u.spouseA;
            const otherIdx = rowIdxMap.get(otherId);
            const avgKidX =
              kids.reduce((acc, cid) => acc + (xPos.get(cid) ?? 0), 0) / kids.length;
            if (otherIdx !== undefined) {
              const offset = i < otherIdx ? -xStep / 2 : xStep / 2;
              addTarget(avgKidX + offset, 2.8);
            } else {
              addTarget(avgKidX, 2.8);
            }
            for (const cid of kids) coveredKids.add(cid);
          }
          const singleKids = p.childIds.filter(
            (cid) => compIds.has(cid) && !coveredKids.has(cid)
          );
          if (singleKids.length > 0) {
            const avgSingleKidX =
              singleKids.reduce((acc, cid) => acc + (xPos.get(cid) ?? 0), 0) /
              singleKids.length;
            addTarget(avgSingleKidX, 2.8);
          }
        }

        // Pull strongly toward same-row spouse(s) so married couples always sit snugly beside each other
        for (const sid of p.spouseIds) {
          if (!compIds.has(sid)) continue;
          const sx = xPos.get(sid);
          if (sx === undefined) continue;
          const sj = rowIdxMap.get(sid);
          if (sj !== undefined && (localRow.get(sid) ?? 0) === rk) {
            const slotOffset = i < sj ? -xStep : xStep;
            addTarget(sx + slotOffset, 5.5);
          } else {
            addTarget(sx, 2.0);
          }
        }

        // Gentle sibling cohesion pull so brothers & sisters never drift apart over empty white space
        const gk = personSibKey.get(p.id);
        if (gk) {
          const sibIds = sibGroupMembers.get(gk) || [];
          if (sibIds.length > 1) {
            const sibXs = sibIds
              .filter((sid) => sid !== p.id && rowIdxMap.has(sid))
              .map((sid) => xPos.get(sid)!);
            if (sibXs.length > 0) {
              const sibCenter = sibXs.reduce((a, b) => a + b, 0) / sibXs.length;
              addTarget(sibCenter, 0.45);
            }
          }
        }

        targets[i] = sumW > 0 ? sumWT / sumW : curX;
        weights[i] = sumW;
      }

      const solved = projectRowWithSpacing(targets, weights, xStep);
      list.forEach((p, i) => xPos.set(p.id, solved[i]));
    };

    for (let iter = 0; iter < 10; iter++) {
      for (let i = activeRowKeys.length - 1; i >= 0; i--) relaxRow(activeRowKeys[i], 'up');
      for (const rk of activeRowKeys) relaxRow(rk, 'down');
    }
    for (let iter = 0; iter < 6; iter++) {
      for (const rk of activeRowKeys) relaxRow(rk, 'both');
      for (let i = activeRowKeys.length - 1; i >= 0; i--) relaxRow(activeRowKeys[i], 'both');
    }

    let compMinX = Infinity;
    let compMaxX = -Infinity;
    for (const p of comp) {
      const px = xPos.get(p.id) ?? 0;
      if (px < compMinX) compMinX = px;
      if (px > compMaxX) compMaxX = px;
    }
    const shiftX = cursorX - (Number.isFinite(compMinX) ? compMinX : 0);

    for (const rk of activeRowKeys) {
      const list = rowOrders.get(rk)!;
      const y = marginY + rk * yStep;
      const yrs = rowYears.get(rk) || [];
      for (const person of list) {
        const px = (xPos.get(person.id) ?? 0) + shiftX;
        personPos.set(person.id, {x: px, y});
        const iy = inferredYear.get(person.id);
        if (iy !== undefined) yrs.push(iy);
      }
      rowYears.set(rk, yrs);
    }

    const finalCompWidth =
      Number.isFinite(compMaxX) && Number.isFinite(compMinX)
        ? Math.max(0, compMaxX - compMinX)
        : 0;
    cursorX += finalCompWidth + (compact ? 116 : 156);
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

  // Build subtle horizontal era guide bands for each row
  const rowBands: EraRowBand[] = [];
  for (let r = 0; r <= maxRowIdx; r++) {
    const ys = (rowYears.get(r) || []).sort((a, b) => a - b);
    const hasPeople = ys.length > 0;
    let label = '';
    if (hasPeople) {
      const y0 = Math.round(ys[0] / 5) * 5;
      const y1 = Math.round(ys[ys.length - 1] / 5) * 5;
      label = y0 === y1 ? `c. ${y0}` : `c. ${y0}–${y1}`;
    } else if (globalMinYear !== null) {
      label = `c. ${Math.round((globalMinYear + (r + minGlobalRow) * YEARS_PER_GEN) / 5) * 5}`;
    }
    rowBands.push({
      y: marginY + r * yStep,
      label,
      hasPeople,
    });
  }

  const maxY = marginY + maxRowIdx * yStep;

  return {
    personPos,
    unionPos,
    width: Math.max(820, cursorX + marginX - 52),
    height: Math.max(540, maxY + marginY + 92),
    rowBands,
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

  // 1. Infer plausible birth years for undated relatives (birthYear === 0)
  const inferredYear = new Map<string, number>();
  for (const p of people) {
    if (p.birthYear && p.birthYear > 1100 && p.birthYear < 2035) {
      inferredYear.set(p.id, p.birthYear);
    }
  }
  for (let pass = 0; pass < 4; pass++) {
    for (const p of people) {
      if (inferredYear.has(p.id)) continue;
      const hints: number[] = [];
      for (const pid of p.parentIds) {
        const py = inferredYear.get(pid);
        if (py !== undefined) hints.push(py + 28);
      }
      for (const cid of p.childIds) {
        const cy = inferredYear.get(cid);
        if (cy !== undefined) hints.push(cy - 28);
      }
      for (const sid of p.spouseIds) {
        const sy = inferredYear.get(sid);
        if (sy !== undefined) hints.push(sy);
      }
      if (hints.length > 0) {
        const avg = Math.round(hints.reduce((a, b) => a + b, 0) / hints.length);
        inferredYear.set(p.id, avg);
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

