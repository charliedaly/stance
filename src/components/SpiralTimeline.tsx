import {useMemo, useState} from 'react';
import {
  BookOpen,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  UserPlus,
} from 'lucide-react';
import type {
  DossierTarget,
  HistoricalMilestone,
  LifeEvent,
  Person,
  Place,
  UserRole,
} from '../types/genealogy';
import {
  EVENT_TYPE_META,
  formatEventDate,
  formatLifeYears,
  hasKnownYear,
  parseDateToDecimalYear,
} from '../utils/eventIcons';

interface SpiralTimelineProps {
  people: Person[];
  anchorPerson: Person | null;
  activeTrackIds: string[];
  events: LifeEvent[];
  places: Place[];
  milestones: HistoricalMilestone[];
  selectedEventId: string | null;
  role: UserRole;
  expanded?: boolean;
  onSelectEvent: (eventId: string) => void;
  onInspectEvent: (eventId: string) => void;
  onToggleTrackPerson: (personId: string) => void;
  onSetAnchor: (personId: string) => void;
  onAddNewEvent?: () => void;
  dossierKeys?: Set<string>;
  onOpenDossier?: (target: DossierTarget) => void;
}

interface SpiralPoint {
  x: number;
  y: number;
  theta: number;
  r: number;
}

export function SpiralTimeline({
  people,
  anchorPerson,
  activeTrackIds,
  events,
  places,
  milestones,
  selectedEventId,
  role,
  expanded = false,
  onSelectEvent,
  onInspectEvent,
  onToggleTrackPerson,
  onSetAnchor,
  onAddNewEvent,
  dossierKeys,
  onOpenDossier,
}: SpiralTimelineProps) {
  const [zoom, setZoom] = useState(1);
  const [showHistorical, setShowHistorical] = useState(true);
  const [showRelativePicker, setShowRelativePicker] = useState(false);
  const [hoveredInfo, setHoveredInfo] = useState<{
    title: string;
    subtitle: string;
    accent: string;
    isMilestone?: boolean;
  } | null>(null);

  const placeMap = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  // Anchor lifespan defines the canonical spiral time window
  const startYear = hasKnownYear(anchorPerson?.birthYear) ? anchorPerson.birthYear : 1848;
  const endYear = hasKnownYear(anchorPerson?.deathYear)
    ? anchorPerson.deathYear
    : Math.max(startYear + 60, 1924);
  const spanYears = Math.max(20, endYear - startYear);

  // Number of spiral revolutions tuned for clear separation between parallel tracks
  const turns = Math.max(2.6, Math.min(3.6, spanYears / 23));
  const R_MIN = 58;
  const R_MAX = 258;
  const LANE_STEP = 9.5; // radial spacing between parallel family tracks

  const pointAtYear = (year: number, laneOffset = 0): SpiralPoint => {
    const t = (year - startYear) / spanYears;
    const theta = -Math.PI / 2 + t * turns * Math.PI * 2;
    const r = R_MIN + t * (R_MAX - R_MIN) + laneOffset;
    return {
      x: r * Math.cos(theta),
      y: r * Math.sin(theta),
      theta,
      r,
    };
  };

  const buildSpiralPath = (yFrom: number, yTo: number, laneOffset = 0): string => {
    const clampedFrom = Math.max(startYear, yFrom);
    const clampedTo = Math.min(endYear, yTo);
    if (clampedTo <= clampedFrom) return '';

    const steps = Math.max(36, Math.round(((clampedTo - clampedFrom) / spanYears) * 260));
    const parts: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const yr = clampedFrom + ((clampedTo - clampedFrom) * i) / steps;
      const pt = pointAtYear(yr, laneOffset);
      parts.push(`${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`);
    }
    return parts.join(' ');
  };

  // Compute continuation chevron polygon along tangent direction
  const buildChevron = (year: number, laneOffset: number, direction: 'start' | 'end') => {
    const pt = pointAtYear(year, laneOffset);
    const delta = direction === 'end' ? 0.2 : -0.2;
    const pt2 = pointAtYear(year + delta, laneOffset);
    const angleDeg = (Math.atan2(pt2.y - pt.y, pt2.x - pt.x) * 180) / Math.PI;
    // Outward normal for tidy label offset
    const nx = Math.cos(pt.theta);
    const ny = Math.sin(pt.theta);
    return {
      x: pt.x,
      y: pt.y,
      angleDeg,
      lx: pt.x + nx * 16,
      ly: pt.y + ny * 16,
      textAnchor: (nx > 0.2 ? 'start' : nx < -0.2 ? 'end' : 'middle') as
        | 'start'
        | 'end'
        | 'middle',
    };
  };

  // Ordered tracks: anchor always at lane 0, others alternating above/below
  const tracks = useMemo(() => {
    if (!anchorPerson) return [];
    const others = activeTrackIds
      .filter((id) => id !== anchorPerson.id)
      .map((id) => personMap.get(id))
      .filter((p): p is Person => Boolean(p));

    const result: Array<{
      person: Person;
      laneIndex: number;
      laneOffset: number;
      truncatedStart: boolean;
      truncatedEnd: boolean;
      visibleStart: number;
      visibleEnd: number;
      pathD: string;
    }> = [];

    const makeTrack = (person: Person, laneIndex: number) => {
      const pStart = hasKnownYear(person.birthYear) ? person.birthYear : startYear;
      const pEnd = hasKnownYear(person.deathYear) ? person.deathYear : 1978;
      const laneOffset = laneIndex * LANE_STEP;
      const truncatedStart = pStart < startYear;
      const truncatedEnd = pEnd > endYear;
      const visibleStart = Math.max(startYear, pStart);
      const visibleEnd = Math.min(endYear, pEnd);
      return {
        person,
        laneIndex,
        laneOffset,
        truncatedStart,
        truncatedEnd,
        visibleStart,
        visibleEnd,
        pathD: buildSpiralPath(visibleStart, visibleEnd, laneOffset),
      };
    };

    result.push(makeTrack(anchorPerson, 0));

    // Interleave spouses/children neatly outwards/inwards
    others.forEach((person, idx) => {
      const sign = idx % 2 === 0 ? 1 : -1;
      const mag = Math.floor(idx / 2) + 1;
      result.push(makeTrack(person, sign * mag));
    });

    return result;
  }, [anchorPerson, activeTrackIds, personMap, startYear, endYear]);

  // Decade tick marks along the anchor spiral
  const decadeTicks = useMemo(() => {
    const ticks: Array<{year: number; x: number; y: number; lx: number; ly: number}> = [];
    const firstDecade = Math.ceil(startYear / 10) * 10;
    for (let y = firstDecade; y <= endYear; y += 10) {
      const pt = pointAtYear(y, 0);
      const nx = Math.cos(pt.theta);
      const ny = Math.sin(pt.theta);
      ticks.push({
        year: y,
        x: pt.x,
        y: pt.y,
        lx: pt.x + nx * -16,
        ly: pt.y + ny * -16,
      });
    }
    return ticks;
  }, [startYear, endYear]);

  // Historical context milestones within spiral span
  const visibleMilestones = useMemo(() => {
    if (!showHistorical) return [];
    return milestones.filter((m) => m.year >= startYear && m.year <= endYear);
  }, [milestones, showHistorical, startYear, endYear]);

  // Relatives suggested first in the Add Spouse / Child popover
  const relatedPeople = useMemo(() => {
    if (!anchorPerson) return {family: [] as Person[], others: [] as Person[]};
    const famIds = new Set([
      ...anchorPerson.spouseIds,
      ...anchorPerson.childIds,
      ...anchorPerson.parentIds,
    ]);
    const family: Person[] = [];
    const others: Person[] = [];
    for (const p of people) {
      if (p.id === anchorPerson.id) continue;
      if (famIds.has(p.id)) family.push(p);
      else others.push(p);
    }
    return {family, others};
  }, [anchorPerson, people]);

  const relationshipLabel = (p: Person): string => {
    if (!anchorPerson) return '';
    if (anchorPerson.spouseIds.includes(p.id)) return 'Spouse';
    if (anchorPerson.childIds.includes(p.id)) return 'Child';
    if (anchorPerson.parentIds.includes(p.id)) return 'Parent';
    return 'Relative';
  };

  const selectedEvent = events.find((e) => e.id === selectedEventId) || null;
  const viewHalf = 328 / zoom;

  if (!anchorPerson) {
    return (
      <div className="w-full h-full bg-[#FAF9F5] flex items-center justify-center p-6">
        <div className="text-center max-w-xs">
          <p className="font-display text-lg font-semibold text-[#1B1E23]">
            No spiral focus selected
          </p>
          <p className="text-xs text-[#5C616B] mt-1">
            Search and select an ancestor above to generate their spiral timeline.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-[#FAF9F5] flex flex-col overflow-hidden">
      {/* Compact toolbar */}
      <div className="shrink-0 px-4 py-2.5 border-b border-[#E4E1D9] bg-white/80 flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex items-center gap-2">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{backgroundColor: anchorPerson.color}}
          />
          <span className="font-display text-sm font-semibold text-[#1B1E23] truncate">
            {anchorPerson.fullName}
          </span>
          <span className="font-mono-nums text-xs text-[#5C616B] shrink-0">
            {formatLifeYears(anchorPerson.birthYear, anchorPerson.deathYear, {
              unknownDeath: 'living',
              unknownBoth: 'Dates unknown',
            })}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowRelativePicker((v) => !v)}
              className="h-7 px-2.5 rounded border border-[#D8D4C9] bg-white hover:bg-[#F7F6F2] text-xs font-medium text-[#1B1E23] flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#1E3A5F]" />
              <span>Tracks ({tracks.length})</span>
            </button>

            {showRelativePicker && (
              <div className="absolute right-0 top-8 z-30 w-64 bg-white border border-[#D8D4C9] rounded-lg shadow-lg p-3 space-y-2.5 text-xs">
                <div className="font-semibold text-[#1B1E23]">
                  Parallel Family Tracks
                </div>
                <p className="text-[11px] text-[#5C616B] leading-snug">
                  Add spouses, children, or parents as parallel curves synced to the same years.
                </p>

                {relatedPeople.family.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-[#5C616B]">
                      Immediate family
                    </div>
                    {relatedPeople.family.map((p) => {
                      const active = activeTrackIds.includes(p.id);
                      return (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-2 py-1"
                        >
                          <label className="flex items-center gap-2 cursor-pointer min-w-0">
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={() => onToggleTrackPerson(p.id)}
                              className="accent-[#1E3A5F] cursor-pointer"
                            />
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{backgroundColor: p.color}}
                            />
                            <span className="truncate text-[#1B1E23]">
                              {p.givenName} {p.surname}
                            </span>
                          </label>
                          <span className="text-[10px] text-[#8A8F99] shrink-0">
                            {relationshipLabel(p)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {relatedPeople.others.length > 0 && (
                  <div className="pt-2 border-t border-[#E4E1D9] space-y-1">
                    <div className="text-[11px] font-medium text-[#5C616B]">
                      Other people
                    </div>
                    {relatedPeople.others.map((p) => {
                      const active = activeTrackIds.includes(p.id);
                      return (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-2 py-1"
                        >
                          <label className="flex items-center gap-2 cursor-pointer min-w-0">
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={() => onToggleTrackPerson(p.id)}
                              className="accent-[#1E3A5F] cursor-pointer"
                            />
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{backgroundColor: p.color}}
                            />
                            <span className="truncate text-[#1B1E23]">
                              {p.givenName} {p.surname}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              onSetAnchor(p.id);
                              setShowRelativePicker(false);
                            }}
                            className="text-[10px] text-[#1E3A5F] hover:underline shrink-0 cursor-pointer"
                          >
                            Focus
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowHistorical((v) => !v)}
            className={`h-7 px-2.5 rounded border text-xs font-medium whitespace-nowrap cursor-pointer ${
              showHistorical
                ? 'bg-[#EEF2F6] border-[#C6D2E0] text-[#1E3A5F]'
                : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23]'
            }`}
            title="Show or hide historical milestones"
          >
            History
          </button>

          {role === 'editor' && onAddNewEvent && (
            <button
              type="button"
              onClick={onAddNewEvent}
              className="h-7 px-2 rounded border border-[#D8D4C9] bg-white hover:bg-[#F7F6F2] text-xs font-medium text-[#1B1E23] flex items-center gap-1 whitespace-nowrap cursor-pointer"
              title="Add new event"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}

          <div className="flex items-center border border-[#D8D4C9] rounded bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
              className="w-6 h-7 flex items-center justify-center text-[#5C616B] hover:bg-[#F7F6F2] cursor-pointer"
              aria-label="Zoom out spiral"
            >
              <Minimize2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.15).toFixed(2))))}
              className="w-6 h-7 flex items-center justify-center text-[#5C616B] hover:bg-[#F7F6F2] border-l border-[#E4E1D9] cursor-pointer"
              aria-label="Zoom in spiral"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="w-6 h-7 flex items-center justify-center text-[#5C616B] hover:bg-[#F7F6F2] border-l border-[#E4E1D9] cursor-pointer"
              aria-label="Reset spiral zoom"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Main SVG Spiral Canvas */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center p-2">
        <svg
          viewBox={`${-viewHalf} ${-viewHalf} ${viewHalf * 2} ${viewHalf * 2}`}
          className={`w-full h-full ${expanded ? 'max-h-[760px]' : ''}`}
          role="img"
          aria-label={`Spiral timeline for ${anchorPerson.fullName} from ${startYear} to ${endYear}`}
        >
          {/* Delicate concentric drafting grid */}
          {[75, 130, 185, 240, 290].map((r) => (
            <circle
              key={r}
              cx={0}
              cy={0}
              r={r}
              fill="none"
              stroke="#EAE6DD"
              strokeWidth={0.75}
              strokeDasharray="2 4"
            />
          ))}

          {/* Cardinal radial spokes */}
          {[0, 90, 180, 270].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            return (
              <line
                key={deg}
                x1={Math.cos(rad) * 42}
                y1={Math.sin(rad) * 42}
                x2={Math.cos(rad) * 292}
                y2={Math.sin(rad) * 292}
                stroke="#EAE6DD"
                strokeWidth={0.75}
              />
            );
          })}

          {/* Origin medallion */}
          <circle
            cx={0}
            cy={0}
            r={34}
            fill="#FFFFFF"
            stroke="#E4E1D9"
            strokeWidth={1}
          />
          <text
            x={0}
            y={-4}
            textAnchor="middle"
            className="fill-[#1B1E23]"
            style={{fontFamily: 'Fraunces, serif', fontSize: '12px', fontWeight: 600}}
          >
            {startYear}
          </text>
          <text
            x={0}
            y={10}
            textAnchor="middle"
            className="fill-[#8A8F99]"
            style={{fontFamily: 'IBM Plex Mono, monospace', fontSize: '8.5px'}}
          >
            Birth
          </text>

          {/* Decade ticks along main spiral */}
          {decadeTicks.map((t) => (
            <g key={t.year}>
              <circle cx={t.x} cy={t.y} r={1.8} fill="#B8B2A5" />
              <text
                x={t.lx}
                y={t.ly + 3}
                textAnchor="middle"
                className="fill-[#8A8F99] select-none"
                style={{fontFamily: 'IBM Plex Mono, monospace', fontSize: '8.5px'}}
              >
                {t.year}
              </text>
            </g>
          ))}

          {/* Historical context milestones along outer side of anchor spiral */}
          {visibleMilestones.map((m) => {
            const pt = pointAtYear(m.year, 0);
            const nx = Math.cos(pt.theta);
            const ny = Math.sin(pt.theta);
            const outerR = Math.min(285, pt.r + 22);
            const ox = nx * outerR;
            const oy = ny * outerR;
            return (
              <g
                key={m.id}
                className="cursor-pointer"
                onMouseEnter={() =>
                  setHoveredInfo({
                    title: `${m.year} · ${m.label}`,
                    subtitle: m.description,
                    accent: '#8A601E',
                    isMilestone: true,
                  })
                }
                onMouseLeave={() => setHoveredInfo(null)}
              >
                <line
                  x1={pt.x}
                  y1={pt.y}
                  x2={ox}
                  y2={oy}
                  stroke="#C9BEA8"
                  strokeWidth={0.8}
                  strokeDasharray="2 2"
                />
                <rect
                  x={ox - 2.6}
                  y={oy - 2.6}
                  width={5.2}
                  height={5.2}
                  fill="#FAF9F5"
                  stroke="#8A601E"
                  strokeWidth={1.1}
                  transform={`rotate(45 ${ox} ${oy})`}
                />
                <text
                  x={ox + nx * 6}
                  y={oy + ny * 6 + 2.5}
                  textAnchor={nx > 0.25 ? 'start' : nx < -0.25 ? 'end' : 'middle'}
                  className="fill-[#7A6A4E] select-none"
                  style={{fontSize: '7.8px', fontFamily: 'DM Sans, sans-serif'}}
                >
                  {m.shortLabel}
                </text>
              </g>
            );
          })}

          {/* Parallel spiral tracks */}
          {tracks.map((track) => {
            const isAnchor = track.laneIndex === 0;
            const startChev = track.truncatedStart
              ? buildChevron(startYear, track.laneOffset, 'start')
              : null;
            const endChev = track.truncatedEnd
              ? buildChevron(endYear, track.laneOffset, 'end')
              : null;
            const naturalStartPt = !track.truncatedStart
              ? pointAtYear(track.visibleStart, track.laneOffset)
              : null;
            const naturalEndPt = !track.truncatedEnd
              ? pointAtYear(track.visibleEnd, track.laneOffset)
              : null;

            return (
              <g key={track.person.id}>
                <path
                  d={track.pathD}
                  fill="none"
                  stroke={track.person.color}
                  strokeWidth={isAnchor ? 2.6 : 1.75}
                  strokeOpacity={isAnchor ? 0.92 : 0.72}
                  strokeLinecap="round"
                />

                {/* Natural start/end dots */}
                {naturalStartPt && (
                  <circle
                    cx={naturalStartPt.x}
                    cy={naturalStartPt.y}
                    r={isAnchor ? 4.2 : 3}
                    fill="#FFFFFF"
                    stroke={track.person.color}
                    strokeWidth={1.8}
                  />
                )}
                {naturalEndPt && (
                  <g>
                    <circle
                      cx={naturalEndPt.x}
                      cy={naturalEndPt.y}
                      r={isAnchor ? 4.5 : 3.2}
                      fill={track.person.color}
                    />
                    {isAnchor && (
                      <text
                        x={naturalEndPt.x + Math.cos(naturalEndPt.theta) * 14}
                        y={naturalEndPt.y + Math.sin(naturalEndPt.theta) * 14 + 3}
                        textAnchor="middle"
                        className="fill-[#1B1E23]"
                        style={{
                          fontFamily: 'IBM Plex Mono, monospace',
                          fontSize: '9.5px',
                          fontWeight: 500,
                        }}
                      >
                        {endYear}
                      </text>
                    )}
                  </g>
                )}

                {/* Continuation indicator when born BEFORE anchor's spiral start */}
                {startChev && (
                  <g>
                    <g
                      transform={`translate(${startChev.x} ${startChev.y}) rotate(${startChev.angleDeg})`}
                    >
                      <polyline
                        points="-4,-3.5 3,0 -4,3.5"
                        fill="none"
                        stroke={track.person.color}
                        strokeWidth={1.7}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                    <text
                      x={startChev.lx}
                      y={startChev.ly + 2}
                      textAnchor={startChev.textAnchor}
                      style={{
                        fill: track.person.color,
                        fontFamily: 'IBM Plex Mono, monospace',
                        fontSize: '8.2px',
                        fontWeight: 500,
                      }}
                    >
                      {hasKnownYear(track.person.birthYear)
                        ? `← ${track.person.birthYear}`
                        : '←'}
                    </text>
                  </g>
                )}

                {/* Continuation indicator when living BEYOND anchor's spiral end */}
                {endChev && (
                  <g>
                    <g
                      transform={`translate(${endChev.x} ${endChev.y}) rotate(${endChev.angleDeg})`}
                    >
                      <polyline
                        points="-3,-3.5 4,0 -3,3.5"
                        fill="none"
                        stroke={track.person.color}
                        strokeWidth={1.7}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                    <text
                      x={endChev.lx}
                      y={endChev.ly + 3}
                      textAnchor={endChev.textAnchor}
                      style={{
                        fill: track.person.color,
                        fontFamily: 'IBM Plex Mono, monospace',
                        fontSize: '8.2px',
                        fontWeight: 500,
                      }}
                    >
                      → {track.person.deathYear ?? '…'}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Event markers plotted directly along each person's parallel track */}
          {tracks.map((track) => {
            const personEvents = events.filter((ev) =>
              ev.personIds.includes(track.person.id)
            );
            return personEvents.map((ev) => {
              const decYear = parseDateToDecimalYear(ev.startDate);
              if (decYear === null) return null;
              if (decYear < startYear || decYear > endYear) return null;

              const pt = pointAtYear(decYear, track.laneOffset);
              const meta = EVENT_TYPE_META[ev.type] || EVENT_TYPE_META.other;
              const isSelected = ev.id === selectedEventId;
              const place = ev.placeId ? placeMap.get(ev.placeId) : undefined;
              const hasCoords = Boolean(place && place.lat !== null && place.lon !== null);
              const nodeR = isSelected ? 7.8 : track.laneIndex === 0 ? 5.6 : 4.4;

              return (
                <g
                  key={`${track.person.id}-${ev.id}`}
                  className="spiral-event-node"
                  onClick={() => onSelectEvent(ev.id)}
                  onDoubleClick={() => onInspectEvent(ev.id)}
                  onMouseEnter={() =>
                    setHoveredInfo({
                      title: `${ev.title} (${formatEventDate(ev.startDate, ev.endDate)})`,
                      subtitle: place
                        ? `${place.name}${hasCoords ? '' : ' · no coordinates'}`
                        : `${meta.label} · ${track.person.givenName} ${track.person.surname}`,
                      accent: track.person.color,
                    })
                  }
                  onMouseLeave={() => setHoveredInfo(null)}
                >
                  {isSelected && (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={nodeR + 4.5}
                      fill={track.person.color}
                      fillOpacity={0.18}
                    />
                  )}
                  {!isSelected && dossierKeys?.has(`event:${ev.id}`) && (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={nodeR + 3}
                      fill="none"
                      stroke="#B08D57"
                      strokeWidth={1.6}
                    />
                  )}
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={nodeR}
                    fill={hasCoords ? '#FFFFFF' : '#F4EFE6'}
                    stroke={track.person.color}
                    strokeWidth={isSelected ? 2.6 : 1.7}
                    strokeDasharray={hasCoords ? undefined : '2 1.5'}
                  />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isSelected ? 2.8 : 2}
                    fill={meta.accent}
                  />
                </g>
              );
            });
          })}
        </svg>

        {/* Quiet floating hover tooltip */}
        {hoveredInfo && (
          <div className="pointer-events-none absolute top-3 left-3 max-w-xs bg-white/96 border border-[#D8D4C9] rounded-md shadow-sm px-3 py-2 text-xs">
            <div className="font-medium text-[#1B1E23] leading-snug" style={{color: hoveredInfo.accent}}>
              {hoveredInfo.title}
            </div>
            <div className="text-[#5C616B] mt-0.5 leading-snug">
              {hoveredInfo.subtitle}
            </div>
          </div>
        )}
      </div>

      {/* Compact bottom track legend & selected event readout */}
      <div className="shrink-0 border-t border-[#E4E1D9] bg-white px-4 py-2 flex items-center justify-between gap-4 flex-wrap text-xs">
        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap min-w-0">
          {tracks.map((t) => (
            <div key={t.person.id} className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-1 rounded-full shrink-0"
                style={{backgroundColor: t.person.color}}
              />
              <button
                type="button"
                onClick={() => onSetAnchor(t.person.id)}
                className={`hover:underline cursor-pointer ${
                  t.laneIndex === 0 ? 'font-semibold text-[#1B1E23]' : 'text-[#5C616B]'
                }`}
                title="Set as primary spiral anchor"
              >
                {t.person.givenName}
              </button>
              {t.laneIndex !== 0 && (
                <button
                  type="button"
                  onClick={() => onToggleTrackPerson(t.person.id)}
                  className="text-[#8A8F99] hover:text-[#1B1E23] cursor-pointer"
                  aria-label={`Remove ${t.person.fullName} from spiral`}
                >
                  <Minus className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-[#5C616B] shrink-0">
          {selectedEvent ? (
            <>
              {onOpenDossier && (
                <button
                  type="button"
                  onClick={() => onOpenDossier({kind: 'event', id: selectedEvent.id})}
                  className={`px-2 py-0.5 rounded border inline-flex items-center gap-1 font-medium cursor-pointer ${
                    dossierKeys?.has(`event:${selectedEvent.id}`)
                      ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                      : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#7A5416]'
                  }`}
                >
                  <BookOpen className="w-3 h-3 text-[#B08D57]" />
                  <span>Dossier</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onInspectEvent(selectedEvent.id)}
                className="text-[#1E3A5F] font-medium hover:underline truncate max-w-[220px] cursor-pointer"
              >
                {formatEventDate(selectedEvent.startDate)} · {selectedEvent.title}
              </button>
            </>
          ) : (
            <span>Click to locate · Double-click to inspect</span>
          )}
        </div>
      </div>
    </div>
  );
}
