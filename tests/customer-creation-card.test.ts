// @vitest-environment jsdom
import { createElement as h } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { CustomerCreationCard, type CreationCardId } from "@/components/showcase-card";
import { HOMEPAGE_IMAGE_DEFAULTS, HOMEPAGE_IMAGE_SLOTS } from "@/lib/homepage-images";

let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = (id: CreationCardId, image?: string) => act(() => root.render(h(CustomerCreationCard, { id, language: "es", image })));
const ids: CreationCardId[] = ["made.graduation", "made.romantic", "made.magazine"];
const upload = "https://res.cloudinary.com/demo/image/upload/v1/homepage/card.jpg";
// Nothing of a card design: no frame pictures, card renderer, text, border, background, shadow or padding.
const expectNoFrame = () => {
  expect(host.innerHTML).not.toMatch(/floral-clean|birthday-lights-frame|template-magazine/);
  expect(host.textContent).toBe("");
  const card = host.querySelector("article")!;
  expect(card.className).toContain("aspect-[.78/1]");
  expect(card.className).not.toMatch(/border|shadow|bg-|p-\[/);
};

describe("Customer creations cards (home page)", () => {
  it.each(ids)("%s: an uploaded image is the whole card, complete and with no frame", (id) => {
    render(id, upload);
    const images = host.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("src")).toBe(upload);
    expect(images[0].className).toContain("object-contain");
    expectNoFrame();
  });

  it.each(ids)("%s: without an uploaded image only the built-in photo is shown, with no frame", (id) => {
    render(id);
    const pictures = host.querySelectorAll("img, [role=img]");
    expect(pictures).toHaveLength(1);
    const picture = pictures[0] as HTMLElement;
    expect(picture.getAttribute("src") || picture.style.backgroundImage).toContain(HOMEPAGE_IMAGE_DEFAULTS[id]);
    expectNoFrame();
  });

  it("removing the image brings the built-in photo back", () => {
    render("made.romantic", upload);
    expect(host.querySelector(`img[src="${upload}"]`)).not.toBeNull();
    render("made.romantic", undefined);
    expect(host.querySelector(`img[src="${upload}"]`)).toBeNull();
    expect(host.querySelector(`img[src="${HOMEPAGE_IMAGE_DEFAULTS["made.romantic"]}"]`)).not.toBeNull();
  });

  it("keeps the stored slot ids, so images uploaded before stay in place", () => {
    expect(HOMEPAGE_IMAGE_SLOTS.filter((slot) => slot.whole).map((slot) => slot.id)).toEqual(ids);
  });
});
