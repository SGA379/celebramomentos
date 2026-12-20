// Where a customer's photo sits inside a calendar photo frame. This one module decides it for the studio
// preview (components/calendar-photo-frame.tsx) and for the print file (lib/pod/print-files.ts), so the
// calendar is printed exactly as the customer saw it.
//
// Nothing is cut off unless the customer asks for it: the default shows the whole photo, centred, with the
// page's soft panel colour around it. Photos are never stretched and never leave the frame.
//
// This is separate from lib/crop.ts (mugs and phone cases), where a photo always covers the print area.

type Size = { width: number; height: number };
export type FrameRect = { x: number; y: number; width: number; height: number };

// fit: what zoom 1 means. "contain": the whole photo is visible; "cover": the photo just fills the frame.
// x / y: where the photo sits in the room left over, or, when it is larger than the frame, which part shows:
// 0 = left / top edges together, 0.5 = centred, 1 = right / bottom edges together.
export type PhotoPlacement = { fit: "contain" | "cover"; zoom: number; x: number; y: number };

// What is saved with the cart line and the order, one per photo (same index as CatalogSelection.photos).
// `photo` and `frame` are the pixel sizes the customer's preview was made with: a record of what was shown,
// and a check that the print file is made for the same photo shape and the same frame shape.
export type PhotoFrame = PhotoPlacement & { photo: Size | null; frame: Size | null };

export const DEFAULT_PLACEMENT: PhotoPlacement = { fit: "contain", zoom: 1, x: 0.5, y: 0.5 };
// How far past "fills the frame" a photo can be enlarged.
const ZOOM_BEYOND_COVER = 3;
// Stored zooms outside this are damaged data; the real limit depends on the photo (maxZoom).
export const MAX_STORED_ZOOM = 100;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const unit = (value: unknown) => { const number = Number(value ?? 0.5); return Number.isFinite(number) ? clamp(number, 0, 1) : 0.5; };
const validSize = (size: Partial<Size> | null | undefined): Size | null => {
  const width = Number(size?.width);
  const height = Number(size?.height);
  return width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height) ? { width, height } : null;
};

export function normalizePlacement(value: Partial<PhotoPlacement> | null | undefined): PhotoPlacement {
  const zoom = Number(value?.zoom ?? 1);
  return { fit: value?.fit === "cover" ? "cover" : "contain", zoom: Number.isFinite(zoom) ? clamp(zoom, 1, MAX_STORED_ZOOM) : 1, x: unit(value?.x), y: unit(value?.y) };
}

export function normalizePhotoFrame(value: Partial<PhotoFrame> | null | undefined): PhotoFrame {
  return { ...normalizePlacement(value), photo: validSize(value?.photo), frame: validSize(value?.frame) };
}

// Scale (frame units per photo pixel) at which the whole photo is visible, and at which it fills the frame.
const containScale = (photo: Size, frame: Size) => Math.min(frame.width / photo.width, frame.height / photo.height);
const coverScale = (photo: Size, frame: Size) => Math.max(frame.width / photo.width, frame.height / photo.height);

// Zoom as the customer sees it on the slider: 1 = whole photo, coverZoom = the frame is filled.
export const coverZoom = (photo: Size, frame: Size) => coverScale(photo, frame) / containScale(photo, frame);
export const maxZoom = (photo: Size, frame: Size) => coverZoom(photo, frame) * ZOOM_BEYOND_COVER;
export function viewZoom(photo: Size, frame: Size, placement: Partial<PhotoPlacement> | null | undefined) {
  const { fit, zoom } = normalizePlacement(placement);
  return clamp(fit === "cover" ? zoom * coverZoom(photo, frame) : zoom, 1, maxZoom(photo, frame));
}

export type PlacedPhoto = {
  // The whole photo as drawn, in frame units from the frame's top-left corner. It can be larger than the frame.
  drawn: FrameRect;
  // The part of the frame the photo covers, in frame units.
  visible: FrameRect;
  // The part of the photo shown there, in photo pixels.
  source: FrameRect;
  // Frame units per photo pixel.
  scale: number;
  wholePhoto: boolean;
  fillsFrame: boolean;
};

export function placePhoto(photo: Size, frame: Size, placement: Partial<PhotoPlacement> | null | undefined): PlacedPhoto {
  if (!validSize(photo) || !validSize(frame)) throw new Error("A photo and its frame need a size");
  const { x, y } = normalizePlacement(placement);
  const scale = containScale(photo, frame) * viewZoom(photo, frame, placement);
  // Along one axis: the drawn length, where it starts, and the part inside the frame. Differences of a
  // millionth of the frame are rounding, not a gap or a cut.
  const axis = (photoLength: number, frameLength: number, position: number) => {
    const drawn = photoLength * scale;
    if (Math.abs(drawn - frameLength) < frameLength * 1e-6) return { drawn: frameLength, start: 0, from: 0, length: frameLength, sourceFrom: 0, sourceLength: photoLength, whole: true, fills: true };
    const start = (frameLength - drawn) * position;
    if (drawn < frameLength) return { drawn, start, from: start, length: drawn, sourceFrom: 0, sourceLength: photoLength, whole: true, fills: false };
    return { drawn, start, from: 0, length: frameLength, sourceFrom: -start / scale, sourceLength: frameLength / scale, whole: false, fills: true };
  };
  const h = axis(photo.width, frame.width, x);
  const v = axis(photo.height, frame.height, y);
  return {
    drawn: { x: h.start, y: v.start, width: h.drawn, height: v.drawn },
    visible: { x: h.from, y: v.from, width: h.length, height: v.length },
    source: { x: h.sourceFrom, y: v.sourceFrom, width: h.sourceLength, height: v.sourceLength },
    scale,
    wholePhoto: h.whole && v.whole,
    fillsFrame: h.fills && v.fills,
  };
}

// The photo moved by (dx, dy) frame units from where `placement` has it.
export function movePhoto(photo: Size, frame: Size, placement: PhotoPlacement, dx: number, dy: number): PhotoPlacement {
  const { drawn } = placePhoto(photo, frame, placement);
  const shift = (position: number, room: number, delta: number, length: number) => (Math.abs(room) < length * 1e-6 ? position : clamp(position + delta / room, 0, 1));
  return { ...normalizePlacement(placement), x: shift(placement.x, frame.width - drawn.width, dx, frame.width), y: shift(placement.y, frame.height - drawn.height, dy, frame.height) };
}

// The photo at another zoom (1 = whole photo), keeping what is in the middle of the frame in the middle.
export function zoomPhoto(photo: Size, frame: Size, placement: PhotoPlacement, zoom: number): PhotoPlacement {
  const before = placePhoto(photo, frame, placement);
  const next = { ...normalizePlacement(placement), fit: "contain" as const, zoom: clamp(Number.isFinite(zoom) ? zoom : 1, 1, maxZoom(photo, frame)) };
  const after = placePhoto(photo, frame, next).drawn;
  const solve = (start: number, length: number, newLength: number, frameLength: number, fallback: number) => {
    const room = frameLength - newLength;
    if (Math.abs(room) < frameLength * 1e-6) return fallback;
    // Nothing to keep in the middle while the photo is narrower than the frame, before or after: it stays
    // where the customer put it, or is centred when it only now becomes narrower (or wider).
    if (length <= frameLength || room > 0) return length <= frameLength && room > 0 ? fallback : 0.5;
    const centre = (frameLength / 2 - start) / length;
    return clamp((frameLength / 2 - centre * newLength) / room, 0, 1);
  };
  return { ...next, x: solve(before.drawn.x, before.drawn.width, after.width, frame.width, placement.x), y: solve(before.drawn.y, before.drawn.height, after.height, frame.height, placement.y) };
}

// Two shapes (width / height) that are the same within 1%: pixel rounding, not a different photo or frame.
export const sameShape = (a: Size, b: Size) => Math.abs((a.width / a.height) / (b.width / b.height) - 1) <= 0.01;
