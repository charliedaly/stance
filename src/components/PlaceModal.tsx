import {useEffect, useRef, useState} from 'react';
import L from 'leaflet';
import {BookOpen, Crosshair, Layers, MapPin, X} from 'lucide-react';
import type {HistoricMapLayer, Place} from '../types/genealogy';

interface PlaceModalProps {
  place: Place;
  historicMaps: HistoricMapLayer[];
  isGrampsConnected: boolean;
  hasDossier?: boolean;
  onOpenDossier?: () => void;
  onSave: (updated: Place) => void;
  onClose: () => void;
}

export function PlaceModal({
  place,
  historicMaps,
  isGrampsConnected,
  hasDossier = false,
  onOpenDossier,
  onSave,
  onClose,
}: PlaceModalProps) {
  const [name, setName] = useState(place.name);
  const [region, setRegion] = useState(place.region || '');
  const [latStr, setLatStr] = useState(
    place.lat !== null ? String(place.lat) : ''
  );
  const [lonStr, setLonStr] = useState(
    place.lon !== null ? String(place.lon) : ''
  );
  const [overlayId, setOverlayId] = useState<string>('none');
  const [error, setError] = useState<string | null>(null);

  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const overlayRef = useRef<L.ImageOverlay | L.TileLayer | null>(null);

  const parsedLat = latStr.trim() === '' ? null : Number(latStr);
  const parsedLon = lonStr.trim() === '' ? null : Number(lonStr);
  const hasValidCoords =
    parsedLat !== null &&
    parsedLon !== null &&
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLon) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLon >= -180 &&
    parsedLon <= 180;

  useEffect(() => {
    setName(place.name);
    setRegion(place.region || '');
    setLatStr(place.lat !== null ? String(place.lat) : '');
    setLonStr(place.lon !== null ? String(place.lon) : '');
    setError(null);
  }, [place.id]);

  // Initialize interactive Leaflet coordinate picker
  useEffect(() => {
    if (!mapDivRef.current || mapRef.current) return;

    const initialCenter: [number, number] =
      place.lat !== null && place.lon !== null
        ? [place.lat, place.lon]
        : [51.8985, -8.4756]; // Cork city centre fallback when missing coords
    const initialZoom = place.lat !== null && place.lon !== null ? 15 : 12;

    const map = L.map(mapDivRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      zIndex: 0,
    }).addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      setLatStr(e.latlng.lat.toFixed(6));
      setLonStr(e.latlng.lng.toFixed(6));
      setError(null);
    });

    mapRef.current = map;
    const obs = new ResizeObserver(() => map.invalidateSize({animate: false}));
    obs.observe(mapDivRef.current);

    return () => {
      obs.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  // Keep draggable pin synced with lat/lon inputs
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!hasValidCoords || parsedLat === null || parsedLon === null) {
      if (markerRef.current) {
        map.removeLayer(markerRef.current);
        markerRef.current = null;
      }
      return;
    }

    if (markerRef.current) {
      markerRef.current.setLatLng([parsedLat, parsedLon]);
    } else {
      const marker = L.marker([parsedLat, parsedLon], {
        draggable: true,
        icon: L.divIcon({
          className: 'chronoatlas-marker',
          html: '<div style="width:22px;height:22px;border-radius:999px;background:#1E3A5F;border:3px solid #FFFFFF;box-shadow:0 3px 10px rgba(27,30,35,0.38);cursor:grab;"></div>',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        }),
      }).addTo(map);

      marker.on('dragend', () => {
        const ll = marker.getLatLng();
        setLatStr(ll.lat.toFixed(6));
        setLonStr(ll.lng.toFixed(6));
        setError(null);
      });
      markerRef.current = marker;
    }
  }, [hasValidCoords, parsedLat, parsedLon]);

  // Optional historic overlay inside the coordinate picker (e.g. Cork slippy tiles!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (overlayRef.current) {
      map.removeLayer(overlayRef.current);
      overlayRef.current = null;
    }

    if (overlayId === 'none') return;
    const layerMeta = historicMaps.find((m) => m.id === overlayId);
    if (!layerMeta) return;

    const llb = L.latLngBounds(
      [layerMeta.bounds.south, layerMeta.bounds.west],
      [layerMeta.bounds.north, layerMeta.bounds.east]
    );

    if (layerMeta.tileUrlTemplate) {
      overlayRef.current = L.tileLayer(layerMeta.tileUrlTemplate, {
        opacity: 0.72,
        minZoom: layerMeta.minZoom,
        maxZoom: layerMeta.maxZoom,
        bounds: llb,
        tms: Boolean(layerMeta.tms),
        zIndex: 10,
        attribution: layerMeta.attribution,
      }).addTo(map);
    } else if (layerMeta.imageUrl) {
      overlayRef.current = L.imageOverlay(layerMeta.imageUrl, llb, {
        opacity: 0.72,
        interactive: false,
        crossOrigin: true,
        zIndex: 10,
      }).addTo(map);
    }
    map.fitBounds(llb, {padding: [28, 28], maxZoom: 15});
  }, [overlayId, historicMaps]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map || !hasValidCoords || parsedLat === null || parsedLon === null) return;
    map.flyTo([parsedLat, parsedLon], Math.max(map.getZoom(), 15), {duration: 0.4});
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Place name is required.');
      return;
    }
    const clearing = latStr.trim() === '' && lonStr.trim() === '';
    if (!clearing && !hasValidCoords) {
      setError('Enter both a valid latitude (−90 to 90) and longitude (−180 to 180), or clear both.');
      return;
    }
    onSave({
      ...place,
      name: name.trim(),
      region: region.trim() || undefined,
      lat: clearing ? null : Number(parsedLat!.toFixed(6)),
      lon: clearing ? null : Number(parsedLon!.toFixed(6)),
    });
  };

  return (
    <div
      className="fixed inset-0 z-[1050] bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#D8D4C9] rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#E4E1D9] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-[#1B1E23] flex items-center gap-2 truncate">
              <MapPin className="w-4 h-4 text-[#1E3A5F] shrink-0" />
              <span className="truncate">Edit location coordinates</span>
            </h2>
            <p className="text-xs text-[#5C616B]">
              Click the map or drag the pin to position this place precisely.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenDossier && (
              <button
                type="button"
                onClick={onOpenDossier}
                className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  hasDossier
                    ? 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416] hover:bg-[#F3E7CE]'
                    : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#FAF9F5]'
                }`}
                title="Open place dossier"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Dossier</span>
                {hasDossier && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#B08D57]" aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-[#5C616B] hover:text-[#1B1E23] hover:bg-[#F7F6F2] cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[#5C616B] mb-1">Place name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>
            <div>
              <label className="block text-[#5C616B] mb-1">Region (optional)</label>
              <input
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-[#5C616B] mb-1">Latitude</label>
              <input
                type="text"
                inputMode="decimal"
                value={latStr}
                onChange={(e) => setLatStr(e.target.value)}
                placeholder="51.898500"
                className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>
            <div>
              <label className="block text-[#5C616B] mb-1">Longitude</label>
              <input
                type="text"
                inputMode="decimal"
                value={lonStr}
                onChange={(e) => setLonStr(e.target.value)}
                placeholder="-8.475600"
                className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!hasValidCoords}
                onClick={handleRecenter}
                className="flex-1 h-9 px-2.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] disabled:opacity-40 font-medium text-[#1B1E23] inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5 text-[#1E3A5F]" />
                <span>Center</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLatStr('');
                  setLonStr('');
                }}
                className="h-9 px-2.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FDF2F2] hover:text-[#8C3B3B] text-[#5C616B] cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[#5C616B] inline-flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#1E3A5F]" />
                <span>Reference map overlay</span>
              </span>
              <select
                value={overlayId}
                onChange={(e) => setOverlayId(e.target.value)}
                className="h-7 px-2 border border-[#D8D4C9] rounded bg-white text-[11px] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              >
                <option value="none">OpenStreetMap only</option>
                {[...historicMaps]
                  .sort((a, b) => a.year - b.year)
                  .map((hm) => (
                    <option key={hm.id} value={hm.id}>
                      {hm.year} · {hm.title} ({hm.city})
                    </option>
                  ))}
              </select>
            </div>
            <div
              ref={mapDivRef}
              className="w-full h-[300px] rounded-lg border border-[#D8D4C9] bg-[#ECEAE3] overflow-hidden cursor-crosshair"
            />
          </div>

          {error && (
            <div className="px-3 py-2 rounded-md border border-[#F2D1D1] bg-[#FDF2F2] text-[#8C3B3B]">
              {error}
            </div>
          )}

          <div className="pt-2 border-t border-[#E4E1D9] flex items-center justify-between gap-3">
            <span className="text-[11px] text-[#5C616B]">
              {isGrampsConnected
                ? 'Saves directly back to Gramps Web.'
                : 'Saves locally now (queues for Gramps on reconnect).'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] font-medium text-[#1B1E23] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white font-medium cursor-pointer"
              >
                Save location
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
