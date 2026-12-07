// @vitest-environment jsdom
import { createElement as h } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The magazine card's built-in design is the shared card renderer; only whether it is used matters here.
vi.mock("@/components/card-preview", () => ({ CardPreview: (props: { templateId: string }) => h("div", { "data-template": props.templateId }) }));

import { CustomerCreationCard, type CreationCardId } from "@/components/showcase-card";
import { HOMEPAGE_IMAGE_SLOTS } from "@/lib/homepage-images";

let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = (id: CreationCardId, image?: string) => act(() => root.render(h(CustomerCreationCard, { id, language: "es", image })));
const ids: CreationCardId[] = ["made.graduation", "made.romantic", "made.magazine"];
const upload = "https://res.cloudinary.com/demo/image/upload/v1/homepage/card.jpg";

describe("Customer creations cards (home page)", () => {
  it.each(ids)("%s: an uploaded image is the whole card, complete and with nothing of the template", (id) => {
    render(id, upload);
    const images = host.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("src")).toBe(upload);
    expect(images[0].className).toContain("object-contain");
    expect(images[0].className).not.toContain("object-cover");
    expect(host.textContent).toBe("");
    expect(host.querySelector("[data-template]")).toBeNull();
    const card = host.querySelector("article")!;
    expect(card.className).toContain("aspect-[.78/1]");
    expect(card.className).not.toMatch(/border|bg-|shadow|rounded|p-\[/);
  });

  it("without an uploaded image the built-in designs are shown", () => {
    render("made.graduation");
    expect([...host.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual(["/images/floral-clean.png", "/images/graduation-celebration.png"]);
    expect(host.textContent).toContain("Feliz cumpleaños");
    render("made.romantic");
    expect(host.querySelector('img[src="/images/birthday-lights-frame.png"]')).not.toBeNull();
    render("made.magazine");
    expect(host.querySelector("[data-template]")?.getAttribute("data-template")).toBe("template-magazine");
  });

  it("removing the image brings the built-in design back", () => {
    render("made.romantic", upload);
    expect(host.querySelector(`img[src="${upload}"]`)).not.toBeNull();
    render("made.romantic", undefined);
    expect(host.querySelector(`img[src="${upload}"]`)).toBeNull();
    expect(host.querySelector('img[src="/images/birthday-lights-frame.png"]')).not.toBeNull();
  });

  it("keeps the stored slot ids, so images uploaded before stay in place", () => {
    expect(HOMEPAGE_IMAGE_SLOTS.filter((slot) => slot.whole).map((slot) => slot.id)).toEqual(ids);
  });
});
