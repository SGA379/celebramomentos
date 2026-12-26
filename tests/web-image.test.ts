// Lighter copies of display-only pictures (lib/web-image.ts).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { frames } from "@/lib/data";
import { HOMEPAGE_IMAGE_SLOTS } from "@/lib/homepage-images";
import { webImage } from "@/lib/web-image";

const file = (path: string) => `public${path}`;

describe("webImage", () => {
  it("every built-in picture it points to exists, is a WebP and is lighter than the original", () => {
    const originals = readdirSync("public/images").filter((name) => /\.(png|jpg)$/.test(name)).map((name) => `/images/${name}`);
    const lighter = originals.filter((path) => webImage(path) !== path);
    expect(lighter).toHaveLength(readdirSync("public/images/web").length);
    for (const path of lighter) {
      const copy = file(webImage(path));
      expect(existsSync(copy), copy).toBe(true);
      expect(readFileSync(copy).subarray(8, 12).toString("latin1")).toBe("WEBP");
      expect(statSync(copy).size).toBeLessThan(statSync(file(path)).size / 2);
    }
  });

  it("no built-in home page picture is heavier than 400 KB", () => {
    for (const { id, fallback } of HOMEPAGE_IMAGE_SLOTS.filter((slot) => !slot.whole)) expect(statSync(file(webImage(fallback))).size, id).toBeLessThan(400_000);
  });

  it("an uploaded picture is asked from Cloudinary at screen size; one with its own transformation is left alone", () => {
    expect(webImage("https://res.cloudinary.com/demo/image/upload/v12/a/b.png")).toBe("https://res.cloudinary.com/demo/image/upload/c_limit,w_1600,f_auto,q_auto/v12/a/b.png");
    for (const url of ["https://res.cloudinary.com/demo/image/upload/c_fill,w_10/v12/a/b.png", "https://example.org/a.png", "/images/unknown.png", "data:image/png;base64,AA"]) expect(webImage(url)).toBe(url);
  });

  it("the card frames, which are printed, keep their own files", () => {
    for (const frame of frames) expect(webImage(frame.image)).toBe(frame.image);
  });
});
