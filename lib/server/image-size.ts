// The pixel size of a stored image as it is shown (after the rotation a phone stores with it), read from Cloudinary.
// For uploads recorded without a size: files an admin uploads go straight to Cloudinary (/api/uploads/complete).
export async function storedImageSize(url: string): Promise<{ width: number; height: number }> {
  const response = await fetch(url.replace("/image/upload/", "/image/upload/fl_getinfo/"), { cache: "no-store", signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const info = response?.ok ? ((await response.json().catch(() => null)) as { input?: { width?: number; height?: number } } | null)?.input : null;
  const width = Number(info?.width);
  const height = Number(info?.height);
  if (!(width > 0) || !(height > 0)) throw new Error("The size of the photo could not be read");
  return { width, height };
}
