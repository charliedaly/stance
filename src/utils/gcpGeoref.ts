import type {HistoricMapBounds} from '../types/genealogy';
import {latLngToTileXY} from './geoTiles';

export type GcpTransformMode = 'affine' | 'tps';

export interface GroundControlPoint {
  id: string;
  label: string;
  /** Normalized 0..1 coordinates on the source image scan */
  imgX: number | null;
  imgY: number | null;
  /** Matching geographic coordinates on the modern reference map */
  lat: number | null;
  lon: number | null;
}

export interface CompleteGcp {
  id: string;
  label: string;
  imgX: number;
  imgY: number;
  lat: number;
  lon: number;
}

export interface Affine2D {
  /** mx = a*u + b*v + c */
  a: number;
  b: number;
  c: number;
  /** my = d*u + e*v + f */
  d: number;
  e: number;
  f: number;
}

export interface TpsTransform {
  kind: 'tps';
  points: Array<{u: number; v: number}>;
  wx: number[]; // length n + 3: weights + [a0, a1, a2]
  wy: number[]; // length n + 3: weights + [b0, b1, b2]
  map: (u: number, v: number) => {mx: number; my: number};
}

export interface AffineTransformResult {
  kind: 'affine';
  coeffs: Affine2D;
  map: (u: number, v: number) => {mx: number; my: number};
}

export type GcpTransform = AffineTransformResult | TpsTransform;

export interface GcpFitResult {
  mode: GcpTransformMode;
  transform: GcpTransform;
  bounds: HistoricMapBounds;
  mercBounds: {minX: number; maxX: number; minY: number; maxY: number};
  residualsById: Record<string, number>;
  rmsMeters: number;
}

export function isCompleteGcp(p: GroundControlPoint): p is CompleteGcp {
  return (
    p.imgX !== null &&
    p.imgY !== null &&
    p.lat !== null &&
    p.lon !== null &&
    Number.isFinite(p.imgX) &&
    Number.isFinite(p.imgY) &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lon)
  );
}

/** Convert zoom-0 Web Mercator normalized coords [0..1] back to lat/lon */
export function mercatorXYToLatLng(mx: number, my: number): {lat: number; lon: number} {
  const lon = mx * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI;
  return {
    lat: Math.max(-85.05, Math.min(85.05, lat)),
    lon: Math.max(-180, Math.min(180, lon)),
  };
}

/** Approximate great-circle distance in meters between two lat/lon points */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Solve linear system A * x = b via Gaussian elimination with partial pivoting */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > pivotVal) {
        pivotVal = val;
        pivotRow = r;
      }
    }
    if (pivotVal < 1e-14) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const diag = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= diag;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  return M.map((row) => row[n]);
}

/** Least-squares 2D affine fit mapping (u,v) -> (mx, my) */
export function fitAffineTransform(points: CompleteGcp[]): AffineTransformResult | null {
  if (points.length < 3) return null;

  // Normal equations (X^T X) * beta = X^T y where X row = [u, v, 1]
  const XtX = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const Xtx = [0, 0, 0];
  const Xty = [0, 0, 0];

  for (const p of points) {
    const m = latLngToTileXY(p.lat, p.lon, 0);
    const row = [p.imgX, p.imgY, 1];
    for (let r = 0; r < 3; r++) {
      Xtx[r] += row[r] * m.x;
      Xty[r] += row[r] * m.y;
      for (let c = 0; c < 3; c++) {
        XtX[r][c] += row[r] * row[c];
      }
    }
  }

  const solX = solveLinearSystem(XtX, Xtx);
  const solY = solveLinearSystem(XtX, Xty);
  if (!solX || !solY) return null;

  const coeffs: Affine2D = {
    a: solX[0],
    b: solX[1],
    c: solX[2],
    d: solY[0],
    e: solY[1],
    f: solY[2],
  };

  // Sanity guard against collapsed / degenerate collinear points
  const det = coeffs.a * coeffs.e - coeffs.b * coeffs.d;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-18) return null;

  return {
    kind: 'affine',
    coeffs,
    map: (u, v) => ({
      mx: coeffs.a * u + coeffs.b * v + coeffs.c,
      my: coeffs.d * u + coeffs.e * v + coeffs.f,
    }),
  };
}

function tpsKernel(r2: number): number {
  if (r2 <= 1e-18) return 0;
  return r2 * Math.log(r2) * 0.5;
}

/**
 * Thin-Plate Spline (rubber-sheet) warp mapping normalized image (u,v) -> Mercator (mx, my).
 * Tiny regularization prevents instability when two points are placed very close together.
 */
export function fitTpsTransform(
  points: CompleteGcp[],
  regularization = 1e-5
): TpsTransform | null {
  const n = points.length;
  if (n < 4) return null;

  const dim = n + 3;
  const A: number[][] = Array.from({length: dim}, () => Array(dim).fill(0));
  const bx = Array(dim).fill(0);
  const by = Array(dim).fill(0);

  const uv = points.map((p) => ({u: p.imgX, v: p.imgY}));

  for (let i = 0; i < n; i++) {
    const m = latLngToTileXY(points[i].lat, points[i].lon, 0);
    bx[i] = m.x;
    by[i] = m.y;

    for (let j = 0; j < n; j++) {
      if (i === j) {
        A[i][j] = regularization;
      } else {
        const du = uv[i].u - uv[j].u;
        const dv = uv[i].v - uv[j].v;
        A[i][j] = tpsKernel(du * du + dv * dv);
      }
    }
    A[i][n] = 1;
    A[i][n + 1] = uv[i].u;
    A[i][n + 2] = uv[i].v;

    A[n][i] = 1;
    A[n + 1][i] = uv[i].u;
    A[n + 2][i] = uv[i].v;
  }

  const wx = solveLinearSystem(A, bx);
  const wy = solveLinearSystem(A, by);
  if (!wx || !wy) return null;

  const map = (u: number, v: number) => {
    let mx = wx[n] + wx[n + 1] * u + wx[n + 2] * v;
    let my = wy[n] + wy[n + 1] * u + wy[n + 2] * v;
    for (let i = 0; i < n; i++) {
      const du = u - uv[i].u;
      const dv = v - uv[i].v;
      const k = tpsKernel(du * du + dv * dv);
      mx += wx[i] * k;
      my += wy[i] * k;
    }
    return {mx, my};
  };

  return {kind: 'tps', points: uv, wx, wy, map};
}

/**
 * Fit control points and compute rectified Mercator bounds + per-point residual errors (meters).
 */
export function fitControlPoints(
  rawPoints: GroundControlPoint[],
  requestedMode: GcpTransformMode
): GcpFitResult | null {
  const complete = rawPoints.filter(isCompleteGcp);
  if (complete.length < 3) return null;

  let transform: GcpTransform | null = null;
  let actualMode: GcpTransformMode = requestedMode;

  if (requestedMode === 'tps' && complete.length >= 4) {
    transform = fitTpsTransform(complete);
  }
  if (!transform) {
    actualMode = 'affine';
    transform = fitAffineTransform(complete);
  }
  if (!transform) return null;

  // Sample border grid to bound rotated/warped scans tightly without clipping
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const samples: Array<[number, number]> = [
      [t, 0],
      [t, 1],
      [0, t],
      [1, t],
    ];
    for (const [u, v] of samples) {
      const {mx, my} = transform.map(u, v);
      if (!Number.isFinite(mx) || !Number.isFinite(my)) continue;
      if (mx < minX) minX = mx;
      if (mx > maxX) maxX = mx;
      if (my < minY) minY = my;
      if (my > maxY) maxY = my;
    }
  }

  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxY) ||
    maxX <= minX ||
    maxY <= minY
  ) {
    return null;
  }

  // Guard against wildly unstable TPS extrapolation on degenerate clicks
  const ptX = complete.map((p) => latLngToTileXY(p.lat, p.lon, 0).x);
  const ptY = complete.map((p) => latLngToTileXY(p.lat, p.lon, 0).y);
  const ptSpan = Math.max(
    1e-7,
    Math.max(...ptX) - Math.min(...ptX),
    Math.max(...ptY) - Math.min(...ptY)
  );
  if (Math.max(maxX - minX, maxY - minY) > ptSpan * 20) {
    // Fall back to stable affine fit if TPS extrapolated wildly
    const affine = fitAffineTransform(complete);
    if (!affine) return null;
    transform = affine;
    actualMode = 'affine';
    minX = Infinity;
    maxX = -Infinity;
    minY = Infinity;
    maxY = -Infinity;
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]) {
      const {mx, my} = transform.map(u, v);
      if (mx < minX) minX = mx;
      if (mx > maxX) maxX = mx;
      if (my < minY) minY = my;
      if (my > maxY) maxY = my;
    }
  }

  const nw = mercatorXYToLatLng(minX, minY);
  const se = mercatorXYToLatLng(maxX, maxY);

  const residualsById: Record<string, number> = {};
  let sqSum = 0;
  for (const p of complete) {
    const pred = transform.map(p.imgX, p.imgY);
    const ll = mercatorXYToLatLng(pred.mx, pred.my);
    const err = haversineMeters(p.lat, p.lon, ll.lat, ll.lon);
    residualsById[p.id] = err;
    sqSum += err * err;
  }

  return {
    mode: actualMode,
    transform,
    bounds: {
      north: nw.lat,
      south: se.lat,
      west: nw.lon,
      east: se.lon,
    },
    mercBounds: {minX, maxX, minY, maxY},
    residualsById,
    rmsMeters: Math.sqrt(sqSum / complete.length),
  };
}

/** Draw a single textured triangle onto a 2D canvas using exact affine UV mapping */
function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number,
  maxCoord: number
) {
  if (
    !Number.isFinite(dx0) ||
    !Number.isFinite(dy0) ||
    !Number.isFinite(dx1) ||
    !Number.isFinite(dy1) ||
    !Number.isFinite(dx2) ||
    !Number.isFinite(dy2)
  ) {
    return;
  }
  if (
    Math.abs(dx0) > maxCoord ||
    Math.abs(dy0) > maxCoord ||
    Math.abs(dx1) > maxCoord ||
    Math.abs(dy1) > maxCoord ||
    Math.abs(dx2) > maxCoord ||
    Math.abs(dy2) > maxCoord
  ) {
    return;
  }

  const denom = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
  if (Math.abs(denom) < 1e-6) return;

  // Slightly expand clip triangle outward from centroid to prevent hairline seams
  const cx = (dx0 + dx1 + dx2) / 3;
  const cy = (dy0 + dy1 + dy2) / 3;
  const expand = (x: number, y: number): [number, number] => {
    const vx = x - cx;
    const vy = y - cy;
    const len = Math.hypot(vx, vy);
    if (len < 1e-3) return [x, y];
    return [x + (vx / len) * 0.75, y + (vy / len) * 0.75];
  };
  const [e0x, e0y] = expand(dx0, dy0);
  const [e1x, e1y] = expand(dx1, dy1);
  const [e2x, e2y] = expand(dx2, dy2);

  const a = (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) / denom;
  const b = (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) / denom;
  const c = (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) / denom;
  const d = (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) / denom;
  const e =
    (dx0 * (sx1 * sy2 - sx2 * sy1) +
      dx1 * (sx2 * sy0 - sx0 * sy2) +
      dx2 * (sx0 * sy1 - sx1 * sy0)) /
    denom;
  const f =
    (dy0 * (sx1 * sy2 - sx2 * sy1) +
      dy1 * (sx2 * sy0 - sx0 * sy2) +
      dy2 * (sx0 * sy1 - sx1 * sy0)) /
    denom;

  if (![a, b, c, d, e, f].every(Number.isFinite)) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(e0x, e0y);
  ctx.lineTo(e1x, e1y);
  ctx.lineTo(e2x, e2y);
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(a, b, c, d, e, f);
  ctx.drawImage(source, 0, 0);
  ctx.restore();
}

/** Pre-scale large source images once so TPS triangle warping stays fast on the main thread */
function getScaledSource(
  img: HTMLImageElement,
  maxSide: number
): {source: HTMLImageElement | HTMLCanvasElement; width: number; height: number} {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const longest = Math.max(iw, ih);
  if (longest <= maxSide) {
    return {source: img, width: iw, height: ih};
  }
  const scale = maxSide / longest;
  const sw = Math.max(1, Math.round(iw * scale));
  const sh = Math.max(1, Math.round(ih * scale));
  const scratch = document.createElement('canvas');
  scratch.width = sw;
  scratch.height = sh;
  const sctx = scratch.getContext('2d');
  if (!sctx) {
    return {source: img, width: iw, height: ih};
  }
  sctx.drawImage(img, 0, 0, sw, sh);
  return {source: scratch, width: sw, height: sh};
}

/**
 * Render a north-up Web Mercator rectified image matching `fit.bounds`.
 * Transparent background outside rotated or warped edges.
 */
export function renderRectifiedMapDataUrl(
  img: HTMLImageElement,
  fit: GcpFitResult,
  maxDimension = 1200
): string {
  const rawW = img.naturalWidth;
  const rawH = img.naturalHeight;
  if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) {
    throw new Error('Source image has invalid dimensions.');
  }

  const {minX, maxX, minY, maxY} = fit.mercBounds;
  if (![minX, maxX, minY, maxY].every(Number.isFinite)) {
    throw new Error('Computed map bounds are not finite.');
  }
  const spanX = Math.max(1e-9, maxX - minX);
  const spanY = Math.max(1e-9, maxY - minY);
  const rawAspect = spanX / spanY;
  if (!Number.isFinite(rawAspect) || rawAspect <= 0) {
    throw new Error('Computed map aspect ratio is invalid.');
  }
  const aspect = Math.max(0.05, Math.min(20, rawAspect));

  const clampedMax = Math.max(256, Math.min(1600, maxDimension));
  let outW: number;
  let outH: number;
  if (aspect >= 1) {
    outW = clampedMax;
    outH = Math.max(64, Math.min(clampedMax, Math.round(outW / aspect)));
  } else {
    outH = clampedMax;
    outW = Math.max(64, Math.min(clampedMax, Math.round(outH * aspect)));
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return img.src;

  ctx.clearRect(0, 0, outW, outH);

  if (fit.transform.kind === 'affine') {
    const {source, width: iw, height: ih} = getScaledSource(img, clampedMax);
    const {a, b, c, d, e, f} = fit.transform.coeffs;
    const ta = (a * outW) / (spanX * iw);
    const tc = (b * outW) / (spanX * ih);
    const te = ((c - minX) / spanX) * outW;
    const tb = (d * outH) / (spanY * iw);
    const td = (e * outH) / (spanY * ih);
    const tf = ((f - minY) / spanY) * outH;
    if (![ta, tb, tc, td, te, tf].every(Number.isFinite)) {
      throw new Error('Affine transform produced non-finite values.');
    }
    ctx.setTransform(ta, tb, tc, td, te, tf);
    ctx.drawImage(source, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    // Pre-scale source bitmap once before drawing 512 clipped triangles
    const {source, width: iw, height: ih} = getScaledSource(img, Math.min(clampedMax, 1024));
    const grid = 16;
    const maxCoord = Math.max(outW, outH) * 4;
    const pts: Array<Array<{sx: number; sy: number; dx: number; dy: number}>> = [];
    for (let gy = 0; gy <= grid; gy++) {
      const v = gy / grid;
      const row: Array<{sx: number; sy: number; dx: number; dy: number}> = [];
      for (let gx = 0; gx <= grid; gx++) {
        const u = gx / grid;
        const {mx, my} = fit.transform.map(u, v);
        row.push({
          sx: u * iw,
          sy: v * ih,
          dx: ((mx - minX) / spanX) * outW,
          dy: ((my - minY) / spanY) * outH,
        });
      }
      pts.push(row);
    }

    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        const p00 = pts[gy][gx];
        const p10 = pts[gy][gx + 1];
        const p01 = pts[gy + 1][gx];
        const p11 = pts[gy + 1][gx + 1];
        drawTexturedTriangle(
          ctx,
          source,
          p00.sx,
          p00.sy,
          p10.sx,
          p10.sy,
          p11.sx,
          p11.sy,
          p00.dx,
          p00.dy,
          p10.dx,
          p10.dy,
          p11.dx,
          p11.dy,
          maxCoord
        );
        drawTexturedTriangle(
          ctx,
          source,
          p00.sx,
          p00.sy,
          p11.sx,
          p11.sy,
          p01.sx,
          p01.sy,
          p00.dx,
          p00.dy,
          p11.dx,
          p11.dy,
          p01.dx,
          p01.dy,
          maxCoord
        );
      }
    }
  }

  return canvas.toDataURL('image/png');
}
