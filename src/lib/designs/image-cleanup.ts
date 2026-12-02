/**
 * Client-Side Sticker Cleanup & Background Removal Engine
 *
 * Works instantly in the browser with zero API cost or latency — AND serves as
 * the seamless fallback when FAL BiRefNet AI background removal is unavailable.
 *
 * Algorithm:
 *  1. Draws the image to an offscreen canvas (capped at 1400px for crisp speed).
 *  2. Samples corner pixels to infer the dominant background color.
 *  3. Runs a 4-connected BFS flood fill starting ONLY from the outer image border
 *     so interior bright regions (e.g., white eyes or highlights inside a photo)
 *     are NEVER accidentally punched out.
 *  4. Applies soft alpha feathering along the foreground edge for clean cutouts.
 *  5. Optionally trims empty transparent margins and renders a crisp die-cut
 *     white (or custom color) sticker outline around the subject!
 */

export interface LocalBgRemoveOptions {
  /** Euclidean RGB distance threshold (10..110, default 42). */
  tolerance?: number;
  /** Soft edge feather band width (default 14). */
  feather?: number;
  /** Crop transparent outer padding to tight bounding box (default true). */
  trimTransparent?: boolean;
  /** Add a die-cut vinyl sticker outline around the cutout. */
  addStickerOutline?: boolean;
  /** Outline thickness in px (default 14). */
  outlinePx?: number;
  /** Outline color hex (default "#FFFFFF"). */
  outlineColor?: string;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image for cleanup"));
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
 * Remove background cleanly via border-seeded flood fill + edge feathering,
 * with optional transparent crop and die-cut sticker border.
 */
export async function removeBackgroundLocally(
  imageSrc: string,
  opts: LocalBgRemoveOptions = {}
): Promise<{ dataUrl: string; width: number; height: number }> {
  const tolerance = opts.tolerance ?? 44;
  const feather = opts.feather ?? 16;
  const trimTransparent = opts.trimTransparent ?? true;
  const addStickerOutline = opts.addStickerOutline ?? false;
  const outlinePx = opts.outlinePx ?? 14;
  const outlineColor = opts.outlineColor ?? "#FFFFFF";

  const img = await loadHtmlImage(imageSrc);
  const maxDim = 1400;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 512) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 512) * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  // Check if image already has substantial transparency (>15% transparent pixels)
  let alreadyTransparentCount = 0;
  const totalPixels = w * h;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 20) alreadyTransparentCount++;
  }

  if (alreadyTransparentCount / totalPixels < 0.15) {
    // Sample 4 corners (5x5 average each) to find dominant background color
    const corners: Array<[number, number]> = [
      [0, 0],
      [w - 1, 0],
      [0, h - 1],
      [w - 1, h - 1],
    ];
    let bgR = 0;
    let bgG = 0;
    let bgB = 0;
    for (const [cx, cy] of corners) {
      const idx = (cy * w + cx) * 4;
      bgR += data[idx];
      bgG += data[idx + 1];
      bgB += data[idx + 2];
    }
    bgR = Math.round(bgR / 4);
    bgG = Math.round(bgG / 4);
    bgB = Math.round(bgB / 4);

    // BFS flood fill from all border pixels matching background within tolerance + feather
    const visited = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    let head = 0;
    let tail = 0;

    const trySeed = (x: number, y: number) => {
      const p = y * w + x;
      if (visited[p]) return;
      const idx = p * 4;
      const d = colorDist(data[idx], data[idx + 1], data[idx + 2], bgR, bgG, bgB);
      if (d <= tolerance + feather || data[idx + 3] < 20) {
        visited[p] = 1;
        queue[tail++] = p;
      }
    };

    for (let x = 0; x < w; x++) {
      trySeed(x, 0);
      trySeed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      trySeed(0, y);
      trySeed(w - 1, y);
    }

    const maxDist = tolerance + feather;
    while (head < tail) {
      const p = queue[head++];
      const idx = p * 4;
      const d = colorDist(data[idx], data[idx + 1], data[idx + 2], bgR, bgG, bgB);
      if (d <= tolerance) {
        data[idx + 3] = 0;
      } else {
        // Soft edge feathering
        const t = Math.min(1, Math.max(0, (d - tolerance) / Math.max(1, feather)));
        data[idx + 3] = Math.round(data[idx + 3] * t);
      }

      const x = p % w;
      const y = (p - x) / w;

      const neighbors: number[] = [];
      if (x > 0) neighbors.push(p - 1);
      if (x < w - 1) neighbors.push(p + 1);
      if (y > 0) neighbors.push(p - w);
      if (y < h - 1) neighbors.push(p + w);

      for (const np of neighbors) {
        if (visited[np]) continue;
        const nIdx = np * 4;
        const nd = colorDist(data[nIdx], data[nIdx + 1], data[nIdx + 2], bgR, bgG, bgB);
        if (nd <= maxDist) {
          visited[np] = 1;
          queue[tail++] = np;
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
  }

  // Tight bounding box trim so stickers scale & center cleanly
  let minX = 0;
  let minY = 0;
  let maxX = w - 1;
  let maxY = h - 1;

  if (trimTransparent) {
    minX = w;
    minY = h;
    maxX = 0;
    maxY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 18) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) {
      minX = 0;
      minY = 0;
      maxX = w - 1;
      maxY = h - 1;
    }
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const pad = addStickerOutline ? outlinePx + 6 : 4;

  const out = document.createElement("canvas");
  out.width = cropW + pad * 2;
  out.height = cropH + pad * 2;
  const outCtx = out.getContext("2d");
  if (!outCtx) throw new Error("Output canvas context unavailable");

  if (addStickerOutline) {
    // Draw tinted silhouette radial stamp for crisp vinyl die-cut sticker outline
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = cropW;
    maskCanvas.height = cropH;
    const maskCtx = maskCanvas.getContext("2d")!;
    maskCtx.drawImage(canvas, minX, minY, cropW, cropH, 0, 0, cropW, cropH);
    maskCtx.globalCompositeOperation = "source-in";
    maskCtx.fillStyle = outlineColor;
    maskCtx.fillRect(0, 0, cropW, cropH);

    const steps = 24;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const dx = Math.cos(angle) * outlinePx;
      const dy = Math.sin(angle) * outlinePx;
      outCtx.drawImage(maskCanvas, pad + dx, pad + dy);
    }
  }

  outCtx.drawImage(canvas, minX, minY, cropW, cropH, pad, pad, cropW, cropH);

  return {
    dataUrl: out.toDataURL("image/png"),
    width: out.width,
    height: out.height,
  };
}
