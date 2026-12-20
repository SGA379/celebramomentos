// Where a calendar photo sits in its frame (lib/photo-frame.ts): the same code places it in the studio preview and
// in the print file.
import { describe, expect, it } from "vitest";
import { DEFAULT_PLACEMENT, MAX_STORED_ZOOM, coverZoom, maxZoom, movePhoto, normalizePhotoFrame, normalizePlacement, placePhoto, sameShape, viewZoom, zoomPhoto, type PhotoPlacement } from "@/lib/photo-frame";

const FRAME = { width: 1650, height: 1000 };
const PHOTOS = {
  "phone portrait": { width: 1832, height: 4080 },
  "portrait 3:4": { width: 3060, height: 4080 },
  "landscape 4:3": { width: 4032, height: 3024 },
  "wide phone landscape": { width: 3280, height: 1472 },
  square: { width: 2048, height: 2048 },
  "high resolution": { width: 12000, height: 9000 },
  panorama: { width: 9000, height: 900 },
  "very tall strip": { width: 500, height: 6000 },
  "tiny photo": { width: 12, height: 9 },
  "exactly the frame's shape": { width: 3300, height: 2000 },
};
const inside = (rect: { x: number; y: number; width: number; height: number }, box: { width: number; height: number }) => {
  expect(rect.x).toBeGreaterThanOrEqual(-1e-6);
  expect(rect.y).toBeGreaterThanOrEqual(-1e-6);
  expect(rect.x + rect.width).toBeLessThanOrEqual(box.width + 1e-6);
  expect(rect.y + rect.height).toBeLessThanOrEqual(box.height + 1e-6);
};

describe.each(Object.entries(PHOTOS))("%s photo", (_name, photo) => {
  it("is shown whole, centred and not stretched by default", () => {
    const placed = placePhoto(photo, FRAME, null);
    expect(placed.wholePhoto).toBe(true);
    expect(placed.source).toEqual({ x: 0, y: 0, width: photo.width, height: photo.height });
    expect(placed.drawn).toEqual(placed.visible);
    inside(placed.visible, FRAME);
    expect(placed.visible.width / placed.visible.height).toBeCloseTo(photo.width / photo.height, 6);
    expect(placed.visible.x + placed.visible.width / 2).toBeCloseTo(FRAME.width / 2, 6);
    expect(placed.visible.y + placed.visible.height / 2).toBeCloseTo(FRAME.height / 2, 6);
  });

  it("fills the frame without stretching when the customer asks for it, from edge to edge of the photo", () => {
    for (const [x, y] of [[0, 0], [0.5, 0.5], [1, 1]]) {
      const placed = placePhoto(photo, FRAME, { fit: "cover", zoom: 1, x, y });
      expect(placed.fillsFrame).toBe(true);
      expect(placed.visible).toEqual({ x: 0, y: 0, width: FRAME.width, height: FRAME.height });
      inside(placed.source, photo);
      expect(placed.source.width / placed.source.height).toBeCloseTo(FRAME.width / FRAME.height, 6);
      expect(placed.source.x).toBeCloseTo((photo.width - placed.source.width) * x, 6);
      expect(placed.source.y).toBeCloseTo((photo.height - placed.source.height) * y, 6);
    }
  });

  it("stays inside the frame and the photo at any zoom and position", () => {
    for (const zoom of [1, 1.3, 2, 5, 50]) for (const x of [0, 0.2, 1]) for (const y of [0, 0.7, 1]) for (const fit of ["contain", "cover"] as const) {
      const placed = placePhoto(photo, FRAME, { fit, zoom, x, y });
      inside(placed.visible, FRAME);
      inside(placed.source, photo);
      // The visible part is the source at one scale in both directions: never distorted.
      expect(placed.source.width * placed.scale).toBeCloseTo(placed.visible.width, 3);
      expect(placed.source.height * placed.scale).toBeCloseTo(placed.visible.height, 3);
    }
  });

  it("follows the pointer exactly until an edge, and no further", () => {
    const start: PhotoPlacement = { fit: "cover", zoom: 1.5, x: 0.5, y: 0.5 };
    const before = placePhoto(photo, FRAME, start).drawn;
    const after = placePhoto(photo, FRAME, movePhoto(photo, FRAME, start, 7, -5)).drawn;
    expect(after.x - before.x).toBeCloseTo(7, 6);
    expect(after.y - before.y).toBeCloseTo(-5, 6);
    const far = movePhoto(photo, FRAME, start, 1e6, 1e6);
    expect(far).toMatchObject({ x: 0, y: 0 });
    expect(placePhoto(photo, FRAME, far).fillsFrame).toBe(true);
  });

  it("zooms in and out around the middle of the frame and returns to the whole photo", () => {
    const filled = { ...zoomPhoto(photo, FRAME, DEFAULT_PLACEMENT, coverZoom(photo, FRAME)) };
    expect(placePhoto(photo, FRAME, filled).fillsFrame).toBe(true);
    const start: PhotoPlacement = { fit: "cover", zoom: 1.5, x: 0.4, y: 0.6 };
    const middle = (placement: PhotoPlacement) => { const { source } = placePhoto(photo, FRAME, placement); return [source.x + source.width / 2, source.y + source.height / 2]; };
    const closer = zoomPhoto(photo, FRAME, start, viewZoom(photo, FRAME, start) * 1.4);
    middle(closer).forEach((value, axis) => expect(value).toBeCloseTo(middle(start)[axis], 3));
    expect(placePhoto(photo, FRAME, zoomPhoto(photo, FRAME, closer, 1)).wholePhoto).toBe(true);
    expect(viewZoom(photo, FRAME, zoomPhoto(photo, FRAME, closer, 1e9))).toBeCloseTo(maxZoom(photo, FRAME), 6);
  });
});

describe("saved placements", () => {
  it("repairs missing or damaged values instead of failing, to the whole centred photo", () => {
    expect(normalizePlacement(null)).toEqual(DEFAULT_PLACEMENT);
    expect(normalizePlacement({ fit: "stretch" as never, zoom: Number.NaN, x: -3, y: 9 })).toEqual({ fit: "contain", zoom: 1, x: 0, y: 1 });
    expect(normalizePlacement({ zoom: 1e9 }).zoom).toBe(MAX_STORED_ZOOM);
    expect(normalizePhotoFrame({ fit: "cover", zoom: 2, x: 0.1, y: 0.2, photo: { width: 0, height: 5 }, frame: { width: 10, height: 5 } })).toEqual({ fit: "cover", zoom: 2, x: 0.1, y: 0.2, photo: null, frame: { width: 10, height: 5 } });
  });

  it("gives the same picture in a frame of the same shape at any size (screen and print)", () => {
    const photo = PHOTOS["phone portrait"];
    const placement: PhotoPlacement = { fit: "contain", zoom: 2.2, x: 0.3, y: 0.15 };
    const screen = placePhoto(photo, { width: 330, height: 200 }, placement);
    const print = placePhoto(photo, { width: 184.8, height: 112 }, placement);
    for (const key of ["x", "y", "width", "height"] as const) expect(print.source[key]).toBeCloseTo(screen.source[key], 3);
    expect(sameShape({ width: 330, height: 200 }, { width: 184.8, height: 112 })).toBe(true);
    expect(sameShape({ width: 330, height: 200 }, { width: 200, height: 330 })).toBe(false);
  });
});
