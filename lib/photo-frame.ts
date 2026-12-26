// Where a customer's photo sits inside a frame: a calendar photo box or the print area of a phone case. This one
// module decides it for the studio preview (components/calendar-photo-frame.tsx) and for the print file
// (lib/pod/print-files.ts for calendars, lib/pod/artwork.ts for phone cases), so the product is printed exactly as
// the customer saw it.
//
// Nothing is cut off unless the customer asks for it: the default shows the whole photo, centred. Where the photo
// does not reach (a portrait photo in a landscape frame), the frame shows a blurred, enlarged copy of the same
// photo (background "blur", the default), or the page's soft panel colour (background "plain"). Photos are never
// stretched and never leave the frame.
//
// This is separate from lib/crop.ts (mugs, and phone cases designed before photos could be shown whole), where a
// photo always covers the print area.

type Size = { width: number; height: number };
export type FrameRect = { x: number; y: number; width: number; height: number };

// fit: what zoom 1 means. "contain": the whole photo is visible; "cover": the photo just fills the frame.
// x / y: where the photo sits in the room left over, or, when it is larger than the frame, which part shows:
// 0 = left / top edges together, 0.5 = centred, 1 = right / bottom edges together.
// background: what fills the part of the frame the photo does not cover (see blurredBackgroundUrl).
export type PhotoBackground = "blur" | "plain";
export type PhotoPlacement = { fit: "contain" | "cover"; zoom: number; x: number; y: number; background: PhotoBackground };

// What is saved with the cart line and the order, one per photo (same index as CatalogSelection.photos).
// `photo` and `frame` are the pixel sizes the customer's preview was made with: a record of what was shown,
// and a check that the print file is made for the same photo shape and the same frame shape. `background` is
// missing in carts saved before it could be chosen (normalizePhotoFrame gives the default).
export type PhotoFrame = Omit<PhotoPlacement, "background"> & { background?: PhotoBackground; photo: Size | null; frame: Size | null };

export const DEFAULT_PLACEMENT: PhotoPlacement = { fit: "contain", zoom: 1, x: 0.5, y: 0.5, background: "blur" };
// How far past "fills the frame" a photo can be enlarged.
const ZOOM_BEYOND_COVER = 3;
// A photo may fill its frame without asking only when at least this part of it stays visible.
const FILL_KEEPS = 0.9;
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
  // Placements saved before the background could be chosen have none: they get the default (blur).
  return { fit: value?.fit === "cover" ? "cover" : "contain", zoom: Number.isFinite(zoom) ? clamp(zoom, 1, MAX_STORED_ZOOM) : 1, x: unit(value?.x), y: unit(value?.y), background: value?.background === "plain" ? "plain" : "blur" };
}

export function normalizePhotoFrame(value: Partial<PhotoFrame> | null | undefined): PhotoPlacement & { photo: Size | null; frame: Size | null } {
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

// The placement a new photo starts with where a full-bleed print is what most customers want (phone cases): it fills
// the frame when the two shapes are nearly the same, so at most 5% is cut from each of two opposite edges. Any other
// photo (landscape, square, most portraits) is shown whole on its blurred background, because nothing here knows where
// the faces are: only the customer decides what is cut.
export function startingPlacement(photo: Size, frame: Size): PhotoPlacement {
  return { ...DEFAULT_PLACEMENT, fit: 1 / coverZoom(photo, frame) >= FILL_KEEPS ? "cover" : "contain" };
}

// The placement that shows the same part of the photo as a crop saved by lib/crop.ts (zoom 1 fills the frame there).
export const placementFromCrop = (crop: { zoom: number; x: number; y: number }): PhotoPlacement => normalizePlacement({ fit: "cover", ...crop });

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

// The part of the photo a placement shows, in whole photo pixels inside the photo; null for the whole photo.
export function visiblePixels(photo: Size, placed: PlacedPhoto): FrameRect | null {
  if (placed.wholePhoto) return null;
  const x = Math.min(photo.width - 1, Math.max(0, Math.round(placed.source.x)));
  const y = Math.min(photo.height - 1, Math.max(0, Math.round(placed.source.y)));
  return { x, y, width: Math.max(1, Math.min(photo.width - x, Math.round(placed.source.width))), height: Math.max(1, Math.min(photo.height - y, Math.round(placed.source.height))) };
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

// The blurred background of a frame: the same photo filling the frame (cut to its shape, centred), blurred and
// slightly darkened so the photo itself stands out. Made by Cloudinary from ONE address that the studio shows and
// the print file embeds (lib/pod/print-files.ts), so both show exactly the same picture.
// `frame` is the frame's size in pixels at 300 dpi (calendar-layout.ts boxPixels, what the studio's frame is
// made from). The image is 0.55 of that, about 165 dpi: within the print shop's 150–300 dpi, and a blurred
// picture gains nothing from more pixels. The blur is applied at a small fixed size and then enlarged, so it looks
// the same at every calendar size. Null for a photo that is not an upload from this shop (the studio then blurs
// it in the browser; such photos are never in a print file).
export const BACKGROUND_SCALE = 0.55;
const BACKGROUND_BLUR_SIDE = 400;
export const BACKGROUND_TRANSFORM = "e_blur:1500/e_brightness:-8";
export function backgroundPixels(frame: Size): Size {
  return { width: Math.max(1, Math.ceil(frame.width * BACKGROUND_SCALE)), height: Math.max(1, Math.ceil(frame.height * BACKGROUND_SCALE)) };
}
// The blur itself, before it is enlarged to the size it is shown or printed at. Used by the address below and by
// the phone case print file (lib/pod/artwork.ts), so the picture is the same everywhere.
export function blurTransform(frame: Size) {
  const landscape = frame.width >= frame.height;
  const small = landscape ? { width: BACKGROUND_BLUR_SIDE, height: Math.max(1, Math.round((BACKGROUND_BLUR_SIDE * frame.height) / frame.width)) } : { width: Math.max(1, Math.round((BACKGROUND_BLUR_SIDE * frame.width) / frame.height)), height: BACKGROUND_BLUR_SIDE };
  return `c_fill,g_center,w_${small.width},h_${small.height}/${BACKGROUND_TRANSFORM}`;
}
export function blurredBackgroundUrl(src: string, frame: Size): string | null {
  const source = src.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/);
  if (!source || !validSize(frame)) return null;
  const size = backgroundPixels(frame);
  return `${source[1]}${blurTransform(frame)}/c_scale,w_${size.width},h_${size.height},b_white,q_60,f_jpg,cs_srgb/${source[2]}`;
}

// Whether the frame shows a blurred background behind this placement: only where the photo leaves part of it uncovered.
export const showsBlurredBackground = (photo: Size, frame: Size, placement: Partial<PhotoPlacement> | null | undefined) => normalizePlacement(placement).background === "blur" && !placePhoto(photo, frame, placement).fillsFrame;
