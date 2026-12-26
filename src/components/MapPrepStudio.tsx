import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import L from 'leaflet';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Download,
  FolderTree,
  Globe,
  Image as ImageIcon,
  Maximize2,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type {HistoricMapBounds, HistoricMapLayer} from '../types/genealogy';
import {computeTileCoverage, sliceMapToSlippyZip} from '../utils/geoTiles';
import type {GcpTransformMode, GroundControlPoint} from '../utils/gcpGeoref';
import {GcpGeoreferencer, type GcpOutput} from './GcpGeoreferencer';

interface MapPrepStudioProps {
  historicMaps: HistoricMapLayer[];
  onPublishHistoricMap: (layer: HistoricMapLayer) => void;
  onDeleteHistoricMap?: (id: string) => void;
  onViewInAtlas?: (id: string) => void;
}

type CornerKey = 'nw' | 'ne' | 'se' | 'sw';
type StudioMode = 'image' | 'tiles';
type ImageGeorefMethod = 'gcp' | 'corners';

const CORNER_LABELS: Record<CornerKey, string> = {
  nw: 'NW (Top-Left)',
  ne: 'NE (Top-Right)',
  se: 'SE (Bottom-Right)',
  sw: 'SW (Bottom-Left)',
};

const CITY_BOUNDS_PRESETS: Array<{
  label: string;
  city: string;
  bounds: HistoricMapBounds;
}> = [
  {
    label: 'Cork',
    city: 'Cork',
    bounds: {north: 51.94, south: 51.85, west: -8.56, east: -8.38},
  },
  {
    label: 'London',
    city: 'London',
    bounds: {north: 51.541, south: 51.477, west: -0.184, east: -0.056},
  },
  {
    label: 'Dublin',
    city: 'Dublin',
    bounds: {north: 53.41, south: 53.29, west: -6.38, east: -6.16},
  },
];

const CADDY_SNIPPET = `handle_path /maps/* {
    root * /srv/maps
    @options method OPTIONS
    handle @options {
        header Access-Control-Allow-Origin "*"
        header Access-Control-Allow-Methods "GET, OPTIONS"
        header Access-Control-Allow-Private-Network "true"
        respond "" 204
    }
    header Access-Control-Allow-Origin "*"
    header Access-Control-Allow-Private-Network "true"
    file_server
}`;

function validateTileTemplate(raw: string): {ok: true; url: string} | {ok: false; error: string} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {ok: false, error: 'Enter a tile URL template (e.g. https://localhost/maps/cork/{z}/{x}/{y}.png).'};
  }
  if (!trimmed.includes('{z}') || !trimmed.includes('{x}') || !trimmed.includes('{y}')) {
    return {ok: false, error: 'Tile URL must include {z}, {x}, and {y} placeholders.'};
  }
  const probe = trimmed
    .replace(/\{z\}/g, '12')
    .replace(/\{x\}/g, '1950')
    .replace(/\{y\}/g, '1340')
    .replace(/\{s\}/g, 'a')
    .replace(/\{r\}/g, '');
  try {
    const parsed = new URL(probe);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {ok: false, error: 'Tile URL must start with http:// or https://.'};
    }
  } catch {
    return {ok: false, error: 'Tile URL is not a valid http:// or https:// address.'};
  }
  return {ok: true, url: trimmed};
}

async function encodeCompactImageUrl(
  url: string,
  maxSide = 1024,
  quality = 0.72
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('load failed'));
    el.src = url;
  });
  const scale = Math.min(1, maxSide / Math.max(1, img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

export function MapPrepStudio({
  historicMaps,
  onPublishHistoricMap,
  onDeleteHistoricMap,
  onViewInAtlas,
}: MapPrepStudioProps) {
  const [mode, setMode] = useState<StudioMode>('tiles');

  const imageScans = useMemo(
    () => historicMaps.filter((m) => Boolean(m.imageUrl)),
    [historicMaps]
  );
  const customLayers = useMemo(
    () => historicMaps.filter((m) => Boolean(m.isCustom)),
    [historicMaps]
  );

  // --- Single-image georeferencing state ---
  const [selectedSourceId, setSelectedSourceId] = useState<string>(
    imageScans[0]?.id || ''
  );
  const [customImageUrl, setCustomImageUrl] = useState<string | null>(null);
  const [title, setTitle] = useState('Victorian Copperplate Plan of Central London');
  const [city, setCity] = useState('London');
  const [year, setYear] = useState(1862);
  const [attribution, setAttribution] = useState('Personal Archive');
  const [bounds, setBounds] = useState<HistoricMapBounds>({
    north: 51.541,
    south: 51.477,
    west: -0.184,
    east: -0.056,
  });
  const [minZoom, setMinZoom] = useState(12);
  const [maxZoom, setMaxZoom] = useState(14);
  const [opacity, setOpacity] = useState(0.72);
  const [activeCorner, setActiveCorner] = useState<CornerKey>('nw');
  const [corners, setCorners] = useState<Record<CornerKey, [number, number]>>({
    nw: [0.03, 0.04],
    ne: [0.97, 0.04],
    se: [0.97, 0.96],
    sw: [0.03, 0.96],
  });

  const [imageGeorefMethod, setImageGeorefMethod] = useState<ImageGeorefMethod>('gcp');
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [editingInitialPoints, setEditingInitialPoints] = useState<GroundControlPoint[] | undefined>(
    undefined
  );
  const [editingInitialTransformMode, setEditingInitialTransformMode] = useState<
    GcpTransformMode | undefined
  >(undefined);
  const [editSessionKey, setEditSessionKey] = useState<string>('');
  const [gcpOutput, setGcpOutput] = useState<GcpOutput>({
    fit: null,
    rectifiedDataUrl: null,
    pointCount: 0,
    completeCount: 0,
    points: [],
    transformMode: 'affine',
  });
  const handleGcpOutputChange = useCallback((out: GcpOutput) => {
    setGcpOutput(out);
    if (out.fit) {
      const nextN = Number(out.fit.bounds.north.toFixed(6));
      const nextS = Number(out.fit.bounds.south.toFixed(6));
      const nextW = Number(out.fit.bounds.west.toFixed(6));
      const nextE = Number(out.fit.bounds.east.toFixed(6));
      setBounds((prev) =>
        prev.north === nextN &&
        prev.south === nextS &&
        prev.west === nextW &&
        prev.east === nextE
          ? prev
          : {north: nextN, south: nextS, west: nextW, east: nextE}
      );
    }
  }, []);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{done: number; total: number} | null>(
    null
  );
  const [message, setMessage] = useState<{kind: 'ok' | 'err'; text: string} | null>(null);

  // --- External slippy tile URL state ---
  const [tileTitle, setTileTitle] = useState('Historic Cork Slippy Map');
  const [tileCity, setTileCity] = useState('Cork');
  const [tileYear, setTileYear] = useState(1900);
  const [tileAttribution, setTileAttribution] = useState('Personal Archive');
  const [tileUrl, setTileUrl] = useState('https://localhost/maps/cork/{z}/{x}/{y}.png');
  const [tileTms, setTileTms] = useState(false);
  const [tileMinZoom, setTileMinZoom] = useState(10);
  const [tileMaxZoom, setTileMaxZoom] = useState(18);
  const [tileOpacity, setTileOpacity] = useState(0.75);
  const [tileBounds, setTileBounds] = useState<HistoricMapBounds>({
    north: 51.94,
    south: 51.85,
    west: -8.56,
    east: -8.38,
  });
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [tileStats, setTileStats] = useState<{
    loaded: number;
    errors: number;
    sampleErrorUrl?: string;
  }>({
    loaded: 0,
    errors: 0,
  });
  const [showCaddySnippet, setShowCaddySnippet] = useState(false);
  const [copiedCaddy, setCopiedCaddy] = useState(false);

  // Single-image preview refs
  const studioScrollRef = useRef<HTMLDivElement | null>(null);
  const previewMapRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<L.ImageOverlay | null>(null);
  const imageBoxRef = useRef<HTMLDivElement | null>(null);

  // Slippy-tile preview refs
  const tilePreviewMapRef = useRef<HTMLDivElement | null>(null);
  const tileLeafletRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const tileBoundsRectRef = useRef<L.Rectangle | null>(null);

  const activeImageUrl = useMemo(() => {
    if (customImageUrl) return customImageUrl;
    const found = imageScans.find((m) => m.id === selectedSourceId);
    return found?.imageUrl || imageScans[0]?.imageUrl || '';
  }, [customImageUrl, selectedSourceId, imageScans]);

  // Track any created object URL so we can cleanly revoke it on replace/unmount
  const customBlobUrlRef = useRef<string | null>(null);
  const replaceCustomBlobUrl = useCallback((nextUrl: string | null) => {
    if (customBlobUrlRef.current && customBlobUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(customBlobUrlRef.current);
    }
    customBlobUrlRef.current = nextUrl && nextUrl.startsWith('blob:') ? nextUrl : null;
    setCustomImageUrl(nextUrl);
  }, []);

  useEffect(() => {
    return () => {
      if (customBlobUrlRef.current) {
        URL.revokeObjectURL(customBlobUrlRef.current);
        customBlobUrlRef.current = null;
      }
    };
  }, []);

  const loadExistingMap = (id: string) => {
    const found = imageScans.find((m) => m.id === id);
    if (!found) return;
    setEditingLayerId(null);
    setEditingInitialPoints(undefined);
    setEditingInitialTransformMode(undefined);
    setEditSessionKey(`builtin-${id}-${Date.now()}`);
    setSelectedSourceId(id);
    replaceCustomBlobUrl(null);
    setTitle(found.title);
    setCity(found.city);
    setYear(found.year);
    setAttribution(found.attribution);
    setBounds(found.bounds);
    setMinZoom(Math.max(11, found.minZoom));
    setMaxZoom(Math.min(15, found.maxZoom));
    setCorners(
      found.corners || {
        nw: [0.03, 0.04],
        ne: [0.97, 0.04],
        se: [0.97, 0.96],
        sw: [0.03, 0.96],
      }
    );
    setMessage(null);
  };

  const handleEditCustomLayer = (layer: HistoricMapLayer) => {
    const srcUrl = layer.sourceImageUrl || layer.imageUrl;
    if (!srcUrl) {
      setMessage({
        kind: 'err',
        text: `No image scan is saved for "${layer.title}". Upload the original image to re-align it.`,
      });
      return;
    }
    setMode('image');
    setEditingLayerId(layer.id);
    setSelectedSourceId('');
    replaceCustomBlobUrl(srcUrl);
    setTitle(layer.title);
    setCity(layer.city);
    setYear(layer.year);
    setAttribution(layer.attribution);
    setBounds({...layer.bounds});
    setMinZoom(Math.max(8, layer.minZoom));
    setMaxZoom(Math.min(16, layer.maxZoom));

    if (layer.corners && (!layer.gcpPoints || layer.gcpPoints.length === 0)) {
      setImageGeorefMethod('corners');
      setCorners({...layer.corners});
      setEditingInitialPoints(undefined);
      setEditingInitialTransformMode(undefined);
      setMessage({
        kind: 'ok',
        text: `Editing 4 corners for "${layer.title}". Adjust markers and click "Save updated map".`,
      });
    } else {
      setImageGeorefMethod('gcp');
      const hasSavedPts = Boolean(layer.gcpPoints && layer.gcpPoints.length > 0);
      setEditingInitialPoints(
        hasSavedPts ? layer.gcpPoints!.map((p) => ({...p})) : undefined
      );
      setEditingInitialTransformMode(layer.gcpTransformMode || 'affine');
      setEditSessionKey(`edit-${layer.id}-${Date.now()}`);
      setMessage({
        kind: 'ok',
        text: hasSavedPts
          ? `Loaded ${layer.gcpPoints!.length} saved control points for "${layer.title}". Drag pins or add/remove points, then click "Save updated map".`
          : `Opened "${layer.title}" for re-alignment. This older map was created before control points were saved — place fresh points below (or click "Replace source scan" to load the original unwarped file) and click "Save updated map" so future edits keep your points.`,
      });
    }
    studioScrollRef.current?.scrollTo({top: 0, behavior: 'smooth'});
  };

  const handleCancelEditLayer = () => {
    setEditingLayerId(null);
    setEditingInitialPoints(undefined);
    setEditingInitialTransformMode(undefined);
    setEditSessionKey(`cancel-${Date.now()}`);
    setMessage(null);
  };

  const handleFileUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    keepEditing = false
  ) => {
    const file = e.target.files?.[0];
    // Reset input value so re-uploading the same file triggers onChange
    e.target.value = '';
    if (!file) return;

    const rawUrl = URL.createObjectURL(file);
    const probe = new Image();
    probe.onload = () => {
      const iw = probe.naturalWidth;
      const ih = probe.naturalHeight;
      const maxWorkingSide = 2048;

      const finalize = (finalUrl: string, resizedNote: string) => {
        if (!keepEditing) {
          setEditingLayerId(null);
        }
        setEditingInitialPoints(undefined);
        setEditingInitialTransformMode(undefined);
        setEditSessionKey(`upload-${Date.now()}`);
        replaceCustomBlobUrl(finalUrl);
        setSelectedSourceId('');
        if (!keepEditing) {
          const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
          setTitle(baseName || 'Uploaded Historic Map');
          const yearMatch = baseName.match(/\b(1[5-9]\d{2}|20[0-2]\d)\b/);
          if (yearMatch) setYear(parseInt(yearMatch[1], 10));
        }
        setMessage({
          kind: 'ok',
          text: keepEditing
            ? `Loaded "${file.name}"${resizedNote} for "${title}". Place fresh control points (3+) and click "Save updated map" — Story links will stay intact.`
            : imageGeorefMethod === 'gcp'
              ? `Loaded "${file.name}"${resizedNote}. Click matching landmarks on the image and modern map (3+ points).`
              : `Loaded "${file.name}"${resizedNote}. Mark the four corners and bounds.`,
        });
      };

      if (Math.max(iw, ih) > maxWorkingSide) {
        const scale = maxWorkingSide / Math.max(iw, ih);
        const tw = Math.max(1, Math.round(iw * scale));
        const th = Math.max(1, Math.round(ih * scale));
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(probe, 0, 0, tw, th);
          canvas.toBlob(
            (blob) => {
              URL.revokeObjectURL(rawUrl);
              if (blob) {
                finalize(
                  URL.createObjectURL(blob),
                  ` (resized from ${iw}×${ih} to ${tw}×${th} for smooth alignment)`
                );
              } else {
                const fallbackUrl = URL.createObjectURL(file);
                finalize(fallbackUrl, '');
              }
            },
            file.type === 'image/png' ? 'image/png' : 'image/jpeg',
            0.9
          );
          return;
        }
      }

      finalize(rawUrl, '');
    };
    probe.onerror = () => {
      URL.revokeObjectURL(rawUrl);
      setMessage({
        kind: 'err',
        text: `Could not read "${file.name}". Please upload a valid PNG, JPEG, or WebP image.`,
      });
    };
    probe.src = rawUrl;
  };

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = imageBoxRef.current?.getBoundingClientRect();
    if (!rect) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    setCorners((prev) => ({
      ...prev,
      [activeCorner]: [Number(nx.toFixed(4)), Number(ny.toFixed(4))],
    }));

    const order: CornerKey[] = ['nw', 'ne', 'se', 'sw'];
    const nextIdx = (order.indexOf(activeCorner) + 1) % order.length;
    setActiveCorner(order[nextIdx]);
  };

  const tileCoverage = useMemo(() => {
    const safeMin = Math.min(minZoom, maxZoom);
    const safeMax = Math.max(minZoom, maxZoom);
    return computeTileCoverage(bounds, year, safeMin, safeMax);
  }, [bounds, year, minZoom, maxZoom]);

  const tileValidation = useMemo(() => validateTileTemplate(tileUrl), [tileUrl]);

  // Initialize single-image Leaflet preview map when in legacy 4-corner mode
  useEffect(() => {
    const container = previewMapRef.current;
    if (
      mode !== 'image' ||
      imageGeorefMethod !== 'corners' ||
      !container ||
      leafletRef.current
    ) {
      return;
    }

    const map = L.map(container, {
      center: [(bounds.north + bounds.south) / 2, (bounds.west + bounds.east) / 2],
      zoom: 12,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    leafletRef.current = map;
    let lastW = container.clientWidth;
    let lastH = container.clientHeight;
    const initTimer = window.setTimeout(() => map.invalidateSize({animate: false}), 120);

    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      if (Math.abs(rect.width - lastW) > 1 || Math.abs(rect.height - lastH) > 1) {
        lastW = rect.width;
        lastH = rect.height;
        map.invalidateSize({animate: false});
      }
    });
    obs.observe(container);

    return () => {
      window.clearTimeout(initTimer);
      obs.disconnect();
      map.remove();
      leafletRef.current = null;
      overlayRef.current = null;
    };
  }, [mode, imageGeorefMethod]);

  // Update single-image overlay when image or bounds change
  useEffect(() => {
    const map = leafletRef.current;
    if (mode !== 'image' || imageGeorefMethod !== 'corners' || !map || !activeImageUrl) return;

    if (overlayRef.current) {
      map.removeLayer(overlayRef.current);
      overlayRef.current = null;
    }

    if (
      ![bounds.north, bounds.south, bounds.west, bounds.east].every(Number.isFinite) ||
      bounds.north <= bounds.south ||
      bounds.east <= bounds.west
    ) {
      return;
    }

    const latLngBounds = L.latLngBounds(
      [bounds.south, bounds.west],
      [bounds.north, bounds.east]
    );
    const isLocalUrl = activeImageUrl.startsWith('blob:') || activeImageUrl.startsWith('data:');
    const ov = L.imageOverlay(activeImageUrl, latLngBounds, {
      opacity,
      interactive: false,
      ...(isLocalUrl ? {} : {crossOrigin: true}),
    }).addTo(map);
    overlayRef.current = ov;
    map.fitBounds(latLngBounds, {padding: [24, 24]});
  }, [mode, imageGeorefMethod, activeImageUrl, bounds]);

  useEffect(() => {
    if (overlayRef.current) {
      overlayRef.current.setOpacity(opacity);
    }
  }, [opacity]);

  // Initialize slippy-tile Leaflet preview map when in tiles mode
  useEffect(() => {
    const container = tilePreviewMapRef.current;
    if (mode !== 'tiles' || !container || tileLeafletRef.current) return;

    const map = L.map(container, {
      center: [
        (tileBounds.north + tileBounds.south) / 2,
        (tileBounds.west + tileBounds.east) / 2,
      ],
      zoom: 13,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    tileLeafletRef.current = map;
    let lastW = container.clientWidth;
    let lastH = container.clientHeight;
    const initTimer = window.setTimeout(() => map.invalidateSize({animate: false}), 120);

    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      if (Math.abs(rect.width - lastW) > 1 || Math.abs(rect.height - lastH) > 1) {
        lastW = rect.width;
        lastH = rect.height;
        map.invalidateSize({animate: false});
      }
    });
    obs.observe(container);

    return () => {
      window.clearTimeout(initTimer);
      obs.disconnect();
      map.remove();
      tileLeafletRef.current = null;
      tileLayerRef.current = null;
      tileBoundsRectRef.current = null;
    };
  }, [mode]);

  // Keep bounds rectangle updated on slippy preview map
  useEffect(() => {
    const map = tileLeafletRef.current;
    if (mode !== 'tiles' || !map) return;

    if (tileBoundsRectRef.current) {
      map.removeLayer(tileBoundsRectRef.current);
      tileBoundsRectRef.current = null;
    }

    if (
      tileBounds.north > tileBounds.south &&
      tileBounds.east > tileBounds.west
    ) {
      const llb = L.latLngBounds(
        [tileBounds.south, tileBounds.west],
        [tileBounds.north, tileBounds.east]
      );
      tileBoundsRectRef.current = L.rectangle(llb, {
        color: '#1E3A5F',
        weight: 1.5,
        dashArray: '5 4',
        fill: false,
        interactive: false,
      }).addTo(map);
    }
  }, [mode, tileBounds]);

  // Attach live tileLayer to preview map whenever the user clicks Preview (or adjusts TMS/bounds/zoom)
  useEffect(() => {
    const map = tileLeafletRef.current;
    if (mode !== 'tiles' || !map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    setTileStats({loaded: 0, errors: 0, sampleErrorUrl: undefined});

    if (!previewUrl) return;
    if (tileBounds.north <= tileBounds.south || tileBounds.east <= tileBounds.west) return;

    const safeMin = Math.max(0, Math.min(tileMinZoom, tileMaxZoom));
    const safeMax = Math.min(22, Math.max(tileMinZoom, tileMaxZoom));
    const latLngBounds = L.latLngBounds(
      [tileBounds.south, tileBounds.west],
      [tileBounds.north, tileBounds.east]
    );

    const layer = L.tileLayer(previewUrl, {
      opacity: tileOpacity,
      minZoom: safeMin,
      maxZoom: safeMax,
      bounds: latLngBounds,
      tms: tileTms,
      attribution: tileAttribution || 'Personal Archive',
    });

    layer.on('tileload', () => {
      setTileStats((s) => ({...s, loaded: s.loaded + 1}));
    });
    layer.on('tileerror', (ev: L.TileErrorEvent) => {
      const failedSrc = ev.tile?.src;
      setTileStats((s) => ({
        ...s,
        errors: s.errors + 1,
        sampleErrorUrl: s.sampleErrorUrl || failedSrc,
      }));
    });

    layer.addTo(map);
    tileLayerRef.current = layer;
  }, [mode, previewUrl, tileTms, tileMinZoom, tileMaxZoom, tileBounds, tileAttribution]);

  useEffect(() => {
    if (tileLayerRef.current) {
      tileLayerRef.current.setOpacity(tileOpacity);
    }
  }, [tileOpacity]);

  const handleFitTileBounds = () => {
    const map = tileLeafletRef.current;
    if (!map) return;
    if (tileBounds.north <= tileBounds.south || tileBounds.east <= tileBounds.west) {
      setMessage({kind: 'err', text: 'North must be greater than South, and East greater than West.'});
      return;
    }
    map.fitBounds(
      L.latLngBounds([tileBounds.south, tileBounds.west], [tileBounds.north, tileBounds.east]),
      {padding: [24, 24]}
    );
  };

  const handleLoadTilePreview = () => {
    setMessage(null);
    if (!tileValidation.ok) {
      setMessage({kind: 'err', text: tileValidation.error});
      return;
    }
    if (tileBounds.north <= tileBounds.south || tileBounds.east <= tileBounds.west) {
      setMessage({kind: 'err', text: 'North must be greater than South, and East greater than West.'});
      return;
    }
    // Force layer recreation even if URL string is identical by toggling if needed
    if (previewUrl === tileValidation.url) {
      setPreviewUrl('');
      requestAnimationFrame(() => setPreviewUrl(tileValidation.url));
    } else {
      setPreviewUrl(tileValidation.url);
    }
    handleFitTileBounds();
  };

  const handlePublishTileLayer = () => {
    if (!tileValidation.ok) {
      setMessage({kind: 'err', text: tileValidation.error});
      return;
    }
    if (tileBounds.north <= tileBounds.south || tileBounds.east <= tileBounds.west) {
      setMessage({kind: 'err', text: 'North must be greater than South, and East greater than West.'});
      return;
    }
    const safeMin = Math.max(0, Math.min(tileMinZoom, tileMaxZoom));
    const safeMax = Math.min(22, Math.max(tileMinZoom, tileMaxZoom));
    const newLayer: HistoricMapLayer = {
      id: `map-tiles-${tileYear}-${Date.now()}`,
      year: tileYear,
      title: tileTitle.trim() || `${tileCity.trim() || 'Historic'} (${tileYear})`,
      city: tileCity.trim() || 'City',
      attribution: tileAttribution.trim() || 'Personal Archive',
      imageUrl: '',
      tileUrlTemplate: tileValidation.url,
      tms: tileTms,
      bounds: {...tileBounds},
      minZoom: safeMin,
      maxZoom: safeMax,
      isCustom: true,
    };
    onPublishHistoricMap(newLayer);
    setMessage({
      kind: 'ok',
      text: `Published "${newLayer.title}" (${newLayer.year}, ${tileTms ? 'TMS' : 'XYZ'}) to Atlas and Stories.`,
    });
  };

  const handleCopyCaddy = async () => {
    try {
      await navigator.clipboard.writeText(CADDY_SNIPPET);
      setCopiedCaddy(true);
      setTimeout(() => setCopiedCaddy(false), 1800);
    } catch {
      // clipboard blocked in some iframes
    }
  };

  const handlePublishToCatalog = async () => {
    const usingGcp = imageGeorefMethod === 'gcp';
    if (usingGcp && (!gcpOutput.fit || !gcpOutput.rectifiedDataUrl)) {
      setMessage({
        kind: 'err',
        text: 'Add at least 3 matching control points (image + modern map) before adding to Atlas.',
      });
      return;
    }
    const effectiveBounds = usingGcp && gcpOutput.fit ? gcpOutput.fit.bounds : bounds;
    let effectiveImageUrl =
      usingGcp && gcpOutput.rectifiedDataUrl ? gcpOutput.rectifiedDataUrl : activeImageUrl;
    if (
      effectiveBounds.north <= effectiveBounds.south ||
      effectiveBounds.east <= effectiveBounds.west
    ) {
      setMessage({kind: 'err', text: 'North must be greater than South, and East greater than West.'});
      return;
    }

    // Encode temporary blob URLs into compact data URLs so published maps & their editable source survive reload
    let savedSourceImageUrl: string | undefined;
    if (usingGcp) {
      if (activeImageUrl.startsWith('blob:')) {
        try {
          savedSourceImageUrl = await encodeCompactImageUrl(activeImageUrl, 1024, 0.72);
        } catch {
          savedSourceImageUrl = undefined;
        }
      } else if (activeImageUrl && activeImageUrl.length < 1_800_000) {
        savedSourceImageUrl = activeImageUrl;
      }
    } else if (effectiveImageUrl.startsWith('blob:')) {
      try {
        effectiveImageUrl = await encodeCompactImageUrl(effectiveImageUrl, 1200, 0.85);
      } catch {
        setMessage({
          kind: 'err',
          text: 'Could not encode uploaded image for Atlas storage.',
        });
        return;
      }
    }

    const isUpdating = Boolean(editingLayerId);
    const savedLayer: HistoricMapLayer = {
      id: editingLayerId || `map-custom-${year}-${Date.now()}`,
      year,
      title: title.trim() || `${city} (${year})`,
      city: city.trim() || 'City',
      attribution: attribution.trim() || 'Personal Archive',
      imageUrl: effectiveImageUrl,
      bounds: {...effectiveBounds},
      minZoom: Math.min(minZoom, maxZoom),
      maxZoom: Math.max(minZoom, maxZoom),
      isCustom: true,
      corners: usingGcp ? undefined : corners,
      sourceImageUrl: usingGcp ? savedSourceImageUrl : undefined,
      gcpPoints: usingGcp ? gcpOutput.points.map((p) => ({...p})) : undefined,
      gcpTransformMode: usingGcp ? gcpOutput.transformMode : undefined,
    };
    onPublishHistoricMap(savedLayer);
    setEditingLayerId(null);
    setEditingInitialPoints(undefined);
    setEditingInitialTransformMode(undefined);
    setMessage({
      kind: 'ok',
      text: `${isUpdating ? 'Updated' : 'Added'} "${savedLayer.title}" (${savedLayer.year}) in Atlas & Stories${
        usingGcp && gcpOutput.fit
          ? ` using ${gcpOutput.completeCount} control points (${gcpOutput.fit.mode.toUpperCase()}).`
          : '.'
      }`,
    });
  };

  const handleExportZip = async () => {
    const usingGcp = imageGeorefMethod === 'gcp';
    if (usingGcp && (!gcpOutput.fit || !gcpOutput.rectifiedDataUrl)) {
      setMessage({
        kind: 'err',
        text: 'Add at least 3 matching control points before exporting tiles.',
      });
      return;
    }
    const effectiveBounds = usingGcp && gcpOutput.fit ? gcpOutput.fit.bounds : bounds;
    const effectiveImageUrl =
      usingGcp && gcpOutput.rectifiedDataUrl ? gcpOutput.rectifiedDataUrl : activeImageUrl;
    setMessage(null);
    setIsExporting(true);
    setExportProgress({done: 0, total: tileCoverage.totalTiles});
    try {
      const {blob, tileCount, filename} = await sliceMapToSlippyZip(
        {
          imageUrl: effectiveImageUrl,
          year,
          title,
          city,
          attribution,
          bounds: effectiveBounds,
          minZoom: Math.min(minZoom, maxZoom),
          maxZoom: Math.max(minZoom, maxZoom),
          corners: usingGcp ? undefined : corners,
        },
        (done, total) => setExportProgress({done, total})
      );

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setMessage({
        kind: 'ok',
        text: `Exported ${tileCount} PNG tiles in ${year}/{z}/{x}/{y}.png format (${filename}).`,
      });
    } catch (err) {
      setMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Tile export failed.',
      });
    } finally {
      setIsExporting(false);
      setExportProgress(null);
    }
  };

  const cornerPolygonPoints = `${corners.nw[0] * 100},${corners.nw[1] * 100} ${corners.ne[0] * 100},${corners.ne[1] * 100} ${corners.se[0] * 100},${corners.se[1] * 100} ${corners.sw[0] * 100},${corners.sw[1] * 100}`;

  return (
    <div ref={studioScrollRef} className="flex-1 overflow-y-auto bg-[#F7F6F2]">
      <div className="max-w-[1380px] mx-auto px-5 lg:px-6 py-6 space-y-6">
        {/* Intro Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E4E1D9] pb-5">
          <div className="max-w-2xl">
            <h1 className="font-display text-2xl lg:text-3xl font-semibold text-[#1B1E23] tracking-tight">
              Historic Map Preparation
            </h1>
            <p className="text-sm text-[#5C616B] mt-1 leading-relaxed">
              {mode === 'tiles'
                ? 'Connect an existing stitched slippy tile directory hosted over HTTP/HTTPS (such as via Caddy) so it appears directly in Atlas and Stories.'
                : 'Mark the four map corners, set geographic coordinates, preview alignment against modern streets, and slice a scan into downloadable slippy PNG tiles.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {mode === 'image' ? (
              <>
                <label className="h-9 px-3.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-xs font-medium text-[#1B1E23] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5 text-[#1E3A5F]" />
                  <span>Upload map image</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
                <button
                  type="button"
                  onClick={handlePublishToCatalog}
                  className="h-9 px-3.5 rounded-md border border-[#1E3A5F] bg-white text-[#1E3A5F] hover:bg-[#EEF2F6] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {editingLayerId ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>{editingLayerId ? 'Save updated map' : 'Add to Atlas'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportZip}
                  disabled={isExporting}
                  className="h-9 px-4 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {isExporting && exportProgress
                      ? `Slicing ${exportProgress.done}/${exportProgress.total}…`
                      : 'Export Slippy ZIP'}
                  </span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleLoadTilePreview}
                  className="h-9 px-3.5 rounded-md border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-xs font-medium text-[#1B1E23] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Globe className="w-3.5 h-3.5 text-[#1E3A5F]" />
                  <span>Load preview</span>
                </button>
                <button
                  type="button"
                  onClick={handlePublishTileLayer}
                  className="h-9 px-4 rounded-md bg-[#1E3A5F] hover:bg-[#162C49] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Publish to Atlas &amp; Stories</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="inline-flex items-center p-1 bg-[#ECE9E0] rounded-lg border border-[#E4E1D9]">
          <button
            type="button"
            onClick={() => {
              setMode('tiles');
              setMessage(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              mode === 'tiles'
                ? 'bg-white text-[#1E3A5F] shadow-sm border border-[#DFDCD2]'
                : 'text-[#5C616B] hover:text-[#1B1E23]'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Connect slippy tile URL</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('image');
              setMessage(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              mode === 'image'
                ? 'bg-white text-[#1E3A5F] shadow-sm border border-[#DFDCD2]'
                : 'text-[#5C616B] hover:text-[#1B1E23]'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Georeference single image</span>
          </button>
        </div>

        {message && (
          <div
            className={`px-4 py-2.5 rounded-md border text-xs flex items-center gap-2 ${
              message.kind === 'ok'
                ? 'bg-[#F0F7F3] border-[#C5DDD0] text-[#2B6247]'
                : 'bg-[#FDF2F2] border-[#F2D1D1] text-[#8C3B3B]'
            }`}
          >
            {message.kind === 'ok' && <Check className="w-3.5 h-3.5 shrink-0" />}
            <span>{message.text}</span>
          </div>
        )}

        {/* ==================== MODE: EXTERNAL SLIPPY TILE URL ==================== */}
        {mode === 'tiles' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left: Form */}
              <section className="lg:col-span-5 bg-white border border-[#E4E1D9] rounded-lg p-5 space-y-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                    Tile layer details
                  </h2>
                  <p className="text-xs text-[#5C616B] mt-0.5">
                    Point directly at your stitched <span className="font-mono-nums">{'{z}'}/{'{x}'}/{'{y}'}.png</span> tiles served locally or online.
                  </p>
                </div>

                <div className="space-y-3 text-xs">
                  <div>
                    <label className="block text-[#5C616B] mb-1">Tile URL template</label>
                    <input
                      type="text"
                      value={tileUrl}
                      onChange={(e) => setTileUrl(e.target.value)}
                      placeholder="https://localhost/maps/cork/{z}/{x}/{y}.png"
                      className="w-full h-9 px-3 font-mono-nums text-xs border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                    {!tileValidation.ok && tileUrl.trim() !== '' && (
                      <p className="text-[11px] text-[#8C3B3B] mt-1">{tileValidation.error}</p>
                    )}
                  </div>

                  {/* XYZ vs TMS toggle */}
                  <div>
                    <label className="block text-[#5C616B] mb-1">Y-axis tile scheme</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setTileTms(false)}
                        className={`px-3 py-2 rounded-md border text-left cursor-pointer transition-colors ${
                          !tileTms
                            ? 'bg-[#EEF2F6] border-[#1E3A5F] text-[#1E3A5F]'
                            : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:bg-[#FAF9F5]'
                        }`}
                      >
                        <div className="font-medium text-xs">XYZ (standard)</div>
                        <div className="text-[10px] opacity-80 mt-0.5">
                          Top-left origin · OSM / QGIS default
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTileTms(true)}
                        className={`px-3 py-2 rounded-md border text-left cursor-pointer transition-colors ${
                          tileTms
                            ? 'bg-[#EEF2F6] border-[#1E3A5F] text-[#1E3A5F]'
                            : 'bg-white border-[#D8D4C9] text-[#5C616B] hover:bg-[#FAF9F5]'
                        }`}
                      >
                        <div className="font-medium text-xs">TMS (inverted Y)</div>
                        <div className="text-[10px] opacity-80 mt-0.5">
                          Bottom-left origin · gdal2tiles default
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[#5C616B] mb-1">Layer title</label>
                      <input
                        type="text"
                        value={tileTitle}
                        onChange={(e) => setTileTitle(e.target.value)}
                        className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#5C616B] mb-1">City</label>
                      <input
                        type="text"
                        value={tileCity}
                        onChange={(e) => setTileCity(e.target.value)}
                        className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#5C616B] mb-1">Year</label>
                      <input
                        type="number"
                        min={1400}
                        max={2030}
                        value={tileYear}
                        onChange={(e) => setTileYear(Number(e.target.value) || 1900)}
                        className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                  </div>

                  {/* Bounds + presets */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="text-[#5C616B]">Geographic bounds (lat / lon)</label>
                      <div className="flex items-center gap-1">
                        {CITY_BOUNDS_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              setTileBounds({...preset.bounds});
                              setTileCity(preset.city);
                            }}
                            className="px-2 py-0.5 rounded border border-[#D8D4C9] bg-[#FAF9F5] hover:bg-[#EFECE4] text-[11px] text-[#1B1E23] cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <span className="block text-[10px] text-[#8A8F99] mb-0.5">North</span>
                        <input
                          type="number"
                          step="0.001"
                          value={tileBounds.north}
                          onChange={(e) =>
                            setTileBounds((b) => ({...b, north: Number(e.target.value)}))
                          }
                          className="w-full h-8 px-2 font-mono-nums border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        />
                      </div>
                      <div>
                        <span className="block text-[10px] text-[#8A8F99] mb-0.5">South</span>
                        <input
                          type="number"
                          step="0.001"
                          value={tileBounds.south}
                          onChange={(e) =>
                            setTileBounds((b) => ({...b, south: Number(e.target.value)}))
                          }
                          className="w-full h-8 px-2 font-mono-nums border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        />
                      </div>
                      <div>
                        <span className="block text-[10px] text-[#8A8F99] mb-0.5">West</span>
                        <input
                          type="number"
                          step="0.001"
                          value={tileBounds.west}
                          onChange={(e) =>
                            setTileBounds((b) => ({...b, west: Number(e.target.value)}))
                          }
                          className="w-full h-8 px-2 font-mono-nums border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        />
                      </div>
                      <div>
                        <span className="block text-[10px] text-[#8A8F99] mb-0.5">East</span>
                        <input
                          type="number"
                          step="0.001"
                          value={tileBounds.east}
                          onChange={(e) =>
                            setTileBounds((b) => ({...b, east: Number(e.target.value)}))
                          }
                          className="w-full h-8 px-2 font-mono-nums border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    <div>
                      <label className="block text-[#5C616B] mb-1">Min zoom</label>
                      <input
                        type="number"
                        min={0}
                        max={22}
                        value={tileMinZoom}
                        onChange={(e) => setTileMinZoom(Number(e.target.value))}
                        className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#5C616B] mb-1">Max zoom</label>
                      <input
                        type="number"
                        min={0}
                        max={22}
                        value={tileMaxZoom}
                        onChange={(e) => setTileMaxZoom(Number(e.target.value))}
                        className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[#5C616B] mb-1">Attribution</label>
                      <input
                        type="text"
                        value={tileAttribution}
                        onChange={(e) => setTileAttribution(e.target.value)}
                        className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                  </div>
                </div>

                {/* Collapsible Caddy snippet */}
                <div className="pt-2 border-t border-[#ECEAE3]">
                  <button
                    type="button"
                    onClick={() => setShowCaddySnippet((v) => !v)}
                    className="w-full flex items-center justify-between text-xs font-medium text-[#1E3A5F] hover:text-[#162C49] cursor-pointer py-1"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {showCaddySnippet ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>Caddy hosting snippet (/srv/maps)</span>
                    </span>
                    <span className="text-[11px] text-[#8A8F99] font-normal">
                      Ubuntu local host
                    </span>
                  </button>

                  {showCaddySnippet && (
                    <div className="mt-2 space-y-2">
                      <p className="text-[11px] text-[#5C616B] leading-relaxed">
                        Store tiles outside Gramps at{' '}
                        <span className="font-mono-nums text-[#1B1E23]">
                          /srv/maps/cork/{'{z}'}/{'{x}'}/{'{y}'}.png
                        </span>
                        , add this block inside your Caddyfile site block, and reload Caddy.
                      </p>
                      <div className="relative bg-[#FAF9F5] border border-[#E4E1D9] rounded-md p-3">
                        <button
                          type="button"
                          onClick={handleCopyCaddy}
                          className="absolute top-2 right-2 px-2 py-1 rounded border border-[#D8D4C9] bg-white hover:bg-[#F2F0EA] text-[10px] font-medium text-[#1B1E23] inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedCaddy ? (
                            <>
                              <Check className="w-3 h-3 text-[#2B6247]" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                        <pre className="font-mono-nums text-[10.5px] leading-relaxed text-[#1B1E23] overflow-x-auto pr-14">
                          {CADDY_SNIPPET}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Right: Live Slippy Tile Preview */}
              <section className="lg:col-span-7 bg-white border border-[#E4E1D9] rounded-lg overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-[#E4E1D9] flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                      Live Leaflet preview
                    </h2>
                    <p className="text-xs text-[#5C616B]">
                      {previewUrl ? (
                        <>
                          Previewing {tileTms ? 'TMS' : 'XYZ'} tiles · {tileStats.loaded} loaded
                          {tileStats.errors > 0 ? `, ${tileStats.errors} failed` : ''}
                          {tileUrl.trim() !== previewUrl && (
                            <span className="ml-2 text-[#8A601E] font-medium">
                              (URL edited — click “Load preview”)
                            </span>
                          )}
                        </>
                      ) : (
                        'Click “Load preview” to test alignment, CORS, and XYZ/TMS orientation.'
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs shrink-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[#5C616B]">Opacity</span>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={tileOpacity}
                        onChange={(e) => setTileOpacity(Number(e.target.value))}
                        className="w-24 accent-[#1E3A5F] cursor-pointer"
                      />
                      <span className="font-mono-nums w-8 text-right">
                        {Math.round(tileOpacity * 100)}%
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleFitTileBounds}
                      title="Fit map to bounds"
                      className="h-7 px-2.5 rounded border border-[#D8D4C9] bg-white hover:bg-[#FAF9F5] text-[11px] font-medium text-[#1B1E23] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Maximize2 className="w-3 h-3" />
                      <span>Fit bounds</span>
                    </button>
                  </div>
                </div>
                <div
                  ref={tilePreviewMapRef}
                  className="h-[440px] w-full relative z-0 bg-[#ECEAE3]"
                />
                {previewUrl && tileStats.errors > 0 && (
                  <div className="px-4 py-2 border-t border-[#F2D1D1] bg-[#FDF2F2] text-[11px] text-[#8C3B3B] space-y-1">
                    <div>
                      Some tiles failed to load ({tileStats.errors}). Active template:{' '}
                      <span className="font-mono-nums break-all">{previewUrl}</span>
                    </div>
                    {tileStats.sampleErrorUrl && (
                      <div className="font-mono-nums break-all text-[#6E2D2D]">
                        First failed URL: {tileStats.sampleErrorUrl}
                      </div>
                    )}
                    <div>
                      Check the folder path, Caddy root/permissions, HTTPS certificate, CORS / Private Network headers, and XYZ vs TMS toggle.
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {/* ==================== MODE: SINGLE IMAGE GEOREFERENCE ==================== */}
        {mode === 'image' && (
          <>
            {/* Source picker strip + alignment method toggle */}
            <div className="flex items-center justify-between gap-3 flex-wrap text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[#5C616B] mr-1">Built-in archival scans:</span>
                {imageScans.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => loadExistingMap(m.id)}
                    className={`px-3 py-1.5 rounded-md border font-medium transition-colors cursor-pointer ${
                      selectedSourceId === m.id && !customImageUrl
                        ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                        : 'bg-white text-[#1B1E23] border-[#D8D4C9] hover:bg-[#FAF9F5]'
                    }`}
                  >
                    <span className="font-mono-nums">{m.year}</span> · {m.city}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center p-0.5 bg-[#ECE9E0] rounded-md border border-[#E4E1D9]">
                <button
                  type="button"
                  onClick={() => setImageGeorefMethod('gcp')}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                    imageGeorefMethod === 'gcp'
                      ? 'bg-white text-[#1E3A5F] shadow-xs'
                      : 'text-[#5C616B] hover:text-[#1B1E23]'
                  }`}
                >
                  <Crosshair className="w-3 h-3" />
                  <span>Control points (recommended)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setImageGeorefMethod('corners')}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                    imageGeorefMethod === 'corners'
                      ? 'bg-white text-[#1E3A5F] shadow-xs'
                      : 'text-[#5C616B] hover:text-[#1B1E23]'
                  }`}
                >
                  4 corners
                </button>
              </div>
            </div>

            {editingLayerId && (
              <div className="px-4 py-2.5 rounded-md border border-[#D4B982] bg-[#FAF4E8] text-xs text-[#7A5416] flex items-center justify-between gap-3 flex-wrap">
                <span>
                  Editing control points for <strong className="text-[#1B1E23]">{title}</strong>. Existing Story links to this map will be preserved when you save.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="h-7 px-2.5 rounded border border-[#1E3A5F] bg-white hover:bg-[#EEF2F6] text-[#1E3A5F] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>Replace source scan</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => handleFileUpload(e, true)}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleCancelEditLayer}
                    className="h-7 px-2.5 rounded border border-[#D4B982] bg-white hover:bg-[#FAF9F5] text-[#7A5416] text-[11px] font-medium cursor-pointer"
                  >
                    Cancel edit
                  </button>
                </div>
              </div>
            )}

            {imageGeorefMethod === 'gcp' ? (
              <GcpGeoreferencer
                imageUrl={activeImageUrl}
                imageTitle={title}
                initialCenter={[
                  (bounds.north + bounds.south) / 2,
                  (bounds.west + bounds.east) / 2,
                ]}
                cityPresets={CITY_BOUNDS_PRESETS}
                opacity={opacity}
                onChangeOpacity={setOpacity}
                onJumpCity={(nextCity, nextBounds) => {
                  setCity(nextCity);
                  setBounds({...nextBounds});
                }}
                onOutputChange={handleGcpOutputChange}
                initialPoints={editingInitialPoints}
                initialTransformMode={editingInitialTransformMode}
                editSessionKey={editSessionKey}
              />
            ) : (
            /* Main 2-column workspace: Corner Marker Canvas + Live Leaflet Preview */
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Left: 4-Corner Calibration Canvas */}
              <section className="bg-white border border-[#E4E1D9] rounded-lg overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-[#E4E1D9] flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                      1. Mark four image corners
                    </h2>
                    <p className="text-xs text-[#5C616B]">
                      Choose a corner, then click its exact spot on the map scan.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-0.5 bg-[#F2F0EA] rounded">
                    {(['nw', 'ne', 'se', 'sw'] as CornerKey[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setActiveCorner(key)}
                        className={`px-2 py-1 text-[11px] font-mono-nums font-medium uppercase rounded cursor-pointer ${
                          activeCorner === key
                            ? 'bg-[#1E3A5F] text-white'
                            : 'text-[#5C616B] hover:text-[#1B1E23]'
                        }`}
                      >
                        {key}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-4 bg-[#FAF9F5] flex-1 flex items-center justify-center">
                  <div
                    ref={imageBoxRef}
                    onClick={handleImageClick}
                    className="relative w-full aspect-[4/3] bg-[#EAE6DD] rounded overflow-hidden cursor-crosshair border border-[#D8D4C9]"
                  >
                    <img
                      src={activeImageUrl}
                      alt={title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-fill select-none pointer-events-none"
                    />
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="absolute inset-0 w-full h-full pointer-events-none"
                    >
                      <polygon
                        points={cornerPolygonPoints}
                        fill="rgba(30, 58, 95, 0.08)"
                        stroke="#1E3A5F"
                        strokeWidth="0.6"
                        strokeDasharray="1.5 1"
                      />
                    </svg>

                    {(['nw', 'ne', 'se', 'sw'] as CornerKey[]).map((key) => {
                      const [nx, ny] = corners[key];
                      const isActive = activeCorner === key;
                      return (
                        <div
                          key={key}
                          style={{left: `${nx * 100}%`, top: `${ny * 100}%`}}
                          className={`absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none px-1.5 py-0.5 rounded text-[10px] font-mono-nums font-semibold uppercase shadow-sm border ${
                            isActive
                              ? 'bg-[#8C3B3B] text-white border-white scale-110'
                              : 'bg-[#1E3A5F] text-white border-white'
                          }`}
                        >
                          {key}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="px-4 py-2.5 border-t border-[#E4E1D9] text-[11px] font-mono-nums text-[#5C616B] flex flex-wrap justify-between gap-2">
                  {(['nw', 'ne', 'se', 'sw'] as CornerKey[]).map((k) => (
                    <span key={k}>
                      <strong className="uppercase text-[#1B1E23]">{k}:</strong>{' '}
                      {Math.round(corners[k][0] * 100)}%, {Math.round(corners[k][1] * 100)}%
                    </span>
                  ))}
                </div>
              </section>

              {/* Right: Live Leaflet Alignment Preview */}
              <section className="bg-white border border-[#E4E1D9] rounded-lg overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-[#E4E1D9] flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                      2. Verify alignment on Leaflet
                    </h2>
                    <p className="text-xs text-[#5C616B]">
                      Blend historic map against modern street geometry.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs shrink-0">
                    <span className="text-[#5C616B]">Opacity</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={opacity}
                      onChange={(e) => setOpacity(Number(e.target.value))}
                      className="w-24 accent-[#1E3A5F] cursor-pointer"
                    />
                    <span className="font-mono-nums w-8 text-right">
                      {Math.round(opacity * 100)}%
                    </span>
                  </div>
                </div>
                <div
                  ref={previewMapRef}
                  className="h-[400px] w-full relative z-0 bg-[#ECEAE3]"
                />
              </section>
            </div>
            )}

            {/* Lower row: Metadata + Lat/Lon Bounds + Slippy Directory Preview */}
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
              <section className="lg:col-span-3 bg-white border border-[#E4E1D9] rounded-lg p-5 space-y-4">
                <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                  3. Geographic bounds &amp; catalog metadata
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <div className="sm:col-span-2">
                    <label className="block text-[#5C616B] mb-1">Map title</label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#5C616B] mb-1">City</label>
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#5C616B] mb-1">Top-level year folder</label>
                    <input
                      type="number"
                      min={1400}
                      max={2030}
                      value={year}
                      onChange={(e) => setYear(Number(e.target.value) || 1900)}
                      className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block text-[#5C616B] mb-1">North Latitude</label>
                    <input
                      type="number"
                      step="0.001"
                      value={bounds.north}
                      onChange={(e) =>
                        setBounds((b) => ({...b, north: Number(e.target.value)}))
                      }
                      className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#5C616B] mb-1">South Latitude</label>
                    <input
                      type="number"
                      step="0.001"
                      value={bounds.south}
                      onChange={(e) =>
                        setBounds((b) => ({...b, south: Number(e.target.value)}))
                      }
                      className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#5C616B] mb-1">West Longitude</label>
                    <input
                      type="number"
                      step="0.001"
                      value={bounds.west}
                      onChange={(e) =>
                        setBounds((b) => ({...b, west: Number(e.target.value)}))
                      }
                      className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#5C616B] mb-1">East Longitude</label>
                    <input
                      type="number"
                      step="0.001"
                      value={bounds.east}
                      onChange={(e) =>
                        setBounds((b) => ({...b, east: Number(e.target.value)}))
                      }
                      className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-1">
                  <div>
                    <label className="block text-[#5C616B] mb-1">Min Zoom (z)</label>
                    <input
                      type="number"
                      min={8}
                      max={16}
                      value={minZoom}
                      onChange={(e) => setMinZoom(Number(e.target.value) || 11)}
                      className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#5C616B] mb-1">Max Zoom (z)</label>
                    <input
                      type="number"
                      min={8}
                      max={16}
                      value={maxZoom}
                      onChange={(e) => setMaxZoom(Number(e.target.value) || 14)}
                      className="w-full h-9 px-3 font-mono-nums border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[#5C616B] mb-1">Attribution</label>
                    <input
                      type="text"
                      value={attribution}
                      onChange={(e) => setAttribution(e.target.value)}
                      className="w-full h-9 px-3 border border-[#D8D4C9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-[#5C616B]">
                  Active corner marker:{' '}
                  <strong className="text-[#1B1E23]">{CORNER_LABELS[activeCorner]}</strong>. For
                  rotated scans, a full desktop script using{' '}
                  <span className="font-mono-nums">gdalwarp</span> /{' '}
                  <span className="font-mono-nums">gdal2tiles</span> can follow the exact same
                  folder layout.
                </p>
              </section>

              {/* Slippy directory preview */}
              <section className="lg:col-span-2 bg-white border border-[#E4E1D9] rounded-lg p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-[#1B1E23] flex items-center gap-2">
                      <FolderTree className="w-4 h-4 text-[#1E3A5F]" />
                      <span>Output directory tree</span>
                    </h2>
                    <span className="font-mono-nums text-xs text-[#5C616B]">
                      {tileCoverage.totalTiles} tiles
                    </span>
                  </div>

                  <div className="bg-[#FAF9F5] border border-[#E4E1D9] rounded-md p-3 font-mono-nums text-[11px] text-[#1B1E23] space-y-2 max-h-56 overflow-y-auto">
                    <div className="font-medium text-[#1E3A5F]">/{year}/</div>
                    <div className="pl-3 text-[#5C616B]">manifest.json</div>
                    {tileCoverage.levels.map((lvl) => (
                      <div key={lvl.zoom} className="pl-3 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[#1B1E23] font-medium">
                            {lvl.zoom}/{' '}
                            <span className="font-normal text-[#8A8F99]">
                              x:{lvl.xMin}–{lvl.xMax}, y:{lvl.yMin}–{lvl.yMax}
                            </span>
                          </span>
                          <span className="text-[#5C616B]">{lvl.count} png</span>
                        </div>
                        {lvl.samplePaths.slice(0, 2).map((p) => (
                          <div key={p} className="pl-3 text-[#5C616B] truncate">
                            {p.replace(`${year}/${lvl.zoom}/`, '')}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="text-[11px] text-[#5C616B] leading-relaxed border-t border-[#ECEAE3] pt-3">
                  Leaflet loads tiles via{' '}
                  <span className="font-mono-nums text-[#1B1E23]">
                    /{year}/{'{z}'}/{'{x}'}/{'{y}'}.png
                  </span>
                  . Each export includes a ready-to-paste{' '}
                  <span className="font-mono-nums">leaflet-snippet.js</span> and{' '}
                  <span className="font-mono-nums">manifest.json</span>.
                </div>
              </section>
            </div>
          </>
        )}

        {/* Connected custom layers list */}
        {customLayers.length > 0 && (
          <section className="bg-white border border-[#E4E1D9] rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-[#E4E1D9] flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#1B1E23]">
                Custom published layers ({customLayers.length})
              </h2>
              <span className="text-xs text-[#5C616B]">
                Saved in this browser and active in Atlas &amp; Stories
              </span>
            </div>
            <div className="divide-y divide-[#EFECE5]">
              {customLayers.map((m) => (
                <div
                  key={m.id}
                  className="px-5 py-3 flex items-center justify-between gap-4 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono-nums font-medium text-[#1E3A5F]">
                        {m.year}
                      </span>
                      <span className="font-medium text-[#1B1E23]">{m.title}</span>
                      <span className="text-[#5C616B]">· {m.city}</span>
                      {m.tileUrlTemplate && (
                        <span className="px-1.5 py-0.5 rounded bg-[#EEF2F6] text-[#1E3A5F] text-[10px] font-medium">
                          {m.tms ? 'TMS' : 'XYZ'}
                        </span>
                      )}
                    </div>
                    <div className="font-mono-nums text-[11px] text-[#5C616B] truncate">
                      {m.tileUrlTemplate || 'Uploaded single-image overlay'} · z{m.minZoom}–{m.maxZoom}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {!m.tileUrlTemplate && (m.sourceImageUrl || m.imageUrl) && (
                      <button
                        type="button"
                        onClick={() => handleEditCustomLayer(m)}
                        className="h-8 px-2.5 rounded border border-[#D4B982] bg-[#FAF4E8] hover:bg-[#F3E7CE] text-[#7A5416] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>
                          {m.corners && (!m.gcpPoints || m.gcpPoints.length === 0)
                            ? 'Edit corners'
                            : 'Edit points'}
                        </span>
                      </button>
                    )}
                    {onViewInAtlas && (
                      <button
                        type="button"
                        onClick={() => onViewInAtlas(m.id)}
                        className="h-8 px-2.5 rounded border border-[#1E3A5F] bg-white hover:bg-[#EEF2F6] text-[#1E3A5F] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>View in Atlas</span>
                      </button>
                    )}
                    {onDeleteHistoricMap && (
                      <button
                        type="button"
                        onClick={() => {
                          if (editingLayerId === m.id) handleCancelEditLayer();
                          onDeleteHistoricMap(m.id);
                        }}
                        className="h-8 px-2.5 rounded border border-[#E4E1D9] hover:border-[#F2D1D1] hover:bg-[#FDF2F2] text-[#5C616B] hover:text-[#8C3B3B] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
