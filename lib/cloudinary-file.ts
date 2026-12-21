// The file behind a Cloudinary delivery address, when the address is the stored file itself: no transformation
// (c_…, w_…, fl_… segments make Cloudinary render a new image, which is not what was uploaded). Shared by the
// admin page, which offers "Download" only for these, and the download route (lib/server/cloudinary.ts
// cloudinaryStoredFile, which also checks that the account is this shop's), so the two never disagree.
// Null for anything else.
export function cloudinaryFilePath(url: string): { cloud: string; resourceType: "image" | "raw"; path: string } | null {
  const match = url.match(/^https:\/\/res\.cloudinary\.com\/([^/]+)\/(image|raw)\/upload\/(?:v\d+\/)?([^?#]+)$/);
  if (!match) return null;
  let path: string;
  try { path = decodeURIComponent(match[3]); } catch { return null; }
  if (path.split("/").some((segment) => /^[a-z]{1,3}_[^,.]+(,[a-z]{1,3}_[^,.]+)*$/.test(segment))) return null;
  if (path.includes("..")) return null;
  return { cloud: match[1], resourceType: match[2] as "image" | "raw", path };
}
