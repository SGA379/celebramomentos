"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { LoadingButton } from "@/components/loading-button";
import { SiteFooter, SiteHeader } from "@/components/site";

type View = "loading" | "ready" | "done" | "already" | "invalid" | "error";

export function UnsubscribeForm() {
  const token = useSearchParams().get("token") || "";
  const [view, setView] = useState<View>("loading");

  useEffect(() => {
    let active = true;
    if (!token) { setView("invalid"); return; }
    fetch(`/api/marketing/unsubscribe?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        if (!active) return;
        if (!response.ok) return setView("invalid");
        setView((await response.json()).subscribed ? "ready" : "already");
      })
      .catch(() => { if (active) setView("error"); });
    return () => { active = false; };
  }, [token]);

  const unsubscribe = async () => {
    const response = await fetch("/api/marketing/unsubscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
    setView(response.ok ? "done" : response.status === 404 ? "invalid" : "error");
  };

  const message: Record<View, { title: string; body: string }> = {
    loading: { title: "Un momento…", body: "" },
    ready: { title: "¿Quieres darte de baja?", body: "Dejarás de recibir nuestras ofertas y novedades por email. Los emails de tus pedidos seguirán llegando." },
    done: { title: "Te has dado de baja", body: "No volverás a recibir ofertas ni novedades. Los emails de tus pedidos seguirán llegando." },
    already: { title: "Ya estás dado de baja", body: "No recibes ofertas ni novedades por email." },
    invalid: { title: "Enlace no válido", body: "Este enlace de baja no es válido o ha caducado. Escríbenos desde la página de contacto y lo resolvemos." },
    error: { title: "No hemos podido comprobarlo", body: "Inténtalo de nuevo en unos minutos." },
  };
  const { title, body } = message[view];

  return <><SiteHeader /><main className="bg-[#fffaf5] py-16 md:py-24"><div className="container"><div className="mx-auto max-w-[520px] rounded-[24px] border border-[#eadfd8] bg-white p-7 text-center sm:p-10">
    <h1 className="serif text-3xl font-bold tracking-[-.03em] text-[#182443]">{title}</h1>
    {body && <p className="mt-4 text-sm leading-6 text-[#737b90]">{body}</p>}
    {view === "ready" && <LoadingButton onClick={unsubscribe} loadingLabel="Procesando…" className="focus-ring mt-7 inline-flex items-center justify-center rounded-full bg-[#ee5264] px-6 py-3.5 text-sm font-black text-white hover:bg-[#d83d54] disabled:opacity-60">Darme de baja</LoadingButton>}
    {view === "error" && <button type="button" onClick={() => window.location.reload()} className="focus-ring mt-7 rounded-full border border-[#dfd3cc] px-6 py-3 text-sm font-black text-[#182443]">Reintentar</button>}
    {(view === "done" || view === "already" || view === "invalid") && <Link href="/" className="mt-7 inline-block text-xs font-black text-[#ee5264] underline underline-offset-4">Volver a la tienda</Link>}
  </div></div></main><SiteFooter /></>;
}
