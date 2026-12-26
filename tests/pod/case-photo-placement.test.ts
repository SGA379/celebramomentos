// Phone cases: a photo of any shape is shown whole unless the customer cuts it, and the print file has it exactly
// where the studio shows it. (Reported on 26 December 2026: a landscape photo always filled the narrow case, so the
// face was printed half cut, and there was no way to see the whole photo.)
// The real studio component, mapping, plan and print-file address are used; only the database and the image storage
// are replaced. The address itself is read back step by step, as Cloudinary carries it out.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const CLOUD = "https://res.cloudinary.com/celebra/image/upload/";
const PHOTO = `${CLOUD}v1/celebramomentos/customer_upload/2026-12-26/photo.jpg`;
const BACK = `${CLOUD}v1/celebramomentos/customer_upload/2026-12-26/back.jpg`;
const state = vi.hoisted(() => ({ photo: { width: 2400, height: 1350 } as { width: number; height: number } | Record<string, never>, rendered: [] as string[], product: null as null | Record<string, unknown> }));

vi.mock("@/lib/server/prisma", () => ({ prisma: {
  productVariant: { findUnique: async () => null },
  product: { findFirst: async () => state.product },
  asset: {
    findMany: async ({ where }: { where: { url: { in: string[] } } }) => where.url.in.filter((url) => url.includes("customer_upload")).map((url) => ({ url, kind: "CUSTOMER_UPLOAD", mimeType: "image/jpeg", metadata: state.photo })),
    upsert: async () => ({}),
  },
} }));
vi.mock("@/lib/server/cloudinary", () => ({
  cloudinaryObjectKey: (id: string) => `cloudinary:${id}`,
  uploadRemoteImageToCloudinary: async ({ url, publicId }: { url: string; publicId: string }) => {
    state.rendered.push(url);
    const sizes = [...url.matchAll(/w_(\d+),h_(\d+)/g)].map((match) => [Number(match[1]), Number(match[2])]);
    const [width, height] = url.includes("w_2700") ? [2700, 1050] : sizes.find(([w]) => w === 791) ?? sizes[0];
    return { secureUrl: `${CLOUD}v2/celebramomentos/print_file/o1/${publicId}.jpg`, publicId, width, height, bytes: 1, format: "jpg", version: 2 };
  },
}));
vi.mock("@/lib/pod/printeers/catalog", () => ({
  linkedProductgroup: () => "group",
  printeersCatalogReady: () => true,
  phoneModel: async () => ({ detail: { reference: "Product_p30", name: "Huawei P30 Lite", available: true, printMm: { width: 67, height: 150 }, layers: null } }),
}));

import { CalendarPhotoControls, CalendarPhotoFrame } from "@/components/calendar-photo-frame";
import { caseWindow, coverSource } from "@/lib/case-preview";
import { cropRect, mmToPx } from "@/lib/crop";
import { checkPhotoResolution, placedFileUrl } from "@/lib/pod/artwork";
import { planItem } from "@/lib/pod/fulfillment";
import { DEFAULT_PLACEMENT, movePhoto, placementFromCrop, placePhoto, startingPlacement, visiblePixels, zoomPhoto, type PhotoFrame, type PhotoPlacement } from "@/lib/photo-frame";
import { cartItemFromInput, cartLineFingerprint } from "@/lib/server/cart";
import { resolveCartLine } from "@/lib/server/catalog";
import { cartLineSchema } from "@/lib/server/validation";
import { defaultCardCustomization } from "@/lib/store";

type Size = { width: number; height: number };
const PHONE = { width: mmToPx(67), height: mmToPx(150) }; // 791 × 1772 px: the reported model
const WALLET = { width: mmToPx(185), height: mmToPx(158) }; // wallet cases are printed in landscape
const SHAPES: [string, Size][] = [
  ["landscape 16:9", { width: 1920, height: 1080 }],
  ["landscape 3:2", { width: 6000, height: 4000 }],
  ["panorama", { width: 9000, height: 2000 }],
  ["square", { width: 2048, height: 2048 }],
  ["portrait 3:4", { width: 3024, height: 4032 }],
  ["portrait 9:16", { width: 720, height: 1280 }],
  ["screenshot 9:19.5", { width: 1170, height: 2532 }],
  ["the reported photo", { width: 230, height: 216 }],
];

// What a print file address makes: which part of the photo goes where, and what is behind it.
function readAddress(address: string, photo: Size) {
  const steps = address.split("/image/upload/")[1].split("/");
  const numbers = (step: string | undefined) => Object.fromEntries((step || "").split(",").map((part) => part.match(/^([whxy])_(\d+)$/)).filter(Boolean).map((match) => [match![1], Number(match![2])])) as Record<"w" | "h" | "x" | "y", number>;
  const layer = steps.findIndex((step) => step.startsWith("l_"));
  const own = layer < 0 ? steps : steps.slice(layer + 1, steps.findIndex((step) => step.startsWith("fl_layer_apply")));
  const crop = own.find((step) => step.startsWith("c_crop"));
  const cut = numbers(crop);
  const scaled = numbers(own.find((step) => step.startsWith("c_scale")));
  const before = layer < 0 ? [] : steps.slice(0, layer);
  const file = layer < 0 ? scaled : numbers(before.filter((step) => /^c_(scale|fill)/.test(step)).pop());
  const place = numbers(steps.find((step) => step.startsWith("fl_layer_apply")));
  return {
    file: { width: file.w, height: file.h },
    source: crop ? { x: cut.x, y: cut.y, width: cut.w, height: cut.h } : { x: 0, y: 0, ...photo },
    at: { x: place.x ?? 0, y: place.y ?? 0, width: scaled.w, height: scaled.h },
    behind: layer < 0 ? null : before.some((step) => step.startsWith("e_blur")) ? "blur" : "white",
  };
}

const frameOf = (photo: Size, frame: Size, placement: PhotoPlacement): PhotoFrame => ({ ...placement, photo, frame });
const caseItem = (selection: Record<string, unknown>) => ({
  id: "item1", orderId: "o1", name: "Funda rígida personalizada · Huawei P30 Lite", quantity: 1, variantId: null, productId: null, templateId: null, unitPriceCents: 1599, createdAt: new Date(),
  podFulfillmentId: null, podProvider: null, podProductRef: null, podArtwork: null, podIssues: null,
  personalization: { product: { kind: "CATALOG", productKind: "PHONE_CASE", provider: "PRINTEERS", name: "Funda rígida personalizada", photos: [PHOTO], options: {}, printeers: { productReference: "Product_p30", printMm: { width: 67, height: 150 }, crop: { zoom: 1, x: 0.5, y: 0.5 } }, ...selection } },
}) as never;

beforeEach(() => { state.photo = { width: 1920, height: 1080 }; state.rendered = []; state.product = { id: "cmvrppxcp000dt6jqnyh2miat", kind: "PHONE_CASE", active: true, name: "Funda rígida personalizada", basePriceCents: 1599, metadata: {}, variants: [], options: [], images: [] }; });

describe("how a new photo starts on a phone case", () => {
  it("shows the whole photo when filling the case would cut it: landscape, square and most portraits", () => {
    for (const [name, photo] of SHAPES) {
      const placed = placePhoto(photo, PHONE, startingPlacement(photo, PHONE));
      if (name === "screenshot 9:19.5") continue;
      expect(placed.wholePhoto, name).toBe(true);
      expect(placed.visible.width / placed.visible.height, name).toBeCloseTo(photo.width / photo.height, 6);
      // Centred, and as large as the case allows.
      expect(placed.visible.x * 2 + placed.visible.width, name).toBeCloseTo(PHONE.width, 6);
      expect(Math.max(placed.visible.width / PHONE.width, placed.visible.height / PHONE.height), name).toBeCloseTo(1, 6);
    }
  });

  it("fills the case only when the photo has nearly its shape, and then cuts at most 5% from an edge", () => {
    const photo = { width: 1170, height: 2532 };
    expect(startingPlacement(photo, PHONE).fit).toBe("cover");
    for (let aspect = 0.2; aspect < 4; aspect += 0.01) for (const frame of [PHONE, WALLET]) {
      const size = { width: 1000 * aspect, height: 1000 };
      const { source, wholePhoto } = placePhoto(size, frame, startingPlacement(size, frame));
      if (!wholePhoto) expect(Math.min(source.width / size.width, source.height / size.height)).toBeGreaterThanOrEqual(0.9 - 1e-9);
    }
  });

  it("fits a wallet case, whose print area is landscape, the same way", () => {
    expect(startingPlacement({ width: 1300, height: 1100 }, WALLET).fit).toBe("cover");
    expect(placePhoto({ width: 1080, height: 1920 }, WALLET, startingPlacement({ width: 1080, height: 1920 }, WALLET)).wholePhoto).toBe(true);
  });
});

describe("the print file has the photo where the studio shows it", () => {
  const placements = (photo: Size, frame: Size): [string, PhotoPlacement][] => {
    const start = startingPlacement(photo, frame);
    const closer = zoomPhoto(photo, frame, start, 1.6);
    return [["as it starts", start], ["on white", { ...start, background: "plain" }], ["filled", { ...DEFAULT_PLACEMENT, fit: "cover" }], ["zoomed in", closer], ["zoomed and moved", movePhoto(photo, frame, closer, 120, -300)], ["filled, left edge", { ...DEFAULT_PLACEMENT, fit: "cover", x: 0 }], ["moved up", movePhoto(photo, frame, start, 0, -500)]];
  };

  it.each(SHAPES)("%s: same place, same part, never stretched, exact print size", (_name, photo) => {
    for (const frame of [PHONE, WALLET]) for (const [label, placement] of placements(photo, frame)) {
      const print = readAddress(placedFileUrl(PHOTO, { ...frame, format: "jpg" }, photo, placement)!, photo);
      expect(print.file, label).toEqual(frame);
      // What the studio draws, read from the component itself.
      const html = renderToStaticMarkup(createElement(CalendarPhotoFrame, { product: "case", src: PHOTO, photo, frame, placement, alt: "case" }));
      const style = html.match(/alt="case"[^>]*style="([^"]+)"/)![1];
      const shown = (name: string) => Number(style.match(new RegExp(`(?:^|;)${name}:(-?[\\d.e-]+)%`))![1]) / 100;
      const drawn = { x: shown("left") * frame.width, y: shown("top") * frame.height, width: shown("width") * frame.width, height: shown("height") * frame.height };
      // The same photo pixel is at the same place: checked at the corners of the printed part (within a pixel).
      const scale = print.at.width / print.source.width;
      const near = Math.max(1, scale) * 1.01;
      expect(Math.abs(drawn.x + print.source.x * (drawn.width / photo.width) - print.at.x), label).toBeLessThanOrEqual(near);
      expect(Math.abs(drawn.y + print.source.y * (drawn.height / photo.height) - print.at.y), label).toBeLessThanOrEqual(near);
      expect(Math.abs(drawn.x + (print.source.x + print.source.width) * (drawn.width / photo.width) - (print.at.x + print.at.width)), label).toBeLessThanOrEqual(near);
      expect(Math.abs(drawn.y + (print.source.y + print.source.height) * (drawn.height / photo.height) - (print.at.y + print.at.height)), label).toBeLessThanOrEqual(near);
      // Not stretched: the same enlargement both ways, apart from whole pixels.
      expect(Math.abs((print.at.width / print.source.width) / (print.at.height / print.source.height) - 1), label).toBeLessThan(2 / Math.min(print.at.width, print.at.height, print.source.width, print.source.height));
      // Inside the file, with the same thing behind it as the studio shows.
      expect(print.at.x + print.at.width).toBeLessThanOrEqual(frame.width);
      expect(print.at.y + print.at.height).toBeLessThanOrEqual(frame.height);
      expect(html.includes("case-photo-background"), label).toBe(print.behind === "blur");
      expect(print.behind === null, label).toBe(placePhoto(photo, frame, placement).fillsFrame);
    }
  });

  it("measures how soft it prints at the size the photo is really placed at", () => {
    const spec = { area: "default", kind: "photo" as const, photoIndex: 0, fit: "fill" as const, ...PHONE, format: "jpg" as const };
    const photo = { width: 900, height: 700 };
    expect(checkPhotoResolution({ ...spec, placement: DEFAULT_PLACEMENT }, photo)).toBeNull();
    expect(checkPhotoResolution({ ...spec, placement: { ...DEFAULT_PLACEMENT, fit: "cover" } }, photo)?.message).toContain("enlarged 2.5×");
  });
});

describe("an ordered case", () => {
  const photo = { width: 1920, height: 1080 };

  it("prints the landscape photo whole on its blurred background, at the size the print shop needs", async () => {
    const plan = await planItem(caseItem({ photoFrames: [frameOf(photo, PHONE, DEFAULT_PLACEMENT)] }), []);
    expect(plan.issues).toEqual([]);
    expect(plan.artwork[0]).toMatchObject({ source: "design", width: 791, height: 1772, verified: { width: 791, height: 1772 }, original: PHOTO });
    expect(state.rendered).toHaveLength(1);
    expect(readAddress(state.rendered[0], photo)).toMatchObject({ file: PHONE, source: { x: 0, y: 0, ...photo }, behind: "blur" });
  });

  it("makes the file again when the placement changed, and only then", async () => {
    const at = (placement: PhotoPlacement) => caseItem({ photoFrames: [frameOf(photo, PHONE, placement)] });
    const first = await planItem(at(DEFAULT_PLACEMENT), []);
    const again = await planItem(at(DEFAULT_PLACEMENT), first.artwork);
    expect(state.rendered).toHaveLength(1);
    expect(again.artwork[0].url).toBe(first.artwork[0].url);
    const moved = await planItem(at({ ...DEFAULT_PLACEMENT, zoom: 2, y: 0.2 }), first.artwork);
    expect(state.rendered).toHaveLength(2);
    // Its own file: the one already made is never overwritten.
    expect(moved.artwork[0].url).not.toBe(first.artwork[0].url);
  });

  it("prints a case ordered before (crop only) exactly as it was ordered, and keeps its file", async () => {
    const crop = { zoom: 2.25, x: 0.2, y: 0.8 };
    const item = caseItem({ printeers: { productReference: "Product_p30", printMm: { width: 67, height: 150 }, crop } });
    const plan = await planItem(item, []);
    const rect = cropRect(photo, PHONE.width / PHONE.height, crop);
    expect(state.rendered).toEqual([`${CLOUD}c_crop,x_${Math.round(rect.left)},y_${Math.round(rect.top)},w_${Math.round(rect.width)},h_${Math.round(rect.height)}/c_scale,w_791,h_1772,q_100,f_jpg/v1/celebramomentos/customer_upload/2026-12-26/photo.jpg`]);
    expect(plan.artwork[0]).not.toHaveProperty("signature");
    await planItem(item, plan.artwork);
    expect(state.rendered).toHaveLength(1);
    // Opened again in the studio, it shows the same part of the photo.
    const placed = visiblePixels(photo, placePhoto(photo, PHONE, placementFromCrop(crop)))!;
    expect(placed).toEqual({ x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) });
  });

  it("waits for a person when the photo or the print area is not the one the preview was made with", async () => {
    const other = await planItem(caseItem({ photoFrames: [frameOf({ width: 1000, height: 1000 }, PHONE, DEFAULT_PLACEMENT)] }), []);
    expect(other.issues).toEqual([expect.objectContaining({ code: "case_preview_differs", severity: "warning" })]);
    const area = await planItem(caseItem({ photoFrames: [frameOf(photo, WALLET, DEFAULT_PLACEMENT)] }), []);
    expect(area.issues).toEqual([expect.objectContaining({ code: "case_preview_differs" })]);
  });

  it("measures a photo recorded without its size instead of guessing where to cut it", async () => {
    state.photo = {};
    const answer = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ input: photo })));
    await planItem(caseItem({ photoFrames: [frameOf(photo, PHONE, DEFAULT_PLACEMENT)] }), []);
    expect(String(answer.mock.calls[0][0])).toContain("/fl_getinfo/");
    expect(readAddress(state.rendered[0], photo)).toMatchObject({ file: PHONE, behind: "blur" });
    answer.mockRestore();
  });
});

describe("the placement in the cart and at checkout", () => {
  const line = (product: Record<string, unknown>) => ({ quantity: 1, card: defaultCardCustomization(), product: { kind: "CATALOG", productKind: "PHONE_CASE", productId: "cmvrppxcp000dt6jqnyh2miat", variantId: null, options: {}, photos: [PHOTO], name: "Funda", detail: "", image: null, priceCents: 1, printeers: { productReference: "Product_p30", crop: { zoom: 1, x: 0.5, y: 0.5 } }, ...product } });
  const resolve = async (product: Record<string, unknown>) => { const item = cartItemFromInput(cartLineSchema.parse(line(product))); return { item, resolved: await resolveCartLine(item) }; };

  it("reaches the order as the customer left it", async () => {
    const frame = frameOf({ width: 1920, height: 1080 }, PHONE, { fit: "contain", zoom: 1.8, x: 0.3, y: 0.7, background: "plain" });
    const { resolved } = await resolve({ photoFrames: [frame] });
    expect(resolved.product?.photoFrames).toEqual([frame]);
    expect(resolved.product?.printeers).toMatchObject({ productReference: "Product_p30", printMm: { width: 67, height: 150 } });
  });

  it("refuses damaged placements", () => {
    const frame = frameOf({ width: 1920, height: 1080 }, PHONE, DEFAULT_PLACEMENT);
    for (const bad of [{ zoom: 0 }, { zoom: Number.POSITIVE_INFINITY }, { x: 2 }, { fit: "stretch" }, { background: "url(evil)" }]) expect(cartLineSchema.safeParse(line({ photoFrames: [{ ...frame, ...bad }] })).success, JSON.stringify(bad)).toBe(false);
  });

  it("leaves carts saved before unchanged: no placement is invented and the line is still recognised", async () => {
    const { item, resolved } = await resolve({});
    expect(resolved.product).not.toHaveProperty("photoFrames");
    // The fingerprint does not depend on whether the key was sent empty.
    const empty = await resolve({ photoFrames: [] });
    expect(empty.resolved.product).not.toHaveProperty("photoFrames");
    expect(cartLineFingerprint(empty.item, empty.resolved)).toBe(cartLineFingerprint(item, resolved));
  });
});

describe("the picture of the case kept with the order", () => {
  it("shows the case without the empty space around it, and a folding phone's mockup whole", () => {
    const canvas = { width: 1800, height: 1800 };
    const view = caseWindow({ maskWidthPx: 702, maskHeightPx: 1570, maskOffsetXPx: 549, maskOffsetYPx: 115 }, canvas);
    expect(view.width).toBeLessThan(900);
    expect(view.x).toBeLessThan(549);
    expect(view.x + view.width).toBeGreaterThan(549 + 702);
    expect(view.y).toBeGreaterThanOrEqual(0);
    expect(view.y + view.height).toBeLessThanOrEqual(1800);
    expect(caseWindow({ maskWidthPx: 711, maskHeightPx: 1570, maskOffsetXPx: 190, maskOffsetYPx: 115 }, canvas)).toEqual({ x: 0, y: 0, ...canvas });
    expect(caseWindow({ maskWidthPx: 0, maskHeightPx: 0, maskOffsetXPx: 0, maskOffsetYPx: 0 }, canvas)).toEqual({ x: 0, y: 0, ...canvas });
  });

  it("makes the blurred background from the middle of the photo, at the shape of the case", () => {
    const source = coverSource({ width: 1920, height: 1080 }, PHONE);
    expect(source.width / source.height).toBeCloseTo(PHONE.width / PHONE.height, 6);
    expect(source.height).toBeCloseTo(1080, 6);
    expect(source.x * 2 + source.width).toBeCloseTo(1920, 6);
  });
});

describe("the controls next to the photo", () => {
  const controls = (product: "case" | "calendar", placement: PhotoPlacement, photo = { width: 1920, height: 1080 }) => renderToStaticMarkup(createElement(CalendarPhotoControls, { product, photo, frame: PHONE, placement, onChange: () => undefined, es: true }));

  it("keep the chosen background readable (it was white text on a white button)", () => {
    for (const product of ["case", "calendar"] as const) for (const background of ["blur", "plain"] as const) {
      const chosen = controls(product, { ...DEFAULT_PLACEMENT, background }).match(/aria-pressed="true" class="([^"]+)"/)![1].split(" ");
      expect(chosen).toEqual(expect.arrayContaining(["bg-[#182443]", "text-white"]));
      expect(chosen).not.toContain("bg-white");
      expect(chosen).not.toContain("text-[#182443]");
    }
  });

  it("tell the customer what happens to a landscape photo and what is not printed", () => {
    expect(controls("case", DEFAULT_PLACEMENT)).toContain("Tu foto es horizontal: se imprime completa");
    expect(controls("case", { ...DEFAULT_PLACEMENT, fit: "cover" })).toContain("Lo que queda fuera de la funda no se imprime");
    expect(controls("calendar", DEFAULT_PLACEMENT)).not.toContain("funda");
  });
});

describe("a two-sided mug not sent yet", () => {
  const mug = { ...(caseItem({}) as unknown as Record<string, unknown>), personalization: { product: { kind: "CATALOG", productKind: "MUG", provider: "PRINTFUL", name: "Taza", sku: "11051", photos: [PHOTO, BACK], options: { color: "Negro" }, crop: { zoom: 1, x: 0.5, y: 0.5 }, mugCrops: { front: { zoom: 1, x: 0.5, y: 0.5 }, back: { zoom: 2, x: 0, y: 0 } } } } } as never;

  it("gets a new file when its file was made while the back photo was not cropped, and then keeps it", async () => {
    const plan = await planItem(mug, []);
    const slot = plan.artwork[0];
    expect(slot.signature).toContain(BACK);
    // The admin page showed the signature as a broken picture; the two photos are listed from the order instead.
    expect(slot).not.toHaveProperty("original");
    const { signature, ...rest } = slot;
    await planItem(mug, [{ ...rest, original: signature }]);
    expect(state.rendered).toHaveLength(2);
    await planItem(mug, plan.artwork);
    expect(state.rendered).toHaveLength(2);
  });
});
