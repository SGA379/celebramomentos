"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LoadingButton } from "@/components/loading-button";
import { PageIntro, SiteFooter, SiteHeader } from "@/components/site";
import { getSessionUser, notifySessionChanged } from "@/lib/client-session";

// Forgotten password: asks for the email and, when opened from the link in it (#token=…), for the new password.
export default function PasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (!value) return;
    setToken(value);
    // The token must not stay in the address bar, the history or a copied link.
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/password", { method: token ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(token ? { token, password } : { email }) }).catch(() => null);
      const body = response ? await response.json().catch(() => ({})) as { error?: string; details?: unknown } : {};
      if (!response?.ok) { setError(body.error && !body.details ? body.error : "No se pudo completar la operación. Inténtalo de nuevo."); return; }
      if (!token) { setSent(true); return; }
      await getSessionUser({ refresh: true });
      notifySessionChanged();
      router.replace("/account");
    } finally { lock.current = false; setBusy(false); }
  };

  return <><SiteHeader active="Mi cuenta" /><main className="bg-[#fffaf5] px-5 py-16 md:py-24">
    <PageIntro eyebrow="TU ESPACIO PERSONAL" title={token ? "Elige tu nueva contraseña" : "¿Has olvidado tu contraseña?"} body={token || sent ? undefined : "Escribe el email de tu cuenta y te enviaremos un enlace para elegir una nueva."} />
    <div className="mx-auto mt-10 max-w-[470px] rounded-[28px] border border-[#eadbd3] bg-white p-6 shadow-[0_20px_60px_rgba(24,36,67,.08)] sm:p-8">
      {sent ? <p role="status" className="text-sm leading-7 text-[#59627b]">Si hay una cuenta con ese email, recibirás un enlace en unos minutos. Funciona durante una hora. Revisa también la carpeta de correo no deseado.</p> : <form onSubmit={submit} className="space-y-4">
        {token
          ? <label className="block text-xs font-black text-[#182443]">Nueva contraseña<input key="password" required minLength={6} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="field" placeholder="Mínimo 6 caracteres" /></label>
          : <label className="block text-xs font-black text-[#182443]">Email<input key="email" required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="field" placeholder="hola@ejemplo.com" /></label>}
        {error && <p role="alert" className="rounded-xl bg-[#fff0e8] px-3 py-2.5 text-xs font-bold text-[#c94758]">{error}</p>}
        <LoadingButton type="submit" loading={busy} loadingLabel="Procesando…" className="focus-ring flex w-full items-center justify-center gap-2 rounded-full bg-[#ee5264] px-5 py-3.5 text-sm font-black text-white disabled:opacity-60">{token ? "Guardar contraseña" : "Enviar enlace"}</LoadingButton>
      </form>}
      <p className="mt-6 text-center text-xs font-bold"><Link href="/account" className="focus-ring rounded text-[#59627b] underline underline-offset-4">Volver a iniciar sesión</Link></p>
    </div>
  </main><SiteFooter /></>;
}
