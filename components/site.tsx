// "use client";

// import Link from "next/link";
// import { useState } from "react";
// import { useDispatch, useSelector } from "react-redux";
// import { Icon } from "./icons";
// import { translations } from "@/lib/data";
// import { RootState, setLanguage } from "@/lib/store";

// export function SiteHeader({ active = "" }: { active?: string }) {
//   const dispatch = useDispatch();
//   const language = useSelector((state: RootState) => state.language.language);
//   const [mobileMenu, setMobileMenu] = useState(false);
//   const t = translations[language];
//   const links = language === "es"
//     ? [["Tienda", "/#categories"], ["Productos", "/templates"], ["Cómo funciona", "/#how"], ["Nosotros", "/#story"], ["Ayuda", "/contact"]]
//     : [["Loja", "/#categories"], ["Produtos", "/templates"], ["Como funciona", "/#how"], ["Sobre nós", "/#story"], ["Ajuda", "/contact"]];
//   const mobileLinks = links;
//   return <>
//     <div className="bg-[#182443] px-4 py-2 text-center text-[11px] font-bold tracking-[.08em] text-white/90">{language === "es" ? "Envío gratis en pedidos de 35€ o más · Entregamos en España y Portugal" : "Envio grátis em pedidos de 35€ ou mais · Entregamos em Espanha e Portugal"}</div>
//     <header className="sticky top-0 z-30 border-b border-[#ebdfd6]/80 bg-[#fffaf5]/90 backdrop-blur-md">
//       <div className="container flex h-[84px] items-center justify-between gap-4">
//         <Link href="/" className="flex items-center gap-3.5 focus-ring rounded-xl py-1" aria-label="Celebra Momentos, inicio">
//           <img src="/images/logo.png" alt="Celebra Momentos" className="h-14 w-14 sm:h-16 sm:w-16 object-contain shrink-0 transition-transform hover:scale-105" />
//           <span className="text-[16px] font-black leading-tight tracking-[-.03em]">
//             Celebra<br />
//             <span className="text-[#ee5264]">Momentos</span>
//           </span>
//         </Link>
//         <nav className="hidden items-center gap-7 text-[13px] font-bold text-[#59627b] lg:flex">{links.map(([label, href]) => <Link key={label} href={href} className={`transition-colors hover:text-[#ee5264] ${active === label ? "text-[#ee5264]" : ""}`}>{label}</Link>)}</nav>
//         <div className="flex items-center gap-2"><div className="hidden rounded-full border border-[#dfd3cc] bg-white p-1 text-[11px] font-black sm:flex"><button onClick={() => dispatch(setLanguage("es"))} className={`rounded-full px-3 py-1.5 ${language === "es" ? "bg-[#182443] text-white" : "text-[#7b8193]"}`}>ES</button><button onClick={() => dispatch(setLanguage("pt"))} className={`rounded-full px-3 py-1.5 ${language === "pt" ? "bg-[#182443] text-white" : "text-[#7b8193]"}`}>PT</button></div><Link href="/account" className="focus-ring hidden h-10 items-center gap-2 rounded-full border border-[#dfd3cc] bg-white px-3 text-[12px] font-bold text-[#182443] transition hover:border-[#ee5264] md:flex"><Icon name="user" size={17} />{t.account}</Link><Link href="/cart" className="focus-ring flex h-10 items-center gap-2 rounded-full bg-[#ee5264] px-3.5 text-[12px] font-bold text-white transition hover:bg-[#d83d54]"><Icon name="bag" size={17} /><span className="hidden md:inline">{t.selection}</span></Link><button onClick={() => setMobileMenu(!mobileMenu)} className="focus-ring flex h-10 w-10 items-center justify-center rounded-full border border-[#dfd3cc] bg-white lg:hidden" aria-label="Abrir menú"><Icon name="menu" size={18} /></button></div>
//       </div>
//       {mobileMenu && <div className="border-t border-[#ebdfd6] bg-white px-5 py-4 lg:hidden"><nav className="container flex flex-col gap-4 text-sm font-bold text-[#59627b]">{mobileLinks.map(([label, href]) => <Link key={label} href={href} onClick={() => setMobileMenu(false)}>{label}</Link>)}<div className="flex gap-2 pt-1"><button onClick={() => dispatch(setLanguage("es"))} className={`rounded-full border px-3 py-1 text-xs ${language === "es" ? "border-[#182443] bg-[#182443] text-white" : "border-[#dfd3cc]"}`}>Español</button><button onClick={() => dispatch(setLanguage("pt"))} className={`rounded-full border px-3 py-1 text-xs ${language === "pt" ? "border-[#182443] bg-[#182443] text-white" : "border-[#dfd3cc]"}`}>Português</button></div></nav></div>}
//     </header>
//   </>;
// }

// export function SiteFooter() {
//   const isPortuguese = useSelector((state: RootState) => state.language.language === "pt");
//   const tx = (es: string, pt: string) => isPortuguese ? pt : es;
//   return <footer id="footer" className="border-t border-[#ebdfd6] bg-white py-12"><div className="container grid gap-10 md:grid-cols-[1.45fr_1fr_1fr] md:gap-16"><div><div className="flex items-center gap-3"><img src="/images/logo.png" alt="Celebra Momentos" className="h-14 w-14 object-contain" /><span className="text-[16px] font-black tracking-[-.03em]">Celebra<br /><span className="text-[#ee5264]">Momentos</span></span></div><p className="mt-5 max-w-[320px] text-sm leading-6 text-[#737b90]">{tx("Fotos que se convierten en detalles para regalar, compartir y recordar.", "Fotografias que se transformam em presentes para oferecer, partilhar e recordar.")}</p></div><div><p className="text-xs font-black uppercase tracking-[.15em] text-[#182443]">{tx("Productos", "Produtos")}</p><div className="mt-5 grid grid-cols-2 gap-3 text-sm text-[#737b90] md:grid-cols-1"><Link href="/templates" className="hover:text-[#ee5264]">{tx("Tarjetas", "Cartões")}</Link><Link href="/calendars" className="hover:text-[#ee5264]">{tx("Calendarios", "Calendários")}</Link><Link href="/wall-art" className="hover:text-[#ee5264]">{tx("Arte de pared", "Arte de parede")}</Link><Link href="/magnets" className="hover:text-[#ee5264]">{tx("Imanes", "Ímanes")}</Link><Link href="/phone-cases" className="hover:text-[#ee5264]">{tx("Fundas de móvil", "Capas de telemóvel")}</Link></div></div><div><p className="text-xs font-black uppercase tracking-[.15em] text-[#182443]">{tx("Información", "Informação")}</p><div className="mt-5 flex flex-col gap-3 text-sm text-[#737b90]"><Link href="/#story" className="hover:text-[#ee5264]">{tx("Nosotros", "Sobre nós")}</Link><Link href="/privacy" className="hover:text-[#ee5264]">{tx("Privacidad", "Privacidade")}</Link><Link href="/cookies" className="hover:text-[#ee5264]">Cookies</Link><Link href="/terms" className="hover:text-[#ee5264]">{tx("Términos", "Termos")}</Link><Link href="/contact" className="hover:text-[#ee5264]">{tx("Contacto", "Contacto")}</Link></div></div></div><div className="container mt-10 flex flex-col gap-3 border-t border-[#ebdfd6] pt-5 text-xs text-[#9297a4] sm:flex-row sm:items-center sm:justify-between"><span>© 2026 Celebra Momentos</span><span className="flex items-center gap-2"><Icon name="lock" size={13} /> {tx("Compra sencilla · Atención humana", "Compra simples · Atendimento humano")}</span></div></footer>;
// }

// export function PageIntro({ eyebrow, title, body }: { eyebrow: string; title: string; body?: string }) {
//   return <div className="mx-auto max-w-[710px] text-center"><p className="text-[10px] font-black tracking-[.2em] text-[#ee5264]">{eyebrow}</p><h1 className="serif mt-3 text-4xl font-bold tracking-[-.04em] sm:text-6xl">{title}</h1>{body && <p className="mx-auto mt-5 max-w-[560px] text-sm leading-7 text-[#737b90]">{body}</p>}</div>;
// }

// export function Toast({ message, tone = "success", onClose }: { message: string; tone?: "success" | "error" | "warning"; onClose: () => void }) {
//   const colors = { success: "bg-[#182443]", error: "bg-[#b9384d]", warning: "bg-[#806723]" };
//   return <div className={`fixed right-4 top-24 z-[70] flex max-w-[340px] items-center gap-3 rounded-2xl px-4 py-3 text-sm font-bold text-white shadow-2xl ${colors[tone]}`} role="status"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15 text-[#f8c75e]"><Icon name={tone === "success" ? "check" : "spark"} size={15} /></span><span className="flex-1">{message}</span><button onClick={onClose} aria-label="Cerrar notificación" className="text-white/60 hover:text-white"><Icon name="close" size={15} /></button></div>;
// }

// export function Price({ value }: { value: number }) { return <span>{value.toFixed(2).replace(".", ",")} €</span>; }

// export function StatusBadge({ children, tone = "green" }: { children: React.ReactNode; tone?: "green" | "amber" | "rose" | "slate" }) {
//   const tones = { green: "bg-[#e8f5ed] text-[#24714b]", amber: "bg-[#fff4d7] text-[#896816]", rose: "bg-[#fff0e8] text-[#c94758]", slate: "bg-[#eef0f4] text-[#59627b]" };
//   return <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-black ${tones[tone]}`}>{children}</span>;
// }


"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Icon } from "./icons";
import { translations } from "@/lib/data";
import { getSessionUser } from "@/lib/client-session";
import { openCookieSettings } from "@/lib/consent";
import { usePublicSettings } from "@/lib/public-settings";
import { RootState, setLanguage } from "@/lib/store";

function Glyph({ name, size = 18, className = "" }: { name: "search" | "globe" | "chevron"; size?: number; className?: string }) {
  const paths = {
    search: <><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></>,
    globe: <><circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" /></>,
    chevron: <path d="m6 9 6 6 6-6" />,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>{paths[name]}</svg>;
}

function SearchBox({ autoFocus = false }: { autoFocus?: boolean }) {
  const router = useRouter();
  const language = useSelector((state: RootState) => state.language.language);
  const es = language === "es";
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLFormElement>(null);

  const items: [string, string][] = [
    [es ? "Tarjetas" : "Cartões", "/templates"],
    [es ? "Arte de pared" : "Arte de parede", "/wall-art"],
    [es ? "Imanes" : "Ímanes", "/magnets"],
    [es ? "Calendarios" : "Calendários", "/calendars"],
    [es ? "Fundas de móvil" : "Capas de telemóvel", "/phone-cases"],
    [es ? "Tazas" : "Canecas", "/mugs"],
  ];
  const norm = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const results = items.filter(([label]) => norm(label).includes(norm(query.trim())));

  useEffect(() => {
    const close = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const go = (href: string) => { setOpen(false); setQuery(""); router.push(href); };

  return (
    <form ref={ref} onSubmit={(event) => { event.preventDefault(); if (results[0]) go(results[0][1]); }} className="relative" role="search">
      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#9297a4]"><Glyph name="search" size={17} /></span>
      <input
        type="text"
        value={query}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        autoFocus={autoFocus}
        aria-label={es ? "Buscar productos" : "Pesquisar produtos"}
        placeholder={es ? "¿Qué producto estás buscando?" : "Que produto estás à procura?"}
        className="h-11 w-full rounded-full border border-[#dfd3cc] bg-white pl-11 pr-4 text-[13px] font-semibold text-[#182443] outline-none transition placeholder:font-medium placeholder:text-[#9297a4] focus:border-[#ee5264] focus:ring-4 focus:ring-[#ee5264]/10"
      />
      {open && (
        <div className="absolute left-0 right-0 top-full z-40 mt-2 overflow-hidden rounded-2xl border border-[#eadbd3] bg-white p-2 shadow-2xl shadow-[#8a564c]/15">
          <p className="px-3 pb-1 pt-2 text-[10px] font-black uppercase tracking-[.16em] text-[#9297a4]">{es ? "Productos" : "Produtos"}</p>
          {results.length ? results.map(([label, href]) => (
            <button key={href} type="button" onClick={() => go(href)} className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] font-bold text-[#182443] transition hover:bg-[#fff0e8] hover:text-[#ee5264]">{label}<Icon name="arrow" size={14} /></button>
          )) : <p className="px-3 py-3 text-[13px] text-[#737b90]">{es ? "Sin resultados" : "Sem resultados"}</p>}
        </div>
      )}
    </form>
  );
}

function LangSwitcher() {
  const dispatch = useDispatch();
  const language = useSelector((state: RootState) => state.language.language);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const options = [{ code: "es" as const, label: "Español" }, { code: "pt" as const, label: "Português" }];

  useEffect(() => {
    const close = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  return (
    <div ref={ref} className="relative hidden md:block">
      <button onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open} className="focus-ring flex h-10 items-center gap-2 rounded-full px-3 text-[12px] font-black text-[#182443] transition hover:bg-[#f3e6de]">
        <Glyph name="globe" size={18} />
        <span>{language.toUpperCase()} / EUR</span>
        <Glyph name="chevron" size={15} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="listbox" className="absolute right-0 top-full z-40 mt-2 w-48 overflow-hidden rounded-2xl border border-[#eadbd3] bg-white p-2 shadow-2xl shadow-[#8a564c]/15">
          {options.map((option) => (
            <button key={option.code} role="option" aria-selected={language === option.code} onClick={() => { dispatch(setLanguage(option.code)); setOpen(false); }} className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] font-bold transition hover:bg-[#fff0e8] ${language === option.code ? "text-[#ee5264]" : "text-[#182443]"}`}>
              {option.label}
              {language === option.code && <Icon name="check" size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ProductsMegaMenu({ active = false }: { active?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const isPortuguese = useSelector((state: RootState) => state.language.language === "pt");
  const tx = (es: string, pt: string) => (isPortuguese ? pt : es);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const products = [
    {
      name: tx("Tarjetas", "Cartões"),
      href: "/templates",
      desc: tx("Personaliza con tus fotos y mensaje", "Personaliza com as tuas fotos e mensagem"),
    },
    {
      name: tx("Calendarios", "Calendários"),
      href: "/calendars",
      desc: tx("A4 y A5 con tus fotos", "A4 e A5 com as tuas fotos"),
    },
    {
      name: tx("Arte de pared", "Arte de parede"),
      href: "/wall-art",
      desc: tx("Tu foto enmarcada · diferentes tamaños", "A tua foto emoldurada · diferentes tamanhos"),
    },
    {
      name: tx("Imanes", "Ímanes"),
      href: "/magnets",
      desc: tx("Packs de 4 y 9 para nevera", "Packs de 4 e 9 para frigorífico"),
    },
    {
      name: tx("Fundas Móvil", "Capas de telemóvel"),
      href: "/phone-cases",
      desc: tx("iPhone, Galaxy, Pixel y más", "iPhone, Galaxy, Pixel e mais"),
    },
    {
      name: tx("Tazas", "Canecas"),
      href: "/mugs",
      desc: tx("Taza de cerámica con tu foto", "Caneca de cerâmica com a tua foto"),
    },
  ];

  return (
    <div
      ref={ref}
      className="relative flex h-12 items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={`group flex items-center gap-1.5 transition-colors hover:text-[#ee5264] ${
          active || open ? "text-[#ee5264]" : "text-[#59627b]"
        }`}
      >
        <span>{tx("Productos", "Produtos")}</span>
        <Glyph name="chevron" size={13} className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
        <span
          className={`absolute inset-x-0 bottom-0 h-[2px] origin-left rounded-full bg-[#ee5264] transition-transform duration-300 ${
            active || open ? "scale-x-100" : "scale-x-0 group-hover:scale-x-100"
          }`}
        />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 w-[420px] -translate-x-6 pt-2 animate-in fade-in duration-150">
          <div className="rounded-2xl border border-[#eadbd3] bg-white p-4 shadow-2xl shadow-[#8a564c]/20">
            <div className="grid grid-cols-2 gap-2">
              {products.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="group flex flex-col rounded-xl p-3 transition hover:bg-[#fff0e8]"
                >
                  <span className="text-[13px] font-black text-[#182443] group-hover:text-[#ee5264]">
                    {item.name}
                  </span>
                  <span className="mt-0.5 text-[11px] text-[#737b90] leading-snug">
                    {item.desc}
                  </span>
                </Link>
              ))}
            </div>

            <div className="mt-3 border-t border-[#f0e4dc] pt-3 text-center">
              <Link
                href="/#categories"
                onClick={() => setOpen(false)}
                className="text-xs font-black text-[#ee5264] hover:underline"
              >
                {tx("Explorar toda la tienda →", "Explorar toda a loja →")}
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function SiteHeader({ active = "" }: { active?: string }) {
  const dispatch = useDispatch();
  const language = useSelector((state: RootState) => state.language.language);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [mobileSearch, setMobileSearch] = useState(false);
  const [mobileProductsOpen, setMobileProductsOpen] = useState(false);
  const t = translations[language];
  const es = language === "es";
  const links = es
    ? [["Tienda", "/#categories"], ["Cómo funciona", "/#how"], ["Nosotros", "/#story"], ["Ayuda", "/contact"]]
    : [["Loja", "/#categories"], ["Como funciona", "/#how"], ["Sobre nós", "/#story"], ["Ajuda", "/contact"]];
  const [user, setUser] = useState<{ name: string } | null>(null);
  useEffect(() => {
    let active = true;
    void getSessionUser().then((sessionUser) => { if (active) setUser(sessionUser); });
    return () => { active = false; };
  }, []);
  const cartCount = useSelector((state: RootState) => state.cart.items.reduce((total, item) => total + item.quantity, 0));
  // Free-shipping threshold of standard delivery, as set in admin Settings.
  const { settings } = usePublicSettings();
  const freeFrom = settings.delivery.standard.freeFromCents;
  const freeFromText = freeFrom === null ? null : `${(freeFrom / 100).toFixed(2).replace(".", ",").replace(",00", "")}€`;

  return (
    <>
      <div className="bg-[#182443] px-4 py-2 text-center text-[11px] font-bold tracking-[.08em] text-white/90">
        {es ? `${freeFromText ? `Envío gratis en pedidos de ${freeFromText} o más · ` : ""}Entregamos en España y Portugal` : `${freeFromText ? `Envio grátis em encomendas de ${freeFromText} ou mais · ` : ""}Entregamos em Espanha e Portugal`}
      </div>
      <header className="sticky top-0 z-30 border-b border-[#ebdfd6]/80 bg-[#fffaf5]/95 backdrop-blur-md">
        {/* Row 1: menu · logo · search · language · cart · account · CTA */}
        <div className="container flex h-[80px] items-center gap-3 lg:gap-5">
          <button
            onClick={() => setMobileMenu(!mobileMenu)}
            className="focus-ring flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#182443] transition hover:bg-[#f3e6de] lg:hidden"
            aria-label={es ? "Abrir menú" : "Abrir menu"}
            aria-expanded={mobileMenu}
          >
            <Icon name={mobileMenu ? "close" : "menu"} size={20} />
          </button>

          <Link href="/" className="flex shrink-0 items-center gap-3 focus-ring rounded-xl py-1" aria-label="Celebra Momentos, inicio">
            <img src="/images/logo.png" alt="Celebra Momentos" className="h-14 w-14 sm:h-16 sm:w-16 object-contain shrink-0 transition-transform hover:scale-105" />
            <span className="text-[16px] font-black leading-tight tracking-[-.03em]">
              Celebra<br />
              <span className="text-[#ee5264]">Momentos</span>
            </span>
          </Link>

          <div className="hidden min-w-0 flex-1 md:block lg:ml-4 lg:max-w-[460px]"><SearchBox /></div>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <button onClick={() => setMobileSearch(!mobileSearch)} className="focus-ring flex h-10 w-10 items-center justify-center rounded-full text-[#182443] transition hover:bg-[#f3e6de] md:hidden" aria-label={es ? "Buscar" : "Pesquisar"}><Glyph name="search" size={20} /></button>
            <LangSwitcher />
            <Link href="/cart" className="focus-ring relative flex h-10 w-10 items-center justify-center rounded-full text-[#182443] transition hover:bg-[#f3e6de]" aria-label={t.selection + (cartCount ? " · " + cartCount : "")}>
              <Icon name="bag" size={21} />
              {cartCount > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ee5264] px-1 text-[10px] font-black text-white shadow-sm">{cartCount > 99 ? "99+" : cartCount}</span>}
            </Link>
            <Link href="/account" className="focus-ring hidden h-10 items-center gap-2 rounded-full border border-[#d9cbc4] bg-white px-4 text-[12px] font-black text-[#182443] transition hover:border-[#ee5264] hover:text-[#ee5264] lg:inline-flex">
              <Icon name="user" size={16} />{user ? user.name.split(" ")[0] : t.account}
            </Link>
            <Link href="/templates" className="focus-ring hidden h-10 items-center rounded-full bg-[#ee5264] px-5 text-[12px] font-black text-white shadow-md shadow-[#ee5264]/20 transition hover:-translate-y-0.5 hover:bg-[#d83d54] md:inline-flex">
              {es ? "Crea el tuyo" : "Cria o teu"}
            </Link>
          </div>
        </div>

        {mobileSearch && <div className="border-t border-[#ebdfd6] px-4 py-3 md:hidden"><SearchBox autoFocus /></div>}

        {/* Row 2: main navigation with Products dropdown */}
        <div className="hidden border-t border-[#ebdfd6]/80 lg:block">
          <nav className="container flex h-12 items-center gap-9 text-[13px] font-bold text-[#59627b]">
            <Link href={links[0][1]} className={`group relative flex h-12 items-center transition-colors hover:text-[#ee5264] ${active === links[0][0] ? "text-[#ee5264]" : ""}`}>
              {links[0][0]}
              <span className={`absolute inset-x-0 bottom-0 h-[2px] origin-left rounded-full bg-[#ee5264] transition-transform duration-300 ${active === links[0][0] ? "scale-x-100" : "scale-x-0 group-hover:scale-x-100"}`} />
            </Link>

            {/* Interactive Products Dropdown */}
            <ProductsMegaMenu active={active === "Productos" || active === "Produtos"} />

            {links.slice(1).map(([label, href]) => (
              <Link key={label} href={href} className={`group relative flex h-12 items-center transition-colors hover:text-[#ee5264] ${active === label ? "text-[#ee5264]" : ""}`}>
                {label}
                <span className={`absolute inset-x-0 bottom-0 h-[2px] origin-left rounded-full bg-[#ee5264] transition-transform duration-300 ${active === label ? "scale-x-100" : "scale-x-0 group-hover:scale-x-100"}`} />
              </Link>
            ))}
          </nav>
        </div>

        {/* Mobile menu with expandable Products */}
        {mobileMenu && (
          <div className="border-t border-[#ebdfd6] bg-white px-5 py-4 lg:hidden">
            <nav className="container flex flex-col gap-3 text-sm font-bold text-[#59627b]">
              <Link href="/#categories" onClick={() => setMobileMenu(false)} className="py-1">
                {es ? "Tienda" : "Loja"}
              </Link>

              {/* Mobile Products Accordion */}
              <div>
                <button
                  type="button"
                  onClick={() => setMobileProductsOpen(!mobileProductsOpen)}
                  className="flex w-full items-center justify-between py-1 text-left text-sm font-bold text-[#182443]"
                >
                  <span>{es ? "Productos" : "Produtos"}</span>
                  <Glyph name="chevron" size={14} className={`transition-transform ${mobileProductsOpen ? "rotate-180" : ""}`} />
                </button>
                {mobileProductsOpen && (
                  <div className="ml-3 mt-2 space-y-2 border-l-2 border-[#ee5264]/30 pl-3 text-xs">
                    <Link href="/templates" onClick={() => setMobileMenu(false)} className="block py-1 font-bold text-[#182443] hover:text-[#ee5264]">{es ? "Tarjetas" : "Cartões"}</Link>
                    <Link href="/calendars" onClick={() => setMobileMenu(false)} className="block py-1 font-bold text-[#182443] hover:text-[#ee5264]">{es ? "Calendarios" : "Calendários"}</Link>
                    <Link href="/wall-art" onClick={() => setMobileMenu(false)} className="block py-1 font-bold text-[#182443] hover:text-[#ee5264]">{es ? "Arte de pared" : "Arte de parede"}</Link>
                    <Link href="/magnets" onClick={() => setMobileMenu(false)} className="block py-1 font-bold text-[#182443] hover:text-[#ee5264]">{es ? "Imanes" : "Ímanes"}</Link>
                    <Link href="/phone-cases" onClick={() => setMobileMenu(false)} className="block py-1 font-bold text-[#182443] hover:text-[#ee5264]">{es ? "Fundas Móvil" : "Capas de telemóvel"}</Link>
                    <Link href="/mugs" onClick={() => setMobileMenu(false)} className="block py-1 font-bold text-[#182443] hover:text-[#ee5264]">{es ? "Tazas" : "Canecas"}</Link>
                  </div>
                )}
              </div>

              <Link href="/#how" onClick={() => setMobileMenu(false)} className="py-1">
                {es ? "Cómo funciona" : "Como funciona"}
              </Link>
              <Link href="/#story" onClick={() => setMobileMenu(false)} className="py-1">
                {es ? "Nosotros" : "Sobre nós"}
              </Link>
              <Link href="/contact" onClick={() => setMobileMenu(false)} className="py-1">
                {es ? "Ayuda" : "Ajuda"}
              </Link>

              <div className="border-t border-[#ebdfd6] pt-3">
                <Link href="/account" onClick={() => setMobileMenu(false)} className="flex items-center gap-2 text-[#182443]">
                  <Icon name="user" size={16} />{user ? user.name : t.account}
                </Link>
              </div>
              <div className="flex gap-2 pt-1">
                <button onClick={() => dispatch(setLanguage("es"))} className={`rounded-full border px-3 py-1 text-xs ${language === "es" ? "border-[#182443] bg-[#182443] text-white" : "border-[#dfd3cc]"}`}>Español</button>
                <button onClick={() => dispatch(setLanguage("pt"))} className={`rounded-full border px-3 py-1 text-xs ${language === "pt" ? "border-[#182443] bg-[#182443] text-white" : "border-[#dfd3cc]"}`}>Português</button>
              </div>
            </nav>
          </div>
        )}
      </header>
    </>
  );
}

export function SocialLinks({ className = "" }: { className?: string }) {
  const isPortuguese = useSelector((state: RootState) => state.language.language === "pt");
  // Official links render immediately from the defaults; admin overrides replace them once loaded.
  const { settings } = usePublicSettings();
  const links = [
    { key: "social_facebook", icon: "facebook", label: "Facebook" },
    { key: "social_instagram", icon: "instagram", label: "Instagram" },
    { key: "social_google_business", icon: "google", label: isPortuguese ? "Google (avaliações)" : "Google (reseñas)" },
  ] as const;
  return (
    <ul className={`flex items-center gap-2.5 ${className}`} aria-label={isPortuguese ? "Redes sociais" : "Redes sociales"}>
      {links.map((link) => settings.social[link.key] && (
        <li key={link.key}>
          <a
            href={settings.social[link.key]}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${link.label} · Celebra Momentos (${isPortuguese ? "abre num novo separador" : "se abre en una pestaña nueva"})`}
            title={link.label}
            className="focus-ring flex h-11 w-11 items-center justify-center rounded-full border border-[#eadbd3] bg-white text-[#182443] transition hover:-translate-y-0.5 hover:border-[#ee5264] hover:text-[#ee5264]"
          >
            <Icon name={link.icon} size={19} />
          </a>
        </li>
      ))}
    </ul>
  );
}

export function SiteFooter() {
  const isPortuguese = useSelector((state: RootState) => state.language.language === "pt");
  const tx = (es: string, pt: string) => isPortuguese ? pt : es;
  return (
    <footer id="footer" className="border-t border-[#ebdfd6] bg-white py-12">
      <div className="container grid gap-10 md:grid-cols-[1.45fr_1fr_1fr] md:gap-16">
        <div>
          <div className="flex items-center gap-3">
            <img src="/images/logo.png" alt="Celebra Momentos" className="h-14 w-14 object-contain" />
            <span className="text-[16px] font-black tracking-[-.03em]">Celebra<br /><span className="text-[#ee5264]">Momentos</span></span>
          </div>
          <p className="mt-5 max-w-[320px] text-sm leading-6 text-[#737b90]">
            {tx("Fotos que se convierten en detalles para regalar, compartir y recordar.", "Fotografias que se transformam em presentes para oferecer, partilhar e recordar.")}
          </p>
          <p className="mt-6 text-xs font-black uppercase tracking-[.15em] text-[#182443]">{tx("Síguenos", "Segue-nos")}</p>
          <SocialLinks className="mt-3" />
        </div>
        <div>
          <p className="text-xs font-black uppercase tracking-[.15em] text-[#182443]">{tx("Productos", "Produtos")}</p>
          <div className="mt-5 grid grid-cols-2 gap-3 text-sm text-[#737b90] md:grid-cols-1">
            <Link href="/templates" className="hover:text-[#ee5264]">{tx("Tarjetas", "Cartões")}</Link>
            <Link href="/calendars" className="hover:text-[#ee5264]">{tx("Calendarios", "Calendários")}</Link>
            <Link href="/wall-art" className="hover:text-[#ee5264]">{tx("Arte de pared", "Arte de parede")}</Link>
            <Link href="/magnets" className="hover:text-[#ee5264]">{tx("Imanes", "Ímanes")}</Link>
            <Link href="/phone-cases" className="hover:text-[#ee5264]">{tx("Fundas de móvil", "Capas de telemóvel")}</Link>
            <Link href="/mugs" className="hover:text-[#ee5264]">{tx("Tazas", "Canecas")}</Link>
          </div>
        </div>
        <div>
          <p className="text-xs font-black uppercase tracking-[.15em] text-[#182443]">{tx("Información", "Informação")}</p>
          <div className="mt-5 flex flex-col gap-3 text-sm text-[#737b90]">
            <Link href="/#story" className="hover:text-[#ee5264]">{tx("Nosotros", "Sobre nós")}</Link>
            <Link href="/privacy" className="hover:text-[#ee5264]">{tx("Privacidad", "Privacidade")}</Link>
            <Link href="/cookies" className="hover:text-[#ee5264]">Cookies</Link>
            <button type="button" onClick={openCookieSettings} className="text-left hover:text-[#ee5264]">{tx("Preferencias de cookies", "Preferências de cookies")}</button>
            <Link href="/terms" className="hover:text-[#ee5264]">{tx("Términos", "Termos")}</Link>
            <Link href="/contact" className="hover:text-[#ee5264]">{tx("Contacto", "Contacto")}</Link>
          </div>
        </div>
      </div>
      <div className="container mt-10 flex flex-col gap-3 border-t border-[#ebdfd6] pt-5 text-xs text-[#9297a4] sm:flex-row sm:items-center sm:justify-between">
        <span>© 2026 Celebra Momentos</span>
        <span className="flex items-center gap-2"><Icon name="lock" size={13} /> {tx("Compra sencilla · Atención humana", "Compra simples · Atendimento humano")}</span>
      </div>
    </footer>
  );
}

// `detail` is an optional second paragraph under the intro, in the same style.
export function PageIntro({ eyebrow, title, body, detail }: { eyebrow: string; title: string; body?: string; detail?: string }) {
  return <div className="mx-auto max-w-[710px] text-center"><p className="text-[10px] font-black tracking-[.2em] text-[#ee5264]">{eyebrow}</p><h1 className="serif mt-3 text-4xl font-bold tracking-[-.04em] sm:text-6xl">{title}</h1>{body && <p className="mx-auto mt-5 max-w-[560px] text-sm leading-7 text-[#737b90]">{body}</p>}{detail && <p className="mx-auto mt-3 max-w-[560px] text-sm leading-7 text-[#737b90]">{detail}</p>}</div>;
}

export function Spinner({ size = 16, className = "" }: { size?: number; className?: string }) {
  return <span aria-hidden="true" className={`inline-block animate-spin rounded-full border-2 border-current/25 border-t-current ${className}`} style={{ width: size, height: size }} />;
}

export function AuthRequiredModal({ returnTo, onClose, isPortuguese = false }: { returnTo: string; onClose: () => void; isPortuguese?: boolean }) {
  const href = "/account?returnTo=" + encodeURIComponent(returnTo);
  return <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[#182443]/45 p-0 sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-labelledby="auth-required-title"><button className="absolute inset-0" onClick={onClose} aria-label={isPortuguese ? "Fechar" : "Cerrar"} /><section className="relative w-full rounded-t-[28px] bg-white p-6 shadow-2xl sm:max-w-[480px] sm:rounded-[28px] sm:p-8"><button type="button" onClick={onClose} className="absolute right-5 top-5 rounded-full bg-[#fff5ef] p-2 text-[#737b90]" aria-label={isPortuguese ? "Fechar" : "Cerrar"}><Icon name="close" size={16} /></button><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fff0e8] text-[#ee5264]"><Icon name="user" size={22} /></div><p className="mt-6 text-[10px] font-black uppercase tracking-[.18em] text-[#ee5264]">{isPortuguese ? "UM ÚLTIMO PASSO" : "UN ÚLTIMO PASO"}</p><h2 id="auth-required-title" className="serif mt-2 text-3xl font-bold tracking-[-.03em] text-[#182443]">{isPortuguese ? "Guarda o teu design" : "Guarda tu diseño"}</h2><p className="mt-3 text-sm leading-6 text-[#737b90]">{isPortuguese ? "Cria uma conta ou inicia sessão para manter a tua personalização e adicioná-la ao carrinho." : "Crea una cuenta o inicia sesión para guardar tu personalización y añadirla a la cesta."}</p><div className="mt-7 flex flex-col gap-3 sm:flex-row"><Link href={href} onClick={onClose} className="focus-ring inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-[#ee5264] px-5 py-3.5 text-sm font-black text-white hover:bg-[#d83d54]">{isPortuguese ? "Entrar ou criar conta" : "Iniciar sesión o registrarme"}<Icon name="arrow" size={16} /></Link><button type="button" onClick={onClose} className="focus-ring rounded-full border border-[#d9cbc4] bg-white px-5 py-3.5 text-sm font-black text-[#182443]">{isPortuguese ? "Agora não" : "Ahora no"}</button></div><p className="mt-5 text-center text-[11px] text-[#9297a4]">{isPortuguese ? "O teu design fica guardado na tua conta." : "Tu diseño se guarda en tu cuenta."}</p></section></div>;
}

export function Toast({ message, tone = "success", onClose }: { message: string; tone?: "success" | "error" | "warning"; onClose: () => void }) {
  const inferredTone = tone === "success" && /unable|error|failed|rejected|no se pudo|no se puede|não é possível|rechazado|escribe|introduce|iniciar sesión|inicia sessão|add a /i.test(message) ? "error" : tone;
  const styles = {
    success: { title: "Éxito", shell: "border-[#bfe6cf] bg-white", icon: "bg-[#e8f5ed] text-[#24714b]", bar: "bg-[#24714b]" },
    error: { title: "Algo salió mal", shell: "border-[#f1c7c7] bg-white", icon: "bg-[#fff0e8] text-[#c94758]", bar: "bg-[#c94758]" },
    warning: { title: "Aviso", shell: "border-[#f0dfaa] bg-white", icon: "bg-[#fff7d8] text-[#896816]", bar: "bg-[#d2a72d]" },
  }[inferredTone];

  useEffect(() => {
    const timer = window.setTimeout(onClose, 4200);
    return () => window.clearTimeout(timer);
  }, [message, onClose]);

  return <div className={`fixed right-4 top-24 z-[100] w-[calc(100vw-2rem)] max-w-[380px] overflow-hidden rounded-2xl border p-4 text-[#182443] shadow-[0_18px_50px_rgba(24,36,67,.16)] ${styles.shell}`} role="status" aria-live="polite">
    <div className="flex items-start gap-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${styles.icon}`}><Icon name={inferredTone === "success" ? "check" : inferredTone === "error" ? "close" : "spark"} size={17} /></span>
      <span className="min-w-0 flex-1"><strong className="block text-sm font-black">{styles.title}</strong><span className="mt-1 block text-xs font-semibold leading-5 text-[#737b90]">{message}</span></span>
      <button type="button" onClick={onClose} aria-label="Cerrar notificación" className="rounded-lg p-1 text-[#9297a4] transition hover:bg-[#f7f1ec] hover:text-[#182443]"><Icon name="close" size={15} /></button>
    </div>
    <span className={`absolute bottom-0 left-0 h-1 w-full origin-left ${styles.bar} animate-[toast-progress_4.2s_linear_forwards]`} />
  </div>;
}

export function Price({ value }: { value: number }) { return <span>{value.toFixed(2).replace(".", ",")} €</span>; }

export function StatusBadge({ children, tone = "green" }: { children: React.ReactNode; tone?: "green" | "amber" | "rose" | "slate" }) {
  const tones = { green: "bg-[#e8f5ed] text-[#24714b]", amber: "bg-[#fff4d7] text-[#896816]", rose: "bg-[#fff0e8] text-[#c94758]", slate: "bg-[#eef0f4] text-[#59627b]" };
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-black ${tones[tone]}`}>{children}</span>;
}
