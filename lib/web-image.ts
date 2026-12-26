// Lighter copies of pictures that are only looked at on a page (home page, sample photos): the home page used to
// download 17 MB. Same pixels, or at most 1600 px wide for an uploaded picture; the originals are kept as they are.
// Never for anything that is printed: card frames and customers' photos keep their own files.
// Nor for the home page's "Customer creations" cards, which show the uploaded file itself (components/showcase-card.tsx).
const LIGHT_COPIES = new Set([
  "romantic-couple.png", "roberto-match-contact-sheet.png", "traditional-birthday-preview.png", "graduation-celebration.png",
  "calendar-product.png", "personalised-phone-cases.png", "birthday-celebration.png", "moment-celebration-holidays.jpg",
  "birthday-family-celebration.jpg", "moment-family-memories.jpg", "step-add-photos.jpg", "step-preview-delivery.jpg",
]);

export function webImage(url: string) {
  const builtIn = url.match(/^\/images\/([^/]+)$/)?.[1];
  // public/images/web holds a WebP copy of each picture listed above.
  if (builtIn) return LIGHT_COPIES.has(builtIn) ? `/images/web/${builtIn.replace(/\.\w+$/, ".webp")}` : url;
  // An image stored in Cloudinary as it was uploaded (no transformation of its own in the address).
  return url.replace(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(?=v\d+\/)/, "$1c_limit,w_1600,f_auto,q_auto/");
}
