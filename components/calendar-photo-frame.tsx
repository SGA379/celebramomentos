"use client";

import { useRef } from "react";
import { DEFAULT_PLACEMENT, blurredBackgroundUrl, coverZoom, maxZoom, movePhoto, placePhoto, viewZoom, zoomPhoto, type PhotoPlacement } from "@/lib/photo-frame";

type Size = { width: number; height: number };

const percent = (value: number, total: number) => `${(value / total) * 100}%`;
// One press of an arrow key moves the photo by this part of the frame; one press of + or − zooms by this much.
const KEY_STEP = 0.02;
const ZOOM_STEP = 1.1;

// A photo in its frame, placed by lib/photo-frame.ts exactly as the print file places it. The frame has the shape
// of the printed one. Where the photo does not reach, it shows the blurred background the print file embeds (the
// same Cloudinary image, lib/photo-frame.ts blurredBackgroundUrl) or, with background "plain", the colour printed
// there: the calendar's panel colour (lib/pod/calendar-pdf.ts PANEL), white on a phone case. With onChange the photo
// can be dragged, pinched, or moved with the keyboard.
// product "case": the print area of a phone case; it fills its parent, which has the shape of the print area.
export type FramedProduct = "calendar" | "case";
export function CalendarPhotoFrame({ src, photo, frame, placement, onChange, alt, help, product = "calendar" }: { src: string; photo: Size | null; frame: Size; placement: PhotoPlacement; onChange?: (placement: PhotoPlacement) => void; alt: string; help?: string; product?: FramedProduct }) {
  const onCase = product === "case";
  const box = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // Where the gesture began. It starts again whenever a finger is added or lifted.
  const start = useRef<{ placement: PhotoPlacement; zoom: number; x: number; y: number; distance: number } | null>(null);
  const editable = Boolean(onChange && photo);
  const placed = photo ? placePhoto(photo, frame, placement) : null;
  const drawn = placed?.drawn ?? null;
  // Only once the photo's size is known (until then it is shown whole on the panel colour).
  const blurred = placed && !placed.fillsFrame && placement.background !== "plain";
  const backgroundUrl = blurred ? blurredBackgroundUrl(src, frame) : null;

  const gesture = () => {
    const points = Array.from(pointers.current.values());
    const [a, b = a] = points;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  const begin = () => { start.current = photo && pointers.current.size ? { placement, zoom: viewZoom(photo, frame, placement), ...gesture() } : null; };
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const from = start.current;
    const width = box.current?.getBoundingClientRect().width;
    if (!onChange || !photo || !from || !width || !pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const now = gesture();
    const zoomed = from.distance > 0 && now.distance > 0 ? zoomPhoto(photo, frame, from.placement, from.zoom * (now.distance / from.distance)) : from.placement;
    const unitsPerPixel = frame.width / width;
    onChange(movePhoto(photo, frame, zoomed, (now.x - from.x) * unitsPerPixel, (now.y - from.y) * unitsPerPixel));
  };
  const end = (event: React.PointerEvent<HTMLDivElement>) => { if (pointers.current.delete(event.pointerId)) begin(); };
  const press = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onChange || !photo) return;
    const step: Record<string, [number, number]> = { ArrowLeft: [-KEY_STEP, 0], ArrowRight: [KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP] };
    const zoom = event.key === "+" || event.key === "=" ? ZOOM_STEP : event.key === "-" ? 1 / ZOOM_STEP : null;
    if (!step[event.key] && !zoom) return;
    event.preventDefault();
    onChange(zoom ? zoomPhoto(photo, frame, placement, viewZoom(photo, frame, placement) * zoom) : movePhoto(photo, frame, placement, step[event.key][0] * frame.width, step[event.key][1] * frame.height));
  };

  return <div
    ref={box}
    data-testid={`${product}-photo-frame`}
    style={onCase ? undefined : { aspectRatio: `${frame.width} / ${frame.height}` }}
    className={`relative w-full overflow-hidden ${onCase ? "h-full bg-white" : "bg-[#f6efe9]"} ${editable ? "focus-ring cursor-grab touch-none active:cursor-grabbing" : ""}`}
    {...(editable ? { tabIndex: 0, role: "group", "aria-label": help } : {})}
    onPointerDown={(event) => { if (!editable) return; event.currentTarget.setPointerCapture(event.pointerId); pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY }); begin(); }}
    onPointerMove={move}
    onPointerUp={end}
    onPointerCancel={end}
    onKeyDown={press}
  >
    {/* The blurred background (decorative). A photo that is not on Cloudinary yet is blurred by the browser instead. */}
    {blurred && (backgroundUrl
      // eslint-disable-next-line @next/next/no-img-element
      ? <img data-testid={`${product}-photo-background`} src={backgroundUrl} alt="" aria-hidden draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover" />
      // eslint-disable-next-line @next/next/no-img-element
      : <img data-testid={`${product}-photo-background`} src={src} alt="" aria-hidden draggable={false} className="pointer-events-none absolute inset-0 h-full w-full scale-110 select-none object-cover" style={{ filter: "blur(18px) brightness(0.92)" }} />)}
    {/* White behind the photo: a transparent PNG is printed on white. Until its size is known it is shown whole. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img
      src={src}
      alt={alt}
      draggable={false}
      className={`select-none ${drawn ? "bg-white" : ""}`}
      style={drawn ? { position: "absolute", maxWidth: "none", width: percent(drawn.width, frame.width), height: percent(drawn.height, frame.height), left: percent(drawn.x, frame.width), top: percent(drawn.y, frame.height) } : { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }}
    />
  </div>;
}

// Zoom, "fill the frame" and "whole photo" for the photo being placed. Left out of the captured preview
// (lib/capture-preview.ts).
export function CalendarPhotoControls({ photo, frame, placement, onChange, es, product = "calendar" }: { photo: Size; frame: Size; placement: PhotoPlacement; onChange: (placement: PhotoPlacement) => void; es: boolean; product?: FramedProduct }) {
  const onCase = product === "case";
  const zoom = viewZoom(photo, frame, placement);
  const limit = maxZoom(photo, frame);
  const fill = coverZoom(photo, frame);
  const placed = placePhoto(photo, frame, placement);
  const to = (value: number) => onChange(zoomPhoto(photo, frame, placement, value));
  const round = "focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#dfd3cc] bg-white text-lg font-black text-[#182443] transition hover:border-[#ee5264] disabled:opacity-40";
  // The colours are chosen apart: two background classes on one button do not override each other by order.
  const pillShape = "focus-ring rounded-full border px-3.5 py-2 text-[11px] font-black transition disabled:opacity-40";
  const pill = `${pillShape} border-[#dfd3cc] bg-white text-[#182443] hover:border-[#ee5264]`;
  const chosen = `${pillShape} border-[#182443] bg-[#182443] text-white`;
  const untouched = placement.fit === "contain" && placement.zoom === 1 && placement.x === 0.5 && placement.y === 0.5;
  const blur = placement.background !== "plain";
  // A photo shown whole that covers little of a phone case (landscape on an upright case, or the other way round):
  // say why, and what to do for a bigger one.
  const small = onCase && placed.wholePhoto && placed.visible.width * placed.visible.height < 0.62 * frame.width * frame.height;
  const smallHint = !small ? "" : es
    ? `Tu foto ${photo.height / photo.width > frame.height / frame.width ? "es más alta que la funda" : photo.width > photo.height ? "es horizontal" : photo.width === photo.height ? "es cuadrada" : "es más ancha que la funda"}: se imprime completa, con ${blur ? "un fondo difuminado de la misma foto" : "un fondo blanco"} alrededor. Para verla más grande, usa el zoom o «Rellenar la funda» y arrástrala.`
    : `A tua foto ${photo.height / photo.width > frame.height / frame.width ? "é mais alta do que a capa" : photo.width > photo.height ? "é horizontal" : photo.width === photo.height ? "é quadrada" : "é mais larga do que a capa"}: é impressa completa, com ${blur ? "um fundo desfocado da mesma foto" : "um fundo branco"} à volta. Para a veres maior, usa o zoom ou «Preencher a capa» e arrasta-a.`;
  return <div data-preview-exclude className="mb-4 rounded-2xl bg-white/80 p-3.5">
    <div className="flex items-center gap-3">
      <button type="button" className={round} onClick={() => to(zoom / ZOOM_STEP)} disabled={zoom <= 1} aria-label={es ? "Alejar" : "Diminuir zoom"}>−</button>
      {/* Logarithmic, so each part of the slider enlarges the photo by the same proportion. */}
      <input type="range" min={0} max={1000} step={1} value={limit > 1 ? Math.round((Math.log(zoom) / Math.log(limit)) * 1000) : 0} onChange={(event) => to(limit ** (Number(event.target.value) / 1000))} aria-label={es ? "Zoom de la foto" : "Zoom da foto"} aria-valuetext={`${Math.round(zoom * 100)} %`} className="w-full accent-[#ee5264]" />
      <button type="button" className={round} onClick={() => to(zoom * ZOOM_STEP)} disabled={zoom >= limit} aria-label={es ? "Acercar" : "Aumentar zoom"}>+</button>
    </div>
    <div className="mt-3 flex flex-wrap justify-center gap-2">
      {/* Resets the position and zoom; the chosen background stays. */}
      <button type="button" className={pill} onClick={() => onChange({ ...DEFAULT_PLACEMENT, background: placement.background })} disabled={untouched}>{onCase ? (es ? "Ver la foto completa" : "Ver a foto completa") : es ? "Restablecer (foto completa)" : "Repor (foto completa)"}</button>
      <button type="button" className={pill} onClick={() => onChange({ ...zoomPhoto(photo, frame, placement, fill), fit: "cover", zoom: 1 })} disabled={placed.fillsFrame && Math.abs(zoom - fill) < 1e-6}>{onCase ? (es ? "Rellenar la funda" : "Preencher a capa") : es ? "Rellenar el marco" : "Preencher a moldura"}</button>
    </div>
    {/* What fills the frame around the photo: only shown while the photo leaves part of the frame free. */}
    {!placed.fillsFrame && <div role="group" aria-label={es ? "Fondo alrededor de la foto" : "Fundo à volta da foto"} className="mt-2.5 flex justify-center gap-1.5">
      <button type="button" aria-pressed={blur} className={blur ? chosen : pill} onClick={() => onChange({ ...placement, background: "blur" })}>{es ? "Fondo difuminado" : "Fundo desfocado"}</button>
      <button type="button" aria-pressed={!blur} className={blur ? pill : chosen} onClick={() => onChange({ ...placement, background: "plain" })}>{onCase ? (es ? "Fondo blanco" : "Fundo branco") : es ? "Fondo liso" : "Fundo liso"}</button>
    </div>}
    <p className="mt-2.5 text-center text-[11px] leading-5 text-[#737b90]">{smallHint || (placed.wholePhoto ? (es ? `Tu foto se imprime completa${placed.fillsFrame ? "" : blur ? ", con un fondo difuminado de la misma foto alrededor" : onCase ? ", con un fondo blanco alrededor" : ", con un fondo liso alrededor"}. Arrástrala o usa el zoom para colocarla a tu gusto.` : `A tua foto é impressa completa${placed.fillsFrame ? "" : blur ? ", com um fundo desfocado da mesma foto à volta" : onCase ? ", com um fundo branco à volta" : ", com um fundo liso à volta"}. Arrasta-a ou usa o zoom para a colocares ao teu gosto.`) : onCase ? (es ? "Lo que queda fuera de la funda no se imprime. Arrastra la foto para elegir qué se ve." : "O que fica fora da capa não é impresso. Arrasta a foto para escolheres o que se vê.") : (es ? "Lo que queda fuera del marco no se imprime. Arrastra la foto para elegir qué se ve." : "O que fica fora da moldura não é impresso. Arrasta a foto para escolheres o que se vê."))}</p>
  </div>;
}
