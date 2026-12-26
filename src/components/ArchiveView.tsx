import {useMemo, useRef, useState} from 'react';
import {BookOpen, Crop, Download, ImagePlus, Lock, MapPin, Plus, Search, Trash2} from 'lucide-react';
import type {
  DossierTarget,
  GenealogyDataset,
  GrampsSession,
  HistoricMapLayer,
  HistoricalMilestone,
  HistoryPackKey,
  HistoryPackPrefs,
  MediaAttachment,
  Story,
  UserRole,
} from '../types/genealogy';
import {EVENT_TYPE_META, formatEventDate, formatLifeYears} from '../utils/eventIcons';
import {isUserArchiveNote} from '../utils/dossierMentions';
import {downloadJsonFile} from '../services/grampsClient';
import {GrampsMediaImage} from './GrampsMediaImage';
import {WikipediaHistoryImporter} from './WikipediaHistoryImporter';

export type {HistoryPackPrefs};

interface ArchiveViewProps {
  dataset: GenealogyDataset;
  historicMaps: HistoricMapLayer[];
  activePersonIds: string[];
  stories?: Story[];
  role: UserRole;
  grampsSession: GrampsSession | null;
  historyPacks: HistoryPackPrefs;
  onChangeHistoryPacks: (next: HistoryPackPrefs) => void;
  builtInMilestones: {
    general: HistoricalMilestone[];
    ireland: HistoricalMilestone[];
    cork: HistoricalMilestone[];
  };
  customMilestones: HistoricalMilestone[];
  onChangeCustomMilestones: (next: HistoricalMilestone[]) => void;
  onAddPersonAndOpenAtlas: (personId: string) => void;
  onFocusEventInAtlas: (eventId: string) => void;
  onInspectEvent: (eventId: string) => void;
  onEditPlace: (placeId: string) => void;
  onInspectMedia: (mediaId: string) => void;
  onAddLocalMedia: (file: File) => void;
  onOpenConnect: () => void;
  onAddNewEvent: () => void;
  dossierKeys?: Set<string>;
  onOpenDossier?: (target: DossierTarget) => void;
}

type LedgerSection = 'people' | 'events' | 'places' | 'notes' | 'media' | 'maps' | 'history';
type MediaFilter = 'all' | 'photos' | 'documents' | 'unlinked';

function isDocumentLike(m: MediaAttachment): boolean {
  const t = m.title.toLowerCase();
  return /cert|census|register|record|document|scan|baptism|marriage|birth|death|will|letter|newspaper|parish|entry|index/.test(
    t
  );
}

export function ArchiveView({
  dataset,
  historicMaps,
  activePersonIds,
  stories = [],
  role,
  grampsSession,
  historyPacks,
  onChangeHistoryPacks,
  builtInMilestones,
  customMilestones,
  onChangeCustomMilestones,
  onAddPersonAndOpenAtlas,
  onFocusEventInAtlas,
  onInspectEvent,
  onEditPlace,
  onInspectMedia,
  onAddLocalMedia,
  onOpenConnect,
  onAddNewEvent,
  dossierKeys,
  onOpenDossier,
}: ArchiveViewProps) {
  const [section, setSection] = useState<LedgerSection>('people');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [query, setQuery] = useState('');
  const [newHistYear, setNewHistYear] = useState('1920');
  const [newHistShort, setNewHistShort] = useState('');
  const [newHistLabel, setNewHistLabel] = useState('');
  const [showWikiImporter, setShowWikiImporter] = useState(false);
  const [newHistCategory, setNewHistCategory] =
    useState<HistoricalMilestone['category']>('civic');
  const [newHistPack, setNewHistPack] = useState<HistoryPackKey>('cork');
  const [newHistDesc, setNewHistDesc] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const placeMap = useMemo(
    () => new Map(dataset.places.map((p) => [p.id, p])),
    [dataset.places]
  );
  const personMap = useMemo(
    () => new Map(dataset.people.map((p) => [p.id, p])),
    [dataset.people]
  );
  const q = query.trim().toLowerCase();

  const filteredPeople = useMemo(() => {
    if (!q) return dataset.people;
    return dataset.people.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        (p.occupation || '').toLowerCase().includes(q) ||
        (p.grampsId || '').toLowerCase().includes(q)
    );
  }, [dataset.people, q]);

  const filteredEvents = useMemo(() => {
    const sorted = [...dataset.events].sort((a, b) =>
      a.startDate.localeCompare(b.startDate)
    );
    if (!q) return sorted;
    return sorted.filter((e) => {
      const place = e.placeId ? placeMap.get(e.placeId)?.name || '' : '';
      return (
        e.title.toLowerCase().includes(q) ||
        e.type.toLowerCase().includes(q) ||
        e.startDate.toLowerCase().includes(q) ||
        place.toLowerCase().includes(q)
      );
    });
  }, [dataset.events, placeMap, q]);

  const filteredPlaces = useMemo(() => {
    if (!q) return dataset.places;
    return dataset.places.filter(
      (pl) =>
        pl.name.toLowerCase().includes(q) ||
        (pl.region || '').toLowerCase().includes(q) ||
        (pl.address || '').toLowerCase().includes(q)
    );
  }, [dataset.places, q]);

  const filteredMaps = useMemo(() => {
    const sorted = [...historicMaps].sort((a, b) => a.year - b.year);
    if (!q) return sorted;
    return sorted.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.city.toLowerCase().includes(q) ||
        String(m.year).includes(q)
    );
  }, [historicMaps, q]);

  const mediaCatalog = dataset.grampsMedia || [];
  const archiveNotes = useMemo(
    () => (dataset.notesCatalog || []).filter((n) => isUserArchiveNote(n)),
    [dataset.notesCatalog]
  );

  const filteredNotes = useMemo(() => {
    const sorted = [...archiveNotes].sort((a, b) =>
      (a.grampsId || a.type || a.id).localeCompare(b.grampsId || b.type || b.id)
    );
    if (!q) return sorted;
    return sorted.filter(
      (n) =>
        (n.grampsId || '').toLowerCase().includes(q) ||
        (n.type || '').toLowerCase().includes(q) ||
        (n.text || '').toLowerCase().includes(q)
    );
  }, [archiveNotes, q]);

  const mediaLinkStats = useMemo(() => {
    const stats = new Map<string, {events: number; people: number; stories: number}>();
    const ensure = (id: string) => {
      let s = stats.get(id);
      if (!s) {
        s = {events: 0, people: 0, stories: 0};
        stats.set(id, s);
      }
      return s;
    };
    for (const ev of dataset.events) {
      for (const mr of ev.mediaRefs || []) {
        ensure(mr.id).events++;
      }
    }
    for (const p of dataset.people) {
      for (const mr of p.mediaRefs || []) {
        ensure(mr.id).people++;
      }
    }
    for (const st of stories) {
      for (const stop of st.stops) {
        for (const mr of stop.media || []) {
          ensure(mr.id).stories++;
        }
      }
    }
    return stats;
  }, [dataset.events, dataset.people, stories]);

  const filteredMedia = useMemo(() => {
    return mediaCatalog.filter((m) => {
      if (q) {
        const matches =
          m.title.toLowerCase().includes(q) ||
          (m.date || '').toLowerCase().includes(q) ||
          (m.grampsId || '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      const st = mediaLinkStats.get(m.id);
      const totalLinks = (st?.events || 0) + (st?.people || 0) + (st?.stories || 0);
      if (mediaFilter === 'unlinked') return totalLinks === 0;
      if (mediaFilter === 'documents') return isDocumentLike(m);
      if (mediaFilter === 'photos') return !isDocumentLike(m);
      return true;
    });
  }, [mediaCatalog, mediaFilter, mediaLinkStats, q]);

  return (
    <div className="flex-1 overflow-y-auto bg-[#F7F6F2]">
      <div className="max-w-[1280px] mx-auto px-5 lg:px-6 py-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E4E1D9] pb-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#1B1E23]">
              Archive Ledger
            </h1>
            <p className="text-xs text-[#5C616B] mt-1">
              {dataset.sourceLabel} ·{' '}
              <span className="font-mono-nums">{dataset.people.length}</span> people ·{' '}
              <span className="font-mono-nums">{dataset.events.length}</span> events ·{' '}
              <span className="font-mono-nums">{dataset.places.length}</span> places ·{' '}
              <span className="font-mono-nums">{archiveNotes.length}</span> notes ·{' '}
              <span className="font-mono-nums">{mediaCatalog.length}</span> media ·{' '}
              <span className="font-mono-nums">{historicMaps.length}</span> historic maps
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) {
                  onAddLocalMedia(file);
                  setSection('media');
                }
              }}
            />
            {role === 'editor' && section === 'media' && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-3 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-xs font-medium text-[#1B1E23] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5 text-[#1E3A5F]" />
                <span>Add image</span>
              </button>
            )}
            {role === 'editor' && (
              <button
                type="button"
                onClick={onAddNewEvent}
                className="h-8 px-3 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-xs font-medium text-[#1B1E23] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#1E3A5F]" />
                <span>Add event</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                downloadJsonFile(
                  {...dataset, stories, customMilestones},
                  'chronoatlas-archive.json'
                )
              }
              className="h-8 px-3 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
          </div>
        </div>

        {/* Section tabs + live search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#EAE7DF] rounded-lg w-fit overflow-x-auto max-w-full">
            {(
              [
                {id: 'people', label: `People (${dataset.people.length})`},
                {id: 'events', label: `Events (${dataset.events.length})`},
                {id: 'places', label: `Places (${dataset.places.length})`},
                {id: 'notes', label: `Notes (${archiveNotes.length})`},
                {id: 'media', label: `Media (${mediaCatalog.length})`},
                {id: 'maps', label: `Maps (${historicMaps.length})`},
                {
                  id: 'history',
                  label: `History (${
                    (historyPacks.cork ? builtInMilestones.cork.length : 0) +
                    (historyPacks.ireland ? builtInMilestones.ireland.length : 0) +
                    (historyPacks.general ? builtInMilestones.general.length : 0) +
                    customMilestones.filter((m) => historyPacks[m.pack || 'custom']).length
                  })`,
                },
              ] as Array<{id: LedgerSection; label: string}>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                  section === tab.id
                    ? 'bg-white text-[#1B1E23] shadow-xs'
                    : 'text-[#5C616B] hover:text-[#1B1E23]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[#8A8F99] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Filter ${section}…`}
              className="w-full h-9 pl-8 pr-3 bg-white border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
            />
          </div>
        </div>

        {/* Media contact sheet */}
        {section === 'media' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-1 p-0.5 bg-[#EAE7DF] rounded-md text-[11px]">
                {(
                  [
                    {id: 'all', label: 'All'},
                    {id: 'photos', label: 'Photos'},
                    {id: 'documents', label: 'Certificates & Scans'},
                    {id: 'unlinked', label: 'Unlinked'},
                  ] as Array<{id: MediaFilter; label: string}>
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setMediaFilter(chip.id)}
                    className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                      mediaFilter === chip.id
                        ? 'bg-white text-[#1B1E23] shadow-xs'
                        : 'text-[#5C616B] hover:text-[#1B1E23]'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-[#8A8F99]">
                Click any item to view full scan, crop a detail, edit notes &amp; privacy, or link it to records.
              </span>
            </div>

            {mediaCatalog.length === 0 ? (
              <div className="bg-white border border-dashed border-[#D8D4C9] rounded-lg p-10 text-center space-y-3">
                <p className="font-display text-lg text-[#1B1E23]">
                  No media items loaded yet
                </p>
                <p className="text-xs text-[#5C616B] max-w-md mx-auto">
                  Connect to Gramps Web to browse and crop your family photos and certificates, or add a local image to try the contact sheet and crop Inspector.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  {role === 'editor' && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-8 px-3 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>Add image</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenConnect}
                    className="h-8 px-3 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-xs font-medium text-[#1B1E23] cursor-pointer"
                  >
                    Connect Gramps Web
                  </button>
                </div>
              </div>
            ) : filteredMedia.length === 0 ? (
              <div className="bg-white border border-[#E4E1D9] rounded-lg p-8 text-center text-xs text-[#5C616B]">
                No media items match the current filter.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {filteredMedia.map((m) => {
                  const st = mediaLinkStats.get(m.id) || {
                    events: 0,
                    people: 0,
                    stories: 0,
                  };
                  const parts: string[] = [];
                  if (st.events > 0)
                    parts.push(`${st.events} ${st.events === 1 ? 'event' : 'events'}`);
                  if (st.people > 0)
                    parts.push(`${st.people} ${st.people === 1 ? 'person' : 'people'}`);
                  if (st.stories > 0)
                    parts.push(`${st.stories} ${st.stories === 1 ? 'story' : 'stories'}`);

                  const hasDossier = dossierKeys?.has(`media:${m.id}`) ?? false;
                  return (
                    <div
                      key={m.id}
                      className={`group bg-white border rounded-lg overflow-hidden text-left transition-all shadow-xs hover:shadow-md flex flex-col ${
                        hasDossier
                          ? 'border-[#D4B982] hover:border-[#B08D57]'
                          : 'border-[#E4E1D9] hover:border-[#1E3A5F]/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onInspectMedia(m.id)}
                        className="text-left flex-1 flex flex-col cursor-pointer"
                      >
                        <div className="relative h-40 w-full bg-[#F2F0EA] overflow-hidden border-b border-[#EFECE5]">
                          <GrampsMediaImage
                            media={m}
                            session={grampsSession}
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                          />
                          {(m.private || m.rect) && (
                            <div className="absolute top-2 right-2 flex items-center gap-1">
                              {m.rect && (
                                <span
                                  className="p-1 rounded bg-[#1B1E23]/75 text-white"
                                  title="Has saved crop rectangle"
                                >
                                  <Crop className="w-3 h-3" />
                                </span>
                              )}
                              {m.private && (
                                <span
                                  className="p-1 rounded bg-[#8A601E]/90 text-white"
                                  title="Private media item"
                                >
                                  <Lock className="w-3 h-3" />
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                          <div>
                            <div className="text-xs font-medium text-[#1B1E23] line-clamp-2 leading-snug flex items-start gap-1.5">
                              {hasDossier && (
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-[#B08D57] mt-1.5 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="line-clamp-2">{m.title}</span>
                            </div>
                            <div className="text-[11px] text-[#8A8F99] font-mono-nums mt-0.5 flex items-center gap-1.5">
                              {m.date && <span>{m.date}</span>}
                              {m.date && m.grampsId && <span>·</span>}
                              {m.grampsId && <span>{m.grampsId}</span>}
                            </div>
                          </div>
                        </div>
                      </button>
                      <div className="px-3 pb-2.5 pt-1 flex items-center justify-between gap-2 text-[11px] text-[#5C616B]">
                        <span className="truncate">
                          {parts.length > 0 ? parts.join(' · ') : 'Unlinked'}
                        </span>
                        {onOpenDossier && (
                          <button
                            type="button"
                            onClick={() => onOpenDossier({kind: 'media', id: m.id})}
                            className={`h-6 px-2 rounded border text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 ${
                              hasDossier
                                ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                                : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#FAF9F5]'
                            }`}
                            title="Open media dossier"
                          >
                            <BookOpen className="w-3 h-3" />
                            <span>Dossier</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tables */}
        {section !== 'media' && (
        <div className="bg-white border border-[#E4E1D9] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            {section === 'people' && (
              <table className="w-full text-sm text-left">
                <thead className="bg-[#FAF9F5] border-b border-[#E4E1D9] text-xs text-[#5C616B] font-medium">
                  <tr>
                    <th className="py-2.5 px-4">Name</th>
                    <th className="py-2.5 px-4">ID</th>
                    <th className="py-2.5 px-4">Lifespan</th>
                    <th className="py-2.5 px-4">Occupation</th>
                    <th className="py-2.5 px-4 text-right">Events</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE5]">
                  {filteredPeople.map((p) => {
                    const count = dataset.events.filter((e) =>
                      e.personIds.includes(p.id)
                    ).length;
                    const active = activePersonIds.includes(p.id);
                    return (
                      <tr key={p.id} className="hover:bg-[#FAF9F5]">
                        <td className="py-2.5 px-4 font-medium text-[#1B1E23]">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{backgroundColor: p.color}}
                            />
                            <span>{p.fullName}</span>
                            {dossierKeys?.has(`person:${p.id}`) && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0"
                                title="Has archival dossier"
                              />
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono-nums text-xs text-[#8A8F99]">
                          {p.grampsId || p.id}
                        </td>
                        <td className="py-2.5 px-4 font-mono-nums text-xs text-[#5C616B]">
                          {formatLifeYears(p.birthYear, p.deathYear, {unknownDeath: '…', unknownBoth: '—'})}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-[#5C616B]">
                          {p.occupation || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-nums text-xs text-[#1B1E23]">
                          {count}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-3">
                          {onOpenDossier && (
                            <button
                              type="button"
                              onClick={() => onOpenDossier({kind: 'person', id: p.id})}
                              className={`text-xs font-medium hover:underline cursor-pointer ${
                                dossierKeys?.has(`person:${p.id}`)
                                  ? 'text-[#7A5416]'
                                  : 'text-[#5C616B] hover:text-[#7A5416]'
                              }`}
                            >
                              Dossier
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onAddPersonAndOpenAtlas(p.id)}
                            className="text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap cursor-pointer"
                          >
                            {active ? 'Open in Atlas' : 'Add to Atlas'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {section === 'events' && (
              <table className="w-full text-sm text-left">
                <thead className="bg-[#FAF9F5] border-b border-[#E4E1D9] text-xs text-[#5C616B] font-medium">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Event</th>
                    <th className="py-2.5 px-4">Place</th>
                    <th className="py-2.5 px-4">People</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE5]">
                  {filteredEvents.map((ev) => {
                    const meta = EVENT_TYPE_META[ev.type] || EVENT_TYPE_META.other;
                    const place = ev.placeId ? placeMap.get(ev.placeId) : undefined;
                    return (
                      <tr key={ev.id} className="hover:bg-[#FAF9F5]">
                        <td className="py-2.5 px-4 font-mono-nums text-xs text-[#5C616B] whitespace-nowrap">
                          {formatEventDate(ev.startDate, ev.endDate)}
                        </td>
                        <td
                          className="py-2.5 px-4 text-xs font-medium whitespace-nowrap"
                          style={{color: meta.accent}}
                        >
                          {meta.label}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-[#1B1E23]">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{ev.title}</span>
                            {dossierKeys?.has(`event:${ev.id}`) && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0"
                                title="Has archival dossier"
                              />
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-xs text-[#5C616B]">
                          {place ? place.name : '—'}
                          {place && place.lat === null && (
                            <span className="text-[#8A601E] ml-1">(no coords)</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-[#5C616B]">
                          {ev.personIds
                            .map((id) => personMap.get(id)?.givenName)
                            .filter(Boolean)
                            .join(', ')}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-3">
                          {onOpenDossier && (
                            <button
                              type="button"
                              onClick={() => onOpenDossier({kind: 'event', id: ev.id})}
                              className={`text-xs font-medium hover:underline cursor-pointer ${
                                dossierKeys?.has(`event:${ev.id}`)
                                  ? 'text-[#7A5416]'
                                  : 'text-[#5C616B] hover:text-[#7A5416]'
                              }`}
                            >
                              Dossier
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onFocusEventInAtlas(ev.id)}
                            className="text-xs font-medium text-[#1E3A5F] hover:underline cursor-pointer"
                          >
                            Locate
                          </button>
                          <button
                            type="button"
                            onClick={() => onInspectEvent(ev.id)}
                            className="text-xs text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                          >
                            {role === 'editor' ? 'Edit' : 'Details'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {section === 'places' && (
              <table className="w-full text-sm text-left">
                <thead className="bg-[#FAF9F5] border-b border-[#E4E1D9] text-xs text-[#5C616B] font-medium">
                  <tr>
                    <th className="py-2.5 px-4">Place</th>
                    <th className="py-2.5 px-4">Region</th>
                    <th className="py-2.5 px-4">Coordinates</th>
                    <th className="py-2.5 px-4 text-right">Events</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE5]">
                  {filteredPlaces.map((pl) => {
                    const count = dataset.events.filter(
                      (e) => e.placeId === pl.id
                    ).length;
                    return (
                      <tr key={pl.id} className="hover:bg-[#FAF9F5]">
                        <td className="py-2.5 px-4 font-medium text-[#1B1E23]">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{pl.name}</span>
                            {dossierKeys?.has(`place:${pl.id}`) && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0"
                                title="Has archival dossier"
                              />
                            )}
                          </span>
                          {pl.address && (
                            <div className="text-xs font-normal text-[#8A8F99]">
                              {pl.address}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-[#5C616B]">
                          {pl.region || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono-nums text-xs text-[#5C616B]">
                          {pl.lat !== null && pl.lon !== null ? (
                            `${pl.lat.toFixed(5)}, ${pl.lon.toFixed(5)}`
                          ) : (
                            <span className="text-[#8A601E]">Missing coordinates</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-nums text-xs text-[#1B1E23]">
                          {count}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-3">
                          {onOpenDossier && (
                            <button
                              type="button"
                              onClick={() => onOpenDossier({kind: 'place', id: pl.id})}
                              className={`text-xs font-medium hover:underline cursor-pointer ${
                                dossierKeys?.has(`place:${pl.id}`)
                                  ? 'text-[#7A5416]'
                                  : 'text-[#5C616B] hover:text-[#7A5416]'
                              }`}
                            >
                              Dossier
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onEditPlace(pl.id)}
                            className="text-xs font-medium text-[#1E3A5F] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <MapPin className="w-3 h-3" />
                            <span>Edit coords</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {section === 'notes' && (
              archiveNotes.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <p className="font-display text-lg text-[#1B1E23]">
                    No notes loaded yet
                  </p>
                  <p className="text-xs text-[#5C616B] max-w-md mx-auto">
                    Connect to Gramps Web to browse archive notes, link them in dossiers and stories, and add dossier commentary to any note.
                  </p>
                </div>
              ) : filteredNotes.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#5C616B]">
                  No notes match your search filter.
                </div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#FAF9F5] border-b border-[#E4E1D9] text-xs text-[#5C616B] font-medium">
                    <tr>
                      <th className="py-2.5 px-4">ID</th>
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4">Note excerpt</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFECE5]">
                    {filteredNotes.map((n) => {
                      const hasDossier = dossierKeys?.has(`note:${n.id}`) ?? false;
                      const preview = (n.text || '').replace(/\s+/g, ' ').trim();
                      return (
                        <tr key={n.id} className="hover:bg-[#FAF9F5]">
                          <td className="py-2.5 px-4 font-mono-nums text-xs text-[#8A8F99] whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              {hasDossier && (
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0"
                                  title="Has archival dossier"
                                />
                              )}
                              <span>{n.grampsId || n.id.slice(0, 8)}</span>
                              {n.private && (
                                <span title="Private note">
                                  <Lock className="w-3 h-3 text-[#8A601E]" />
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-xs font-medium text-[#1E3A5F] whitespace-nowrap">
                            {n.type || 'General'}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-[#2A2D34] max-w-xl">
                            <div className="line-clamp-2 leading-snug">
                              {preview || <span className="text-[#8A8F99]">Empty note</span>}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            {onOpenDossier && (
                              <button
                                type="button"
                                onClick={() => onOpenDossier({kind: 'note', id: n.id})}
                                className={`h-7 px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                                  hasDossier
                                    ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                                    : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#FAF9F5]'
                                }`}
                              >
                                <BookOpen className="w-3 h-3" />
                                <span>Dossier</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )
            )}

            {section === 'maps' && (
              <table className="w-full text-sm text-left">
                <thead className="bg-[#FAF9F5] border-b border-[#E4E1D9] text-xs text-[#5C616B] font-medium">
                  <tr>
                    <th className="py-2.5 px-4">Year</th>
                    <th className="py-2.5 px-4">Title</th>
                    <th className="py-2.5 px-4">City</th>
                    <th className="py-2.5 px-4">Bounds (N / S / W / E)</th>
                    <th className="py-2.5 px-4">Slippy Path</th>
                    {onOpenDossier && <th className="py-2.5 px-4 text-right">Dossier</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE5]">
                  {filteredMaps.map((m) => {
                    const hasDossier = dossierKeys?.has(`map:${m.id}`) ?? false;
                    return (
                    <tr key={m.id} className="hover:bg-[#FAF9F5]">
                      <td className="py-2.5 px-4 font-mono-nums font-medium text-[#1E3A5F]">
                        {m.year}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-[#1B1E23]">
                        <span className="inline-flex items-center gap-1.5">
                          {hasDossier && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span>{m.title}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-[#5C616B]">{m.city}</td>
                      <td className="py-2.5 px-4 font-mono-nums text-xs text-[#5C616B]">
                        {m.bounds.north.toFixed(3)}, {m.bounds.south.toFixed(3)},{' '}
                        {m.bounds.west.toFixed(3)}, {m.bounds.east.toFixed(3)}
                      </td>
                      <td className="py-2.5 px-4 font-mono-nums text-xs text-[#5C616B]">
                        {m.tileUrlTemplate ? (
                          <div className="flex items-center gap-2 max-w-xs">
                            <span className="truncate" title={m.tileUrlTemplate}>
                              {m.tileUrlTemplate}
                            </span>
                            <span className="shrink-0 px-1.5 py-0.5 text-[10px] rounded bg-[#EEF2F6] text-[#1E3A5F] font-medium">
                              {m.tms ? 'TMS' : 'XYZ'}
                            </span>
                          </div>
                        ) : (
                          <span>
                            /{m.year}/{'{z}'}/{'{x}'}/{'{y}'}.png
                          </span>
                        )}
                      </td>
                      {onOpenDossier && (
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenDossier({kind: 'map', id: m.id})}
                            className={`h-7 px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                              hasDossier
                                ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                                : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#FAF9F5]'
                            }`}
                          >
                            <BookOpen className="w-3 h-3" />
                            <span>Dossier</span>
                          </button>
                        </td>
                      )}
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {section === 'history' && (
              <div className="p-5 space-y-5 text-xs">
                {/* Preloaded pack toggles */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E4E1D9]">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                      Timeline historical context
                    </h2>
                    <p className="text-xs text-[#5C616B] mt-0.5">
                      Toggle preloaded packs on/off. Custom events you add below are saved to a{' '}
                      <span className="font-mono-nums text-[#1B1E23]">ChronoAtlas History</span> note in Gramps Web when connected.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    {(
                      [
                        {
                          key: 'cork',
                          label: `Cork (${
                            builtInMilestones.cork.length +
                            customMilestones.filter((m) => m.pack === 'cork').length
                          })`,
                        },
                        {
                          key: 'ireland',
                          label: `Ireland (${
                            builtInMilestones.ireland.length +
                            customMilestones.filter((m) => m.pack === 'ireland').length
                          })`,
                        },
                        {
                          key: 'general',
                          label: `Global (${
                            builtInMilestones.general.length +
                            customMilestones.filter((m) => m.pack === 'general').length
                          })`,
                        },
                        {
                          key: 'custom',
                          label: `Custom (${
                            customMilestones.filter((m) => !m.pack || m.pack === 'custom').length
                          })`,
                        },
                      ] as const
                    ).map((pk) => {
                      const on = historyPacks[pk.key];
                      return (
                        <button
                          key={pk.key}
                          type="button"
                          onClick={() =>
                            onChangeHistoryPacks({
                              ...historyPacks,
                              [pk.key]: !on,
                            })
                          }
                          className={`h-8 px-3 rounded-md border font-medium cursor-pointer transition-colors ${
                            on
                              ? 'bg-[#EEF2F6] border-[#1E3A5F] text-[#1E3A5F]'
                              : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:bg-[#FAF9F5]'
                          }`}
                        >
                          {pk.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setShowWikiImporter((v) => !v)}
                      className={`h-8 px-3 rounded-md border font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        showWikiImporter
                          ? 'bg-[#1E3A5F] border-[#1E3A5F] text-white'
                          : 'bg-white border-[#1E3A5F] text-[#1E3A5F] hover:bg-[#EEF2F6]'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Import from Wikipedia</span>
                    </button>
                  </div>
                </div>

                {showWikiImporter && (
                  <WikipediaHistoryImporter
                    existingMilestones={[
                      ...builtInMilestones.cork,
                      ...builtInMilestones.ireland,
                      ...builtInMilestones.general,
                      ...customMilestones,
                    ]}
                    onImport={(items) =>
                      onChangeCustomMilestones(
                        [...customMilestones, ...items].sort((a, b) => a.year - b.year)
                      )
                    }
                    onClose={() => setShowWikiImporter(false)}
                  />
                )}

                {/* Add custom historical event form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const yr = parseInt(newHistYear, 10);
                    const label = newHistLabel.trim();
                    if (!Number.isFinite(yr) || !label) return;
                    const shortLabel = (newHistShort.trim() || label).slice(0, 22);
                    const item: HistoricalMilestone = {
                      id: `custom-hm-${yr}-${Date.now()}`,
                      year: yr,
                      label,
                      shortLabel,
                      category: newHistCategory,
                      pack: newHistPack,
                      isCustom: true,
                      description: newHistDesc.trim() || label,
                    };
                    onChangeCustomMilestones(
                      [...customMilestones, item].sort((a, b) => a.year - b.year)
                    );
                    setNewHistShort('');
                    setNewHistLabel('');
                    setNewHistDesc('');
                  }}
                  className="bg-[#FAF9F5] border border-[#E4E1D9] rounded-lg p-4 space-y-3"
                >
                  <div className="font-medium text-[#1B1E23]">Add a custom history event</div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[#5C616B] mb-1">Year</label>
                      <input
                        type="number"
                        value={newHistYear}
                        onChange={(e) => setNewHistYear(e.target.value)}
                        className="w-full h-8 px-2.5 font-mono-nums bg-white border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        required
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[#5C616B] mb-1">Full event title</label>
                      <input
                        type="text"
                        value={newHistLabel}
                        onChange={(e) => setNewHistLabel(e.target.value)}
                        placeholder="e.g. Cork Opera House Opens"
                        className="w-full h-8 px-2.5 bg-white border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        required
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[#5C616B] mb-1">Timeline label</label>
                      <input
                        type="text"
                        value={newHistShort}
                        onChange={(e) => setNewHistShort(e.target.value)}
                        placeholder="Opera House"
                        className="w-full h-8 px-2.5 bg-white border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[#5C616B] mb-1">Category</label>
                      <select
                        value={newHistCategory}
                        onChange={(e) =>
                          setNewHistCategory(
                            e.target.value as HistoricalMilestone['category']
                          )
                        }
                        className="w-full h-8 px-2 bg-white border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      >
                        <option value="civic">Civic</option>
                        <option value="culture">Culture</option>
                        <option value="transport">Transport</option>
                        <option value="conflict">Conflict</option>
                        <option value="science">Science</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
                    <div className="sm:w-32 shrink-0">
                      <label className="block text-[#5C616B] mb-1">Source</label>
                      <select
                        value={newHistPack}
                        onChange={(e) => setNewHistPack(e.target.value as HistoryPackKey)}
                        className="w-full h-8 px-2 bg-white border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      >
                        <option value="cork">Cork</option>
                        <option value="ireland">Ireland</option>
                        <option value="general">Global</option>
                        <option value="custom">Custom</option>
                      </select>
                    </div>
                    <div className="flex-1">
                      <label className="block text-[#5C616B] mb-1">Note / description</label>
                      <input
                        type="text"
                        value={newHistDesc}
                        onChange={(e) => setNewHistDesc(e.target.value)}
                        placeholder="Short historical context shown in the timeline tooltip"
                        className="w-full h-8 px-2.5 bg-white border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="h-8 px-3.5 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white font-medium inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add to timeline</span>
                    </button>
                  </div>
                </form>

                {/* Active list table */}
                <div className="border border-[#E4E1D9] rounded-lg overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF9F5] border-b border-[#E4E1D9] text-[#5C616B] font-medium">
                      <tr>
                        <th className="py-2 px-3">Year</th>
                        <th className="py-2 px-3">Event</th>
                        <th className="py-2 px-3">Pack</th>
                        <th className="py-2 px-3">Description</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFECE5]">
                      {[
                        ...(historyPacks.cork ? builtInMilestones.cork : []),
                        ...(historyPacks.ireland ? builtInMilestones.ireland : []),
                        ...(historyPacks.general ? builtInMilestones.general : []),
                        ...customMilestones.filter((m) => historyPacks[m.pack || 'custom']),
                      ]
                        .filter((m) =>
                          !q
                            ? true
                            : `${m.year} ${m.label} ${m.shortLabel} ${m.description} ${
                                m.pack === 'general' ? 'global' : m.pack || ''
                              }`
                                .toLowerCase()
                                .includes(q)
                        )
                        .sort((a, b) => a.year - b.year)
                        .map((m) => {
                          const sourceLabel =
                            m.pack === 'general'
                              ? 'Global'
                              : m.pack === 'ireland'
                              ? 'Ireland'
                              : m.pack === 'cork'
                              ? 'Cork'
                              : 'Custom';
                          return (
                          <tr key={m.id} className="hover:bg-[#FAF9F5]">
                            <td className="py-2 px-3 font-mono-nums font-medium text-[#1E3A5F]">
                              {m.year}
                            </td>
                            <td className="py-2 px-3 font-medium text-[#1B1E23]">
                              {m.label}
                            </td>
                            <td className="py-2 px-3 text-[#5C616B] whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                <span>{sourceLabel}</span>
                                {m.isCustom && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#EEF2F6] text-[#1E3A5F] text-[10px] font-medium">
                                    Gramps
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-[#5C616B] max-w-md truncate" title={m.description}>
                              {m.description}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              {m.isCustom ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onChangeCustomMilestones(
                                      customMilestones.filter((x) => x.id !== m.id)
                                    )
                                  }
                                  className="text-[#8C3B3B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              ) : (
                                <span className="text-[#8A8F99]">Built-in</span>
                              )}
                            </td>
                          </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
