"use client";

// Takes a picture of what the product studio shows (the mug, the phone case, the magnets…) so the
// cart, checkout and order pages show the customer's finished design and not just an uploaded photo.
// Best effort: when the picture cannot be made (blocked image, old browser) the item is still
// added and shows its first photo as before.
const TARGET_SIDE = 720;

// Crops the empty margin around the design: the studios draw the mug, the case… in the middle of a
// larger, mostly empty panel. "Empty" means close to the colour of the top-left corner.
function trimMargin(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || canvas.width < 40 || canvas.height < 40) return canvas;
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  const [r0, g0, b0] = [data[0], data[1], data[2]];
  const differs = (index: number) => Math.abs(data[index] - r0) + Math.abs(data[index + 1] - g0) + Math.abs(data[index + 2] - b0) > 36;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!differs((y * width + x) * 4)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < left || bottom < top) return canvas;
  const pad = Math.round(Math.max(width, height) * 0.03);
  const x = Math.max(0, left - pad), y = Math.max(0, top - pad);
  const w = Math.min(width, right + pad + 1) - x, h = Math.min(height, bottom + pad + 1) - y;
  // Do not crop to a sliver (a mostly empty panel): keep the whole picture then.
  if (w < width * 0.2 || h < height * 0.2) return canvas;
  const cropped = document.createElement("canvas");
  cropped.width = w; cropped.height = h;
  const target = cropped.getContext("2d");
  if (!target) return canvas;
  target.fillStyle = "#ffffff";
  target.fillRect(0, 0, w, h);
  target.drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return cropped;
}

type Keep = (element: HTMLElement) => boolean;
const isSafari = () => /^Apple/.test(navigator.vendor || "");
const loaded = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error("a picture of the preview could not be loaded"));
  image.src = src;
});

// A photo of the copy, no larger than it is drawn. A camera photo is several megabytes and Safari draws the
// picture before it has decoded it, which left the photo out.
async function shrinkPhoto(original: HTMLElement, copy: Element, ratio: number) {
  const src = copy.getAttribute("src") || "";
  if (!src.startsWith("data:image/") || src.length < 60_000) return;
  const photo = await loaded(src);
  const box = original.getBoundingClientRect();
  const scale = Math.min(1, Math.max(box.width / photo.naturalWidth, box.height / photo.naturalHeight) * ratio);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
  canvas.getContext("2d")!.drawImage(photo, 0, 0, canvas.width, canvas.height);
  copy.setAttribute("src", /^data:image\/jpe?g/.test(src) ? canvas.toDataURL("image/jpeg", 0.9) : canvas.toDataURL("image/png"));
  copy.removeAttribute("srcset");
}

// Goes through the studio and its copy side by side and puts right what Safari gets wrong in the copy: it leaves
// out rounded corners, and draws shadows away from what casts them.
async function repairCopy(original: HTMLElement, copy: Element, keep: Keep, ratio: number): Promise<void> {
  const style = (copy as HTMLElement).style;
  if (!style || copy.localName === "svg") return;
  const drawn = window.getComputedStyle(original);
  for (const corner of ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"]) style.setProperty(corner, drawn.getPropertyValue(corner));
  style.setProperty("box-shadow", "none");
  if (copy.localName === "img") return shrinkPhoto(original, copy, ratio);
  const children = Array.from(original.children).filter((child) => keep(child as HTMLElement)) as HTMLElement[];
  const copies = Array.from(copy.children).filter((child) => child.localName !== "style");
  if (children.length === copies.length) await Promise.all(children.map((child, index) => repairCopy(child, copies[index], keep, ratio)));
}

// A drawing seen small, to tell whether two are the same.
function smallCopy(canvas: HTMLCanvasElement) {
  const small = document.createElement("canvas");
  small.width = small.height = 48;
  const context = small.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(canvas, 0, 0, 48, 48);
  return context.getImageData(0, 0, 48, 48).data;
}

async function captureInSafari(node: HTMLElement, pixelRatio: number, keep: Keep) {
  const { toSvg } = await import("html-to-image");
  const url = await toSvg(node, { cacheBust: false, filter: keep });
  const svg = new DOMParser().parseFromString(decodeURIComponent(url.slice(url.indexOf(",") + 1)), "image/svg+xml").documentElement;
  const copy = svg.querySelector("foreignObject")?.firstElementChild;
  if (!copy) throw new Error("the copy of the preview is empty");
  await repairCopy(node, copy, keep, pixelRatio);
  const image = await loaded(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(node.offsetWidth * pixelRatio); canvas.height = Math.round(node.offsetHeight * pixelRatio);
  const context = canvas.getContext("2d")!;
  // The photos inside may still be missing from the first drawings: drawn again until nothing changes any more.
  let before: Uint8ClampedArray | null = null;
  for (let pass = 0; pass < 8; pass += 1) {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const now = smallCopy(canvas);
    if (pass >= 2 && before && now.every((value, index) => Math.abs(value - before![index]) < 3)) break;
    before = now;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return canvas;
}

export async function captureStudioPreview(): Promise<string | null> {
  if (typeof document === "undefined") return null;
  const node = document.querySelector<HTMLElement>("[data-studio-preview]");
  if (!node || !node.offsetWidth || !node.offsetHeight) return null;
  try {
    const pixelRatio = Math.min(2, TARGET_SIDE / Math.max(node.offsetWidth, node.offsetHeight));
    // Editing controls shown next to the design are not part of it.
    const filter = (element: HTMLElement) => !element.hasAttribute?.("data-preview-exclude");
    let canvas: HTMLCanvasElement;
    if (isSafari()) canvas = await captureInSafari(node, pixelRatio, filter);
    else {
      const { toCanvas } = await import("html-to-image");
      const options = { pixelRatio, backgroundColor: "#ffffff", cacheBust: false, filter };
      // The first pass loads the images into the SVG.
      await toCanvas(node, options);
      canvas = await toCanvas(node, options);
    }
    const url = trimMargin(canvas).toDataURL("image/jpeg", 0.86);
    return url.length > 2000 ? url : null;
  } catch (reason) {
    console.warn("[celebra] the design preview could not be captured", reason);
    return null;
  }
}
