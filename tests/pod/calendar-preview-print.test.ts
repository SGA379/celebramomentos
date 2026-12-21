// The promise of the calendar studio: what the customer sees in a photo frame is what is printed. The real studio
// component is rendered and the real print file is made (only the image service and the storage are replaced, the
// image service by one that really crops and scales), then both are compared pixel position by pixel position.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import jpeg from "jpeg-js";
import { PDFDocument, PDFDict, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/server/cloudinary", () => ({ cloudinaryObjectKey: vi.fn(), uploadFileToCloudinary: vi.fn(), uploadRemoteImageToCloudinary: vi.fn() }));

import { CalendarPhotoFrame } from "@/components/calendar-photo-frame";
import { boxPixels, calendarLayout, calendarPreflight, calendarPageImages, validateCalendarPdf, buildCalendarPdf } from "@/lib/pod/calendar-pdf";
import { buildCalendarFile, calendarBackgroundUrl, checkCalendarFile, placeCalendarPhoto } from "@/lib/pod/print-files";
import { DEFAULT_PLACEMENT, movePhoto, zoomPhoto, type PhotoPlacement } from "@/lib/photo-frame";

const A5 = { width: 148, height: 210 };
const A4 = { width: 210, height: 297 };
const A3 = { width: 297, height: 420 };
const PT = 72 / 25.4;
type Size = { width: number; height: number };

// A photo whose colour tells where in the photo a pixel is: red = horizontal position, green = vertical.
const colourAt = (photo: Size, x: number, y: number) => [Math.round((x / photo.width) * 255), Math.round((y / photo.height) * 255)];
const url = (photo: Size) => `https://res.cloudinary.com/demo/image/upload/v1/photo-${photo.width}x${photo.height}.jpg`;

// Every address the print file asked the image service for.
const asked: string[] = [];

// Stands in for Cloudinary: applies the crop and scale of the transformation URL to that photo.
function imageService(address: string) {
  asked.push(address);
  const [, width, height] = address.match(/photo-(\d+)x(\d+)\.jpg$/)!.map(Number);
  const crop = address.match(/c_crop,g_north_west,x_(\d+),y_(\d+),w_(\d+),h_(\d+)\//)?.slice(1).map(Number) ?? [0, 0, width, height];
  const [outWidth, outHeight] = address.match(/c_scale,w_(\d+),h_(\d+)/)!.slice(1).map(Number);
  expect(crop[0] + crop[2]).toBeLessThanOrEqual(width);
  expect(crop[1] + crop[3]).toBeLessThanOrEqual(height);
  const data = Buffer.alloc(outWidth * outHeight * 4, 255);
  for (let y = 0; y < outHeight; y += 1) for (let x = 0; x < outWidth; x += 1) {
    const [red, green] = colourAt({ width, height }, crop[0] + ((x + 0.5) / outWidth) * crop[2], crop[1] + ((y + 0.5) / outHeight) * crop[3]);
    const at = (y * outWidth + x) * 4;
    data[at] = red; data[at + 1] = green; data[at + 2] = 128;
  }
  return new Response(new Uint8Array(jpeg.encode({ data, width: outWidth, height: outHeight }, 92).data), { status: 200 });
}

beforeEach(() => { asked.length = 0; vi.spyOn(console, "info").mockImplementation(() => undefined); vi.stubGlobal("fetch", vi.fn(async (address: string) => imageService(address))); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// The preview: what the studio's markup shows at a point of the frame (0..1), or null for the panel; and the
// address of the blurred background it shows behind the photo, if any.
function previewAt(photo: Size, frame: Size, placement: PhotoPlacement) {
  const html = renderToStaticMarkup(createElement(CalendarPhotoFrame, { src: url(photo), photo, frame, placement, alt: "" }));
  const read = (key: string) => Number(html.match(new RegExp(`<img[^>]*[;"]${key}:(-?[\\d.e-]+)%`))![1]) / 100;
  const [width, height, left, top] = ["width", "height", "left", "top"].map(read);
  const background = html.match(/<img[^>]*data-testid="calendar-photo-background"[^>]*>/)?.[0].match(/ src="([^"]+)"/)?.[1].replace(/&amp;/g, "&") ?? null;
  return { background, at: (u: number, v: number) => { const x = (u - left) / width; const y = (v - top) / height; return x < 0 || x > 1 || y < 0 || y > 1 ? null : [x * 255, y * 255]; } };
}

// The print: the colour of the photo (the last image the page draws) at that point of the photo box, or null where
// the photo is not drawn; and every image the page draws, in order, with where it is drawn.
async function printAt(bytes: Uint8Array, pageIndex: number, box: { x: number; y: number; width: number; height: number }) {
  const pdf = await PDFDocument.load(bytes);
  const page = pdf.getPages()[pageIndex];
  const objects = page.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
  // Where the PDF really draws each image, read back from the page's drawing commands.
  const drawn = await drawnImages(bytes, pageIndex);
  const last = drawn[drawn.length - 1];
  const image = pdf.context.lookup(objects.get(PDFName.of(last.name))) as PDFRawStream;
  expect(image).toBeInstanceOf(PDFRawStream);
  expect((image.dict.get(PDFName.of("Width")) as PDFNumber).asNumber()).toBeGreaterThan(0);
  const { data, width, height } = jpeg.decode(image.contents, { useTArray: true, maxMemoryUsageInMB: 1024 });
  const matrix = last.rect;
  const at = (u: number, v: number) => {
    const x = (box.x + u * box.width - matrix.x) / matrix.width;
    const y = (box.y + v * box.height - matrix.y) / matrix.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
    const pixel = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
    return [data[pixel], data[pixel + 1]];
  };
  return { at, drawn };
}
async function drawnImages(bytes: Uint8Array, pageIndex: number) {
  const pdf = await PDFDocument.load(bytes);
  const page = pdf.getPages()[pageIndex];
  const { decodePDFRawStream, PDFArray } = await import("pdf-lib");
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents];
  const text = streams.map((stream) => new TextDecoder("latin1").decode(decodePDFRawStream(stream as PDFRawStream).decode())).join("\n");
  // pdf-lib draws an image with: q, translate, rotate, scale, skew, /Name Do, Q.
  const images: { name: string; rect: { x: number; y: number; width: number; height: number } }[] = [];
  for (let end = text.indexOf(" Do"); end >= 0; end = text.indexOf(" Do", end + 3)) {
    const block = text.slice(0, end).slice(text.slice(0, end).lastIndexOf("q\n"));
    const name = block.match(/\/([^\s/]+)$/)![1];
    const matrices = block.match(/(-?[\d.]+ ){6}cm/g)!.map((line) => line.split(" ").slice(0, 6).map(Number));
    const move = matrices.find((m) => m[4] !== 0 || m[5] !== 0)!;
    const scale = matrices.find((m) => m[0] > 1 && m[3] > 1)!;
    const bleed = 4;
    images.push({ name, rect: { x: move[4] / PT - bleed, y: page.getHeight() / PT - bleed - (move[5] + scale[3]) / PT, width: scale[0] / PT, height: scale[3] / PT } });
  }
  return images;
}

const PHOTOS: Record<string, Size> = { "tall phone portrait": { width: 1832, height: 4080 }, "portrait 3:4": { width: 900, height: 1200 }, "landscape 4:3": { width: 1600, height: 1200 }, "wide landscape": { width: 3280, height: 1472 }, square: { width: 1440, height: 1440 }, "high resolution": { width: 12000, height: 9000 }, panorama: { width: 6000, height: 800 } };

describe.each([["A5", A5], ["A4", A4], ["A3", A3]] as const)("%s calendar", (_format, pageMm) => {
  it("prints every photo exactly where the preview shows it, for every photo shape, zoom and position", async () => {
    const layout = calendarLayout(pageMm);
    const monthFrame = boxPixels(layout.month);
    const coverFrame = boxPixels(layout.cover);
    const shapes = Object.values(PHOTOS);
    const photos = Array.from({ length: 12 }, (_, month) => shapes[month % shapes.length]);
    const cover = PHOTOS["tall phone portrait"];
    // Untouched, filled, zoomed and dragged off-centre, as the studio's controls set them.
    const placementFor = (photo: Size, frame: Size, month: number): PhotoPlacement => [
      DEFAULT_PLACEMENT,
      { fit: "cover", zoom: 1, x: 0.5, y: 0.1 } as PhotoPlacement,
      movePhoto(photo, frame, zoomPhoto(photo, frame, DEFAULT_PLACEMENT, 2.4), frame.width * 0.1, -frame.height * 0.2),
      movePhoto(photo, frame, DEFAULT_PLACEMENT, -frame.width, frame.height),
    ][month % 4];
    const placements = [...photos.map((photo, month) => placementFor(photo, monthFrame, month)), placementFor(cover, coverFrame, 1)];
    const file = await buildCalendarFile({ itemId: "item", photos: photos.map(url), cover: url(cover), placements, sizes: Object.fromEntries([...photos, cover].map((photo) => [url(photo), photo])), year: 2027, language: "es", pageMm });
    expect(file.validation.checks.filter((check) => check.status !== "PASS")).toEqual([]);

    const pages = [{ page: 0, photo: cover, frame: coverFrame, box: layout.cover, placement: placements[12] }, ...photos.map((photo, month) => ({ page: month + 1, photo, frame: monthFrame, box: layout.month, placement: placements[month] }))];
    // Every photo, plus a blurred background behind each one that leaves part of its frame free.
    const backgrounds = pages.filter(({ photo, box, placement }) => placeCalendarPhoto(photo, box, placement).background).length;
    expect(backgrounds).toBeGreaterThan(2);
    expect(file.validation.checks.find((check) => check.id === "image-placement")?.detail).toBe(`${13 + backgrounds} photos in their place`);
    for (const { page, photo, frame, box, placement } of pages) {
      const { at: preview, background } = previewAt(photo, frame, placement);
      const { at: print, drawn } = await printAt(file.bytes, page, box);
      // The blurred background: the studio shows the very image the print file embeds, over the whole frame,
      // under the photo; and none where the photo fills its frame.
      if (placeCalendarPhoto(photo, box, placement).background) {
        expect(drawn, `page ${page + 1}`).toHaveLength(2);
        for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(drawn[0].rect[key] - box[key]), `page ${page + 1} background ${key}`).toBeLessThan(0.05);
        expect(background, `page ${page + 1}`).toBe(calendarBackgroundUrl(url(photo), box));
        expect(asked).toContain(background);
      } else {
        expect(drawn, `page ${page + 1}`).toHaveLength(1);
        expect(background, `page ${page + 1}`).toBeNull();
      }
      let compared = 0;
      const shift = [0, 0];
      for (let column = 0; column < 23; column += 1) for (let row = 0; row < 17; row += 1) {
        const [u, v] = [(column + 0.5) / 23, (row + 0.5) / 17];
        // Points within half a percent of the photo's edge can fall on either side by rounding.
        const near = [[0.005, 0], [-0.005, 0], [0, 0.005], [0, -0.005]].map(([du, dv]) => preview(u + du, v + dv) === null);
        if (new Set(near).size > 1) continue;
        const seen = preview(u, v);
        const printed = print(u, v);
        expect(printed === null, `page ${page + 1} at ${u.toFixed(2)}, ${v.toFixed(2)}`).toBe(seen === null);
        if (!seen || !printed) continue;
        compared += 1;
        // 255 colour steps across the photo. One point can be a few steps off: JPEG rounds colours.
        for (const axis of [0, 1]) { expect(Math.abs(seen[axis] - printed[axis]), `page ${page + 1} axis ${axis}`).toBeLessThan(5); shift[axis] += seen[axis] - printed[axis]; }
      }
      expect(compared).toBeGreaterThan(20);
      // Rounding cancels out over the page; a photo printed even slightly to one side would not.
      for (const axis of [0, 1]) expect(Math.abs(shift[axis] / compared), `page ${page + 1} shifted on axis ${axis}`).toBeLessThan(0.75);
    }
  }, 120_000);
});

describe("a plain background", () => {
  it("prints only the photo on the panel colour, as the studio shows it", async () => {
    const layout = calendarLayout(A4);
    const photo = PHOTOS["tall phone portrait"];
    const plain: PhotoPlacement = { ...DEFAULT_PLACEMENT, background: "plain" };
    const file = await buildCalendarFile({ itemId: "item", photos: Array(12).fill(url(photo)), cover: url(photo), placements: Array(13).fill(plain), sizes: { [url(photo)]: photo }, year: 2027, language: "es", pageMm: A4 });
    expect(file.validation.checks.filter((check) => check.status !== "PASS")).toEqual([]);
    expect(asked.some((address) => address.includes("e_blur"))).toBe(false);
    for (let page = 0; page <= 12; page += 1) expect(await drawnImages(file.bytes, page)).toHaveLength(1);
    expect(previewAt(photo, boxPixels(layout.month), plain).background).toBeNull();
  }, 60_000);
});

describe("the photo in its print box", () => {
  it("never cuts a photo that nobody moved", () => {
    const layout = calendarLayout(A4);
    for (const photo of Object.values(PHOTOS)) for (const box of [layout.month, layout.cover]) expect(placeCalendarPhoto(photo, box, null).crop).toBeNull();
  });

  it("asks only for pixels the photo has, whatever was saved", () => {
    const box = calendarLayout(A4).month;
    for (const photo of [...Object.values(PHOTOS), { width: 1, height: 1 }, { width: 3, height: 4000 }]) for (const x of [0, 0.333, 1]) for (const y of [0, 0.777, 1]) {
      const { crop, at } = placeCalendarPhoto(photo, box, { fit: "cover", zoom: 2.7, x, y });
      expect(crop!.x + crop!.width).toBeLessThanOrEqual(photo.width);
      expect(crop!.y + crop!.height).toBeLessThanOrEqual(photo.height);
      expect(Math.min(crop!.x, crop!.y)).toBeGreaterThanOrEqual(0);
      expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width + 1e-6);
    }
  });
});

describe("the check before a calendar is sent", () => {
  const noise = (seed: number, marker: string) => {
    const size = 300;
    const data = Buffer.alloc(size * size * 4, 90 + seed);
    const bytes = Buffer.from(jpeg.encode({ data, width: size, height: size }, 80).data);
    // The marker inside the compressed image data, as happens by chance in real photos.
    return new Uint8Array(Buffer.concat([bytes.subarray(0, -2), Buffer.from(marker, "latin1"), bytes.subarray(-2)]));
  };
  const at = { x: 20, y: 20, width: 50, height: 50 };
  const build = (marker: string) => buildCalendarPdf({ page: A5, year: 2027, language: "es", monthPhotos: [{ bytes: noise(1, marker), at }, ...Array(11).fill(null)], coverPhoto: null });

  it("is not fooled by bytes of a photo that look like a PDF command (this blocked real calendars)", async () => {
    for (const marker of [" /JS ", "/JavaScript ", "/EmbeddedFiles ", "/Encrypt ", "/Type /ObjStm ", "/SMask 1 0 R"]) {
      const { checks } = await calendarPreflight(await build(marker), A5);
      expect(checks.filter((check) => check.status === "FAIL"), marker).toEqual([]);
    }
  });

  it("still refuses a file that really has a script", async () => {
    const pdf = await PDFDocument.load(await build(""), { updateMetadata: false });
    pdf.context.register(pdf.context.obj({ S: "JavaScript", JS: "app.alert(1)" }));
    const { checks } = await calendarPreflight(await pdf.save({ useObjectStreams: false }), A5);
    expect(checks.find((check) => check.id === "no-interactive")).toMatchObject({ status: "FAIL", detail: expect.stringContaining("JavaScript") });
  });

  it("refuses a missing, moved, stretched or broken photo", async () => {
    const photo = { bytes: noise(2, ""), at };
    const monthPhotos = [photo, ...Array(11).fill(null)];
    const bytes = await buildCalendarPdf({ page: A5, year: 2027, language: "es", monthPhotos, coverPhoto: null });
    const images = calendarPageImages({ page: A5, monthPhotos, coverPhoto: null });
    const content = { year: 2027, language: "es" as const };
    await expect(validateCalendarPdf(bytes, A5, undefined, { ...content, images })).resolves.toMatchObject({ pages: 14 });
    const twelve = calendarPageImages({ page: A5, monthPhotos: [photo, photo, ...Array(10).fill(null)], coverPhoto: null });
    await expect(validateCalendarPdf(bytes, A5, undefined, { ...content, images: twelve })).rejects.toThrow(/page 3 has 0 photos instead of 1/);
    const moved = calendarPageImages({ page: A5, monthPhotos: [{ ...photo, at: { ...at, x: 25 } }, ...Array(11).fill(null)], coverPhoto: null });
    await expect(validateCalendarPdf(bytes, A5, undefined, { ...content, images: moved })).rejects.toThrow(/page 2 photo is 50\.0 × 50\.0 mm at 20\.0, 20\.0 instead of/);
    // A blurred background expected under the photo but missing from the file.
    const withBackground = calendarPageImages({ page: A5, monthPhotos: [{ ...photo, background: noise(3, "") }, ...Array(11).fill(null)], coverPhoto: null });
    expect(withBackground[1]).toHaveLength(2);
    await expect(validateCalendarPdf(bytes, A5, undefined, { ...content, images: withBackground })).rejects.toThrow(/page 2 has 1 photos instead of 2/);
    const wide = { ...photo, at: { ...at, width: 45 } };
    const stretched = await buildCalendarPdf({ page: A5, year: 2027, language: "es", monthPhotos: [wide, ...Array(11).fill(null)], coverPhoto: null });
    await expect(validateCalendarPdf(stretched, A5, undefined, { ...content, images: calendarPageImages({ page: A5, monthPhotos: [wide, ...Array(11).fill(null)], coverPhoto: null }) })).rejects.toThrow(/stretched/);
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
    const [name] = pdf.getPages()[1].node.Resources()!.lookup(PDFName.of("XObject"), PDFDict).keys();
    pdf.getPages()[1].node.Resources()!.lookup(PDFName.of("XObject"), PDFDict).delete(name);
    await expect(validateCalendarPdf(await pdf.save({ useObjectStreams: false }), A5)).rejects.toThrow(/PDF/);
    await expect(buildCalendarPdf({ page: A5, year: 2027, language: "es", monthPhotos: [{ ...photo, at: { ...at, x: 120 } }, ...Array(11).fill(null)], coverPhoto: null })).rejects.toThrow(/outside its frame/);
  });

  it("holds a file an admin attached to the print shop's size, pages and bleed", async () => {
    const good = await build("");
    const serve = (bytes: Uint8Array) => (async () => new Response(new Uint8Array(bytes))) as unknown as typeof fetch;
    expect(await checkCalendarFile("https://x/a.pdf", A5, serve(good))).toEqual({ refused: [], notes: [] });
    // Made for another size (what Gelato refused: 210 × 297 instead of 218 × 305).
    expect((await checkCalendarFile("https://x/a.pdf", A4, serve(good))).refused[0]).toMatch(/expected 218 × 305 mm including 4 mm bleed/);
    const plain = await PDFDocument.create();
    for (let page = 0; page < 13; page += 1) plain.addPage([218 * PT, 305 * PT]);
    const { refused } = await checkCalendarFile("https://x/a.pdf", A4, serve(await plain.save()));
    expect(refused.join(" ")).toMatch(/13 pages; Gelato requires 14/);
    expect((await checkCalendarFile("https://x/a.pdf", A4, (async () => new Response("no", { status: 404 })) as unknown as typeof fetch)).refused[0]).toMatch(/HTTP 404/);
  });
});
