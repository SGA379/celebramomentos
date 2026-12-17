"use client";

// Every image upload of the site and the admin goes through here.
// - Files are checked first (type, size) with a clear message.
// - Admin files go straight to Cloudinary with a signature from /api/uploads/presign, then are recorded by
//   /api/uploads/complete: no hosting request limit, and print files are stored exactly as chosen.
// - Customer photos go through /api/uploads (they are optimised to fit when chosen, lib/image-guide.ts).
// - Temporary failures (network, timeout, 408 / 420 / 429 / 5xx) are retried with backoff. Every retry uses
//   the same Cloudinary public id or upload id, so a retry never stores a second copy.
// - A file already uploaded (or being uploaded) in this page is not uploaded again; a failed one can be
//   retried at once (failures are never remembered).
import { ADMIN_UPLOAD_KINDS, MAX_FILE_BYTES, SERVER_UPLOAD_MAX_BYTES, uploadProblem, type UploadKind } from "./upload-rules";

export type UploadedAsset = { id: string; url: string };
export type UploadStatus = { attempt: number; attempts: number; retrying: boolean };
export type UploadOptions = { kind: UploadKind; fileName?: string; onStatus?: (status: UploadStatus) => void; attempts?: number; timeoutMs?: number; retryDelaysMs?: number[] };

export class UploadError extends Error {
  constructor(message: string, readonly retryable = false, readonly status?: number) {
    super(message);
    this.name = "UploadError";
  }
}

const RETRY_DELAYS_MS = [1500, 4000, 8000];
const RETRYABLE_STATUS = (status: number) => status === 408 || status === 420 || status === 425 || status === 429 || status >= 500;
const MAX_PARALLEL = 3;

// At most MAX_PARALLEL uploads at once: a checkout with many photos no longer saturates a mobile
// connection with every file at the same time (each one then risks a timeout).
let running = 0;
const waiting: (() => void)[] = [];
async function withSlot<T>(work: () => Promise<T>) {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try { return await work(); }
  finally { running -= 1; waiting.shift()?.(); }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`).toLowerCase();

// The message to show for a failed answer. Hosting errors (e.g. 413) are not JSON.
function failure(status: number, body: { error?: string } | null, fallback: string) {
  if (status === 401 || status === 403) return new UploadError("Your session has expired. Sign in again, then retry the upload.", false, status);
  if (status === 413) return new UploadError("This file is too large to upload. Choose a smaller image.", false, status);
  if (status === 415) return new UploadError(body?.error || "This file type cannot be uploaded. Choose a JPG, PNG or WebP image.", false, status);
  if (RETRYABLE_STATUS(status)) return new UploadError(body?.error && status < 500 ? body.error : "The upload service did not respond.", true, status);
  return new UploadError(body?.error || fallback, false, status);
}

async function readBody(response: Response) {
  const text = await response.text().catch(() => "");
  try { return JSON.parse(text) as Record<string, unknown>; } catch { return null; }
}

// One request with a timeout, retried while the failure is temporary.
async function attempt<T>(send: (signal: AbortSignal) => Promise<T>, options: Pick<UploadOptions, "onStatus" | "attempts" | "timeoutMs" | "retryDelaysMs">) {
  const attempts = options.attempts ?? 3;
  let lastError: UploadError = new UploadError("The upload did not start.", true);
  for (let index = 1; index <= attempts; index += 1) {
    options.onStatus?.({ attempt: index, attempts, retrying: index > 1 });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 90_000);
    try {
      return await send(controller.signal);
    } catch (reason) {
      lastError = reason instanceof UploadError ? reason
        : controller.signal.aborted ? new UploadError("The upload took too long.", true)
        : new UploadError("The connection was interrupted.", true);
      if (!lastError.retryable || index === attempts) break;
      await sleep((options.retryDelaysMs ?? RETRY_DELAYS_MS)[index - 1] ?? 8000);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError.retryable ? new UploadError(`${lastError.message} The image was not uploaded after ${attempts} tries. Check your connection and try again.`, true, lastError.status) : lastError;
}

async function postJson(url: string, payload: unknown, signal: AbortSignal, fallback: string) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal, cache: "no-store" });
  const body = await readBody(response);
  if (!response.ok) throw failure(response.status, body as { error?: string } | null, fallback);
  return body || {};
}

// Admin: signed once, then sent straight to Cloudinary (retries reuse the signature and public id), then recorded.
async function uploadDirect(file: Blob, fileName: string, options: UploadOptions): Promise<UploadedAsset> {
  const meta = { fileName, mimeType: file.type, sizeBytes: file.size, kind: options.kind };
  const signed = await attempt((signal) => postJson("/api/uploads/presign", meta, signal, "Unable to prepare the upload"), { attempts: options.attempts, retryDelaysMs: options.retryDelaysMs, timeoutMs: 20_000 }) as { uploadUrl?: string; uploadParams?: Record<string, string | number> };
  if (!signed.uploadUrl || !signed.uploadParams) throw new UploadError("Unable to prepare the upload.");
  const stored = await attempt(async (signal) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(signed.uploadParams!)) form.append(key, String(value));
    form.append("file", file, fileName);
    const response = await fetch(signed.uploadUrl!, { method: "POST", body: form, signal });
    const body = await readBody(response) as { public_id?: string; secure_url?: string; version?: number; signature?: string; error?: { message?: string } } | null;
    if (!response.ok || !body?.public_id) {
      // Cloudinary explains refusals (e.g. an unreadable image) in error.message.
      throw RETRYABLE_STATUS(response.status) ? new UploadError("The image service did not respond.", true, response.status) : new UploadError(body?.error?.message ? `The image was refused: ${body.error.message}` : "The image was refused.", false, response.status);
    }
    return body;
  }, options);
  const recorded = await attempt((signal) => postJson("/api/uploads/complete", { ...meta, publicId: stored.public_id, secureUrl: stored.secure_url, version: stored.version, signature: stored.signature }, signal, "Unable to save the uploaded image"), { attempts: options.attempts, retryDelaysMs: options.retryDelaysMs, timeoutMs: 20_000 }) as { asset?: UploadedAsset };
  if (!recorded.asset?.url) throw new UploadError("Unable to save the uploaded image.");
  return recorded.asset;
}

// Customer photos and card pages: through /api/uploads, with one upload id for every retry.
async function uploadThroughServer(file: Blob, fileName: string, options: UploadOptions): Promise<UploadedAsset> {
  const uploadId = newId();
  const result = await attempt(async (signal) => {
    const form = new FormData();
    form.append("file", file, fileName);
    form.append("kind", options.kind);
    form.append("uploadId", uploadId);
    const response = await fetch("/api/uploads", { method: "POST", body: form, signal });
    const body = await readBody(response);
    if (!response.ok) throw failure(response.status, body as { error?: string } | null, "Unable to upload the image");
    return body as { asset?: UploadedAsset };
  }, options);
  if (!result.asset?.url) throw new UploadError("Unable to upload the image.");
  return result.asset;
}

const fileUploads = new WeakMap<Blob, { kind: UploadKind; upload: Promise<UploadedAsset> }>();

// Uploads a file or blob. The same object (e.g. a product image chosen once) is uploaded only once.
export function uploadFile(file: Blob, options: UploadOptions): Promise<UploadedAsset> {
  const cached = fileUploads.get(file);
  if (cached && cached.kind === options.kind) return cached.upload;
  const fileName = options.fileName || (file instanceof File && file.name) || "image.jpg";
  const direct = ADMIN_UPLOAD_KINDS.includes(options.kind);
  const problem = uploadProblem(file, options.kind, direct ? MAX_FILE_BYTES : SERVER_UPLOAD_MAX_BYTES);
  if (problem) return Promise.reject(new UploadError(problem));
  const upload = withSlot(() => (direct ? uploadDirect(file, fileName, options) : uploadThroughServer(file, fileName, options)));
  fileUploads.set(file, { kind: options.kind, upload });
  // Failures are not remembered: choosing Save or Pay again retries straight away.
  upload.catch(() => { if (fileUploads.get(file)?.upload === upload) fileUploads.delete(file); });
  return upload;
}

const dataUrlUploads = new Map<string, Promise<string>>();

// Uploads a photo kept in the browser as a data URL and returns its stored URL. Other values (already a URL)
// are returned as they are. A photo already uploaded in this page (e.g. by a previous checkout attempt or the
// account cart) is reused, so retrying a checkout no longer uploads every photo again.
export function uploadDataUrl(value: string, fileName: string, kind: UploadKind = "CUSTOMER_UPLOAD"): Promise<string> {
  if (!value.startsWith("data:image/")) return Promise.resolve(value);
  const cached = dataUrlUploads.get(value);
  if (cached) return cached;
  const upload = (async () => uploadFile(await (await fetch(value)).blob(), { kind, fileName }).then((asset) => asset.url))();
  dataUrlUploads.set(value, upload);
  upload.catch(() => { if (dataUrlUploads.get(value) === upload) dataUrlUploads.delete(value); });
  return upload;
}

export function uploadErrorMessage(reason: unknown, fallback = "The image could not be uploaded. Try again.") {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}
