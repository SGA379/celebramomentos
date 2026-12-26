"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarPhotoFrame } from "@/components/calendar-photo-frame";
import { Spinner } from "@/components/site";
import { coverZoom, maxZoom, normalizePlacement, placePhoto, startingPlacement, viewZoom, zoomPhoto, type PhotoPlacement } from "@/lib/photo-frame";
import { minimumPhotoSize, photoQuality } from "@/lib/print-quality";
import { uploadErrorMessage, uploadFile } from "@/lib/upload-client";
import { uploadProblem } from "@/lib/upload-rules";

type Size = { width: number; height: number };

// Admin → Print orders: the photo of a phone case placed again (or a corrected photo) before the order is sent. The
// frame and the placement are the ones of the product studio, and the server makes the print file from them at the
// size the print shop needs (lib/pod/fulfillment.ts placePrintPhoto). Nothing is sent here.
export function AdminCasePhoto({ photo: first, placement: saved, frame, saving, onSave, onClose }: { photo: string; placement: Partial<PhotoPlacement> | null; frame: Size; saving: boolean; onSave: (photo: string, placement: PhotoPlacement) => void; onClose: () => void }) {
  const [photo, setPhoto] = useState(first);
  const [placed, setPlaced] = useState<PhotoPlacement | null>(saved ? normalizePlacement(saved) : null);
  const [measured, setMeasured] = useState<{ src: string; size: Size | null } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    const image = new Image();
    image.onload = () => { if (active) setMeasured({ src: photo, size: { width: image.naturalWidth, height: image.naturalHeight } }); };
    image.onerror = () => { if (active) setMeasured({ src: photo, size: null }); };
    image.src = photo;
    return () => { active = false; };
  }, [photo]);
  const known = measured?.src === photo ? measured : null;
  const size = known?.size ?? null;
  const placement = placed ?? (size ? startingPlacement(size, frame) : null);
  const upload = async (file: File) => {
    const refused = uploadProblem(file, "OTHER");
    if (refused) { setProblem(refused); return; }
    setUploading(true);
    setProblem("");
    try { setPhoto((await uploadFile(file, { kind: "OTHER", fileName: file.name })).url); setPlaced(null); }
    catch (reason) { setProblem(uploadErrorMessage(reason)); }
    finally { setUploading(false); }
  };
  const button = "rounded-full border border-[#dfd3cc] bg-white px-3 py-1.5 font-black disabled:opacity-40";
  const chosen = "rounded-full border border-[#182443] bg-[#182443] px-3 py-1.5 font-black text-white";
  const view = size && placement ? placePhoto(size, frame, placement) : null;
  const limit = size ? maxZoom(size, frame) : 1;
  const zoom = size && placement ? viewZoom(size, frame, placement) : 1;
  const quality = view ? photoQuality(view.scale) : "good";
  const sharp = size && view ? minimumPhotoSize({ width: size.width * view.scale, height: size.height * view.scale }) : null;
  return <div className="mt-3 rounded-xl border border-[#e4e7ee] bg-white p-3">
    <div className="flex items-center justify-between gap-2"><p className="font-black">Place the photo on the case</p><button type="button" onClick={onClose} className="font-black text-[#737b90]">Close</button></div>
    <p className="mt-1 text-[#737b90]">Drag the photo, or use the zoom. This is the whole print area ({frame.width} × {frame.height} px): the camera opening is cut out of it. The customer&apos;s order and photo are kept as they are, and nothing is sent.</p>
    <div className="mt-3 grid gap-3 sm:grid-cols-[170px_1fr]">
      <div className={`overflow-hidden rounded-lg border border-[#e4e7ee] ${frame.width > frame.height ? "sm:col-span-2" : ""}`} style={{ aspectRatio: `${frame.width} / ${frame.height}` }}>
        {size && placement ? <CalendarPhotoFrame product="case" src={photo} photo={size} frame={frame} placement={placement} onChange={setPlaced} alt="Print area of the case" help="Drag the photo to place it. Keyboard: arrows to move it, + and − to zoom." />
          : <span className="flex h-full items-center justify-center p-3 text-center font-bold text-[#9297a4]">{known ? "This photo could not be opened" : <Spinner size={18} />}</span>}
      </div>
      <div className="min-w-0 space-y-2.5">
        {size && placement && view && <>
          <label className="block font-black">Zoom · {Math.round(zoom * 100)}%<input type="range" min={0} max={1000} value={limit > 1 ? Math.round((Math.log(zoom) / Math.log(limit)) * 1000) : 0} onChange={(event) => setPlaced(zoomPhoto(size, frame, placement, limit ** (Number(event.target.value) / 1000)))} className="mt-1 w-full accent-[#ee5264]" /></label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => setPlaced({ ...placement, fit: "contain", zoom: 1, x: 0.5, y: 0.5 })}>Whole photo</button>
            <button type="button" className={button} disabled={view.fillsFrame && Math.abs(zoom - coverZoom(size, frame)) < 1e-6} onClick={() => setPlaced({ ...zoomPhoto(size, frame, placement, coverZoom(size, frame)), fit: "cover", zoom: 1 })}>Fill the case</button>
          </div>
          {!view.fillsFrame && <div role="group" aria-label="Background around the photo" className="flex flex-wrap gap-2">{(["blur", "plain"] as const).map((background) => <button key={background} type="button" aria-pressed={placement.background === background} className={placement.background === background ? chosen : button} onClick={() => setPlaced({ ...placement, background })}>{background === "blur" ? "Blurred background" : "White background"}</button>)}</div>}
          <p className={`rounded-lg px-2.5 py-1.5 font-bold ${quality === "good" ? "bg-[#e8f5ed] text-[#24714b]" : quality === "too_small" ? "bg-[#fff0e8] text-[#c94758]" : "bg-[#fff6e0] text-[#8a5a00]"}`}>{size.width} × {size.height} px, enlarged {view.scale.toFixed(1)}×{quality === "good" ? ": prints sharp" : `: prints ${quality === "too_small" ? "pixelated" : "less sharp"}. This way it needs at least ${sharp!.width} × ${sharp!.height} px`}</p>
        </>}
        <button type="button" className={button} disabled={uploading || saving} onClick={() => input.current?.click()}>{uploading ? "Uploading…" : "Use another photo"}</button>
        <input ref={input} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
        {problem && <p role="alert" className="font-bold text-[#c94758]">{problem}</p>}
        <div><button type="button" disabled={!size || !placement || uploading || saving} onClick={() => { if (placement) onSave(photo, placement); }} className="rounded-full bg-[#ee5264] px-4 py-2 font-black text-white disabled:opacity-50">{saving ? "Making the print file…" : "Save print file"}</button></div>
      </div>
    </div>
  </div>;
}
