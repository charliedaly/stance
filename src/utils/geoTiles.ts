import JSZip from 'jszip';
import type {HistoricMapBounds, HistoricMapLayer} from '../types/genealogy';

/** Convert latitude/longitude to fractional Web Mercator tile coordinates */
export function latLngToTileXY(lat: number, lon: number, zoom: number): {x: number; y: number} {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * n;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return {x, y};
}

/** Convert integer Web Mercator tile coordinates to geographic bounds */
export function tileXYToBounds(x: number, y: number, zoom: number): HistoricMapBounds {
  const n = Math.pow(2, zoom);
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const south =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  return {north, south, east, west};
}

export interface TileRangeSummary {
  zoom: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  count: number;
  samplePaths: string[];
}

/** Calculate all slippy tile ranges covering a bounding box */
export function computeTileCoverage(
  bounds: HistoricMapBounds,
  year: number,
  minZoom: number,
  maxZoom: number
): {levels: TileRangeSummary[]; totalTiles: number} {
  const levels: TileRangeSummary[] = [];
  let totalTiles = 0;

  for (let z = minZoom; z <= maxZoom; z++) {
    const nw = latLngToTileXY(bounds.north, bounds.west, z);
    const se = latLngToTileXY(bounds.south, bounds.east, z);
    const xMin = Math.floor(Math.min(nw.x, se.x));
    const xMax = Math.floor(Math.max(nw.x, se.x));
    const yMin = Math.floor(Math.min(nw.y, se.y));
    const yMax = Math.floor(Math.max(nw.y, se.y));
    const count = Math.max(0, (xMax - xMin + 1) * (yMax - yMin + 1));
    totalTiles += count;

    const samplePaths: string[] = [];
    for (let x = xMin; x <= xMax && samplePaths.length < 4; x++) {
      for (let y = yMin; y <= yMax && samplePaths.length < 4; y++) {
        samplePaths.push(`${year}/${z}/${x}/${y}.png`);
      }
    }

    levels.push({zoom: z, xMin, xMax, yMin, yMax, count, samplePaths});
  }

  return {levels, totalTiles};
}

/**
 * Given a target historical year and the catalog of dated maps,
 * return the most appropriate map (closest in date, slight preference for maps <= targetYear).
 */
export function selectBestHistoricMap(
  maps: HistoricMapLayer[],
  targetYear: number | null,
  targetPoint?: {lat: number; lon: number} | null
): HistoricMapLayer | null {
  if (!maps.length) return null;

  let candidates = maps;
  if (targetPoint) {
    const covering = maps.filter(
      (m) =>
        targetPoint.lat >= m.bounds.south &&
        targetPoint.lat <= m.bounds.north &&
        targetPoint.lon >= m.bounds.west &&
        targetPoint.lon <= m.bounds.east
    );
    if (covering.length > 0) {
      candidates = covering;
    }
  }

  if (targetYear === null) {
    return [...candidates].sort((a, b) => a.year - b.year)[0];
  }

  let best = candidates[0];
  let bestScore = Infinity;

  for (const m of candidates) {
    const diff = targetYear - m.year;
    // Slight preference for a map that already existed in the event's year
    const score = diff >= 0 ? diff : Math.abs(diff) * 1.25;
    if (score < bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

/**
 * Load an image URL into an HTMLImageElement safely for canvas slicing.
 */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load map image for tile slicing.'));
    img.src = src;
  });
}

/**
 * Slice a georeferenced map image into real 256×256 Web Mercator slippy PNG tiles
 * organized in the `{year}/{z}/{x}/{y}.png` directory hierarchy inside a ZIP archive.
 */
export async function sliceMapToSlippyZip(
  options: {
    imageUrl: string;
    year: number;
    title: string;
    city: string;
    attribution: string;
    bounds: HistoricMapBounds;
    minZoom: number;
    maxZoom: number;
    corners?: {
      nw: [number, number];
      ne: [number, number];
      se: [number, number];
      sw: [number, number];
    };
  },
  onProgress?: (done: number, total: number) => void
): Promise<{blob: Blob; tileCount: number; filename: string}> {
  const {imageUrl, year, title, city, attribution, bounds, minZoom, maxZoom, corners} = options;
  const img = await loadImage(imageUrl);
  const {levels, totalTiles} = computeTileCoverage(bounds, year, minZoom, maxZoom);

  // Guard browser memory on accidental huge zoom ranges
  if (totalTiles > 400) {
    throw new Error(
      `Selected zoom range generates ${totalTiles} tiles. Please lower max zoom (max 400 tiles in-browser).`
    );
  }

  // Crop source area using bounding rectangle derived from the 4 marked corners
  const cropX = corners
    ? Math.max(0, Math.min(corners.nw[0], corners.sw[0])) * img.naturalWidth
    : 0;
  const cropY = corners
    ? Math.max(0, Math.min(corners.nw[1], corners.ne[1])) * img.naturalHeight
    : 0;
  const cropRight = corners
    ? Math.min(1, Math.max(corners.ne[0], corners.se[0])) * img.naturalWidth
    : img.naturalWidth;
  const cropBottom = corners
    ? Math.min(1, Math.max(corners.sw[1], corners.se[1])) * img.naturalHeight
    : img.naturalHeight;
  const cropW = Math.max(1, cropRight - cropX);
  const cropH = Math.max(1, cropBottom - cropY);

  // Precompute Mercator Y span for the georeferenced bounds
  const mercNw = latLngToTileXY(bounds.north, bounds.west, 0);
  const mercSe = latLngToTileXY(bounds.south, bounds.east, 0);
  const spanX = Math.max(1e-9, mercSe.x - mercNw.x);
  const spanY = Math.max(1e-9, mercSe.y - mercNw.y);

  const zip = new JSZip();
  const rootFolder = zip.folder(String(year));
  if (!rootFolder) {
    throw new Error('Failed to initialize ZIP folder.');
  }

  const tileSize = 256;
  const canvas = document.createElement('canvas');
  canvas.width = tileSize;
  canvas.height = tileSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  let done = 0;

  for (const level of levels) {
    const z = level.zoom;
    const n = Math.pow(2, z);
    for (let x = level.xMin; x <= level.xMax; x++) {
      for (let y = level.yMin; y <= level.yMax; y++) {
        ctx.clearRect(0, 0, tileSize, tileSize);

        // Tile bounds in zoom-0 Mercator space [0..1]
        const tWest = x / n;
        const tEast = (x + 1) / n;
        const tNorth = y / n;
        const tSouth = (y + 1) / n;

        // Overlap with georeferenced map bounds
        const oWest = Math.max(tWest, mercNw.x);
        const oEast = Math.min(tEast, mercSe.x);
        const oNorth = Math.max(tNorth, mercNw.y);
        const oSouth = Math.min(tSouth, mercSe.y);

        if (oEast > oWest && oSouth > oNorth) {
          const sx = cropX + ((oWest - mercNw.x) / spanX) * cropW;
          const sy = cropY + ((oNorth - mercNw.y) / spanY) * cropH;
          const sw = ((oEast - oWest) / spanX) * cropW;
          const sh = ((oSouth - oNorth) / spanY) * cropH;

          const dx = ((oWest - tWest) / (tEast - tWest)) * tileSize;
          const dy = ((oNorth - tNorth) / (tSouth - tNorth)) * tileSize;
          const dw = ((oEast - oWest) / (tEast - tWest)) * tileSize;
          const dh = ((oSouth - oNorth) / (tSouth - tNorth)) * tileSize;

          ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
        }

        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((b) => {
            if (b) resolve(b);
            else reject(new Error('Failed to encode PNG tile.'));
          }, 'image/png');
        });

        rootFolder.file(`${z}/${x}/${y}.png`, blob);
        done += 1;
        if (onProgress) onProgress(done, totalTiles);
      }
    }
  }

  const manifest = {
    year,
    title,
    city,
    attribution,
    bounds,
    minZoom,
    maxZoom,
    tileScheme: '{year}/{z}/{x}/{y}.png',
    leafletTemplate: `/${year}/{z}/{x}/{y}.png`,
    tileCount: totalTiles,
    generatedAt: new Date().toISOString(),
  };

  rootFolder.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file(
    'leaflet-snippet.js',
    `// Add this ${year} historic map layer to Leaflet:\nconst layer${year} = L.tileLayer('./${year}/{z}/{x}/{y}.png', {\n  minZoom: ${minZoom},\n  maxZoom: ${maxZoom},\n  bounds: [[${bounds.south.toFixed(5)}, ${bounds.west.toFixed(5)}], [${bounds.north.toFixed(5)}, ${bounds.east.toFixed(5)}]],\n  opacity: 0.85,\n  attribution: ${JSON.stringify(attribution)}\n}).addTo(map);\n`
  );

  const blob = await zip.generateAsync({type: 'blob'});
  const safeCity = city.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'map';
  return {blob, tileCount: totalTiles, filename: `${year}-${safeCity}-slippy-tiles.zip`};
}
