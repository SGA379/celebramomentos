import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublishedProducts } from "@/components/published-products";
import type { CatalogProduct } from "@/lib/products";

const imageCases = [
  {
    url: "https://res.cloudinary.com/chx1ylsa/image/upload/v1793740389/celebramomentos/product_image/2026-11-03/cfec9a99-b145-44ae-adb2-564b098c6309.jpg",
    alt: "Taza de cerámica personalizada con foto",
    kind: "MUG",
  },
  {
    url: "https://res.cloudinary.com/chx1ylsa/image/upload/v1793045755/celebramomentos/product_image/2026-10-26/57151d91-e46a-488e-a699-e8420bc2188f.jpg",
    alt: "Imanes de fotos para nevera personalizados",
    kind: "MAGNET",
  },
  {
    url: "https://res.cloudinary.com/chx1ylsa/image/upload/v1794600480/celebramomentos/product_image/2026-11-13/b6a912e8-1742-4117-adbf-08fdc4688daa.jpg",
    alt: "Funda de móvil personalizada con foto",
    kind: "PHONE_CASE",
  },
] as const;

describe("published product image alt text", () => {
  it.each(imageCases)("renders the requested alt text for $url", ({ url, alt, kind }) => {
    const product: CatalogProduct = {
      id: "product-1",
      slug: "product-1",
      name: "Producto",
      description: null,
      kind,
      featured: false,
      basePriceCents: 1000,
      metadata: null,
      images: [{ alt, asset: { url } }],
      variants: [],
      options: [],
    };
    const markup = renderToStaticMarkup(createElement(PublishedProducts, {
      catalog: { products: [product], loading: false, error: "", reload: () => {} },
      title: "Productos",
    }));

    expect(markup).toContain(`src="${url}" alt="${alt}"`);
  });
});
