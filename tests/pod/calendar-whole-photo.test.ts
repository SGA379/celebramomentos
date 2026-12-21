// The promise for every calendar size the print shop makes: a photo the customer did not zoom or move is printed
// whole (every edge of it, not stretched, centred in its frame), whatever its shape: tall phone photos and
// screenshots, portraits, squares, landscapes, panoramas, small photos. Only the customer's own zoom or "fill the
// frame" cuts anything, and then exactly what the studio showed cut. The real studio component, the real print-file
// code and the real PDF check are used; only the image service (by one that really crops and scales, and reports
// what it was asked for) and the storage are replaced.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import jpeg from "jpeg-js";
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/server/cloudinary", () => ({ cloudinaryObjectKey: vi.fn(), uploadFileToCloudinary: vi.fn(), uploadRemoteImageToCloudinary: vi.fn() }));

import { CalendarPhotoFrame } from "@/components/calendar-photo-frame";
import { boxPixels, calendarLayout, CALENDAR_BLEED_MM, type Box } from "@/lib/pod/calendar-pdf";
import { GELATO_CALENDAR_PAGE_MM } from "@/lib/pod/gelato-catalog";
import { buildCalendarFile, calendarPhotoUrl, placeCalendarPhoto } from "@/lib/pod/print-files";
import { DEFAULT_PLACEMENT, placePhoto, type PhotoPlacement } from "@/lib/photo-frame";

type Size = { width: number; height: number };
const PT = 72 / 25.4;

// Shapes customers upload. The tall screenshot is the shape of real calendar orders' photos (1440 × 6377 px).
const SHAPES: [string, Size][] = [
  ["tall screenshot 1440×6377", { width: 1440, height: 6377 }],
  ["tall phone photo 9:20", { width: 1080, height: 2400 }],
  ["phone screen 9:19.5", { width: 1170, height: 2532 }],
  ["phone portrait 9:16", { width: 1080, height: 1920 }],
  ["portrait 3:4", { width: 3024, height: 4032 }],
  ["portrait 2:3", { width: 4000, height: 6000 }],
  ["portrait 4:5", { width: 1080, height: 1350 }],
  ["square", { width: 2048, height: 2048 }],
  ["landscape 4:3", { width: 4032, height: 3024 }],
  ["landscape 3:2", { width: 6000, height: 4000 }],
  ["landscape 16:9", { width: 1920, height: 1080 }],
  ["wide phone photo 20:9", { width: 2400, height: 1080 }],
  ["panorama 4.5:1", { width: 9000, height: 2000 }],
  ["small photo 640×480", { width: 640, height: 480 }],
];
const FORMATS = Object.entries(GELATO_CALENDAR_PAGE_MM);
// Untouched: a placement saved by the studio, and none at all (calendars ordered before photos could be placed).
const UNTOUCHED: [string, Partial<PhotoPlacement> | null][] = [["default placement", DEFAULT_PLACEMENT], ["no placement saved", null]];

// A pixel size made for the photo: its own shape, apart from rounding each side to whole pixels (at most one pixel
// per side, under 0.3% even for a 4.5:1 panorama a few hundred pixels high: invisible, and drawn back into a box of
// the photo's exact shape).
const photoShaped = (pixels: Size, photo: Size) => Math.abs(pixels.width / pixels.height / (photo.width / photo.height) - 1) <= 1 / pixels.width + 1 / pixels.height + 1e-9;
const url = (photo: Size) => `https://res.cloudinary.com/demo/image/upload/v1/photo-${photo.width}x${photo.height}.jpg`;
const aspect = (size: Size) => size.width / size.height;

// Every request the print file made to the image service: which part of which photo, at what size.
type Asked = { address: string; photo: Size; source: Box; out: Size; background: boolean };
const asked: Asked[] = [];

// Stands in for Cloudinary: cuts and scales the photo as the address says. A photo whose colour tells where in the
// photo a pixel is (red = across, green = down); the blurred background is plain grey.
function imageService(address: string) {
  const [, width, height] = address.match(/photo-(\d+)x(\d+)\.jpg$/)!.map(Number);
  const scales = [...address.matchAll(/c_scale,w_(\d+),h_(\d+)/g)];
  const [outWidth, outHeight] = scales[scales.length - 1].slice(1).map(Number);
  const background = address.includes("e_blur");
  const crop = background ? null : address.match(/c_crop,g_north_west,x_(\d+),y_(\d+),w_(\d+),h_(\d+)\//)?.slice(1).map(Number);
  let source = crop ? { x: crop[0], y: crop[1], width: crop[2], height: crop[3] } : { x: 0, y: 0, width, height };
  // c_fill (what cut the photos before 19 December) keeps the middle of the photo at the requested shape.
  const fill = background ? null : address.match(/c_fill,g_center,w_(\d+),h_(\d+)\//)?.slice(1).map(Number);
  if (fill) {
    const keep = Math.min(source.width / fill[0], source.height / fill[1]);
    source = { x: source.x + (source.width - fill[0] * keep) / 2, y: source.y + (source.height - fill[1] * keep) / 2, width: fill[0] * keep, height: fill[1] * keep };
  }
  asked.push({ address, photo: { width, height }, source, out: { width: outWidth, height: outHeight }, background });
  const data = Buffer.alloc(outWidth * outHeight * 4, background ? 160 : 255);
  if (!background) for (let y = 0; y < outHeight; y += 1) for (let x = 0; x < outWidth; x += 1) {
    const at = (y * outWidth + x) * 4;
    data[at] = Math.round(((source.x + ((x + 0.5) / outWidth) * source.width) / width) * 255);
    data[at + 1] = Math.round(((source.y + ((y + 0.5) / outHeight) * source.height) / height) * 255);
    data[at + 2] = 128;
  }
  return new Response(new Uint8Array(jpeg.encode({ data, width: outWidth, height: outHeight }, 80).data), { status: 200 });
}

beforeEach(() => { asked.length = 0; vi.spyOn(console, "info").mockImplementation(() => undefined); vi.stubGlobal("fetch", vi.fn(async (address: string) => imageService(address))); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// Where the studio draws the photo in its frame, as a part of the frame (0..1).
function previewRect(photo: Size, frame: Size, placement: Partial<PhotoPlacement> | null) {
  const html = renderToStaticMarkup(createElement(CalendarPhotoFrame, { src: url(photo), photo, frame, placement: { ...DEFAULT_PLACEMENT, ...placement }, alt: "" }));
  const read = (key: string) => Number(html.match(new RegExp(`<img[^>]*[;"]${key}:(-?[\\d.e-]+)%`))![1]) / 100;
  return { x: read("left"), y: read("top"), width: read("width"), height: read("height") };
}

// Every image a page draws, in order: where (mm on the trimmed page) and its pixel size in the file.
async function pageImages(pdf: PDFDocument, pageIndex: number) {
  const page = pdf.getPages()[pageIndex];
  const objects = page.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
  const contents = page.node.Contents()!;
  const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents];
  const text = streams.map((stream) => new TextDecoder("latin1").decode(decodePDFRawStream(stream as PDFRawStream).decode())).join("\n");
  const images: { rect: Box; pixels: Size }[] = [];
  for (let end = text.indexOf(" Do"); end >= 0; end = text.indexOf(" Do", end + 3)) {
    const block = text.slice(0, end).slice(text.slice(0, end).lastIndexOf("q\n"));
    const name = block.match(/\/([^\s/]+)$/)![1];
    const matrices = block.match(/(-?[\d.]+ ){6}cm/g)!.map((line) => line.split(" ").slice(0, 6).map(Number));
    const move = matrices.find((m) => m[4] !== 0 || m[5] !== 0)!;
    const scale = matrices.find((m) => m[0] > 1 && m[3] > 1)!;
    const image = pdf.context.lookup(objects.get(PDFName.of(name))) as PDFRawStream;
    images.push({
      rect: { x: move[4] / PT - CALENDAR_BLEED_MM, y: page.getHeight() / PT - CALENDAR_BLEED_MM - (move[5] + scale[3]) / PT, width: scale[0] / PT, height: scale[3] / PT },
      pixels: { width: (image.dict.get(PDFName.of("Width")) as PDFNumber).asNumber(), height: (image.dict.get(PDFName.of("Height")) as PDFNumber).asNumber() },
    });
  }
  return images;
}

// The photo drawn whole in its box: inside it, from edge to edge on one side, centred on the other, its own shape.
function expectWholeAndCentred(at: Box, box: Box, photo: Size, label: string, tolerance: number) {
  expect(at.x, `${label}: left`).toBeGreaterThanOrEqual(box.x - tolerance);
  expect(at.y, `${label}: top`).toBeGreaterThanOrEqual(box.y - tolerance);
  expect(at.x + at.width, `${label}: right`).toBeLessThanOrEqual(box.x + box.width + tolerance);
  expect(at.y + at.height, `${label}: bottom`).toBeLessThanOrEqual(box.y + box.height + tolerance);
  const fillsWidth = Math.abs(at.width - box.width) <= tolerance;
  const fillsHeight = Math.abs(at.height - box.height) <= tolerance;
  expect(fillsWidth || fillsHeight, `${label}: as large as the frame allows`).toBe(true);
  expect(Math.abs((at.x - box.x) - (box.x + box.width - at.x - at.width)), `${label}: centred across`).toBeLessThanOrEqual(2 * tolerance);
  expect(Math.abs((at.y - box.y) - (box.y + box.height - at.y - at.height)), `${label}: centred down`).toBeLessThanOrEqual(2 * tolerance);
  expect(Math.abs(aspect(at) / aspect(photo) - 1), `${label}: not stretched`).toBeLessThan(0.01);
}

describe.each(FORMATS)("calendar format %s", (format, pageMm) => {
  const layout = calendarLayout(pageMm);
  const frames = [["month", layout.month], ["cover", layout.cover]] as const;

  it("shows and prints every untouched photo whole, centred and unstretched, whatever its shape", () => {
    for (const [frameName, box] of frames) for (const [shape, photo] of SHAPES) for (const [kind, placement] of UNTOUCHED) {
      const label = `${format} ${frameName} frame, ${shape}, ${kind}`;
      const place = placeCalendarPhoto(photo, box, placement);
      expect(place.crop, label).toBeNull();
      expectWholeAndCentred(place.at, box, photo, label, 1e-6);
      // What is asked of the image service: the whole photo, scaled to its own shape (to the pixel), at every
      // quality step the print file can use.
      for (const dpi of [300, 240, 150]) {
        const address = calendarPhotoUrl(url(photo), place, { dpi, quality: 70 });
        expect(address, label).not.toMatch(/c_crop|c_fill|c_lfill|c_thumb|c_auto|g_auto|ar_/);
        const [, width, height] = address.match(/c_scale,w_(\d+),h_(\d+)/)!.map(Number);
        expect(photoShaped({ width, height }, photo), `${label} at ${dpi} dpi: ${width} × ${height}`).toBe(true);
      }
      // The studio shows it at the same place in the frame. (Its frame is the print frame in whole pixels at 300 dpi:
      // the rounding moves nothing by more than 0.05% of the frame, a fraction of a millimetre.)
      const shown = previewRect(photo, boxPixels(box), placement);
      const printed = { x: (place.at.x - box.x) / box.width, y: (place.at.y - box.y) / box.height, width: place.at.width / box.width, height: place.at.height / box.height };
      for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(shown[key] - printed[key]), `${label}: studio ${key}`).toBeLessThan(5e-4);
    }
  });

  it("cuts a photo only when the customer fills the frame, and then only to the frame's shape", () => {
    for (const [frameName, box] of frames) for (const [shape, photo] of SHAPES) {
      const label = `${format} ${frameName} frame, ${shape}`;
      const filled = { ...DEFAULT_PLACEMENT, fit: "cover" as const };
      const place = placeCalendarPhoto(photo, box, filled);
      const placed = placePhoto(photo, box, filled);
      expect(placed.fillsFrame, label).toBe(true);
      for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(place.at[key] - box[key]), `${label}: fills ${key}`).toBeLessThan(1e-6);
      if (!place.crop) continue; // the photo already has the frame's shape
      expect(Math.abs(aspect(place.crop) / aspect(box) - 1), label).toBeLessThan(Math.max(0.01, 2 / Math.min(place.crop.width, place.crop.height)));
      // Centred, as the studio shows it, and never past the photo's edges.
      expect(Math.abs(place.crop.x - (photo.width - place.crop.x - place.crop.width)), `${label}: centred across`).toBeLessThanOrEqual(1);
      expect(Math.abs(place.crop.y - (photo.height - place.crop.y - place.crop.height)), `${label}: centred down`).toBeLessThanOrEqual(1);
    }
  });

  it("makes a PDF in which every untouched photo is complete, edge to edge, where the studio shows it", async () => {
    const offset = FORMATS.findIndex(([name]) => name === format);
    const shape = (index: number) => SHAPES[(offset + index) % SHAPES.length][1];
    const months = Array.from({ length: 12 }, (_, month) => shape(month));
    const cover = shape(12);
    const placements = Array.from({ length: 13 }, (_, index) => UNTOUCHED[index % 2][1]);
    const sizes = Object.fromEntries([...months, cover].map((photo) => [url(photo), photo]));
    const file = await buildCalendarFile({ itemId: "item", photos: months.map(url), cover: url(cover), placements, sizes, year: 2027, language: "pt", pageMm });
    expect(file.validation.checks.filter((check) => check.status !== "PASS")).toEqual([]);

    // Every photo was asked for whole and at its own shape.
    const photosAsked = asked.filter((request) => !request.background);
    expect(new Set(photosAsked.map((request) => `${request.photo.width}x${request.photo.height}`)).size).toBe(new Set([...months, cover].map((photo) => `${photo.width}x${photo.height}`)).size);
    for (const request of photosAsked) {
      expect(request.source, request.address).toEqual({ x: 0, y: 0, ...request.photo });
      expect(photoShaped(request.out, request.photo), request.address).toBe(true);
    }

    // In the file: the photo (drawn last on its page) is the whole photo at its print size, in its place.
    const pdf = await PDFDocument.load(file.bytes);
    const pages = [{ page: 0, photo: cover, box: layout.cover, placement: placements[12] }, ...months.map((photo, month) => ({ page: month + 1, photo, box: layout.month, placement: placements[month] }))];
    for (const { page, photo, box, placement } of pages) {
      const label = `${format} page ${page + 1} (${SHAPES.find(([, size]) => size === photo)![0]})`;
      const images = await pageImages(pdf, page);
      const drawn = images[images.length - 1];
      const place = placeCalendarPhoto(photo, box, placement);
      for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(drawn.rect[key] - place.at[key]), `${label}: ${key}`).toBeLessThan(0.05);
      expectWholeAndCentred(drawn.rect, box, photo, label, 0.05);
      expect(photoShaped(drawn.pixels, photo), `${label}: pixels`).toBe(true);
      // ...and it is the image the service made from the whole photo.
      expect(photosAsked.some((request) => request.photo.width === photo.width && request.photo.height === photo.height && request.out.width === drawn.pixels.width && request.out.height === drawn.pixels.height), label).toBe(true);
      // The blurred background, where the photo leaves part of the frame free, covers the whole frame under it.
      if (place.background) {
        expect(images, label).toHaveLength(2);
        for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(images[0].rect[key] - box[key]), `${label}: background ${key}`).toBeLessThan(0.05);
      }
    }
  }, 180_000);
});
