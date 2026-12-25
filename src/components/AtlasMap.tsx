import {useEffect, useMemo, useRef, useState} from 'react';
import L from 'leaflet';
import {
  BookOpen,
  Compass,
  Edit3,
  Eye,
  Layers,
  MapPin,
  Plus,
  Route,
  X,
} from 'lucide-react';
import type {
  DossierTarget,
  HistoricMapLayer,
  LifeEvent,
  Person,
  Place,
  UserRole,
} from '../types/genealogy';
import {
  EVENT_TYPE_META,
  extractYear,
  formatEventDate,
  parseDateToDecimalYear,
} from '../utils/eventIcons';
import {selectBestHistoricMap} from '../utils/geoTiles';

interface AtlasMapProps {
  people: Person[];
  activePersonIds: string[];
  events: LifeEvent[];
  places: Place[];
  historicMaps: HistoricMapLayer[];
  selectedEventId: string | null;
  fitPersonRequest?: {personId: string; nonce: number} | null;
  overlayMode?: string;
  onOverlayModeChange?: (mode: string) => void;
  focusMapLayerRequest?: {layerId: string; nonce: number} | null;
  role: UserRole;
  onSelectEvent: (eventId: string) => void;
  onInspectEvent: (eventId: string) => void;
  onAddPersonToMap: (personId: string) => void;
  dossierKeys?: Set<string>;
  onOpenDossier?: (target: DossierTarget) => void;
}

type OverlayMode = 'auto' | 'none' | string; // string = historic map id

export function AtlasMap({
  people,
  activePersonIds,
  events,
  places,
  historicMaps,
  selectedEventId,
  fitPersonRequest,
  overlayMode: controlledOverlayMode,
  onOverlayModeChange,
  focusMapLayerRequest,
  role,
  onSelectEvent,
  onInspectEvent,
  onAddPersonToMap,
  dossierKeys,
  onOpenDossier,
}: AtlasMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const historicLayerRef = useRef<L.ImageOverlay | L.TileLayer | null>(null);
  const routesGroupRef = useRef<L.LayerGroup | null>(null);
  const markersGroupRef = useRef<L.LayerGroup | null>(null);
  const hasFittedRef = useRef(false);

  const [basemap, setBasemap] = useState<'positron' | 'osm'>('osm');
  const [localOverlayMode, setLocalOverlayMode] = useState<OverlayMode>('auto');
  const overlayMode = controlledOverlayMode ?? localOverlayMode;
  const setOverlayMode = (next: OverlayMode) => {
    if (onOverlayModeChange) onOverlayModeChange(next);
    else setLocalOverlayMode(next);
  };
  const handledFocusLayerNonceRef = useRef<number | null>(null);
  const skipInitialEventPanRef = useRef<boolean>(Boolean(focusMapLayerRequest));
  const [overlayOpacity, setOverlayOpacity] = useState(0.78);
  const [showRoutes, setShowRoutes] = useState(true);
  const [showLayerMenu, setShowLayerMenu] = useState(false);
  const [openPlaceId, setOpenPlaceId] = useState<string | null>(null);

  const placeMap = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const activeSet = useMemo(() => new Set(activePersonIds), [activePersonIds]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) || null,
    [events, selectedEventId]
  );

  const selectedEventYear = useMemo(
    () => extractYear(selectedEvent?.startDate),
    [selectedEvent]
  );

  const selectedEventPlace = useMemo(
    () => (selectedEvent?.placeId ? placeMap.get(selectedEvent.placeId) || null : null),
    [selectedEvent, placeMap]
  );

  // Determine active historic map overlay
  const activeHistoricMap = useMemo(() => {
    if (overlayMode === 'none') return null;
    if (overlayMode === 'auto') {
      const targetYear = selectedEventYear ?? 1890;
      const targetPoint =
        selectedEventPlace &&
        selectedEventPlace.lat !== null &&
        selectedEventPlace.lon !== null
          ? {lat: selectedEventPlace.lat, lon: selectedEventPlace.lon}
          : null;
      return selectBestHistoricMap(historicMaps, targetYear, targetPoint);
    }
    return historicMaps.find((m) => m.id === overlayMode) || null;
  }, [overlayMode, historicMaps, selectedEventYear, selectedEventPlace]);

  // All events occurring for active people
  const activeEvents = useMemo(() => {
    return events.filter((ev) => ev.personIds.some((pid) => activeSet.has(pid)));
  }, [events, activeSet]);

  // Group ALL located events by placeId (so shared places reveal related people too)
  const allEventsByPlace = useMemo(() => {
    const map = new Map<string, LifeEvent[]>();
    for (const ev of events) {
      if (!ev.placeId) continue;
      const pl = placeMap.get(ev.placeId);
      if (!pl || pl.lat === null || pl.lon === null) continue;
      const list = map.get(ev.placeId) || [];
      list.push(ev);
      map.set(ev.placeId, list);
    }
    // Sort chronologically inside each place
    for (const [, list] of map) {
      list.sort(
        (a, b) =>
          (parseDateToDecimalYear(a.startDate) ?? 0) -
          (parseDateToDecimalYear(b.startDate) ?? 0)
      );
    }
    return map;
  }, [events, placeMap]);

  // Place groups that contain at least one event from currently displayed people
  const visiblePlaces = useMemo(() => {
    const list: Array<{
      place: Place;
      activeEventsAtPlace: LifeEvent[];
      allEventsAtPlace: LifeEvent[];
    }> = [];

    for (const [placeId, allEvs] of allEventsByPlace.entries()) {
      const place = placeMap.get(placeId);
      if (!place || place.lat === null || place.lon === null) continue;
      const activeEvs = allEvs.filter((ev) =>
        ev.personIds.some((pid) => activeSet.has(pid))
      );
      if (activeEvs.length > 0) {
        list.push({
          place,
          activeEventsAtPlace: activeEvs,
          allEventsAtPlace: allEvs,
        });
      }
    }
    return list;
  }, [allEventsByPlace, placeMap, activeSet]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [51.512, -0.12],
      zoom: 13,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({position: 'bottomright'}).addTo(map);

    routesGroupRef.current = L.layerGroup().addTo(map);
    markersGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const resizeObs = new ResizeObserver(() => {
      map.invalidateSize({animate: false});
    });
    resizeObs.observe(containerRef.current);

    return () => {
      resizeObs.disconnect();
      map.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      historicLayerRef.current = null;
      routesGroupRef.current = null;
      markersGroupRef.current = null;
    };
  }, []);

  // Update basemap tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }

    const url =
      basemap === 'positron'
        ? 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

    const attribution =
      basemap === 'positron'
        ? '&copy; OpenStreetMap &copy; CARTO'
        : '&copy; OpenStreetMap contributors';

    const layer = L.tileLayer(url, {
      attribution,
      maxZoom: 19,
      zIndex: 0,
      subdomains: basemap === 'positron' ? 'abcd' : 'abc',
    }).addTo(map);
    layer.bringToBack();
    baseLayerRef.current = layer;
  }, [basemap]);

  // Update historic map overlay (date-matched imageOverlay or slippy tileLayer)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (historicLayerRef.current) {
      map.removeLayer(historicLayerRef.current);
      historicLayerRef.current = null;
    }

    if (!activeHistoricMap) return;

    const {bounds} = activeHistoricMap;
    const latLngBounds = L.latLngBounds(
      [bounds.south, bounds.west],
      [bounds.north, bounds.east]
    );

    if (activeHistoricMap.tileUrlTemplate) {
      const tileLayer = L.tileLayer(activeHistoricMap.tileUrlTemplate, {
        opacity: overlayOpacity,
        minZoom: activeHistoricMap.minZoom,
        maxZoom: activeHistoricMap.maxZoom,
        bounds: latLngBounds,
        tms: Boolean(activeHistoricMap.tms),
        zIndex: 10,
        attribution: activeHistoricMap.attribution,
      }).addTo(map);
      historicLayerRef.current = tileLayer;
    } else {
      const imgOverlay = L.imageOverlay(activeHistoricMap.imageUrl, latLngBounds, {
        opacity: overlayOpacity,
        interactive: false,
        crossOrigin: true,
        zIndex: 10,
      }).addTo(map);
      historicLayerRef.current = imgOverlay;
    }
  }, [activeHistoricMap]);

  // Keep opacity updates instant without recreating overlay
  useEffect(() => {
    const layer = historicLayerRef.current;
    if (!layer) return;
    if ('setOpacity' in layer) {
      layer.setOpacity(overlayOpacity);
    }
  }, [overlayOpacity]);

  // Draw migration polylines and typed SVG place markers
  useEffect(() => {
    const map = mapRef.current;
    const routesGroup = routesGroupRef.current;
    const markersGroup = markersGroupRef.current;
    if (!map || !routesGroup || !markersGroup) return;

    routesGroup.clearLayers();
    markersGroup.clearLayers();

    // Chronological migration routes per active person
    if (showRoutes) {
      for (const pid of activePersonIds) {
        const person = personMap.get(pid);
        if (!person) continue;
        const pts: L.LatLngExpression[] = [];
        const personEvs = activeEvents
          .filter((ev) => ev.personIds.includes(pid))
          .sort(
            (a, b) =>
              (parseDateToDecimalYear(a.startDate) ?? 0) -
              (parseDateToDecimalYear(b.startDate) ?? 0)
          );

        for (const ev of personEvs) {
          if (!ev.placeId) continue;
          const pl = placeMap.get(ev.placeId);
          if (pl && pl.lat !== null && pl.lon !== null) {
            pts.push([pl.lat, pl.lon]);
          }
        }
        if (pts.length >= 2) {
          L.polyline(pts, {
            color: person.colorOverride || person.color,
            weight: 2,
            opacity: 0.48,
            dashArray: '5 5',
          }).addTo(routesGroup);
        }
      }
    }

    // Typed SVG markers for each shared or single place
    const markerBoundsPoints: L.LatLngExpression[] = [];

    for (const item of visiblePlaces) {
      const {place, activeEventsAtPlace, allEventsAtPlace} = item;
      if (place.lat === null || place.lon === null) continue;
      markerBoundsPoints.push([place.lat, place.lon]);

      const containsSelected = activeEventsAtPlace.some(
        (e) => e.id === selectedEventId
      );
      const primaryEvent =
        activeEventsAtPlace.find((e) => e.id === selectedEventId) ||
        activeEventsAtPlace[0];
      const meta = EVENT_TYPE_META[primaryEvent.type] || EVENT_TYPE_META.other;
      const personColor =
        primaryEvent.personIds
          .map((pid) => {
            if (!activeSet.has(pid)) return undefined;
            const p = personMap.get(pid);
            return p ? p.colorOverride || p.color : undefined;
          })
          .find(Boolean) || meta.accent;

      const totalCount = allEventsAtPlace.length;
      const hasOtherPeople = allEventsAtPlace.some((ev) =>
        ev.personIds.some((pid) => !activeSet.has(pid))
      );

      const size = containsSelected ? 34 : 28;
      const hasDossierAtPlace =
        Boolean(dossierKeys?.has(`place:${place.id}`)) ||
        allEventsAtPlace.some((ev) => dossierKeys?.has(`event:${ev.id}`));
      const badgeHtml =
        totalCount > 1
          ? `<span style="position:absolute;top:-5px;right:-6px;min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:${
              hasOtherPeople ? '#8C3B3B' : '#1B1E23'
            };color:#FFFFFF;font-size:10px;font-weight:600;line-height:16px;text-align:center;border:1.5px solid #FFFFFF;font-family:'IBM Plex Mono',monospace;">${totalCount}</span>`
          : '';
      const dossierDotHtml = hasDossierAtPlace
        ? `<span style="position:absolute;bottom:-4px;left:-4px;width:10px;height:10px;border-radius:999px;background:#B08D57;border:1.5px solid #FFFFFF;box-shadow:0 1px 3px rgba(0,0,0,0.22);" title="Has archival dossier"></span>`
        : '';

      const iconHtml = `
        <div class="chronoatlas-marker-inner" style="position:relative;width:${size}px;height:${size}px;border-radius:8px;background:#FFFFFF;border:${
          containsSelected ? '2.5px' : hasDossierAtPlace ? '2px' : '1.75px'
        } solid ${containsSelected ? personColor : hasDossierAtPlace ? '#B08D57' : personColor};color:${personColor};display:flex;align-items:center;justify-content:center;box-shadow:${
          containsSelected
            ? '0 4px 14px rgba(30,58,95,0.34)'
            : '0 2px 6px rgba(27,30,35,0.16)'
        };">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${meta.svgInner}</svg>
          ${badgeHtml}
          ${dossierDotHtml}
        </div>
      `;

      const marker = L.marker([place.lat, place.lon], {
        icon: L.divIcon({
          className: `chronoatlas-marker ${
            containsSelected ? 'chronoatlas-marker-selected' : ''
          }`,
          html: iconHtml,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
        zIndexOffset: containsSelected ? 500 : 100,
        title: `${place.name} (${totalCount} event${totalCount === 1 ? '' : 's'})`,
      });

      marker.on('click', () => {
        setOpenPlaceId(place.id);
        if (activeEventsAtPlace.length === 1) {
          onSelectEvent(activeEventsAtPlace[0].id);
        } else if (!activeEventsAtPlace.some((e) => e.id === selectedEventId)) {
          onSelectEvent(activeEventsAtPlace[0].id);
        }
      });

      marker.on('dblclick', (e) => {
        L.DomEvent.stopPropagation(e);
        onInspectEvent(primaryEvent.id);
      });

      marker.addTo(markersGroup);
    }

    // Fit bounds nicely once on initial load to central London
    if (!hasFittedRef.current && markerBoundsPoints.length > 0) {
      hasFittedRef.current = true;
      const londonPoints = markerBoundsPoints.filter((pt) => {
        const [lat, lon] = pt as [number, number];
        return lat > 51.45 && lat < 51.58 && lon > -0.22 && lon < -0.02;
      });
      if (londonPoints.length >= 2) {
        map.fitBounds(L.latLngBounds(londonPoints), {
          padding: [48, 48],
          maxZoom: 14,
        });
      }
    }
  }, [
    activePersonIds,
    activeEvents,
    visiblePlaces,
    personMap,
    placeMap,
    activeSet,
    selectedEventId,
    showRoutes,
    dossierKeys,
    onSelectEvent,
    onInspectEvent,
  ]);

  // Smoothly pan to selected event when chosen from spiral or archive
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedEventPlace || selectedEventPlace.lat === null || selectedEventPlace.lon === null) {
      return;
    }
    if (skipInitialEventPanRef.current) {
      skipInitialEventPanRef.current = false;
      return;
    }
    const target = L.latLng(selectedEventPlace.lat, selectedEventPlace.lon);
    if (!map.getBounds().pad(-0.18).contains(target)) {
      map.panTo(target, {animate: true, duration: 0.45});
    }
  }, [selectedEventId, selectedEventPlace]);

  // Fly straight to a historic map layer when requested from Map Prep ("View in Atlas")
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusMapLayerRequest) return;
    if (handledFocusLayerNonceRef.current === focusMapLayerRequest.nonce) return;
    const targetLayer = historicMaps.find((m) => m.id === focusMapLayerRequest.layerId);
    if (!targetLayer) return;
    handledFocusLayerNonceRef.current = focusMapLayerRequest.nonce;
    hasFittedRef.current = true;
    const {bounds} = targetLayer;
    map.fitBounds(
      L.latLngBounds([bounds.south, bounds.west], [bounds.north, bounds.east]),
      {padding: [36, 36], maxZoom: Math.max(targetLayer.minZoom, 14)}
    );
  }, [focusMapLayerRequest, historicMaps]);

  // Smoothly fit map bounds to all located events for a requested person (from timeline Fit button)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitPersonRequest) return;
    const pts: L.LatLngExpression[] = [];
    for (const ev of events) {
      if (!ev.personIds.includes(fitPersonRequest.personId) || !ev.placeId) continue;
      const pl = placeMap.get(ev.placeId);
      if (pl && pl.lat !== null && pl.lon !== null) {
        pts.push([pl.lat, pl.lon]);
      }
    }
    if (pts.length === 1) {
      map.flyTo(pts[0], 14, {duration: 0.5});
    } else if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts), {padding: [48, 48], maxZoom: 14});
    }
  }, [fitPersonRequest, events, placeMap]);

  const openPlace = openPlaceId ? placeMap.get(openPlaceId) || null : null;
  const openPlaceEvents = openPlaceId ? allEventsByPlace.get(openPlaceId) || [] : [];

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map || visiblePlaces.length === 0) return;
    const pts = visiblePlaces
      .filter((p) => p.place.lat !== null && p.place.lon !== null)
      .map((p) => [p.place.lat!, p.place.lon!] as [number, number]);
    if (pts.length) {
      map.fitBounds(L.latLngBounds(pts), {padding: [44, 44], maxZoom: 14});
    }
  };

  return (
    <div className="relative w-full h-full bg-[#ECEAE3] overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />

      {/* Compact top-left map control bar */}
      <div className="absolute top-3 left-3 z-[400] flex items-center gap-1.5">
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowLayerMenu((v) => !v)}
            className="h-8 px-3 bg-white/95 backdrop-blur-sm border border-[#D8D4C9] rounded-md shadow-sm text-xs font-medium text-[#1B1E23] hover:bg-[#F7F6F2] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-[#1E3A5F]" />
            <span>
              {overlayMode === 'none'
                ? 'Modern only'
                : activeHistoricMap
                ? `${activeHistoricMap.year} ${activeHistoricMap.city}${
                    overlayMode === 'auto' ? ' (Auto)' : ''
                  }`
                : 'Map Layers'}
            </span>
          </button>

          {showLayerMenu && (
            <div className="absolute top-9 left-0 w-72 bg-white border border-[#D8D4C9] rounded-lg shadow-lg p-3.5 text-xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#1B1E23]">Historic Map Overlay</span>
                <button
                  type="button"
                  onClick={() => setShowLayerMenu(false)}
                  className="text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                  aria-label="Close map layers"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setOverlayMode('auto')}
                  className={`w-full text-left px-2.5 py-1.5 rounded flex items-center justify-between cursor-pointer ${
                    overlayMode === 'auto'
                      ? 'bg-[#EEF2F6] text-[#1E3A5F] font-medium'
                      : 'text-[#1B1E23] hover:bg-[#F7F6F2]'
                  }`}
                >
                  <span>Auto-select by event year</span>
                  {overlayMode === 'auto' && activeHistoricMap && (
                    <span className="font-mono-nums text-[11px]">{activeHistoricMap.year}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setOverlayMode('none')}
                  className={`w-full text-left px-2.5 py-1.5 rounded cursor-pointer ${
                    overlayMode === 'none'
                      ? 'bg-[#EEF2F6] text-[#1E3A5F] font-medium'
                      : 'text-[#1B1E23] hover:bg-[#F7F6F2]'
                  }`}
                >
                  Modern base map only
                </button>

                <div className="pt-1 border-t border-[#E4E1D9] space-y-1 max-h-60 overflow-y-auto">
                  {[...historicMaps]
                    .sort((a, b) => a.year - b.year)
                    .map((hm) => (
                      <button
                        key={hm.id}
                        type="button"
                        onClick={() => {
                          setOverlayMode(hm.id);
                          const map = mapRef.current;
                          if (map) {
                            map.fitBounds(
                              L.latLngBounds(
                                [hm.bounds.south, hm.bounds.west],
                                [hm.bounds.north, hm.bounds.east]
                              ),
                              {padding: [36, 36], maxZoom: Math.max(hm.minZoom, 14)}
                            );
                          }
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer ${
                          overlayMode === hm.id
                            ? 'bg-[#EEF2F6] text-[#1E3A5F] font-medium'
                            : 'text-[#1B1E23] hover:bg-[#F7F6F2]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{hm.title}</div>
                          <div className="text-[10px] text-[#8A8F99] flex items-center gap-1.5">
                            <span>{hm.city}</span>
                            {hm.tileUrlTemplate && (
                              <span className="px-1 rounded bg-[#EEF2F6] text-[#1E3A5F] font-medium">
                                {hm.tms ? 'TMS' : 'XYZ'}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="font-mono-nums text-[11px] shrink-0 text-[#5C616B]">
                          {hm.year}
                        </span>
                      </button>
                    ))}
                </div>
              </div>

              {activeHistoricMap && (
                <div className="pt-2 border-t border-[#E4E1D9] space-y-1.5">
                  <div className="flex items-center justify-between text-[#5C616B]">
                    <span>Overlay opacity</span>
                    <span className="font-mono-nums">{Math.round(overlayOpacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={overlayOpacity}
                    onChange={(e) => setOverlayOpacity(Number(e.target.value))}
                    className="w-full accent-[#1E3A5F] cursor-pointer"
                  />
                </div>
              )}

              <div className="pt-2 border-t border-[#E4E1D9] flex items-center justify-between">
                <span className="text-[#5C616B]">Base map</span>
                <div className="flex items-center gap-1 p-0.5 bg-[#F2F0EA] rounded">
                  <button
                    type="button"
                    onClick={() => setBasemap('positron')}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                      basemap === 'positron'
                        ? 'bg-white text-[#1B1E23] shadow-xs'
                        : 'text-[#5C616B]'
                    }`}
                  >
                    Minimal
                  </button>
                  <button
                    type="button"
                    onClick={() => setBasemap('osm')}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                      basemap === 'osm'
                        ? 'bg-white text-[#1B1E23] shadow-xs'
                        : 'text-[#5C616B]'
                    }`}
                  >
                    Street
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowRoutes((v) => !v)}
          className={`h-8 px-2.5 border rounded-md shadow-sm text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            showRoutes
              ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
              : 'bg-white/95 text-[#1B1E23] border-[#D8D4C9] hover:bg-[#F7F6F2]'
          }`}
          title="Toggle migration route lines"
        >
          <Route className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Routes</span>
        </button>

        <button
          type="button"
          onClick={handleFitAll}
          className="h-8 px-2.5 bg-white/95 border border-[#D8D4C9] rounded-md shadow-sm text-xs font-medium text-[#1B1E23] hover:bg-[#F7F6F2] flex items-center gap-1 whitespace-nowrap cursor-pointer"
          title="Fit all displayed events"
        >
          <Compass className="w-3.5 h-3.5 text-[#5C616B]" />
          <span className="hidden sm:inline">Fit</span>
        </button>
      </div>

      {/* Subtle quick-era caption when historic map is visible */}
      {activeHistoricMap && !openPlace && (
        <div className="absolute top-3 right-3 z-[390] hidden sm:flex items-center gap-2 bg-white/92 backdrop-blur-sm border border-[#D8D4C9] rounded-md px-2.5 py-1.5 text-[11px] text-[#5C616B] shadow-xs">
          <span className="font-mono-nums font-medium text-[#1B1E23]">
            {activeHistoricMap.year}
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate max-w-[160px]">{activeHistoricMap.city}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-nums">{Math.round(overlayOpacity * 100)}%</span>
        </div>
      )}

      {/* Shared Place Events Panel */}
      {openPlace && (
        <aside className="absolute top-13 right-3 bottom-12 z-[410] w-[300px] sm:w-[320px] max-w-[calc(100%-24px)] bg-white border border-[#D8D4C9] rounded-lg shadow-lg flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E4E1D9] flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] text-[#5C616B] font-mono-nums">
                Shared place · {openPlaceEvents.length}{' '}
                {openPlaceEvents.length === 1 ? 'event' : 'events'}
              </div>
              <h3 className="font-display text-base font-semibold text-[#1B1E23] leading-snug mt-0.5 truncate">
                {openPlace.name}
              </h3>
              {openPlace.address && (
                <p className="text-xs text-[#5C616B] truncate">{openPlace.address}</p>
              )}
              {openPlace.lat !== null && openPlace.lon !== null && (
                <p className="text-[11px] font-mono-nums text-[#8A8F99] mt-0.5">
                  {openPlace.lat.toFixed(4)}° N, {Math.abs(openPlace.lon).toFixed(4)}°{' '}
                  {openPlace.lon >= 0 ? 'E' : 'W'}
                </p>
              )}
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {onOpenDossier && (
                <button
                  type="button"
                  onClick={() => onOpenDossier({kind: 'place', id: openPlace.id})}
                  className={`p-1 rounded cursor-pointer ${
                    dossierKeys?.has(`place:${openPlace.id}`)
                      ? 'text-[#7A5416] bg-[#FAF4E8] hover:bg-[#F3E7CE]'
                      : 'text-[#5C616B] hover:text-[#7A5416]'
                  }`}
                  title={
                    dossierKeys?.has(`place:${openPlace.id}`)
                      ? 'Open place dossier'
                      : 'Write place dossier'
                  }
                >
                  <BookOpen className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpenPlaceId(null)}
                className="p-1 text-[#5C616B] hover:text-[#1B1E23] cursor-pointer"
                aria-label="Close place panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#ECEAE3]">
            {openPlaceEvents.map((ev) => {
              const meta = EVENT_TYPE_META[ev.type] || EVENT_TYPE_META.other;
              const isSelected = ev.id === selectedEventId;
              const linkedPeople = ev.personIds
                .map((pid) => personMap.get(pid))
                .filter((p): p is Person => Boolean(p));
              const missingPeople = linkedPeople.filter((p) => !activeSet.has(p.id));

              return (
                <div
                  key={ev.id}
                  onClick={() => onSelectEvent(ev.id)}
                  onDoubleClick={() => onInspectEvent(ev.id)}
                  className={`px-4 py-3 cursor-pointer transition-colors ${
                    isSelected ? 'bg-[#F0F4F8]' : 'hover:bg-[#F9F8F5]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-[#5C616B] flex items-center gap-1.5">
                        <span className="font-medium" style={{color: meta.accent}}>
                          {meta.label}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-nums">
                          {formatEventDate(ev.startDate, ev.endDate)}
                        </span>
                      </div>
                      <div className="text-sm font-medium text-[#1B1E23] mt-0.5 leading-snug">
                        {ev.title}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {onOpenDossier && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenDossier({kind: 'event', id: ev.id});
                          }}
                          className={`p-1 rounded cursor-pointer ${
                            dossierKeys?.has(`event:${ev.id}`)
                              ? 'text-[#7A5416] bg-[#FAF4E8] hover:bg-[#F3E7CE]'
                              : 'text-[#5C616B] hover:text-[#7A5416]'
                          }`}
                          title={
                            dossierKeys?.has(`event:${ev.id}`)
                              ? 'Open event dossier'
                              : 'Write event dossier'
                          }
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectEvent(ev.id);
                        }}
                        className="p-1 text-[#5C616B] hover:text-[#1E3A5F] shrink-0 cursor-pointer"
                        title={role === 'editor' ? 'Edit event' : 'View details'}
                      >
                        {role === 'editor' ? (
                          <Edit3 className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* People attached to this event + one-click Add to map */}
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {linkedPeople.map((p) => {
                      const onMap = activeSet.has(p.id);
                      const hasD = Boolean(dossierKeys?.has(`person:${p.id}`));
                      return onOpenDossier ? (
                        <button
                          key={p.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenDossier({kind: 'person', id: p.id});
                          }}
                          className={`inline-flex items-center gap-1.5 hover:underline cursor-pointer ${
                            hasD ? 'text-[#7A5416] font-medium' : 'text-[#5C616B]'
                          }`}
                          title={hasD ? `Open dossier for ${p.fullName}` : `View dossier for ${p.fullName}`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{backgroundColor: p.colorOverride || p.color}}
                          />
                          <span className={onMap && !hasD ? 'text-[#1B1E23] font-medium' : ''}>
                            {p.givenName} {p.surname}
                          </span>
                          {hasD && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0" />
                          )}
                        </button>
                      ) : (
                        <span
                          key={p.id}
                          className="inline-flex items-center gap-1.5 text-[#5C616B]"
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{backgroundColor: p.colorOverride || p.color}}
                          />
                          <span className={onMap ? 'text-[#1B1E23] font-medium' : ''}>
                            {p.givenName} {p.surname}
                          </span>
                        </span>
                      );
                    })}
                  </div>

                  {missingPeople.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {missingPeople.map((mp) => (
                        <button
                          key={mp.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddPersonToMap(mp.id);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#1E3A5F] bg-[#EEF2F6] hover:bg-[#DFE7F0] rounded cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add {mp.givenName} to map</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="px-4 py-2 border-t border-[#E4E1D9] bg-[#FAF9F6] text-[11px] text-[#5C616B]">
            Double-click any event to {role === 'editor' ? 'edit details' : 'inspect details'}.
          </div>
        </aside>
      )}

      {/* Selected event missing-coordinates quiet banner */}
      {selectedEvent && (!selectedEventPlace || selectedEventPlace.lat === null) && (
        <div className="absolute bottom-4 left-3 z-[400] max-w-xs bg-white/95 border border-[#D8D4C9] rounded-md shadow-sm px-3 py-2 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-[#5C616B] min-w-0">
            <MapPin className="w-3.5 h-3.5 text-[#8A601E] shrink-0" />
            <span className="truncate">
              No coordinates for <strong className="text-[#1B1E23]">{selectedEvent.title}</strong>
            </span>
          </div>
          {role === 'editor' && (
            <button
              type="button"
              onClick={() => onInspectEvent(selectedEvent.id)}
              className="text-[#1E3A5F] font-medium whitespace-nowrap hover:underline cursor-pointer"
            >
              Add
            </button>
          )}
        </div>
      )}

      {/* Empty state if no people selected */}
      {activePersonIds.length === 0 && (
        <div className="absolute inset-0 z-[380] pointer-events-none flex items-center justify-center p-6">
          <div className="bg-white/95 border border-[#D8D4C9] rounded-lg px-5 py-4 text-center max-w-sm shadow-sm">
            <p className="font-display text-base font-semibold text-[#1B1E23]">
              Select an ancestor to map their life
            </p>
            <p className="text-xs text-[#5C616B] mt-1">
              Use the search bar above to add one or more people and inspect their shared places.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
