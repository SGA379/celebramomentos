// Extra delivery charge for the islands, set by the print shops: charged once per shipment, never per product.
//
// A shipment is what one print shop sends for an order: every item of an order that goes to the same shop is
// produced and sent as one print order (lib/pod/fulfillment.ts prepareFulfillments groups the items by shop).
// So an order pays the charge once for each shop it uses that charges extra for the destination, whatever the
// number of products, quantities or lines going to that shop.
//
// Pure, so the server (which alone decides what is charged: lib/server/checkout.ts) and the quote shown on
// the checkout page use the same rules.

export type IslandRegion = "CANARY_ISLANDS" | "AZORES" | "MADEIRA";

// Cents per shipment. A shop or destination that is not listed has no extra charge.
export const ISLAND_SURCHARGE_CENTS: Readonly<Record<string, Partial<Record<IslandRegion, number>>>> = {
  GELATO: { CANARY_ISLANDS: 1200, AZORES: 1000, MADEIRA: 1000 },
  PRINTEERS: { CANARY_ISLANDS: 500 },
};

const REGION_NAME: Record<IslandRegion, string> = { CANARY_ISLANDS: "Canarias", AZORES: "Azores", MADEIRA: "Madeira" };

// The island region of a delivery address, told from its country and postal code (the checkout ships to
// Spain and Portugal only):
// - Spain: the Canary Islands are the provinces of Las Palmas (35xxx) and Santa Cruz de Tenerife (38xxx).
// - Portugal: Madeira is 9000–9499 (Porto Santo included), the Azores 9500–9999.
// Spaces and dashes are ignored ("35 001", "9500-123").
export function islandRegion(country: string | null | undefined, postalCode: string | null | undefined): IslandRegion | null {
  const digits = String(postalCode ?? "").replace(/\D/g, "");
  if (country === "ES") return /^(35|38)/.test(digits) ? "CANARY_ISLANDS" : null;
  if (country === "PT" && digits.length >= 4) {
    const area = Number(digits.slice(0, 4));
    if (area >= 9000 && area <= 9499) return "MADEIRA";
    if (area >= 9500 && area <= 9999) return "AZORES";
  }
  return null;
}

export type ShippingSurcharge = { provider: string; region: IslandRegion; amountCents: number; label: string };

// The extra charges of an order: `providers` is the print shop of each order line (repeats and unknown
// shops are fine). One charge per shop that charges extra for the destination, in the order the shops
// first appear.
export function shippingSurcharges(providers: Iterable<string | null | undefined>, destination: { country?: string | null; postalCode?: string | null }): ShippingSurcharge[] {
  const region = islandRegion(destination.country, destination.postalCode);
  if (!region) return [];
  const shops = Array.from(new Set(Array.from(providers).filter((provider): provider is string => Boolean(provider))));
  const charged = shops.flatMap((provider) => {
    const amountCents = ISLAND_SURCHARGE_CENTS[provider]?.[region];
    return amountCents ? [{ provider, region, amountCents }] : [];
  });
  // Customers never see the print shops' names; several shipments are numbered instead.
  return charged.map((charge, index) => ({ ...charge, label: `Suplemento envío a ${REGION_NAME[region]}${charged.length > 1 ? ` (envío ${index + 1})` : ""}` }));
}

export const surchargeTotalCents = (surcharges: readonly { amountCents: number }[]) => surcharges.reduce((sum, charge) => sum + charge.amountCents, 0);
