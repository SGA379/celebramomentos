// Upload limits and file checks shared by the browser (lib/upload-client.ts) and the server (/api/uploads).

export type UploadKind = "PRODUCT_IMAGE" | "TEMPLATE_IMAGE" | "CUSTOMER_UPLOAD" | "BANNER" | "OTHER" | "PRINT_FILE";

// Largest file accepted anywhere (also Cloudinary's per-image limit).
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Requests through our own server functions are capped by the hosting platform at 4.5 MB, multipart
// overhead included. Bigger files go straight to Cloudinary (admin) or are optimised first (customers).
export const SERVER_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
const TYPE_NAMES: Record<string, string> = { "image/heic": "HEIC", "image/heif": "HEIF", "image/gif": "GIF", "image/svg+xml": "SVG", "image/tiff": "TIFF", "image/bmp": "BMP" };

// Uploaded by the admin straight to Cloudinary (signed by /api/uploads/presign), so any size up to
// MAX_FILE_BYTES works and print files are never re-encoded.
export const ADMIN_UPLOAD_KINDS: readonly UploadKind[] = ["PRODUCT_IMAGE", "TEMPLATE_IMAGE", "BANNER", "PRINT_FILE", "OTHER"];

const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "");

// The reason a file cannot be uploaded as `kind`, or null when it can.
export function uploadProblem(file: { size: number; type: string }, kind: UploadKind, maxBytes = MAX_FILE_BYTES) {
  const allowed: readonly string[] = kind === "PRINT_FILE" ? [...IMAGE_TYPES, "application/pdf"] : IMAGE_TYPES;
  if (!allowed.includes(file.type)) {
    const name = TYPE_NAMES[file.type] || (file.type ? file.type.split("/").pop()?.toUpperCase() : null);
    const accepted = kind === "PRINT_FILE" ? "JPG, PNG, WebP or PDF" : "JPG, PNG or WebP";
    return name ? `${name} files cannot be uploaded. Choose a ${accepted} file.` : `This file type cannot be uploaded. Choose a ${accepted} file.`;
  }
  if (file.size === 0) return "This file is empty.";
  if (file.size > maxBytes) return `This file is ${megabytes(file.size)} MB. The maximum is ${megabytes(maxBytes)} MB.`;
  return null;
}

// The real type of the bytes (from their signature), whatever the file name or browser claims.
export function sniffUploadType(bytes: Uint8Array): (typeof IMAGE_TYPES)[number] | "application/pdf" | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  return null;
}
