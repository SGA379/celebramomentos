"use client";

// The picture of a finished phone case kept with the cart line and the order. It is drawn here from the same layers
// and the same placement (lib/photo-frame.ts) the studio shows, instead of being captured from the page: Safari (so
// every iPhone browser) leaves masked images out of a captured page, and the saved picture was an empty phone.
import { blurredBackgroundUrl, normalizePlacement, placePhoto, type PhotoPlacement } from "@/lib/photo-frame";

type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
// Where the print area is on the mockup, in the mockup's own pixels (Printeers layers).
export type CaseArea = { maskWidthPx: number; maskHeightPx: number; maskOffsetXPx: number; maskOffsetYPx: number };

const TARGET_SIDE = 720;
// Room kept around the print area for the edges of the case, as a part of the mockup's width.
const MARGIN = 0.045;

// The part of the mockup worth showing. A slim phone stands in the middle of a square, mostly empty mockup, too small
// to judge a photo on: that empty space is left out. A mockup whose print area is off centre shows something else
// beside it (the front of a folding phone's case) and is kept whole.
export function caseWindow(area: CaseArea, canvas: Size): Rect {
  const right = canvas.width - area.maskOffsetXPx - area.maskWidthPx;
  if (!(area.maskWidthPx > 0) || !(area.maskHeightPx > 0) || Math.abs(right - area.maskOffsetXPx) > canvas.width * 0.05) return { x: 0, y: 0, ...canvas };
  const margin = canvas.width * MARGIN;
  const x = Math.max(0, area.maskOffsetXPx - margin);
  const y = Math.max(0, area.maskOffsetYPx - margin);
  return { x, y, width: Math.min(canvas.width, area.maskOffsetXPx + area.maskWidthPx + margin) - x, height: Math.min(canvas.height, area.maskOffsetYPx + area.maskHeightPx + margin) - y };
}

// The part of a photo that fills a box of the frame's shape, centred (what the blurred background is made from).
export function coverSource(photo: Size, frame: Size): Rect {
  const scale = Math.max(frame.width / photo.width, frame.height / photo.height);
  const width = frame.width / scale, height = frame.height / scale;
  return { x: (photo.width - width) / 2, y: (photo.height - height) / 2, width, height };
}

const load = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  // Photos already uploaded come from Cloudinary, which allows other sites to read them; without this the canvas
  // could not be saved.
  if (/^https?:/.test(src)) image.crossOrigin = "anonymous";
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error("An image of the case preview could not be loaded"));
  image.src = src;
});

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

// A photo not uploaded yet is blurred here: drawn very small and enlarged in steps (Safari has no canvas filter).
function blurred(photo: HTMLImageElement, frame: Size) {
  const source = coverSource({ width: photo.naturalWidth, height: photo.naturalHeight }, frame);
  const short = 9 / Math.min(frame.width, frame.height);
  const small = { width: frame.width * short, height: frame.height * short };
  // Halved step by step: in one go Safari only looks at a few pixels of the photo, and a line along its edge
  // would colour the whole background.
  let factor = 1;
  while (small.width * factor * 2 <= source.width) factor *= 2;
  let { canvas, context } = canvasOf(small.width * factor, small.height * factor);
  context.drawImage(photo, source.x, source.y, source.width, source.height, 0, 0, canvas.width, canvas.height);
  for (factor /= 2; factor >= 1; factor /= 2) {
    const next = canvasOf(small.width * factor, small.height * factor);
    next.context.drawImage(canvas, 0, 0, next.canvas.width, next.canvas.height);
    ({ canvas, context } = next);
  }
  for (let step = 0; step < 4; step += 1) {
    const next = canvasOf(canvas.width * 2.6, canvas.height * 2.6);
    next.context.drawImage(canvas, 0, 0, next.canvas.width, next.canvas.height);
    ({ canvas, context } = next);
  }
  context.fillStyle = "rgba(0,0,0,.08)";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

export type CasePreviewInput = {
  photo: string;
  // The print area in print pixels, and where the customer put the photo in it.
  frame: Size;
  placement: PhotoPlacement;
  // Addresses of the mockup's layers; null draws the printed picture alone.
  mockup: { base: string; mask: string | null; top: string | null; maskCanvas: boolean; area: CaseArea } | null;
};

// The finished case as a JPEG data URL, or null when it cannot be drawn (the caller then captures the page instead).
export async function drawCasePreview({ photo: src, frame, placement, mockup }: CasePreviewInput): Promise<string | null> {
  try {
    const [photo, base, mask, top] = await Promise.all([load(src), mockup ? load(mockup.base) : null, mockup?.mask ? load(mockup.mask) : null, mockup?.top ? load(mockup.top) : null]);
    const mockupSize = base ? { width: base.naturalWidth, height: base.naturalHeight } : frame;
    const view = base && mockup ? caseWindow(mockup.area, mockupSize) : { x: 0, y: 0, ...frame };
    const scale = TARGET_SIDE / Math.max(view.width, view.height);
    const { canvas, context } = canvasOf(view.width * scale, view.height * scale);
    const at = (rect: Rect): [number, number, number, number] => [(rect.x - view.x) * scale, (rect.y - view.y) * scale, rect.width * scale, rect.height * scale];
    const whole: Rect = { x: 0, y: 0, ...mockupSize };
    const area: Rect = mockup ? { x: mockup.area.maskOffsetXPx, y: mockup.area.maskOffsetYPx, width: mockup.area.maskWidthPx, height: mockup.area.maskHeightPx } : whole;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (base) context.drawImage(base, ...at(whole));

    // The printed picture on its own canvas, cut by the mask of the case.
    const print = canvasOf(canvas.width, canvas.height);
    const [left, top_, width, height] = at(area);
    print.context.save();
    print.context.beginPath();
    print.context.rect(left, top_, width, height);
    print.context.clip();
    print.context.fillStyle = "#ffffff";
    print.context.fillRect(left, top_, width, height);
    const placed = placePhoto({ width: photo.naturalWidth, height: photo.naturalHeight }, frame, placement);
    if (!placed.fillsFrame && normalizePlacement(placement).background === "blur") {
      const hosted = blurredBackgroundUrl(src, frame);
      const behind = (hosted ? await load(hosted).catch(() => null) : null) ?? blurred(photo, frame);
      print.context.drawImage(behind, left, top_, width, height);
    }
    const x = left + (placed.drawn.x / frame.width) * width, y = top_ + (placed.drawn.y / frame.height) * height;
    const drawnWidth = (placed.drawn.width / frame.width) * width, drawnHeight = (placed.drawn.height / frame.height) * height;
    print.context.fillRect(x, y, drawnWidth, drawnHeight);
    print.context.drawImage(photo, x, y, drawnWidth, drawnHeight);
    print.context.restore();
    if (mask && mockup) {
      print.context.globalCompositeOperation = "destination-in";
      print.context.drawImage(mask, ...at(mockup.maskCanvas ? whole : area));
    }
    context.drawImage(print.canvas, 0, 0);
    if (top) context.drawImage(top, ...at(whole));
    return canvas.toDataURL("image/jpeg", 0.88);
  } catch (reason) {
    console.warn("[celebra] the case preview could not be drawn", reason);
    return null;
  }
}
