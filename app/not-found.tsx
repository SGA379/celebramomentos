import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site";

export const metadata: Metadata = { title: "Página no encontrada | Celebra Momentos" };

// Shown (with status 404) for any address that does not exist.
export default function NotFound() {
  return <>
    <SiteHeader />
    <main className="bg-[#fffaf5] px-5 py-20 text-center md:py-28">
      <p className="text-[10px] font-black tracking-[.2em] text-[#c93a50]">ERROR 404</p>
      <h1 className="serif mt-3 text-4xl font-bold tracking-[-.04em] sm:text-6xl">No encontramos esta página</h1>
      <p className="mx-auto mt-5 max-w-[520px] text-sm leading-7 text-[#68718a]">Puede que el enlace sea antiguo o que la dirección tenga un error. Tu cesta sigue guardada.</p>
      <div className="mt-9 flex flex-wrap justify-center gap-3">
        <Link href="/" className="focus-ring rounded-full bg-[#182443] px-7 py-4 text-sm font-black text-white">Ir al inicio</Link>
        <Link href="/templates" className="focus-ring rounded-full border border-[#dfd3cc] bg-white px-7 py-4 text-sm font-black text-[#182443]">Ver tarjetas</Link>
        <Link href="/contact" className="focus-ring rounded-full border border-[#dfd3cc] bg-white px-7 py-4 text-sm font-black text-[#182443]">Pedir ayuda</Link>
      </div>
    </main>
    <SiteFooter />
  </>;
}
