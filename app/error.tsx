"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

// A page that fails while it is drawn shows this instead of a blank screen. The cart is not touched. It uses
// nothing from the rest of the site (no header, no store), so whatever failed cannot make this fail as well.
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const admin = usePathname()?.startsWith("/admin");
  useEffect(() => { console.error("Page error", error.digest ?? "", error); }, [error]);
  const text = admin
    ? { title: "This page could not be shown", body: "Nothing was changed. Try again; if it keeps happening, reload the page.", retry: "Try again", home: "Dashboard", href: "/admin" }
    : { title: "Algo no ha ido bien", body: "No hemos podido mostrar esta página. Tu cesta sigue guardada. Vuelve a intentarlo o ve al inicio.", retry: "Reintentar", home: "Ir al inicio", href: "/" };
  return (
    <main role="alert" className="flex min-h-[70vh] flex-col items-center justify-center bg-[#fffaf5] px-5 py-20 text-center text-[#182443]">
      <h1 className="serif text-4xl font-bold tracking-[-.04em] sm:text-5xl">{text.title}</h1>
      <p className="mt-5 max-w-[480px] text-sm leading-7 text-[#68718a]">{text.body}</p>
      <div className="mt-9 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={reset} className="focus-ring rounded-full bg-[#182443] px-7 py-4 text-sm font-black text-white">{text.retry}</button>
        {/* A full page load, so the error is left behind with the page that caused it. */}
        <a href={text.href} className="focus-ring rounded-full border border-[#dfd3cc] bg-white px-7 py-4 text-sm font-black text-[#182443]">{text.home}</a>
      </div>
    </main>
  );
}
