import { BLUEPRINT_LIMITS } from '../types/domain';

export type MediaPreset = 'brand' | 'product';

export function isValidMediaUrl(raw?: string | null): boolean {
  if (!raw) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (
    trimmed.length <= BLUEPRINT_LIMITS.IMAGE_HTTPS_MAX &&
    BLUEPRINT_LIMITS.HTTPS_URL_REGEX.test(trimmed)
  ) {
    return true;
  }
  if (
    trimmed.length <= BLUEPRINT_LIMITS.IMAGE_DATA_URL_MAX &&
    (trimmed.startsWith('data:image/webp;base64,') ||
      trimmed.startsWith('data:image/jpeg;base64,') ||
      trimmed.startsWith('data:image/png;base64,'))
  ) {
    return true;
  }
  return false;
}

export function normalizeMediaUrlInput(raw: string): string {
  return raw.trim();
}

function loadHtmlImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('invalid_image_file'));
    };
    img.src = objectUrl;
  });
}

function loadHtmlImageFromSrc(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image_load_failed'));
    img.src = src;
  });
}

function colorDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Removes uniform outer studio/solid backgrounds (white, light gray, or solid colors)
 * using border-seeded flood-fill + anti-aliased edge feathering, then trims excess
 * transparent margins while keeping a small breathing margin so the entire product
 * remains intact and uncropped.
 */
function buildBackgroundRemovedCanvas(
  img: HTMLImageElement,
  maxDim: number
): HTMLCanvasElement {
  const srcW = Math.max(1, img.naturalWidth || img.width || maxDim);
  const srcH = Math.max(1, img.naturalHeight || img.height || maxDim);
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('canvas_unavailable');
  }

  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch {
    // Tainted canvas (external image without CORS); return original drawn canvas as-is
    return canvas;
  }

  const data = imageData.data;
  const totalPixels = w * h;

  // Sample border pixels to detect transparency or dominant background color
  const borderIndices: number[] = [];
  for (let x = 0; x < w; x++) {
    borderIndices.push(x);
    if (h > 1) borderIndices.push((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    borderIndices.push(y * w);
    if (w > 1) borderIndices.push(y * w + (w - 1));
  }

  let transparentBorderCount = 0;
  for (let i = 0; i < borderIndices.length; i++) {
    const idx4 = borderIndices[i] * 4;
    if (data[idx4 + 3] < 245) {
      transparentBorderCount++;
    }
  }

  const alreadyHasAlphaBorder = transparentBorderCount > borderIndices.length * 0.08;

  if (!alreadyHasAlphaBorder && borderIndices.length > 0) {
    // Find dominant border color via 16-level quantization
    const buckets = new Map<
      string,
      { count: number; sumR: number; sumG: number; sumB: number }
    >();

    for (let i = 0; i < borderIndices.length; i++) {
      const idx4 = borderIndices[i] * 4;
      const r = data[idx4];
      const g = data[idx4 + 1];
      const b = data[idx4 + 2];
      const key = `${r >> 4},${g >> 4},${b >> 4}`;
      const existing = buckets.get(key);
      if (existing) {
        existing.count++;
        existing.sumR += r;
        existing.sumG += g;
        existing.sumB += b;
      } else {
        buckets.set(key, { count: 1, sumR: r, sumG: g, sumB: b });
      }
    }

    let bestBucket = { count: 0, sumR: 255, sumG: 255, sumB: 255 };
    for (const bucket of buckets.values()) {
      if (bucket.count > bestBucket.count) {
        bestBucket = bucket;
      }
    }

    const bgR = bestBucket.count > 0 ? bestBucket.sumR / bestBucket.count : 255;
    const bgG = bestBucket.count > 0 ? bestBucket.sumG / bestBucket.count : 255;
    const bgB = bestBucket.count > 0 ? bestBucket.sumB / bestBucket.count : 255;

    const bgMax = Math.max(bgR, bgG, bgB);
    const bgMin = Math.min(bgR, bgG, bgB);
    const isLightNeutralBg = bgMin > 215 && bgMax - bgMin < 30;

    let matchingBorder = 0;
    const seedTolerance = isLightNeutralBg ? 52 : 42;
    for (let i = 0; i < borderIndices.length; i++) {
      const idx4 = borderIndices[i] * 4;
      const dist = colorDist(data[idx4], data[idx4 + 1], data[idx4 + 2], bgR, bgG, bgB);
      if (dist <= seedTolerance) {
        matchingBorder++;
      }
    }

    // Only flood-fill remove background when border is reasonably uniform
    if (matchingBorder >= borderIndices.length * 0.38) {
      const visited = new Uint8Array(totalPixels);
      const isBg = new Uint8Array(totalPixels);
      const queue = new Int32Array(totalPixels);
      let head = 0;
      let tail = 0;

      for (let i = 0; i < borderIndices.length; i++) {
        const p = borderIndices[i];
        if (visited[p]) continue;
        const idx4 = p * 4;
        const dist = colorDist(data[idx4], data[idx4 + 1], data[idx4 + 2], bgR, bgG, bgB);
        if (dist <= seedTolerance) {
          visited[p] = 1;
          isBg[p] = 1;
          queue[tail++] = p;
        }
      }

      const hardTolerance = isLightNeutralBg ? 44 : 36;
      const softMaxTolerance = isLightNeutralBg ? 74 : 58;
      const localStepTolerance = isLightNeutralBg ? 24 : 18;

      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % w;
        const cy = (curr - cx) / w;
        const c4 = curr * 4;
        const cr = data[c4];
        const cg = data[c4 + 1];
        const cb = data[c4 + 2];

        const neighbors = [
          cx > 0 ? curr - 1 : -1,
          cx + 1 < w ? curr + 1 : -1,
          cy > 0 ? curr - w : -1,
          cy + 1 < h ? curr + w : -1,
        ];

        for (let n = 0; n < 4; n++) {
          const next = neighbors[n];
          if (next < 0 || visited[next]) continue;
          const n4 = next * 4;
          const nr = data[n4];
          const ng = data[n4 + 1];
          const nb = data[n4 + 2];

          const distToBg = colorDist(nr, ng, nb, bgR, bgG, bgB);
          const distToCurr = colorDist(nr, ng, nb, cr, cg, cb);

          const isNearWhiteNeutral =
            isLightNeutralBg &&
            Math.min(nr, ng, nb) > 224 &&
            Math.max(nr, ng, nb) - Math.min(nr, ng, nb) < 22 &&
            distToCurr <= 28;

          if (
            distToBg <= hardTolerance ||
            (distToBg <= softMaxTolerance && distToCurr <= localStepTolerance) ||
            isNearWhiteNeutral
          ) {
            visited[next] = 1;
            isBg[next] = 1;
            queue[tail++] = next;
          }
        }
      }

      // Erase background pixels and gently feather 1px foreground edge against background
      let fgCount = 0;
      for (let p = 0; p < totalPixels; p++) {
        if (!isBg[p]) fgCount++;
      }

      // Safety check: only apply mask if at least 4% of image remains as foreground
      if (fgCount > totalPixels * 0.04) {
        for (let p = 0; p < totalPixels; p++) {
          if (isBg[p]) {
            data[p * 4 + 3] = 0;
          }
        }

        // Anti-aliased edge feathering on foreground pixels touching removed background
        const featherUpper = softMaxTolerance + 30;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const p = y * w + x;
            if (isBg[p]) continue;

            const touchesBg =
              (x > 0 && isBg[p - 1] === 1) ||
              (x + 1 < w && isBg[p + 1] === 1) ||
              (y > 0 && isBg[p - w] === 1) ||
              (y + 1 < h && isBg[p + w] === 1);

            if (!touchesBg) continue;

            const idx4 = p * 4;
            const dist = colorDist(
              data[idx4],
              data[idx4 + 1],
              data[idx4 + 2],
              bgR,
              bgG,
              bgB
            );
            if (dist < featherUpper) {
              const ratio = Math.max(
                0,
                Math.min(1, (dist - hardTolerance * 0.65) / (featherUpper - hardTolerance * 0.65))
              );
              data[idx4 + 3] = Math.round(data[idx4 + 3] * ratio);
            }
          }
        }

        ctx.putImageData(imageData, 0, 0);
      }
    }
  }

  // Trim excessive transparent outer margins so the full product fills the frame cleanly
  const trimmedData = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (trimmedData[(y * w + x) * 4 + 3] > 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX > minX && maxY > minY) {
    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    // Only trim if meaningful empty border was found
    if (cropW < w - 2 || cropH < h - 2) {
      const pad = Math.max(2, Math.round(Math.max(cropW, cropH) * 0.03));
      const outCanvas = document.createElement('canvas');
      outCanvas.width = cropW + pad * 2;
      outCanvas.height = cropH + pad * 2;
      const outCtx = outCanvas.getContext('2d');
      if (outCtx) {
        outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
        outCtx.drawImage(canvas, minX, minY, cropW, cropH, pad, pad, cropW, cropH);
        return outCanvas;
      }
    }
  }

  return canvas;
}

function encodeTransparentCanvas(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/png' | 'image/jpeg',
  quality: number
): string {
  if (mimeType === 'image/jpeg') {
    const opaque = document.createElement('canvas');
    opaque.width = canvas.width;
    opaque.height = canvas.height;
    const ctx = opaque.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, opaque.width, opaque.height);
      ctx.drawImage(canvas, 0, 0);
      return opaque.toDataURL('image/jpeg', quality);
    }
  }
  return canvas.toDataURL(mimeType, quality);
}

export async function compressImageFileToDataUrl(
  file: File,
  preset: MediaPreset
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('invalid_image_file');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('image_too_large');
  }

  const img = await loadHtmlImageFromFile(file);
  const maxBytes = preset === 'brand' ? 45000 : 58000;
  const dimensionSteps = preset === 'brand' ? [192, 144, 112] : [440, 340, 260];
  const qualitySteps = [0.84, 0.72, 0.6, 0.48];

  for (const dim of dimensionSteps) {
    const processedCanvas = buildBackgroundRemovedCanvas(img, dim);

    for (const q of qualitySteps) {
      const webpUrl = encodeTransparentCanvas(processedCanvas, 'image/webp', q);
      if (webpUrl.startsWith('data:image/webp;base64,') && webpUrl.length <= maxBytes) {
        return webpUrl;
      }
    }

    // Fallback to transparent PNG if browser does not support WebP encoding
    const pngUrl = encodeTransparentCanvas(processedCanvas, 'image/png', 1);
    if (pngUrl.startsWith('data:image/png;base64,') && pngUrl.length <= maxBytes) {
      return pngUrl;
    }
  }

  // Final compact pass keeping transparency via WebP/PNG first, JPEG as absolute last resort
  const compactCanvas = buildBackgroundRemovedCanvas(img, preset === 'brand' ? 96 : 220);
  const compactWebp = encodeTransparentCanvas(compactCanvas, 'image/webp', 0.42);
  if (
    compactWebp.startsWith('data:image/webp;base64,') &&
    compactWebp.length <= BLUEPRINT_LIMITS.IMAGE_DATA_URL_MAX
  ) {
    return compactWebp;
  }
  const compactPng = encodeTransparentCanvas(compactCanvas, 'image/png', 1);
  if (
    compactPng.startsWith('data:image/png;base64,') &&
    compactPng.length <= BLUEPRINT_LIMITS.IMAGE_DATA_URL_MAX
  ) {
    return compactPng;
  }
  const fallbackJpeg = encodeTransparentCanvas(compactCanvas, 'image/jpeg', 0.45);
  if (fallbackJpeg.length <= BLUEPRINT_LIMITS.IMAGE_DATA_URL_MAX) {
    return fallbackJpeg;
  }
  throw new Error('image_too_large');
}

const processedSrcCache = new Map<string, string>();
const inFlightProcessing = new Map<string, Promise<string>>();

export function getCachedTransparentSrc(src: string): string | undefined {
  return processedSrcCache.get(src);
}

/**
 * Processes an existing image URL/data-URL in the browser to strip uniform backgrounds
 * and trim excess margins, caching the resulting transparent data URL in memory.
 */
export function getBackgroundRemovedSrc(src: string, maxDim = 440): Promise<string> {
  const clean = src.trim();
  if (!clean) return Promise.resolve('');

  const cached = processedSrcCache.get(clean);
  if (cached) return Promise.resolve(cached);

  const pending = inFlightProcessing.get(clean);
  if (pending) return pending;

  const task = (async () => {
    try {
      const img = await loadHtmlImageFromSrc(clean);
      const canvas = buildBackgroundRemovedCanvas(img, maxDim);
      let result = canvas.toDataURL('image/webp', 0.88);
      if (!result.startsWith('data:image/webp;base64,')) {
        result = canvas.toDataURL('image/png');
      }
      processedSrcCache.set(clean, result);
      return result;
    } catch {
      processedSrcCache.set(clean, clean);
      return clean;
    } finally {
      inFlightProcessing.delete(clean);
    }
  })();

  inFlightProcessing.set(clean, task);
  return task;
}
