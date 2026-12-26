"use client";

import { HOMEPAGE_IMAGE_DEFAULTS } from "@/lib/homepage-images";
import { webImage } from "@/lib/web-image";

// The three example cards of the home page section "Hecho por vosotros" / "Feito por vocês" (Customer creations).
// Each card is only a picture, with no card frame, title or stickers: the image uploaded in admin → Homepage,
// shown complete and as uploaded, or, until there is one (and again once it is removed), a built-in photo.
export type CreationCardId = "made.graduation" | "made.romantic" | "made.magazine";

type ShowcaseCardProps = {
  variant: "graduation" | "birthday";
  language: "es" | "pt";
};

const photoAlt = {
  graduation: { es: "Persona celebrando con flores", pt: "Finalista a celebrar com flores" },
  birthday: { es: "Niña soplando las velas de su tarta", pt: "Menina a soprar as velas do bolo" },
} as const;

// Describes the custom image (it is the whole card).
const creationAlt: Record<CreationCardId, { es: string; pt: string }> = {
  "made.graduation": { es: "Tarjeta de cumpleaños floral creada por un cliente", pt: "Cartão de aniversário floral criado por um cliente" },
  "made.romantic": { es: "Tarjeta de cumpleaños con marco creada por un cliente", pt: "Cartão de aniversário com moldura criado por um cliente" },
  "made.magazine": { es: "Tarjeta estilo revista creada por un cliente", pt: "Cartão estilo revista criado por um cliente" },
};

// Describes the built-in photos.
const defaultAlt: Record<CreationCardId, { es: string; pt: string }> = {
  "made.graduation": { es: "Graduada con un ramo de flores", pt: "Finalista com um ramo de flores" },
  "made.romantic": { es: "Pareja abrazada al atardecer", pt: "Casal abraçado ao pôr do sol" },
  "made.magazine": { es: "Joven futbolista celebrando un gol", pt: "Jovem futebolista a celebrar um golo" },
};

// Every card takes the same space as before (the card shape, .78:1), so the row keeps its layout.
const tile = "relative aspect-[.78/1] transition duration-300 hover:-translate-y-1";

// One example card: the admin's image when there is one, otherwise the built-in photo. Never a frame.
export function CustomerCreationCard({ id, language, image }: { id: CreationCardId; language: "es" | "pt"; image?: string }) {
  if (image) {
    // The uploaded image, scaled to fit without cropping or stretching. No background, border, shadow or overlay.
    return <article className={tile}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image} alt={creationAlt[id][language]} loading="lazy" decoding="async" className="h-full w-full object-contain" />
    </article>;
  }
  const alt = defaultAlt[id][language];
  // The built-in magazine photo is the top left quarter of a contact sheet (as the admin preview crops it).
  if (id === "made.magazine") return <article className={`${tile} overflow-hidden rounded-[24px]`}>
    <div role="img" aria-label={alt} className="h-full w-full bg-no-repeat" style={{ backgroundImage: `url(${HOMEPAGE_IMAGE_DEFAULTS[id]})`, backgroundSize: "auto 200%", backgroundPosition: "9% 0%" }} />
  </article>;
  return <article className={`${tile} overflow-hidden rounded-[24px]`}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={HOMEPAGE_IMAGE_DEFAULTS[id]} alt={alt} loading="lazy" decoding="async" className="h-full w-full object-cover" />
  </article>;
}

// The framed birthday card design, used by the template cards (components/template-card.tsx).
export function ShowcaseCard({ variant, language }: ShowcaseCardProps) {
  const graduation = variant === "graduation";
  const title = language === "pt" ? "Feliz aniversário" : "Feliz cumpleaños";

  return <article className="group relative overflow-hidden rounded-[24px] border border-[#d9cbc4] bg-[#fffdf8] shadow-[0_22px_50px_rgba(80,48,38,.2)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_28px_60px_rgba(80,48,38,.25)]">
    <div className="relative aspect-[.78/1] overflow-hidden bg-[#fffdf8] px-[7%] py-[7%]">
      <div className="absolute inset-[7%] rounded-[12px] bg-[#f8f0e8] shadow-inner" />
      <img src={graduation ? "/images/floral-clean.png" : "/images/birthday-lights-frame.png"} alt="" aria-hidden="true" className={`absolute inset-0 ${graduation ? "z-0" : "z-20"} h-full w-full object-fill`} />
      <div className={`absolute z-10 overflow-hidden rounded-[10px] bg-[#eadfd7] shadow-[0_8px_18px_rgba(74,43,35,.16)] ${graduation ? "inset-x-[16%] top-[13%] h-[53%]" : "left-[23%] right-[23%] top-[15%] h-[45%]"}`}>
        <img src={webImage(graduation ? "/images/graduation-celebration.png" : "/images/birthday-celebration.png")} alt={photoAlt[variant][language]} className="h-full w-full object-cover" style={{ objectPosition: graduation ? "center 35%" : "center 30%" }} />
      </div>
      <div className={`absolute z-30 text-center ${graduation ? "inset-x-[18%] bottom-[13%]" : "left-[21%] right-[21%] bottom-[25%]"}`}>
        <div className="mx-auto inline-block max-w-full px-[5%] py-[2.5%]">
          <p style={{ textShadow: "0 0 .05em #fff, 0 0 .1em #fff, 0 0 .2em #fff, 0 0 .38em rgba(255,255,255,.95)" }} className={`break-words font-serif font-bold leading-tight text-[#182443] ${graduation ? "text-[clamp(11px,2vw,19px)]" : "text-[clamp(9px,1.7vw,17px)]"}`}>{title}</p>
        </div>
      </div>
      <span className={`absolute z-30 text-[clamp(20px,5vw,42px)] drop-shadow-sm ${graduation ? "right-[13%] top-[10%]" : "right-[24%] top-[11%]"}`}>{graduation ? "🎓" : "🎂"}</span>
      <span className={`absolute z-30 text-[clamp(16px,3.5vw,30px)] drop-shadow-sm ${graduation ? "bottom-[10%] left-[12%]" : "bottom-[19%] left-[22%]"}`}>{graduation ? "⭐" : "🎈"}</span>
    </div>
  </article>;
}
