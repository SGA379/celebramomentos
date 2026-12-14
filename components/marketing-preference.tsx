"use client";

import { useEffect, useState } from "react";
import { MARKETING_STATEMENT } from "@/lib/marketing-text";

// A signed-in customer's own choice about promotional emails (account page). Off unless they turn it on;
// the choice is saved straight away and recorded with its date (app/api/auth/marketing).
export function MarketingPreference() {
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/marketing", { cache: "no-store" })
      .then(async (response) => { if (active && response.ok) setSubscribed(Boolean((await response.json()).subscribed)); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const change = async (next: boolean) => {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/auth/marketing", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscribed: next }) });
      if (!response.ok) throw new Error();
      setSubscribed(next);
    } catch {
      setError("No se pudo guardar tu preferencia. Inténtalo de nuevo.");
    } finally {
      setSaving(false);
    }
  };

  // Not shown until the saved choice is known, so the box never flashes the wrong state.
  if (subscribed === null) return null;
  return <section className="rounded-[24px] border border-[#eadbd3] bg-white p-6 sm:p-7">
    <p className="text-[10px] font-black uppercase tracking-[.16em] text-[#ee5264]">Comunicaciones</p>
    <h2 className="serif mt-2 text-2xl font-bold">Ofertas por email</h2>
    <label className="mt-4 flex cursor-pointer items-start gap-3 text-xs leading-5 text-[#59627b]">
      <input type="checkbox" checked={subscribed} disabled={saving} onChange={(event) => void change(event.target.checked)} data-testid="account-marketing" className="mt-0.5 h-4 w-4 shrink-0 accent-[#ee5264]" />
      <span>{MARKETING_STATEMENT}</span>
    </label>
    {error && <p role="alert" className="mt-3 text-xs font-bold text-[#c94758]">{error}</p>}
  </section>;
}
