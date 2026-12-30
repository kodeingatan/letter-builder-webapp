export interface RemoveBackgroundOptions {
  mode: "auto" | "color";
  tolerance: number;
  color?: string;
}

export interface CropRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CompressOptions {
  quality: number;
  maxDimension?: number;
}

export type ImageEffectName = "sketch" | "watercolor" | "mosaic" | "posterize";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (!src.startsWith("data:") && !src.startsWith("blob:")) {
      image.crossOrigin = "anonymous";
    }
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("Gambar tidak dapat dimuat. Periksa kembali sumber gambar."));
    image.src = src;
  });
}

function createProcessingCanvas(
  image: HTMLImageElement,
  maxDimension: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; width: number; height: number } {
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (!naturalWidth || !naturalHeight) {
    throw new Error("Ukuran gambar tidak valid.");
  }
  const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Browser tidak mendukung pengolahan gambar.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  return { canvas, ctx, width, height };
}

function readPixels(ctx: CanvasRenderingContext2D, width: number, height: number): ImageData {
  try {
    return ctx.getImageData(0, 0, width, height);
  } catch {
    throw new Error(
      "Gambar dari URL eksternal tidak dapat diproses karena kebijakan CORS. Unggah ulang gambar sebagai file.",
    );
  }
}

function canvasDataUrl(canvas: HTMLCanvasElement, sourceSrc: string, forcePng = false): string {
  try {
    if (forcePng || /^data:image\/(png|webp)/i.test(sourceSrc)) {
      return canvas.toDataURL("image/png");
    }
    return canvas.toDataURL("image/jpeg", 0.92);
  } catch {
    throw new Error(
      "Gambar tidak dapat diproses karena kebijakan keamanan browser. Unggah ulang gambar sebagai file.",
    );
  }
}

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function parseHexColor(color: string): [number, number, number] {
  const normalized = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(normalized)) {
    return [
      parseInt(normalized.slice(1, 3), 16),
      parseInt(normalized.slice(3, 5), 16),
      parseInt(normalized.slice(5, 7), 16),
    ];
  }
  if (/^#[0-9a-f]{3}$/i.test(normalized)) {
    const [r, g, b] = normalized.slice(1);
    return [
      parseInt(`${r}${r}`, 16),
      parseInt(`${g}${g}`, 16),
      parseInt(`${b}${b}`, 16),
    ];
  }
  return [255, 255, 255];
}

function removeBackgroundAuto(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance: number,
) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const limit = Math.max(0, tolerance) * 2.2;
  const limitSq = limit * limit;

  const seed = (startIndex: number) => {
    const offset = startIndex * 4;
    if (data[offset + 3] < 8) {
      visited[startIndex] = 1;
      return;
    }
    const refR = data[offset];
    const refG = data[offset + 1];
    const refB = data[offset + 2];
    let head = 0;
    let tail = 0;

    const tryVisit = (index: number) => {
      if (visited[index]) return;
      const i = index * 4;
      if (data[i + 3] < 8) {
        visited[index] = 1;
        return;
      }
      const dr = data[i] - refR;
      const dg = data[i + 1] - refG;
      const db = data[i + 2] - refB;
      if (dr * dr + dg * dg + db * db > limitSq) return;
      visited[index] = 1;
      data[i + 3] = 0;
      queue[tail++] = index;
    };

    tryVisit(startIndex);
    while (head < tail) {
      const current = queue[head++];
      const x = current % width;
      const y = (current / width) | 0;
      if (x > 0) tryVisit(current - 1);
      if (x < width - 1) tryVisit(current + 1);
      if (y > 0) tryVisit(current - width);
      if (y < height - 1) tryVisit(current + width);
    }
  };

  for (let x = 0; x < width; x += 1) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    seed(y * width);
    seed(y * width + width - 1);
  }
}

export async function removeBackground(
  src: string,
  options: RemoveBackgroundOptions,
): Promise<string> {
  const image = await loadImage(src);
  const { canvas, ctx, width, height } = createProcessingCanvas(image, 2000);
  const imageData = readPixels(ctx, width, height);
  const data = imageData.data;
  const tolerance = Math.max(0, Math.min(100, options.tolerance));

  if (options.mode === "auto") {
    removeBackgroundAuto(data, width, height, tolerance);
  } else {
    const [targetR, targetG, targetB] = parseHexColor(options.color ?? "#ffffff");
    const limit = tolerance * 2.2;
    const limitSq = limit * limit;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const dr = data[i] - targetR;
      const dg = data[i + 1] - targetG;
      const db = data[i + 2] - targetB;
      if (dr * dr + dg * dg + db * db <= limitSq) data[i + 3] = 0;
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return canvasDataUrl(canvas, src, true);
}

function boxBlur(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
) {
  if (radius <= 0) return;
  const temp = new Uint8ClampedArray(data.length);
  const window = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dx = -radius; dx <= radius; dx += 1) {
        const sx = Math.max(0, Math.min(width - 1, x + dx));
        const i = (y * width + sx) * 4;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        a += data[i + 3];
      }
      const o = (y * width + x) * 4;
      temp[o] = r / window;
      temp[o + 1] = g / window;
      temp[o + 2] = b / window;
      temp[o + 3] = a / window;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const sy = Math.max(0, Math.min(height - 1, y + dy));
        const i = (sy * width + x) * 4;
        r += temp[i];
        g += temp[i + 1];
        b += temp[i + 2];
        a += temp[i + 3];
      }
      const o = (y * width + x) * 4;
      data[o] = r / window;
      data[o + 1] = g / window;
      data[o + 2] = b / window;
      data[o + 3] = a / window;
    }
  }
}

function applyPosterize(data: Uint8ClampedArray, levels: number) {
  const step = 255 / Math.max(1, levels - 1);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    data[i] = clampChannel(Math.round(data[i] / step) * step);
    data[i + 1] = clampChannel(Math.round(data[i + 1] / step) * step);
    data[i + 2] = clampChannel(Math.round(data[i + 2] / step) * step);
  }
}

function applySketch(data: Uint8ClampedArray, width: number, height: number) {
  const total = width * height;
  const gray = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const o = i * 4;
    gray[i] = data[o] * 0.299 + data[o + 1] * 0.587 + data[o + 2] * 0.114;
  }
  const output = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const o = i * 4;
      const alpha = data[o + 3];
      if (alpha === 0) {
        output[o + 3] = 0;
        continue;
      }
      let value = 255;
      if (x > 0 && y > 0 && x < width - 1 && y < height - 1) {
        const tl = gray[i - width - 1];
        const tc = gray[i - width];
        const tr = gray[i - width + 1];
        const ml = gray[i - 1];
        const mr = gray[i + 1];
        const bl = gray[i + width - 1];
        const bc = gray[i + width];
        const br = gray[i + width + 1];
        const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const magnitude = Math.sqrt(gx * gx + gy * gy);
        value = Math.max(0, 255 - Math.min(255, magnitude * 1.1));
        const shading = 255 - (255 - gray[i]) * 0.12;
        value = Math.min(value, shading);
      }
      output[o] = value;
      output[o + 1] = value;
      output[o + 2] = value;
      output[o + 3] = alpha;
    }
  }
  data.set(output);
}

function applyWatercolor(data: Uint8ClampedArray, width: number, height: number) {
  boxBlur(data, width, height, 2);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const luma = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    data[i] = clampChannel(luma + (data[i] - luma) * 1.3);
    data[i + 1] = clampChannel(luma + (data[i + 1] - luma) * 1.3);
    data[i + 2] = clampChannel(luma + (data[i + 2] - luma) * 1.3);
  }
  applyPosterize(data, 6);
  boxBlur(data, width, height, 1);
}

function applyMosaic(data: Uint8ClampedArray, width: number, height: number) {
  const block = Math.max(6, Math.round(Math.min(width, height) / 40));
  for (let by = 0; by < height; by += block) {
    for (let bx = 0; bx < width; bx += block) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      const maxY = Math.min(height, by + block);
      const maxX = Math.min(width, bx + block);
      for (let y = by; y < maxY; y += 1) {
        for (let x = bx; x < maxX; x += 1) {
          const i = (y * width + x) * 4;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          a += data[i + 3];
          count += 1;
        }
      }
      if (count === 0) continue;
      const avgR = r / count;
      const avgG = g / count;
      const avgB = b / count;
      const avgA = a / count;
      for (let y = by; y < maxY; y += 1) {
        for (let x = bx; x < maxX; x += 1) {
          const i = (y * width + x) * 4;
          data[i] = avgR;
          data[i + 1] = avgG;
          data[i + 2] = avgB;
          data[i + 3] = avgA;
        }
      }
    }
  }
}

export async function applyArtisticEffect(src: string, effect: ImageEffectName): Promise<string> {
  const image = await loadImage(src);
  const { canvas, ctx, width, height } = createProcessingCanvas(image, 1600);
  const imageData = readPixels(ctx, width, height);
  const data = imageData.data;
  if (effect === "sketch") applySketch(data, width, height);
  else if (effect === "watercolor") applyWatercolor(data, width, height);
  else if (effect === "mosaic") applyMosaic(data, width, height);
  else applyPosterize(data, 5);
  ctx.putImageData(imageData, 0, 0);
  return canvasDataUrl(canvas, src);
}

export async function cropImage(src: string, rect: CropRect): Promise<string> {
  const left = Math.max(0, Math.min(95, rect.left));
  const right = Math.max(0, Math.min(95, rect.right));
  const top = Math.max(0, Math.min(95, rect.top));
  const bottom = Math.max(0, Math.min(95, rect.bottom));
  if (left + right >= 100 || top + bottom >= 100) {
    throw new Error("Area potong tidak valid.");
  }
  const image = await loadImage(src);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  const sx = Math.round((naturalWidth * left) / 100);
  const sy = Math.round((naturalHeight * top) / 100);
  const sw = Math.max(1, Math.round((naturalWidth * (100 - left - right)) / 100));
  const sh = Math.max(1, Math.round((naturalHeight * (100 - top - bottom)) / 100));
  const scale = Math.min(1, 2400 / Math.max(sw, sh));
  const cw = Math.max(1, Math.round(sw * scale));
  const ch = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Browser tidak mendukung pengolahan gambar.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, cw, ch);
  return canvasDataUrl(canvas, src);
}

export async function compressImage(
  src: string,
  options: CompressOptions,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const image = await loadImage(src);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  const maxDimension = options.maxDimension ?? 1800;
  const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Browser tidak mendukung pengolahan gambar.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  const quality = Math.max(0.1, Math.min(1, options.quality));
  let dataUrl: string;
  try {
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  } catch {
    throw new Error(
      "Gambar tidak dapat dikompres karena kebijakan keamanan browser. Unggah ulang gambar sebagai file.",
    );
  }
  return { dataUrl, width, height };
}

export function estimateDataUrlBytes(src: string): number {
  if (!src.startsWith("data:")) return 0;
  const comma = src.indexOf(",");
  if (comma < 0) return 0;
  const payload = src.slice(comma + 1);
  if (!/;base64/i.test(src.slice(0, comma))) return payload.length;
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
