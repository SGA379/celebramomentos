"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { Icon } from "@/components/icons";
import { PageIntro, Price, SiteFooter, SiteHeader } from "@/components/site";
import { localizeBundle } from "@/lib/bundle-translations";
import type { BundleView } from "@/lib/server/bundles";
import type { LanguageState, RootState } from "@/lib/store"; 

// Promotional packs on the storefront: the list, a pack's page where each product is customised, and the
// home page section. The saving shown here comes from the server (lib/server/bundles.ts); at checkout the
// server prices the cart again, so these figures never decide what is charged.

type Language = LanguageState["language"];
// The language given by the page, or else the one selected on the site.
const useEs = (language?: Language) => {
  const selected = useSelector((state: RootState) => state.language.language);
  return (language ?? selected) === "es";
};
const INSTANCE = /^[A-Za-z0-9_-]{6,40}$/;
const newInstance = () => `pack-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const cover = (bundle: BundleView) => bundle.imageUrl || bundle.items.find((item) => item.image)?.image || null;
const contents = (bundle: BundleView) => bundle.items.map((item) => `${item.quantity} × ${item.name}`).join(" · ");

export function BundleCard({ bundle: stored, language }: { bundle: BundleView; language?: Language }) {
  const es = useEs(language);
  const bundle = localizeBundle(stored, es);
  const image = cover(bundle);
  return <Link href={`/bundles/${bundle.slug}`} className="group flex h-full flex-col overflow-hidden rounded-[24px] border border-[#eadbd3] bg-white shadow-[0_18px_44px_rgba(80,48,38,.1)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_24px_54px_rgba(80,48,38,.18)]">
    <div className="relative aspect-[4/3] overflow-hidden bg-[#f4eee9]">
      {image
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={image} alt={bundle.name} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
        : <div className="flex h-full items-center justify-center text-[#ee5264]"><Icon name="bag" size={44} /></div>}
      {bundle.savingsCents > 0 && <span className="absolute left-4 top-4 rounded-full bg-[#ee5264] px-3 py-1.5 text-xs font-black text-white shadow-md">{es ? "Ahorras" : "Poupas"} {bundle.savingsPercent}%</span>}
    </div>
    <div className="flex flex-1 flex-col p-5 sm:p-6">
      <h3 className="serif text-2xl font-bold tracking-[-.02em] text-[#182443]">{bundle.name}</h3>
      {bundle.description && <p className="mt-2 line-clamp-2 text-sm leading-6 text-[#737b90]">{bundle.description}</p>}
      <p className="mt-3 text-xs font-bold leading-5 text-[#59627b]">{contents(bundle)}</p>
      <div className="mt-auto flex items-end justify-between gap-3 pt-5">
        <div>
          {bundle.savingsCents > 0 && <p className="text-xs text-[#9297a4] line-through"><Price value={bundle.regularCents / 100} /></p>}
          <p className="text-2xl font-black text-[#182443]"><Price value={bundle.priceCents / 100} /></p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ee5264] px-4 py-2.5 text-xs font-black text-white transition group-hover:bg-[#d83d54]">{es ? "Ver pack" : "Ver pack"} <Icon name="arrow" size={14} /></span>
      </div>
    </div>
  </Link>;
}

// "OFERTAS" on the home page, right under the shop's product categories: only drawn when a pack is on sale.
export function BundlesSection({ bundles, language }: { bundles: BundleView[]; language?: Language }) {
  const es = useEs(language);
  if (!bundles.length) return null;
  return <section id="bundles" className="scroll-mt-28 bg-[#fffaf5] py-16 md:py-24"><div className="container">
    <div className="mx-auto max-w-[880px] text-center">
      <p className="text-[10px] font-black uppercase tracking-[.2em] text-[#ee5264]">OFERTAS</p>
      <h2 className="serif mt-3 text-3xl font-bold tracking-[-.03em] text-[#182443] sm:text-4xl">{es ? "Combina y ahorra" : "Combina e poupa"}</h2>
      <p className="mx-auto mt-4 max-w-[580px] text-sm leading-6 text-[#737b90]">{es ? "Varios productos personalizados juntos, a un precio especial." : "Vários produtos personalizados juntos, a um preço especial."}</p>
    </div>
    <div className="mx-auto mt-10 grid max-w-[1180px] gap-6 sm:grid-cols-2 lg:grid-cols-3">{bundles.slice(0, 3).map((bundle) => <BundleCard key={bundle.id} bundle={bundle} language={language} />)}</div>
    {bundles.length > 3 && <p className="mt-8 text-center"><Link href="/bundles" className="text-sm font-black text-[#ee5264] underline underline-offset-4">{es ? "Ver todos los packs" : "Ver todos os packs"}</Link></p>}
  </div></section>;
}

export function BundlesList({ bundles }: { bundles: BundleView[] }) {
  const es = useEs();
  return <><SiteHeader /><main className="bg-[#fffaf5] py-12 md:py-20"><div className="container">
    <PageIntro eyebrow={es ? "OFERTAS EN PACK" : "OFERTAS EM PACK"} title={es ? "Packs de regalo personalizados" : "Packs de oferta personalizados"} body={es ? "Combina varios productos personalizados y consigue un precio especial." : "Combina vários produtos personalizados e consegue um preço especial."} />
    {bundles.length === 0
      ? <p className="mt-12 text-center text-sm font-bold text-[#737b90]">{es ? "Ahora mismo no hay packs disponibles. Vuelve pronto." : "Neste momento não há packs disponíveis. Volta em breve."}</p>
      : <div className="mx-auto mt-12 grid max-w-[1180px] gap-6 sm:grid-cols-2 lg:grid-cols-3">{bundles.map((bundle) => <BundleCard key={bundle.id} bundle={bundle} />)}</div>}
  </div></main><SiteFooter /></>;
}

// A pack's page: what it includes, the price and the saving, and one "customise" step per product. The products
// are added to the cart one by one (each in its own studio, with the size the pack fixes); the saving is given
// in the cart once they are all there.
export function BundleBuilder({ bundle: stored }: { bundle: BundleView }) {
  const es = useEs();
  const bundle = useMemo(() => localizeBundle(stored, es), [stored, es]);
  const items = useSelector((state: RootState) => state.cart.items);
  const [instance, setInstance] = useState<string | null>(null);

  // The copy of the pack being put together is kept in the address, so a refresh or coming back from a studio
  // finds the same one.
  useEffect(() => {
    const current = new URLSearchParams(window.location.search).get("instance");
    if (current && INSTANCE.test(current)) { setInstance(current); return; }
    const fresh = newInstance();
    setInstance(fresh);
    window.history.replaceState(null, "", `${window.location.pathname}?instance=${fresh}`);
  }, []);

  const added = useMemo(() => new Map(items.filter((item) => item.bundle?.id === bundle.id && item.bundle.instance === instance).map((item) => [item.bundle!.itemId, item])), [items, bundle.id, instance]);
  const done = bundle.items.filter((item) => added.has(item.id)).length;
  const complete = done === bundle.items.length;
  const image = cover(bundle);

  const studioHref = (item: BundleView["items"][number], editId?: string) => {
    const params = new URLSearchParams({ product: item.productId });
    if (item.variantId) params.set("variant", item.variantId);
    if (item.template) params.set("template", item.template);
    params.set("bundle", bundle.id);
    params.set("component", item.id);
    params.set("instance", instance || "");
    if (editId) params.set("edit", editId);
    return `${item.path}?${params}`;
  };
  const another = () => {
    const fresh = newInstance();
    setInstance(fresh);
    window.history.replaceState(null, "", `${window.location.pathname}?instance=${fresh}`);
  };

  return <><SiteHeader /><main className="bg-[#fffaf5] py-12 md:py-20"><div className="container">
    <Link href="/bundles" className="text-xs font-black text-[#737b90] underline underline-offset-4 hover:text-[#ee5264]">← {es ? "Todos los packs" : "Todos os packs"}</Link>
    <div className="mt-6 grid gap-8 lg:grid-cols-[.9fr_1.1fr] lg:items-start">
      <div className="overflow-hidden rounded-[26px] border border-[#eadbd3] bg-white shadow-[0_18px_44px_rgba(80,48,38,.1)]">
        <div className="relative aspect-[4/3] bg-[#f4eee9]">
          {image
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={image} alt={bundle.name} className="h-full w-full object-cover" />
            : <div className="flex h-full items-center justify-center text-[#ee5264]"><Icon name="bag" size={56} /></div>}
          {bundle.savingsCents > 0 && <span className="absolute left-4 top-4 rounded-full bg-[#ee5264] px-3.5 py-1.5 text-xs font-black text-white shadow-md">{es ? "Ahorras" : "Poupas"} {bundle.savingsPercent}%</span>}
        </div>
        <div className="p-6 sm:p-8">
          <p className="text-[10px] font-black uppercase tracking-[.18em] text-[#ee5264]">{es ? "PACK" : "PACK"}</p>
          <h1 className="serif mt-2 text-3xl font-bold tracking-[-.03em] text-[#182443] sm:text-4xl">{bundle.name}</h1>
          {bundle.description && <p className="mt-3 whitespace-pre-line text-sm leading-6 text-[#737b90]">{bundle.description}</p>}
          <dl className="mt-6 space-y-2 border-t border-[#eadbd3] pt-5 text-sm">
            <div className="flex justify-between text-[#59627b]"><dt>{es ? "Precio por separado" : "Preço em separado"}</dt><dd className={bundle.savingsCents > 0 ? "line-through" : ""}><Price value={bundle.regularCents / 100} /></dd></div>
            <div className="flex justify-between text-lg font-black text-[#182443]"><dt>{es ? "Precio del pack" : "Preço do pack"}</dt><dd><Price value={bundle.priceCents / 100} /></dd></div>
            {bundle.savingsCents > 0 && <div className="flex justify-between font-black text-[#24714b]"><dt>{es ? "Ahorro" : "Poupança"}</dt><dd><Price value={bundle.savingsCents / 100} /> ({bundle.savingsPercent}%)</dd></div>}
          </dl>
          {(bundle.startsAt || bundle.endsAt) && bundle.endsAt && <p className="mt-4 text-xs font-bold text-[#896816]">{es ? "Oferta válida hasta el " : "Oferta válida até "}{new Date(bundle.endsAt).toLocaleDateString(es ? "es-ES" : "pt-PT", { day: "numeric", month: "long", year: "numeric" })}</p>}
        </div>
      </div>

      <div>
        <h2 className="serif text-2xl font-bold text-[#182443]">{es ? "Personaliza cada producto" : "Personaliza cada produto"}</h2>
        <p className="mt-2 text-sm text-[#737b90]">{es ? "Añade tu foto a cada producto del pack. El precio especial se aplica en la cesta cuando están todos." : "Adiciona a tua foto a cada produto do pack. O preço especial aplica-se no carrinho quando estão todos."}</p>
        <ol className="mt-6 space-y-3">
          {bundle.items.map((item, index) => {
            const line = added.get(item.id);
            return <li key={item.id} data-testid={`pack-item-${index}`} className={`flex flex-col gap-4 rounded-2xl border p-4 sm:flex-row sm:items-center ${line ? "border-[#bde9cc] bg-[#f3fbf6]" : "border-[#eadbd3] bg-white"}`}>
              <div className="flex min-w-0 flex-1 items-center gap-4">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-[#f4eee9]">
                  {item.image
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={item.image} alt={item.imageAlt || item.name} className="h-full w-full object-cover" />
                    : null}
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[.14em] text-[#9297a4]">{es ? `Producto ${index + 1} de ${bundle.items.length}` : `Produto ${index + 1} de ${bundle.items.length}`}</p>
                  <p className="font-black text-[#182443]">{item.quantity > 1 ? `${item.quantity} × ` : ""}{item.name}</p>
                  {item.variantName && <p className="text-xs text-[#737b90]">{item.variantName}</p>}
                  <p className="text-xs font-bold text-[#59627b]"><Price value={(item.unitPriceCents * item.quantity) / 100} /></p>
                </div>
              </div>
              {line
                ? <div className="flex shrink-0 items-center gap-3"><span className="inline-flex items-center gap-1.5 text-xs font-black text-[#24714b]"><Icon name="check" size={14} />{es ? "Añadido" : "Adicionado"}</span><Link href={studioHref(item, line.id)} className="rounded-full border border-[#dfd3cc] px-4 py-2 text-xs font-black text-[#182443] hover:border-[#182443]">{es ? "Editar" : "Editar"}</Link></div>
                : <Link href={instance ? studioHref(item) : "#"} aria-disabled={!instance} className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#ee5264] px-5 py-2.5 text-xs font-black text-white hover:bg-[#d83d54]">{es ? "Personalizar" : "Personalizar"} <Icon name="arrow" size={14} /></Link>}
            </li>;
          })}
        </ol>

        <div className="mt-6 rounded-2xl bg-[#182443] p-5 text-white sm:p-6">
          {complete
            ? <><p className="flex items-center gap-2 text-sm font-black text-[#f8c75e]"><Icon name="check" size={16} />{es ? "¡Pack completo!" : "Pack completo!"}</p>
              <p className="mt-1 text-xs leading-5 text-white/70">{es ? "Verás el precio especial en tu cesta." : "Vais ver o preço especial no carrinho."}</p>
              <div className="mt-4 flex flex-wrap gap-3"><Link href="/cart" className="inline-flex items-center gap-2 rounded-full bg-[#ee5264] px-6 py-3 text-sm font-black text-white hover:bg-[#d83d54]">{es ? "Ver mi cesta" : "Ver o meu carrinho"} <Icon name="arrow" size={15} /></Link><button type="button" onClick={another} className="rounded-full border border-white/30 px-5 py-3 text-sm font-black text-white hover:bg-white/10">{es ? "Comprar otro pack" : "Comprar outro pack"}</button></div></>
            : <><p className="text-sm font-black">{es ? `${done} de ${bundle.items.length} productos personalizados` : `${done} de ${bundle.items.length} produtos personalizados`}</p>
              <p className="mt-1 text-xs leading-5 text-white/70">{es ? "Personaliza los productos que faltan para completar el pack." : "Personaliza os produtos que faltam para completar o pack."}</p></>}
        </div>
      </div>
    </div>
  </div></main><SiteFooter /></>;
}
