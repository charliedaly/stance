export type EventType =
  | 'birth'
  | 'baptism'
  | 'education'
  | 'residence'
  | 'marriage'
  | 'occupation'
  | 'census'
  | 'travel'
  | 'military'
  | 'death'
  | 'burial'
  | 'other';

export interface Place {
  id: string;
  name: string;
  address?: string;
  region?: string;
  country?: string;
  lat: number | null;
  lon: number | null;
}

export interface MediaAttachment {
  id: string; // Gramps media handle or local id
  grampsId?: string;
  title: string;
  mime: string;
  date?: string; // e.g. '1874-06-18' or '1895'
  private?: boolean;
  noteHandles?: string[];
  /** Optional Gramps crop rectangle in percentages [x1, y1, x2, y2] (0..100) */
  rect?: [number, number, number, number];
  /** Optional direct URL / data URL for non-Gramps sample previews */
  url?: string;
}

export interface GrampsNote {
  id: string; // Gramps note handle or local id
  grampsId?: string;
  type: string; // e.g. 'Event Note', 'Person Note', 'General', 'Research'
  text: string;
  private: boolean;
}

export interface GrampsSession {
  baseUrl: string;
  token: string;
  refreshToken?: string;
  lastRefreshedAt?: number;
}

export interface PendingGrampsChange {
  id: string;
  kind:
    | 'event-save'
    | 'event-delete'
    | 'person-save'
    | 'note-save'
    | 'media-save'
    | 'place-save'
    | 'story-save'
    | 'story-delete'
    | 'history-save'
    | 'workspace-save';
  label: string;
  timestamp: string;
  error?: string;
  payload: unknown;
}

export interface LifeEvent {
  id: string;
  grampsId?: string;
  type: EventType;
  title: string;
  /** Exact or start year (fractional supported e.g. 1862.5 for July) */
  startDate: string; // YYYY or YYYY-MM or YYYY-MM-DD
  endDate?: string; // optional range end
  placeId?: string;
  description: string;
  notes?: string;
  noteHandles?: string[];
  mediaRefs?: MediaAttachment[];
  source?: string;
  personIds: string[];
}

export interface Person {
  id: string;
  grampsId?: string;
  givenName: string;
  surname: string;
  fullName: string;
  birthYear: number;
  deathYear?: number;
  gender: 'F' | 'M' | 'X';
  color: string;
  /** Optional user-selected color overriding branch or palette color */
  colorOverride?: string;
  occupation?: string;
  bio?: string;
  noteHandles?: string[];
  mediaRefs?: MediaAttachment[];
  /** Family branch or surname group used for branch-consistent coloring */
  branch?: string;
  /** Optional religion extracted from Gramps Person Attributes or Religion events */
  religion?: string;
  spouseIds: string[];
  childIds: string[];
  parentIds: string[];
}

export type HistoryPackKey = 'general' | 'ireland' | 'cork' | 'custom';

export interface HistoryPackPrefs {
  cork: boolean;
  ireland: boolean;
  general: boolean;
  custom: boolean;
}

export interface HistoricalMilestone {
  id: string;
  year: number;
  label: string;
  shortLabel: string;
  category: 'civic' | 'conflict' | 'science' | 'transport' | 'culture';
  description: string;
  pack?: HistoryPackKey;
  isCustom?: boolean;
}

export interface HistoricMapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface HistoricMapLayer {
  id: string;
  year: number;
  title: string;
  city: string;
  attribution: string;
  imageUrl: string;
  tileUrlTemplate?: string;
  /** True for TMS (inverted-Y, e.g. gdal2tiles) tile schemes; false/omitted for standard XYZ */
  tms?: boolean;
  bounds: HistoricMapBounds;
  minZoom: number;
  maxZoom: number;
  isCustom?: boolean;
  corners?: {
    nw: [number, number]; // normalized 0..1 on source image
    ne: [number, number];
    se: [number, number];
    sw: [number, number];
  };
  /** Optional original unwarped image URL (or compact data URL) so control points can be re-edited later */
  sourceImageUrl?: string;
  /** Optional saved ground control points for re-editing a georeferenced image */
  gcpPoints?: Array<{
    id: string;
    label: string;
    imgX: number | null;
    imgY: number | null;
    lat: number | null;
    lon: number | null;
  }>;
  /** Optional saved transform mode used with gcpPoints */
  gcpTransformMode?: 'affine' | 'tps';
}

export interface GrampsConnectionConfig {
  baseUrl: string;
  username: string;
  token: string;
  connected: boolean;
  lastSyncedAt?: string;
  treeName?: string;
}

export interface GenealogyDataset {
  sourceLabel: string;
  people: Person[];
  places: Place[];
  events: LifeEvent[];
  grampsMedia?: MediaAttachment[];
  notesCatalog?: GrampsNote[];
  syncWarnings?: string[];
}

export interface StoryStop {
  id: string;
  title: string;
  narrative: string;
  eventId?: string;
  placeId?: string;
  /** Optional secondary landmarks mentioned in narrative shown as reference map pins */
  secondaryPlaceIds?: string[];
  /** Optional photos or cropped certificate scans attached to this stop */
  media?: MediaAttachment[];
  personIds: string[];
  yearLabel?: string;
  mapZoom?: number;
  /** Whether this stop displays the Map & Timeline or the Family Tree */
  viewMode?: 'map' | 'tree';
  /** Optional explicit historic map overlay ID, or 'none' to show only the modern map */
  historicMapId?: string;
}

export interface Story {
  id: string;
  grampsNoteHandle?: string;
  title: string;
  subtitle: string;
  createdAt: string;
  /** Optional custom list of people shown in this story's Family Tree view */
  treePersonIds?: string[];
  stops: StoryStop[];
}

export type UserRole = 'viewer' | 'editor';
export type ViewTab = 'atlas' | 'spiral' | 'stories' | 'tree' | 'mapprep' | 'archive';
export type TimelineMode = 'linear' | 'spiral';
export type AtlasLayout = 'stacked' | 'side';
export type TreeLayoutMode = 'generations' | 'radial' | 'force';
export type TreeColorMode = 'surname' | 'religion' | 'branch' | 'generation';
export type TreeScopeMode = 'all' | 'selected' | 'path';

export interface TreeViewPrefs {
  layoutMode: TreeLayoutMode;
  colorMode: TreeColorMode;
  scopeMode: TreeScopeMode;
  includeDescendants: boolean;
  lensEnabled: boolean;
}

export interface WorkspacePrefs {
  activeTab?: ViewTab;
  historyPacks?: HistoryPackPrefs;
  showHistoricalTimeline?: boolean;
  atlasOverlayMode?: string;
  tree?: TreeViewPrefs;
}

export type DossierEntityKind = 'person' | 'place' | 'event' | 'media' | 'story' | 'map' | 'note';

export interface DossierTarget {
  kind: DossierEntityKind;
  id: string;
}

export interface EntityDossier {
  /** Stable key in the form `${entityKind}:${entityId}` */
  key: string;
  entityKind: DossierEntityKind;
  entityId: string;
  summary?: string;
  /** Plain narrative text supporting inline `[[person|place|event|media|story|map:ID|Label]]` mentions */
  body: string;
  /** Optional photos or cropped certificate scans attached to this dossier */
  media?: MediaAttachment[];
  updatedAt: string;
  grampsNoteHandle?: string;
  /** True when drafted automatically and awaiting human review */
  needsReview?: boolean;
  /** Marks origin when drafted automatically */
  reviewSource?: 'ai-draft';
}

