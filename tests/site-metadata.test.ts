// What every page carries in its <head>: Pinterest's proof that the shop owns the domain, the picture shown when a
// page is shared, and the search settings the SEO work set on each page. Checked in the source: the rendered HTML is
// what Next.js makes of it (pages inherit from the root layout whatever they do not set themselves).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const files = (dir: string): string[] => readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : /\/(page|layout)\.tsx$/.test(`/${entry.name}`) ? [join(dir, entry.name)] : []));

describe("the site's metadata", () => {
  it("carries the Pinterest verification exactly once, in the root layout", () => {
    const withTag = [...files("app"), "app/robots.ts", "app/sitemap.ts"].filter((file) => read(file).includes("p:domain_verify"));
    expect(withTag).toEqual(["app/layout.tsx"]);
    expect(read("app/layout.tsx")).toContain('other: { "p:domain_verify": "e6fd375e4574317dcf1a8e481f48d2b4" }');
  });

  it("no page replaces what it inherits from the layout (tag, sharing picture)", () => {
    for (const file of files("app").filter((name) => name !== "app/layout.tsx")) expect(read(file), file).not.toMatch(/\b(other|openGraph|twitter|metadataBase|verification):/);
  });

  it("has the picture used when a page is shared", () => {
    expect(existsSync(join(process.cwd(), "public/images/share.jpg"))).toBe(true);
  });

  it("keeps the search settings of each page: canonical addresses, and private pages out of the results", () => {
    for (const path of ["contact", "customize", "templates"]) expect(read(`app/${path}/layout.tsx`)).toContain(`canonical: "https://www.celebra-momentos.com/${path}"`);
    for (const path of ["privacy", "terms", "cookies", "mugs", "calendars", "magnets", "phone-cases", "wall-art", "bundles"]) expect(read(`app/${path}/page.tsx`)).toContain(`canonical: "https://www.celebra-momentos.com/${path}"`);
    for (const path of ["cart", "account", "checkout"]) expect(read(`app/${path}/layout.tsx`)).toMatch(/robots: \{\s*index: false/);
  });

  it("gives every public page a title of its own", () => {
    const titles = files("app").flatMap((file) => /title: "([^"]+)"/.exec(read(file))?.[1] ?? []);
    expect(new Set(titles).size).toBe(titles.length);
  });
});
