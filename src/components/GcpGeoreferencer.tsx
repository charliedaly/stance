import {useEffect, useMemo, useRef, useState} from 'react';
import L from 'leaflet';
import {
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Plus,
  RotateCcw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {HistoricMapBounds} from '../types/genealogy';
import {
  fitControlPoints,
  isCompleteGcp,
  renderRectifiedMapDataUrl,
  type GcpFitResult,
  type GcpTransformMode,
  type GroundControlPoint,
} from '../utils/gcpGeoref';

export interface GcpOutput {
  fit: GcpFitResult | null;
  rectifiedDataUrl: string | null;
  pointCount: number;
  completeCount: number;
  points: GroundControlPoint[];
  transformMode: GcpTransformMode;
}

interface GcpGeoreferencerProps {
  imageUrl: string;
  imageTitle: string;
  initialCenter: [number, number];
  cityPresets: Array<{label: string; city: string; bounds: HistoricMapBounds}>;
  opacity: number;
  onChangeOpacity: (next: number) => void;
  onJumpCity: (city: string, bounds: HistoricMapBounds) => void;
  onOutputChange: (output: GcpOutput) => void;
  /** Optional saved points to reload when editing a previously georeferenced map */
  initialPoints?: GroundControlPoint[];
  /** Optional saved transform mode to reload when editing a previously georeferenced map */
  initialTransformMode?: GcpTransformMode;
  /** Change this key whenever opening a different saved map for editing */
  editSessionKey?: string;
}

type PickTarget = 'image' | 'map';

function makePoint(num: number): GroundControlPoint {
  return {
    id: `gcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: `Point ${num}`,
    imgX: null,
    imgY: null,
    lat: null,
    lon: null,
  };
}

function formatResidual(meters: number | undefined): string {
  if (meters === undefined || !Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

export function GcpGeoreferencer({
  imageUrl,
  imageTitle,
  initialCenter,
  cityPresets,
  opacity,
  onChangeOpacity,
  onJumpCity,
  onOutputChange,
  initialPoints,
  initialTransformMode,
  editSessionKey = '',
}: GcpGeoreferencerProps) {
  const [points, setPoints] = useState<GroundControlPoint[]>(() =>
    initialPoints && initialPoints.length > 0
      ? initialPoints.map((p) => ({...p}))
      : [makePoint(1)]
  );
  const [activeId, setActiveId] = useState<string>(() =>
    initialPoints && initialPoints.length > 0 ? initialPoints[0].id : ''
  );
  const [pickTarget, setPickTarget] = useState<PickTarget>('image');
  const [transformMode, setTransformMode] = useState<GcpTransformMode>(
    () => initialTransformMode || 'affine'
  );
  const [showOverlay, setShowOverlay] = useState(true);
  const [imgZoom, setImgZoom] = useState(1);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rectifiedDataUrl, setRectifiedDataUrl] = useState<string | null>(null);
  const [warpError, setWarpError] = useState<string | null>(null);
  const [isWarping, setIsWarping] = useState(false);
  const [baseTileError, setBaseTileError] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<L.ImageOverlay | null>(null);
  const markersRef = useRef<L.Marker[]>([]);
  const imageWrapRef = useRef<HTMLDivElement | null>(null);
  const hasAutoFittedRef = useRef(false);
  const lastSizeRef = useRef<{w: number; h: number}>({w: 0, h: 0});
  const lastImageUrlRef = useRef<string>(imageUrl);
  const lastEditKeyRef = useRef<string>(editSessionKey);
  const lastOutputSigRef = useRef<string>('');

  // Keep activeId always pointing at a valid point
  const effectiveActiveId =
    points.some((p) => p.id === activeId) ? activeId : points[0]?.id || '';
  const activeIndex = points.findIndex((p) => p.id === effectiveActiveId);
  const activePoint = activeIndex >= 0 ? points[activeIndex] : null;

  // Refs for Leaflet click handler closure
  const stateRef = useRef({points, effectiveActiveId, pickTarget});
  stateRef.current = {points, effectiveActiveId, pickTarget};

  // Reload saved control points when opening a saved map for editing, or reset when a new image is loaded
  useEffect(() => {
    const editKeyChanged = lastEditKeyRef.current !== editSessionKey;
    const imageChanged = lastImageUrlRef.current !== imageUrl;
    if (!editKeyChanged && !imageChanged) return;

    lastEditKeyRef.current = editSessionKey;
    lastImageUrlRef.current = imageUrl;
    if (editKeyChanged && initialPoints && initialPoints.length > 0) {
      const cloned = initialPoints.map((p) => ({...p}));
      setPoints(cloned);
      setActiveId(cloned[0].id);
      setTransformMode(initialTransformMode || 'affine');
    } else if (imageChanged || editKeyChanged) {
      const fresh = makePoint(1);
      setPoints([fresh]);
      setActiveId(fresh.id);
      if (initialTransformMode) setTransformMode(initialTransformMode);
    }
    setPickTarget('image');
    setImgZoom(1);
    setRectifiedDataUrl(null);
    setWarpError(null);
    hasAutoFittedRef.current = false;
  }, [imageUrl, editSessionKey, initialPoints, initialTransformMode]);

  // Load HTMLImageElement safely for canvas warping
  useEffect(() => {
    if (!imageUrl) {
      setLoadedImg(null);
      setLoadError(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    if (!imageUrl.startsWith('data:') && !imageUrl.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (!cancelled) {
        setLoadedImg(img);
        setLoadError(null);
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        setLoadedImg(null);
        setLoadError('Could not load image pixels for warping.');
      }
    };
    img.src = imageUrl;
    hasAutoFittedRef.current = false;
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const completePoints = useMemo(() => points.filter(isCompleteGcp), [points]);

  const fit = useMemo(() => {
    try {
      return fitControlPoints(points, transformMode);
    } catch {
      return null;
    }
  }, [points, transformMode]);

  // Run canvas warping asynchronously after a short debounce so clicks and dragging never freeze
  useEffect(() => {
    if (!fit || !loadedImg) {
      setRectifiedDataUrl(null);
      setWarpError(loadError);
      setIsWarping(false);
      return;
    }

    let cancelled = false;
    setIsWarping(true);
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      try {
        const url = renderRectifiedMapDataUrl(loadedImg, fit, 1200);
        if (!cancelled) {
          setRectifiedDataUrl(url);
          setWarpError(null);
          setIsWarping(false);
        }
      } catch (err) {
        if (!cancelled) {
          setRectifiedDataUrl(null);
          const msg = err instanceof Error ? err.message : '';
          setWarpError(
            msg.includes('dimensions') || msg.includes('finite') || msg.includes('aspect')
              ? `Could not warp image: ${msg}`
              : 'This external image blocks pixel warping due to CORS. Upload a local image file to create a warped map.'
          );
          setIsWarping(false);
        }
      }
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [fit, loadedImg, loadError]);

  useEffect(() => {
    const ptsSig = points
      .map(
        (p) =>
          `${p.id}:${p.label}:${p.imgX ?? ''}:${p.imgY ?? ''}:${p.lat ?? ''}:${p.lon ?? ''}`
      )
      .join(';');
    const sig = `${fit ? `${fit.mode}:${fit.rmsMeters.toFixed(1)}:${fit.bounds.north.toFixed(6)}:${fit.bounds.south.toFixed(6)}:${fit.bounds.west.toFixed(6)}:${fit.bounds.east.toFixed(6)}` : 'none'}|${rectifiedDataUrl ? rectifiedDataUrl.length : 0}|${transformMode}|${ptsSig}`;
    if (lastOutputSigRef.current === sig) return;
    lastOutputSigRef.current = sig;
    onOutputChange({
      fit,
      rectifiedDataUrl,
      pointCount: points.length,
      completeCount: completePoints.length,
      points: points.map((p) => ({...p})),
      transformMode,
    });
  }, [fit, rectifiedDataUrl, points, completePoints.length, transformMode, onOutputChange]);

  // Helper to apply a pick and advance cleanly in a single React update batch
  const applyPickAndAdvance = (
    base: GroundControlPoint[],
    targetId: string,
    picked: PickTarget,
    patch: Partial<GroundControlPoint>
  ) => {
    const updatedPoints = base.map((p) => (p.id === targetId ? {...p, ...patch} : p));
    const pt = updatedPoints.find((p) => p.id === targetId);
    if (!pt) return;

    if (picked === 'image' && pt.lat === null) {
      setPoints(updatedPoints);
      setActiveId(targetId);
      setPickTarget('map');
      return;
    }
    if (picked === 'map' && pt.imgX === null) {
      setPoints(updatedPoints);
      setActiveId(targetId);
      setPickTarget('image');
      return;
    }

    // Both halves of this point are now set — jump to next incomplete point, or add a fresh one
    const nextIncomplete = updatedPoints.find(
      (p) => p.id !== targetId && (p.imgX === null || p.lat === null)
    );
    if (nextIncomplete) {
      setPoints(updatedPoints);
      setActiveId(nextIncomplete.id);
      setPickTarget(nextIncomplete.imgX === null ? 'image' : 'map');
    } else {
      const fresh = makePoint(updatedPoints.length + 1);
      setPoints([...updatedPoints, fresh]);
      setActiveId(fresh.id);
      setPickTarget('image');
    }
  };

  // Initialize Leaflet modern reference map
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const safeLat = Number.isFinite(initialCenter[0]) ? initialCenter[0] : 51.509;
    const safeLon = Number.isFinite(initialCenter[1]) ? initialCenter[1] : -0.12;

    const map = L.map(container, {
      center: [safeLat, safeLon],
      zoom: 12,
      attributionControl: true,
    });

    const baseLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    });
    baseLayer.on('tileload', () => setBaseTileError(false));
    baseLayer.on('tileerror', () => setBaseTileError(true));
    baseLayer.addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (!Number.isFinite(e.latlng.lat) || !Number.isFinite(e.latlng.lng)) return;
      const {points: curPts, effectiveActiveId: curId} = stateRef.current;
      let targetId = curId;
      let base = curPts;
      if (!targetId || !base.some((p) => p.id === targetId)) {
        const fresh = makePoint(base.length + 1);
        base = [...base, fresh];
        targetId = fresh.id;
      }
      applyPickAndAdvance(base, targetId, 'map', {
        lat: Number(e.latlng.lat.toFixed(6)),
        lon: Number(e.latlng.lng.toFixed(6)),
      });
    });

    mapRef.current = map;
    lastSizeRef.current = {w: container.clientWidth, h: container.clientHeight};

    // Ensure tiles size correctly after tab/mode transitions
    const initTimer = window.setTimeout(() => {
      map.invalidateSize({animate: false});
    }, 120);

    // Guard ResizeObserver to avoid flex height feedback loops
    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      if (
        Math.abs(rect.width - lastSizeRef.current.w) > 1 ||
        Math.abs(rect.height - lastSizeRef.current.h) > 1
      ) {
        lastSizeRef.current = {w: rect.width, h: rect.height};
        map.invalidateSize({animate: false});
      }
    });
    obs.observe(container);

    return () => {
      window.clearTimeout(initTimer);
      obs.disconnect();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
      markersRef.current = [];
    };
  }, []);

  // Update rectified overlay on the Leaflet map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (overlayRef.current) {
      map.removeLayer(overlayRef.current);
      overlayRef.current = null;
    }

    if (!showOverlay || !fit || !rectifiedDataUrl) return;
    const {north, south, west, east} = fit.bounds;
    if (
      ![north, south, west, east].every(Number.isFinite) ||
      north <= south ||
      east <= west
    ) {
      return;
    }

    const llb = L.latLngBounds([south, west], [north, east]);
    const ov = L.imageOverlay(rectifiedDataUrl, llb, {
      opacity,
      interactive: false,
    }).addTo(map);
    overlayRef.current = ov;

    if (!hasAutoFittedRef.current) {
      hasAutoFittedRef.current = true;
      map.fitBounds(llb, {padding: [28, 28], maxZoom: 16});
    }
  }, [showOverlay, fit, rectifiedDataUrl]);

  useEffect(() => {
    if (overlayRef.current) {
      overlayRef.current.setOpacity(opacity);
    }
  }, [opacity]);

  // Keep draggable numbered markers synced with control points
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const m of markersRef.current) {
      map.removeLayer(m);
    }
    markersRef.current = [];

    points.forEach((p, idx) => {
      if (p.lat === null || p.lon === null) return;
      const isActive = p.id === effectiveActiveId;
      const complete = isCompleteGcp(p);
      const bg = isActive ? '#8C3B3B' : complete ? '#1E3A5F' : '#B08D57';
      const icon = L.divIcon({
        className: 'gcp-marker-icon',
        html: `<div style="width:24px;height:24px;border-radius:999px;background:${bg};color:#fff;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;cursor:grab;font-family:monospace;">${idx + 1}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const marker = L.marker([p.lat, p.lon], {
        draggable: true,
        icon,
        zIndexOffset: isActive ? 500 : 100,
      }).addTo(map);

      marker.bindTooltip(`${idx + 1}. ${p.label}`, {
        direction: 'top',
        offset: [0, -12],
      });

      marker.on('click', () => {
        setActiveId(p.id);
      });

      marker.on('dragend', () => {
        const ll = marker.getLatLng();
        setPoints((prev) =>
          prev.map((item) =>
            item.id === p.id
              ? {
                  ...item,
                  lat: Number(ll.lat.toFixed(6)),
                  lon: Number(ll.lng.toFixed(6)),
                }
              : item
          )
        );
      });

      markersRef.current.push(marker);
    });
  }, [points, effectiveActiveId]);

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = imageWrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    let targetId = effectiveActiveId;
    let base = points;
    if (!targetId || !base.some((p) => p.id === targetId)) {
      const fresh = makePoint(base.length + 1);
      base = [...base, fresh];
      targetId = fresh.id;
    }

    applyPickAndAdvance(base, targetId, 'image', {
      imgX: Number(nx.toFixed(5)),
      imgY: Number(ny.toFixed(5)),
    });
  };

  const handleFitOverlay = () => {
    const map = mapRef.current;
    if (!map || !fit) return;
    const {north, south, west, east} = fit.bounds;
    if (
      ![north, south, west, east].every(Number.isFinite) ||
      north <= south ||
      east <= west
    ) {
      return;
    }
    map.fitBounds(L.latLngBounds([south, west], [north, east]), {padding: [28, 28]});
  };

  const rmsBadgeClass = !fit
    ? 'text-[#5C616B] bg-[#F2F0EA] border-[#E4E1D9]'
    : fit.rmsMeters < 35
      ? 'text-[#2B6247] bg-[#F0F7F3] border-[#C5DDD0]'
      : fit.rmsMeters < 180
        ? 'text-[#7A5416] bg-[#FAF4E8] border-[#D4B982]'
        : 'text-[#8C3B3B] bg-[#FDF2F2] border-[#F2D1D1]';

  return (
    <div className="space-y-4">
      {/* Control strip: active guidance + transform method + RMS error */}
      <div className="bg-white border border-[#E4E1D9] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#EEF2F6] text-[#1E3A5F] font-medium">
            <Crosshair className="w-3.5 h-3.5" />
            {activePoint ? (
              <span>
                Point #{activeIndex + 1} ({activePoint.label}):{' '}
                {pickTarget === 'image'
                  ? 'click landmark on the image'
                  : 'click matching spot on the modern map'}
              </span>
            ) : (
              <span>Click “+ Add point” to begin</span>
            )}
          </span>

          <span className={`px-2 py-1 rounded border font-mono-nums text-[11px] ${rmsBadgeClass}`}>
            {isWarping
              ? 'Updating warp…'
              : fit
                ? `${completePoints.length} pts · RMS error ${formatResidual(fit.rmsMeters)}${
                    fit.mode !== transformMode ? ' (affine fallback)' : ''
                  }`
                : `${completePoints.length}/3 points matched`}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center p-0.5 bg-[#F2F0EA] rounded border border-[#E4E1D9]">
            <button
              type="button"
              onClick={() => setTransformMode('affine')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                transformMode === 'affine'
                  ? 'bg-white text-[#1E3A5F] shadow-xs'
                  : 'text-[#5C616B] hover:text-[#1B1E23]'
              }`}
              title="Linear fit: best for clean flat scans (3+ points)"
            >
              Affine (3+)
            </button>
            <button
              type="button"
              onClick={() => setTransformMode('tps')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                transformMode === 'tps'
                  ? 'bg-white text-[#1E3A5F] shadow-xs'
                  : 'text-[#5C616B] hover:text-[#1B1E23]'
              }`}
              title="Rubber-sheet warp: bends locally to hit every point (4+ points)"
            >
              Rubber-sheet (4+)
            </button>
          </div>
        </div>
      </div>

      {warpError && (
        <div className="px-4 py-2 rounded-md border border-[#F2D1D1] bg-[#FDF2F2] text-xs text-[#8C3B3B]">
          {warpError}
        </div>
      )}

      {/* Side-by-side matching canvases */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left: Zoomable source image preserving exact aspect ratio */}
        <section className="bg-white border border-[#E4E1D9] rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[#E4E1D9] flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                1. Historic image
              </h2>
              <p className="text-[11px] text-[#5C616B]">
                Zoom in for precision, then click recognizable junctions or buildings.
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setImgZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                className="h-7 w-7 rounded border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] inline-flex items-center justify-center cursor-pointer"
                title="Zoom out"
                aria-label="Zoom out image"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono-nums text-[#5C616B] w-11 text-center">
                {Math.round(imgZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setImgZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
                className="h-7 w-7 rounded border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] inline-flex items-center justify-center cursor-pointer"
                title="Zoom in"
                aria-label="Zoom in image"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {imgZoom !== 1 && (
                <button
                  type="button"
                  onClick={() => setImgZoom(1)}
                  className="h-7 px-2 rounded border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[10px] text-[#5C616B] cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="h-[440px] overflow-auto bg-[#EAE6DD] p-3 flex items-start justify-center">
            <div
              ref={imageWrapRef}
              onClick={handleImageClick}
              style={{width: `${imgZoom * 100}%`}}
              className={`relative inline-block shrink-0 select-none ${
                pickTarget === 'image' ? 'cursor-crosshair ring-2 ring-[#8C3B3B]/40' : 'cursor-crosshair'
              }`}
            >
              <img
                src={imageUrl}
                alt={imageTitle}
                draggable={false}
                className="block w-full h-auto rounded-sm shadow-xs pointer-events-none"
              />
              {points.map((p, idx) => {
                if (p.imgX === null || p.imgY === null) return null;
                const isActive = p.id === effectiveActiveId;
                const complete = isCompleteGcp(p);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveId(p.id);
                    }}
                    style={{left: `${p.imgX * 100}%`, top: `${p.imgY * 100}%`}}
                    title={`${idx + 1}. ${p.label}`}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-[11px] font-mono-nums font-bold text-white border-2 border-white shadow-md flex items-center justify-center cursor-pointer transition-transform ${
                      isActive
                        ? 'bg-[#8C3B3B] scale-115 z-20'
                        : complete
                          ? 'bg-[#1E3A5F] z-10'
                          : 'bg-[#B08D57] z-10'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right: Modern reference map + transparency viewer */}
        <section className="bg-white border border-[#E4E1D9] rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[#E4E1D9] space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                  2. Modern map &amp; transparency viewer
                </h2>
                <p className="text-[11px] text-[#5C616B]">
                  Click matching spots or drag numbered pins to fine-tune alignment.
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {cityPresets.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      onJumpCity(preset.city, preset.bounds);
                      mapRef.current?.fitBounds(
                        L.latLngBounds(
                          [preset.bounds.south, preset.bounds.west],
                          [preset.bounds.north, preset.bounds.east]
                        ),
                        {padding: [20, 20]}
                      );
                    }}
                    className="h-6 px-2 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EFECE4] text-[10px] text-[#1B1E23] cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 flex-wrap pt-1 border-t border-[#EFECE5] text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!fit || !rectifiedDataUrl}
                  onClick={() => setShowOverlay((v) => !v)}
                  className={`h-7 px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    showOverlay && fit
                      ? 'bg-[#EEF2F6] border-[#1E3A5F] text-[#1E3A5F]'
                      : 'bg-white border-[#D8D4C9] text-[#5C616B]'
                  }`}
                >
                  {showOverlay ? (
                    <Eye className="w-3.5 h-3.5" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5" />
                  )}
                  <span>{showOverlay ? 'Overlay on' : 'Overlay off'}</span>
                </button>
                {fit && (
                  <button
                    type="button"
                    onClick={handleFitOverlay}
                    className="h-7 px-2 rounded border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[11px] text-[#5C616B] inline-flex items-center gap-1 cursor-pointer"
                    title="Fit map to warped image"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>Fit</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#5C616B]">Transparency</span>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={opacity}
                  onChange={(e) => onChangeOpacity(Number(e.target.value))}
                  className="w-24 accent-[#1E3A5F] cursor-pointer"
                />
                <span className="font-mono-nums text-[11px] w-9 text-right">
                  {Math.round(opacity * 100)}%
                </span>
              </div>
            </div>
          </div>

          <div className="relative h-[440px] w-full bg-[#ECEAE3] overflow-hidden">
            {/* Keep mapContainerRef className strictly static so React never overwrites Leaflet's internal classes */}
            <div ref={mapContainerRef} className="h-full w-full relative z-0 bg-[#ECEAE3]" />
            {pickTarget === 'map' && (
              <div className="absolute inset-0 z-[500] pointer-events-none ring-2 ring-inset ring-[#8C3B3B]/55" />
            )}
            {baseTileError && (
              <div className="absolute bottom-2 left-2 right-2 z-[500] pointer-events-none px-2.5 py-1.5 rounded bg-white/92 border border-[#D8D4C9] text-[11px] text-[#7A5416] shadow-xs">
                Base map tiles could not be loaded (check internet access or ad-blocker). Clicking coordinates still works.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Control Points table */}
      <section className="bg-white border border-[#E4E1D9] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#E4E1D9] flex items-center justify-between gap-3 flex-wrap">
          <h3 className="font-display text-sm font-semibold text-[#1B1E23]">
            Control points ({completePoints.length} complete / {points.length} total)
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const fresh = makePoint(points.length + 1);
                setPoints((prev) => [...prev, fresh]);
                setActiveId(fresh.id);
                setPickTarget('image');
              }}
              className="h-7 px-2.5 rounded border border-[#1E3A5F] bg-white hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Add point</span>
            </button>
            {points.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const fresh = makePoint(1);
                  setPoints([fresh]);
                  setActiveId(fresh.id);
                  setPickTarget('image');
                  hasAutoFittedRef.current = false;
                }}
                className="h-7 px-2.5 rounded border border-[#E4E1D9] bg-white hover:bg-[#FAF9F5] text-[#5C616B] text-[11px] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear all</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#FAF9F5] border-b border-[#EFECE5] text-[11px] text-[#5C616B]">
              <tr>
                <th className="py-2 px-3 w-10">#</th>
                <th className="py-2 px-3">Landmark label</th>
                <th className="py-2 px-3">Image point</th>
                <th className="py-2 px-3">Map lat / lon</th>
                <th
                  className="py-2 px-3 text-right"
                  title="Alignment offset per point, calculated once 3+ points are matched"
                >
                  Offset
                </th>
                <th className="py-2 px-3 w-12" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE5]">
              {points.map((p, idx) => {
                const isActive = p.id === effectiveActiveId;
                const residual = fit?.residualsById[p.id];
                return (
                  <tr
                    key={p.id}
                    className={isActive ? 'bg-[#FAF4E8]/60' : 'hover:bg-[#FAF9F5]'}
                  >
                    <td className="py-2 px-3 font-mono-nums font-semibold">
                      <span
                        className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] text-white ${
                          isActive
                            ? 'bg-[#8C3B3B]'
                            : isCompleteGcp(p)
                              ? 'bg-[#1E3A5F]'
                              : 'bg-[#B08D57]'
                        }`}
                      >
                        {idx + 1}
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={p.label}
                        onChange={(e) =>
                          setPoints((prev) =>
                            prev.map((item) =>
                              item.id === p.id ? {...item, label: e.target.value} : item
                            )
                          )
                        }
                        className="w-full max-w-[200px] h-7 px-2 bg-white border border-[#D8D4C9] rounded text-xs focus:outline-none focus:ring-1 focus:ring-[#1E3A5F]"
                      />
                    </td>
                    <td className="py-2 px-3 font-mono-nums">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveId(p.id);
                          setPickTarget('image');
                        }}
                        className={`h-6 px-2 rounded border text-[11px] cursor-pointer ${
                          isActive && pickTarget === 'image'
                            ? 'bg-[#8C3B3B] text-white border-[#8C3B3B]'
                            : p.imgX !== null
                              ? 'bg-white border-[#D8D4C9] text-[#1B1E23] hover:bg-[#EEF2F6]'
                              : 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416]'
                        }`}
                      >
                        {p.imgX !== null && p.imgY !== null
                          ? `${Math.round(p.imgX * 100)}%, ${Math.round(p.imgY * 100)}%`
                          : 'Pick image'}
                      </button>
                    </td>
                    <td className="py-2 px-3 font-mono-nums">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveId(p.id);
                          setPickTarget('map');
                        }}
                        className={`h-6 px-2 rounded border text-[11px] cursor-pointer ${
                          isActive && pickTarget === 'map'
                            ? 'bg-[#8C3B3B] text-white border-[#8C3B3B]'
                            : p.lat !== null
                              ? 'bg-white border-[#D8D4C9] text-[#1B1E23] hover:bg-[#EEF2F6]'
                              : 'bg-[#FAF4E8] border-[#D4B982] text-[#7A5416]'
                        }`}
                      >
                        {p.lat !== null && p.lon !== null
                          ? `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`
                          : 'Pick map'}
                      </button>
                    </td>
                    <td className="py-2 px-3 text-right font-mono-nums text-[11px] text-[#5C616B]">
                      {formatResidual(residual)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setPoints((prev) => {
                            const remaining = prev.filter((item) => item.id !== p.id);
                            return remaining.length > 0 ? remaining : [makePoint(1)];
                          })
                        }
                        className="p-1 text-[#8A8F99] hover:text-[#8C3B3B] cursor-pointer"
                        aria-label={`Remove point ${idx + 1}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
