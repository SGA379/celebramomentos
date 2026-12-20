"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { CartItemThumb } from "@/components/cart-item-visual";
import { Icon } from "@/components/icons";
import { PageIntro, Price, SiteFooter, SiteHeader, StatusBadge, Toast } from "@/components/site";
import { amountUntilFreeShippingCents, getDeliveryPriceCents, qualifiesForFreeShipping } from "@/lib/shipping";
import { describeProductSelection, getCartItemUnitTotal } from "@/lib/cart";
import { DiscountBox } from "@/components/discount-box";
import { LoadingLink } from "@/components/loading-button";
import { useCartQuote } from "@/lib/cart-quote";
import { usePublicSettings } from "@/lib/public-settings";
import { RootState, loadCartItem, removeCartItem, setCartItemQuantity, setDiscountCode } from "@/lib/store";
import { DELIVERY_METHOD, cardSizeText, templates } from "@/lib/data";

export default function CartPage() {
  const router = useRouter();
  const dispatch = useDispatch();
  const cart = useSelector((state: RootState) => state.cart);
  const [toast, setToast] = useState("");
  const items = cart.items;
  const { settings } = usePublicSettings();
  // Server prices win over the snapshot saved in the cart (admin price changes, removed products).
  const quote = useCartQuote(items, cart.discountCode);
  const rows = items.map((item) => {
    const template = templates.find((current) => current.id === item.card.templateId) || templates[0];
    const info = item.product ? describeProductSelection(item.product) : null;
    const line = quote.lines?.[item.id];
    const unitTotal = line?.unitPriceCents !== undefined ? line.unitPriceCents / 100 : getCartItemUnitTotal(item, template.price, settings.cardSizePrices);
    return { item, template, info, name: line?.name || info?.name || item.productName || template.name, detail: line?.detail || info?.detail, unitTotal, error: line?.error };
  });
  const unavailable = rows.filter((row) => row.error).length;
  const merchandiseSubtotal = rows.reduce((sum, row) => sum + (row.error ? 0 : row.unitTotal * row.item.quantity), 0);
  const deliveryMethod = DELIVERY_METHOD;
  // Promotional packs: the saving the server found (every product of a pack is in the cart).
  const bundleSavingsCents = quote.bundleSavingsCents;
  const bundleSavings = bundleSavingsCents / 100;
  const packOf = new Map(quote.bundles.flatMap((group) => group.lineIds.map((id) => [id, group] as const)));
  // Delivery follows what is paid for the products, after the packs.
  const merchandiseCents = Math.round(merchandiseSubtotal * 100) - bundleSavingsCents;
  const freeShipping = qualifiesForFreeShipping(settings.delivery, deliveryMethod, merchandiseCents);
  const missingForFree = amountUntilFreeShippingCents(settings.delivery, deliveryMethod, merchandiseCents);
  const delivery = items[0] ? getDeliveryPriceCents(settings.delivery, deliveryMethod, merchandiseCents) / 100 : 0;
  const subtotal = merchandiseSubtotal - bundleSavings + delivery;
  // The amount comes from the server's verdict on the applied code, never from the browser.
  const verdict = quote.discount;
  const discountValue = verdict?.valid ? Math.min(verdict.discountCents / 100, subtotal) : 0;
  const total = subtotal - discountValue;
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

  const editItem = (id: string) => {
    const item = items.find((current) => current.id === id);
    if (item?.product) {
      const href = describeProductSelection(item.product).editHref;
      // A pack's product is edited inside its pack: same size, and it goes back to the pack afterwards.
      const pack = item.bundle ? `&variant=${encodeURIComponent(item.product.variantId || "")}&bundle=${encodeURIComponent(item.bundle.id)}&component=${encodeURIComponent(item.bundle.itemId)}&instance=${encodeURIComponent(item.bundle.instance)}` : "";
      router.push(href + (href.includes("?") ? "&" : "?") + "edit=" + encodeURIComponent(id) + pack);
      return;
    }
    dispatch(loadCartItem(id));
    const pack = item?.bundle ? `&bundle=${encodeURIComponent(item.bundle.id)}&component=${encodeURIComponent(item.bundle.itemId)}&instance=${encodeURIComponent(item.bundle.instance)}` : "";
    router.push("/customize?edit=" + encodeURIComponent(id) + pack);
  };

  if (items.length === 0) {
    return <><SiteHeader /><main className="bg-[#fffaf5] px-5 py-16 md:py-24"><div className="container"><div className="mx-auto max-w-[580px] rounded-[30px] border border-[#eadbd3] bg-white p-8 text-center shadow-[0_20px_60px_rgba(24,36,67,.06)] sm:p-12"><div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#fff0e8] text-[#ee5264]"><Icon name="bag" size={27} /></div><PageIntro eyebrow="TU SELECCIÓN" title="Tu cesta está esperando" body="Elige una plantilla, personalízala con calma y aquí podrás revisar cada detalle antes del checkout." /><Link href="/templates" className="focus-ring mt-8 inline-flex items-center gap-2 rounded-full bg-[#ee5264] px-6 py-3.5 text-sm font-black text-white hover:bg-[#d83d54]">Ver plantillas <Icon name="arrow" size={16} /></Link></div></div></main><SiteFooter /></>;
  }

  return <><SiteHeader active="" /><main className="bg-[#fffaf5] py-14 md:py-20"><div className="container"><PageIntro eyebrow="CASI ESTÁ" title="Tu selección" body={itemCount === 1 ? "1 artículo personalizado listo para revisar antes del checkout." : itemCount + " artículos personalizados listos para revisar antes del checkout."} /><div className="mt-12 grid gap-7 lg:grid-cols-[1.25fr_.75fr]"><section className="space-y-4">{unavailable > 0 && <p role="alert" className="rounded-2xl border border-[#f3c6c2] bg-[#fff0e8] p-4 text-sm font-bold text-[#c94758]">{unavailable === 1 ? "Un artículo de tu cesta ya no está disponible. Elimínalo para continuar." : `${unavailable} artículos de tu cesta ya no están disponibles. Elimínalos para continuar.`}</p>}{rows.map(({ item, template, info, name, detail, unitTotal, error }) => <article key={item.id} className={`rounded-[24px] border bg-white p-4 sm:p-6 ${error ? "border-[#f3c6c2]" : "border-[#eadbd3]"}`}><div className="flex flex-col gap-5 sm:flex-row"><div className="w-full max-w-[190px] shrink-0 rounded-2xl bg-[#f8efe8] p-3"><CartItemThumb item={item} template={template} faces /></div><div className="flex min-w-0 flex-1 flex-col"><div className="flex items-start justify-between gap-4"><div><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#ee5264]">{info?.eyebrow || template.eyebrow}</p>{item.bundle && <p className="mt-1 inline-flex rounded-full bg-[#fff4d7] px-2.5 py-1 text-[10px] font-black text-[#896816]">Pack «{packOf.get(item.id)?.name || item.bundle.name || "Pack"}»</p>}<h2 className="mt-1 text-xl font-black">{name}</h2><p className="mt-2 text-sm text-[#737b90]">{info ? detail : `${cardSizeText(item.card.size)} · ${item.card.recipientMode === "recipient" ? "Entrega directa al destinatario" : "Entrega a mi dirección"}`}</p>{error && <p className="mt-2 text-xs font-bold text-[#c94758]">{error}</p>}</div><button type="button" onClick={() => editItem(item.id)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#dfd3cc] hover:border-[#ee5264]" aria-label={"Editar " + name}><Icon name="edit" size={15} /></button></div><div className="mt-5 flex flex-wrap gap-2 text-[11px] font-bold text-[#59627b]"><span className="rounded-full bg-[#fff5ef] px-2.5 py-1">{((count) => `${count} ${count === 1 ? "foto" : "fotos"}`)((item.product ? item.product.photos : item.card.photoDataUrls).filter(Boolean).length)}</span></div><div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[#eadbd3] pt-4"><StatusBadge tone="green">Normal · 3–5 días</StatusBadge><div className="flex items-center gap-4">{item.bundle ? <span className="rounded-full border border-[#dfd3cc] px-3 py-1.5 text-xs font-black text-[#59627b]" title="La cantidad la define el pack">× {item.quantity}</span> : <div className="flex items-center rounded-full border border-[#dfd3cc]"><button type="button" onClick={() => dispatch(setCartItemQuantity({ id: item.id, quantity: item.quantity - 1 }))} disabled={item.quantity <= 1} className="h-8 w-8 text-sm font-black text-[#59627b] disabled:opacity-30" aria-label="Reducir cantidad">−</button><span className="w-7 text-center text-sm font-black">{item.quantity}</span><button type="button" onClick={() => dispatch(setCartItemQuantity({ id: item.id, quantity: item.quantity + 1 }))} className="h-8 w-8 text-sm font-black text-[#59627b]" aria-label="Aumentar cantidad">+</button></div>}<span className="font-black">{error ? "—" : <Price value={unitTotal * item.quantity} />}</span><button type="button" onClick={() => { dispatch(removeCartItem(item.id)); setToast("Artículo eliminado de la cesta."); }} className="text-[#9297a4] hover:text-[#ee5264]" aria-label={"Eliminar " + name}><Icon name="trash" size={16} /></button></div></div></div></div></article>)}<Link href="/templates" className="inline-flex items-center gap-2 px-2 pt-2 text-sm font-black text-[#ee5264] hover:text-[#d83d54]"><Icon name="plus" size={15} /> Añadir otro diseño</Link></section><aside className="h-fit rounded-[24px] bg-[#182443] p-6 text-white sm:p-7 lg:sticky lg:top-24"><h2 className="text-xl font-black">Resumen del pedido</h2><div className="mt-6 space-y-4 text-sm"><SummaryRow label={"Diseños personalizados × " + itemCount} value={merchandiseSubtotal} />{quote.bundles.filter((group) => group.complete && group.savingsCents > 0).map((group) => <div key={group.id + group.instance} className="flex justify-between text-[#f8c75e]"><span>Pack «{group.name}»</span><span>−<Price value={group.savingsCents / 100} /></span></div>)}<div className="flex justify-between text-white/70"><span>Entrega normal</span>{delivery ? <Price value={delivery} /> : <span className="font-black text-[#f8c75e]">Gratis</span>}</div></div>{quote.bundles.filter((group) => !group.complete).map((group) => <p key={group.id + group.instance} role="status" className="mt-5 rounded-xl bg-[#fff4d7]/15 px-3 py-2.5 text-xs font-bold leading-5 text-[#f8c75e]">{group.issue === "missing" ? <>El pack «{group.name}» está incompleto: añade los productos que faltan para aplicar su precio especial. <Link href={"/bundles/" + group.id + "?instance=" + encodeURIComponent(group.instance)} className="underline underline-offset-2">Completar pack</Link></> : group.issue === "unavailable" ? <>El pack «{group.name || "Pack"}» ya no está disponible: sus productos se cobran a precio normal.</> : <>El pack «{group.name}» ha cambiado: sus productos se cobran a precio normal. <Link href={"/bundles/" + group.id} className="underline underline-offset-2">Ver pack</Link></>}</p>)}<div className={freeShipping ? "mt-5 flex items-start gap-2 rounded-xl bg-[#24714b]/25 px-3 py-2.5 text-xs font-bold text-[#bde9cc]" : "mt-5 flex items-start gap-2 rounded-xl bg-white/10 px-3 py-2.5 text-xs font-bold text-white/70"}><Icon name="truck" size={15} /><span>{freeShipping ? "Envío gratis aplicado." : missingForFree === null ? "Precio de entrega según el método elegido." : <>Te faltan <Price value={missingForFree / 100} /> en productos para conseguir envío gratis.</>}</span></div><DiscountBox items={items} appliedCode={cart.discountCode} verdict={verdict} onApply={(code) => { dispatch(setDiscountCode(code)); setToast("Descuento aplicado."); }} onRemove={() => { dispatch(setDiscountCode("")); setToast("Código de descuento quitado."); }} />{discountValue > 0 && <div className="mt-3 flex justify-between text-sm text-[#f8c75e]"><span>Descuento {verdict?.code}</span><span>−<Price value={discountValue} /></span></div>}<div className="mt-7 flex justify-between border-t border-white/10 pt-5 text-xl font-black"><span>Total</span><Price value={total} /></div>{unavailable > 0 ? <button type="button" disabled className="mt-6 flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-full bg-[#ee5264] px-5 py-3.5 text-sm font-black text-white opacity-50">Continuar al checkout</button> : <LoadingLink href="/checkout" loadingLabel="Abriendo el checkout…" className="focus-ring mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-[#ee5264] px-5 py-3.5 text-sm font-black text-white transition hover:bg-[#d83d54]">Continuar al checkout <Icon name="arrow" size={16} /></LoadingLink>}{quote.loading && <p className="mt-3 text-center text-[11px] text-white/50">Comprobando precios…</p>}<p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] text-white/50"><Icon name="lock" size={12} /> Pago seguro con tarjeta o PayPal.</p></aside></div></div></main><SiteFooter />{toast && <Toast message={toast} onClose={() => setToast("")} />}</>;
}

function SummaryRow({ label, value }: { label: string; value: number }) {
  return <div className="flex justify-between text-white/70"><span>{label}</span><Price value={value} /></div>;
}
