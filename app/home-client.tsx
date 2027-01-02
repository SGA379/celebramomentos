"use client";

import { usePublicSettings } from "@/lib/public-settings";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CatalogProduct, ProductKind } from "@/lib/products";
import { HOMEPAGE_IMAGE_DEFAULTS, type HomepageImageId, type HomepageImages } from "@/lib/homepage-images";
import { webImage } from "@/lib/web-image";
import Link from "next/link";
import Image from "next/image";
import { useSelector } from "react-redux";
import { Icon } from "@/components/icons";
import { BundlesSection } from "@/components/bundles";
import { CustomerCreationCard } from "@/components/showcase-card";
import type { BundleView } from "@/lib/server/bundles";
import { SiteFooter, SiteHeader, SocialLinks } from "@/components/site";
import { RootState } from "@/lib/store";

type Category = {
  name: string;
  description: string;
  href: string;
  image: string;
  alt?: string;
  accent: string;
  price: string;
  position?: string;
  frameImage?: string;
};

/* Inline-style overlays (not Tailwind classes) so the readability layer is always applied.
   Top is lighter so the photo still shows; the bottom is strong because the text sits there. */
const overlay = (rgb: string) =>
  `linear-gradient(to top, rgba(${rgb},.97) 0%, rgba(${rgb},.92) 30%, rgba(${rgb},.55) 52%, rgba(${rgb},0) 75%)`;

const reviews = [
  {
    name: "Amparo Ferreira",
    photos: [{
      src: "/images/Amparo%20Ferreira.png",
      width: 156,
      height: 196,
      alt: {
        es: "Cuadro personalizado con una fotografía familiar colgado en una pared",
        pt: "Quadro personalizado com uma fotografia de família pendurado na parede",
      },
    }],
    es: {
      quote: "Compré el cuadro pequeño para probar y se lo regalé a mis padres; les encantó. La calidad es mejor de lo que esperaba y es muy fácil de montar. Ahora necesito comprar uno más grande, porque quieren llenar esa pared con fotos nuestras.",
      detail: "Arte de pared",
    },
    pt: {
      quote: "Comprei o quadro pequeno para testar e dei de presente para os meus pais; eles adoraram. A qualidade é melhor do que eu esperava e é muito fácil de montar. Agora preciso comprar um maior, porque eles querem encher aquela parede com fotos nossas.",
      detail: "Arte de parede",
    },
  },
  {
    name: "Jon Ander Irigoyen",
    photos: [{
      src: "/images/Jon%20Ander%20Irigoyen.png",
      width: 152,
      height: 202,
      alt: {
        es: "Imanes personalizados con fotografías colocados en la puerta de un frigorífico",
        pt: "Ímanes personalizados com fotografias colocados na porta de um frigorífico",
      },
    }],
    es: {
      quote: "Los imanes llegaron muy rápido y nos gustan mucho, quedan mejor de lo que nos esperábamos!",
      detail: "Imanes",
    },
    pt: {
      quote: "Os ímãs chegaram bem rápido e nós gostamos muito; ficaram ainda melhores do que esperávamos!",
      detail: "Ímãs",
    },
  },
  {
    name: "Juan José Martínez",
    photos: [{
      src: "/images/Juan%20Jos%C3%A9%20Mart%C3%ADnez.png",
      width: 163,
      height: 217,
      alt: {
        es: "Taza de cerámica personalizada con fotografías sobre una encimera",
        pt: "Caneca de cerâmica personalizada com fotografias sobre uma bancada",
      },
    }],
    es: {
      quote: "Le he Regalado ésta taza a mi padre por su cumpleaños y se ha convertido en su taza favorita, la usa hasta para el agua. La verdad es que ha quedado muy bonita y que tenga el asa coloreada y por dentro también le da un toque bonito.",
      detail: "Tazas de cerámica",
    },
    pt: {
      quote: "Dei esta caneca de presente para o meu pai no aniversário dele, e ela virou a sua caneca favorita; ele a usa até para beber água. A verdade é que ela ficou muito bonita, e o fato de ter a alça colorida — e também a parte interna — dá um toque bem legal.",
      detail: "Canecas de cerâmica",
    },
  },
  {
    name: "Beatriz García",
    photos: [{
      src: "/images/Beatriz%20Garc%C3%ADa.png",
      width: 194,
      height: 291,
      alt: {
        es: "Cuadro personalizado con una fotografía de una pareja en la playa, colgado en un salón",
        pt: "Quadro personalizado com uma fotografia de um casal na praia, pendurado numa sala",
      },
    }],
    es: {
      quote: "Le he Regalado a mi marido por Nuestro aniversario éste cuadro con una foto de nuestra luna de miel. He cogido un tamaño mediano y me gusta mucho como queda en el salón. El material de la madera también y cómo se cuelga también me gusta porque es algo diferente y le da un toque más bohemio.",
      detail: "Arte de pared",
    },
    pt: {
      quote: "Dei de presente ao meu marido, pelo nosso aniversário, este quadro com uma foto da nossa lua de mel. Escolhi um tamanho médio e gostei muito de como ele ficou na sala. Também gostei do material da madeira e da forma como ele é pendurado, pois é algo diferente e dá um toque mais boêmio.",
      detail: "Arte de parede",
    },
  },
  {
    name: "Susana Costa",
    photos: [{
      src: "/images/Susana%20Costa.png",
      width: 162,
      height: 243,
      alt: {
        es: "Tarjeta personalizada con diseño de revista y una fotografía de pareja sobre una mesa",
        pt: "Cartão personalizado em formato de revista com uma fotografia de casal sobre uma mesa",
      },
    }],
    es: {
      quote: "A mi marido le encantó la tarjeta y le pareció muy graciosa. Tiene el formato de la revista Lecturas; quedó muy bonita y es un recuerdo diferente.",
      detail: "Tarjeta personalizada",
    },
    pt: {
      quote: "Meu marido adorou o cartão e achou muito engraçado. É no formato da revista Lecturas; ficou muito bonito e é uma lembrança diferente.",
      detail: "Cartão personalizado",
    },
  },
  {
    name: "Miguel Gonçalves",
    photos: [
      {
        src: "/images/Miguel%20gon%C3%A7alves.png",
        width: 121,
        height: 161,
        alt: {
          es: "Tarjeta personalizada de compromiso con una fotografía de pareja y corazones",
          pt: "Cartão personalizado de noivado com uma fotografia do casal e corações",
        },
      },
      {
        src: "/images/Miguel%20gon%C3%A7alves%202.png",
        width: 144,
        height: 191,
        alt: {
          es: "Tarjeta personalizada de compromiso abierta y colocada sobre una mesa",
          pt: "Cartão personalizado de noivado aberto sobre uma mesa",
        },
      },
    ],
    es: {
      quote: "Le di esta tarjeta a mi novia junto con el anillo de compromiso, ¡y se emocionó aún más con la tarjeta que con el anillo o con la propia propuesta de matrimonio! Es realmente hermosa y llegó muy rápido; es muy original. Volveré a comprar.",
      detail: "Tarjeta personalizada",
    },
    pt: {
      quote: "Dei este cartão à minha namorada junto com o anel de noivado, e ela ficou ainda mais empolgada com o cartão do que com o anel ou com o próprio pedido de casamento! É realmente lindo e chegou bem rápido — muito original. Vou comprar novamente.",
      detail: "Cartão personalizado",
    },
  },
  {
    name: "Virginia Pérez",
    photos: [{
     src: "/images/virginia-perez.jpg",
      width: 150,
      height: 200,
      alt: {
        es: "Funda transparente personalizada para móvil POCO con una fotografía de una perrita",
        pt: "Capa transparente personalizada para telemóvel POCO com uma fotografia de uma cadelinha",
      },
    }],
    es: {
      quote: "He recibido esta funda flexible transparente con la foto de mi perrita para mi móvil POCO y me encanta. La foto tiene un poco de relieve y la calidad es muy buena, con los colores súper nítidos. No me imaginaba que quedaría tan bien. Ahora tengo que comprar fundas con fotos para toda mi familia porque les ha gustado mucho cómo queda, mucho mejor que las de Amazon, con diferencia.",
      detail: "Fundas personalizadas",
    },
    pt: {
      quote: "Recebi esta capa flexível transparente com a foto da minha cadelinha para o meu telemóvel POCO e adorei. A foto tem um ligeiro relevo e a qualidade é muito boa, com cores super nítidas; não imaginava que ficasse tão bom. Agora preciso de comprar capas com fotografias para toda a minha família, porque gostaram muito do resultado — é muito melhor do que as da Amazon, sem dúvida.",
      detail: "Capas personalizadas",
    },
  },
];

// Lowest price per category: catalog products (cheapest size) and, for Cards,
// the cheapest template plus the cheapest card size.
function useCategoryFromPrices(cardSizeFromCents: number) {
  const [prices, setPrices] = useState<Partial<Record<ProductKind, number>>>({});
  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/products", { cache: "no-store" }).then((response) => (response.ok ? response.json() : { products: [] })),
      fetch("/api/templates", { cache: "no-store" }).then((response) => (response.ok ? response.json() : { templates: [] })),
    ]).then(([catalog, cards]: [{ products: CatalogProduct[] }, { templates: { priceCents: number }[] }]) => {
      const next: Partial<Record<ProductKind, number>> = {};
      for (const product of catalog.products) {
        const cents = product.variants.length ? Math.min(...product.variants.map((variant) => variant.priceCents)) : product.basePriceCents;
        next[product.kind] = Math.min(next[product.kind] ?? Infinity, cents);
      }
      if (cards.templates.length) next.POSTCARD = Math.min(next.POSTCARD ?? Infinity, Math.min(...cards.templates.map((template) => template.priceCents)) + cardSizeFromCents);
      if (active) setPrices(next);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [cardSizeFromCents]);
  return prices;
}

// homepageImages: the admin's custom images (admin → Homepage), loaded on the server.
export default function Home({ homepageImages, bundles = [] }: { homepageImages: HomepageImages; bundles?: BundleView[] }) {
  const language = useSelector((state: RootState) => state.language.language);
  const es = language === "es";
  const reviewTrackRef = useRef<HTMLDivElement>(null);
  const moveReviewTrack = (direction: -1 | 1) => {
    const track = reviewTrackRef.current;
    if (track) track.scrollBy({ left: direction * track.clientWidth, behavior: "smooth" });
  };
  const { settings } = usePublicSettings();
  const fromPrices = useCategoryFromPrices(Math.min(...Object.values(settings.cardSizePrices)));
  // "Desde" price of each category, from the products and templates in the database.
  const priceLabel = (kind: ProductKind) => fromPrices[kind] === undefined ? "" : `${es ? "Desde" : "Desde"} ${(fromPrices[kind]! / 100).toFixed(2).replace(".", ",")} €`;
  // The admin's uploaded image for a slot, else the built-in one.
  const img = (id: HomepageImageId) => homepageImages[id] || HOMEPAGE_IMAGE_DEFAULTS[id];
  const imageAlt = (id: HomepageImageId) => {
    const descriptions: Partial<Record<HomepageImageId, { es: string; pt: string }>> = {
      "category.WALL_ART": {
        es: "Tres pósters de arte de pared personalizados con fotos",
        pt: "Três posters de arte de parede personalizados com fotografias",
      },
      "category.MAGNET": {
        es: "Imanes rectangulares personalizados con fotos para nevera",
        pt: "Ímanes retangulares personalizados com fotografias para frigorífico",
      },
      "category.MUG": {
        es: "Taza de cerámica personalizada con foto",
        pt: "Caneca de cerâmica personalizada com fotografia",
      },
      "how.1": {
        es: "Elegir un producto personalizado para empezar",
        pt: "Escolher um produto personalizado para começar",
      },
      "how.2": {
        es: "Subir fotos y escribir un mensaje personalizado",
        pt: "Carregar fotografias e escrever uma mensagem personalizada",
      },
      "how.3": {
        es: "Previsualizar la creación personalizada antes de pedir",
        pt: "Pré-visualizar a criação personalizada antes de encomendar",
      },
      "moments.birthday": {
        es: "Familia celebrando un cumpleaños con un regalo personalizado",
        pt: "Família a celebrar um aniversário com um presente personalizado",
      },
      "moments.family": {
        es: "Recuerdos familiares en fotos personalizadas",
        pt: "Memórias de família em fotografias personalizadas",
      },
      "moments.holidays": {
        es: "Regalos personalizados para Navidad y celebraciones",
        pt: "Presentes personalizados para o Natal e outras celebrações",
      },
      "moments.home": {
        es: "Arte de pared personalizado para decorar el hogar",
        pt: "Arte de parede personalizado para decorar a casa",
      },
      "transform.wall-before": {
        es: "Foto antes de convertirse en arte de pared personalizado",
        pt: "Fotografia antes de se transformar em arte de parede personalizado",
      },
      "transform.wall-after": {
        es: "Arte de pared personalizado hecho con la foto",
        pt: "Arte de parede personalizado criado a partir da fotografia",
      },
      "inspire.sizes": {
        es: "Ideas de tamaños y diseños de arte de pared personalizado",
        pt: "Ideias de tamanhos e designs de arte de parede personalizada",
      },
    };
    const description = descriptions[id];
    return description ? (es ? description.es : description.pt) : "";
  };
  const categories: Category[] = [
    {
      name: es ? "Tarjetas" : "Cartões",
      description: es
        ? "Tradicional, Collage y Magazine con tus fotos y mensaje"
        : "Tradicional, Colagem e Magazine com as tuas fotos e mensagem",
      href: "/templates",
      image: img("category.POSTCARD"),
      accent: "bg-[#fbe7e1]",
      price: priceLabel("POSTCARD"),
    },
    {
      name: es ? "Calendarios" : "Calendários",
      description: es
        ? "Un año entero con una foto para cada mes"
        : "Um ano inteiro com uma fotografia para cada mês",
      href: "/calendars",
      image: img("category.CALENDAR"),
      accent: "bg-[#fff1c7]",
      price: priceLabel("CALENDAR"),
    },
    {
      name: es ? "Arte de pared" : "Arte de parede",
      description: es
        ? "Póster de papel mate clásico con colgador de madera"
        : "Poster em papel mate clássico com suporte de madeira",
      href: "/wall-art",
      image: img("category.WALL_ART"),
      alt: imageAlt("category.WALL_ART"),
      accent: "bg-[#e7f1eb]",
      price: priceLabel("WALL_ART"),
    },
    {
      name: es ? "Imanes" : "Ímanes",
      description: es
        ? "Imanes rectangulares de 7,6 × 5,1 cm con tus fotos"
        : "Ímanes retangulares de 7,6 × 5,1 cm com as tuas fotos",
      href: "/magnets",
      image: img("category.MAGNET"),
      alt: imageAlt("category.MAGNET"),
      accent: "bg-[#e8e7f6]",
      price: priceLabel("MAGNET"),
    },
    {
      name: es ? "Fundas Móvil" : "Capas de telemóvel",
      description: es
        ? "Fundas transparentes o resistentes con tu foto"
        : "Capas transparentes ou resistentes com a tua foto",
      href: "/phone-cases",
      image: img("category.PHONE_CASE"),
      accent: "bg-[#f4e8df]",
      price: priceLabel("PHONE_CASE"),
    },
    {
      name: es ? "Tazas" : "Canecas",
      description: es
        ? "Taza de cerámica prémium con tus fotos favoritas"
        : "Caneca de cerâmica premium com as tuas fotos favoritas",
      href: "/mugs",
      image: img("category.MUG"),
      alt: imageAlt("category.MUG"),
      accent: "bg-[#fff2e8]",
      price: priceLabel("MUG"),
    },
  ];
  const moments = [
    {
      icon: "gift",
      title: es ? "Cumpleaños" : "Aniversários",
      body: es
        ? "Tarjetas de cumpleaños especiales y regalos que sí guardarán."
        : "Um cartão ou presente que vão guardar.",
      tile: "bg-[#fde8e4] text-[#ee5264]",
      glow: "bg-[#ee5264]/15",
      span: "lg:col-span-2",
      image: img("moments.birthday"),
      alt: imageAlt("moments.birthday"),
      overlay: overlay("255,247,245"),
    },
    {
      icon: "users",
      title: es ? "Recuerdos familiares" : "Memórias de família",
      body: es
        ? "Tus personas favoritas, siempre cerca."
        : "As tuas pessoas favoritas, sempre por perto.",
      tile: "bg-[#e3f1e9] text-[#2f7d57]",
      glow: "bg-[#2f7d57]/15",
      span: "lg:col-span-2",
      image: img("moments.family"),
      alt: imageAlt("moments.family"),
      overlay: overlay("244,250,246"),
    },
    {
      icon: "heart",
      title: es ? "Aniversarios" : "Datas especiais",
      body: es
        ? "Celebra vuestra historia a vuestra manera."
        : "Celebra a vossa história à vossa maneira.",
      detail: es
        ? "Si buscas regalos personalizados para San Valentín, crea una tarjeta, un calendario o una taza con vuestras fotos y un mensaje escrito por ti."
        : undefined,
      tile: "bg-[#efe7f9] text-[#7a52c7]",
      glow: "bg-[#7a52c7]/15",
      span: "lg:col-span-2",
      image: img("moments.anniversary"),
      alt: imageAlt("moments.anniversary"),
      overlay: overlay("250,247,253"),
    },
    {
      icon: "tree",
      title: es ? "Navidad y celebraciones" : "Natal e celebrações",
      body: es
        ? "Regalos hechos con los recuerdos que amas."
        : "Presentes feitos com as memórias que amas.",
      tile: "bg-[#fff1c7] text-[#b7791f]",
      glow: "bg-[#f2af27]/20",
      span: "lg:col-span-3",
      image: img("moments.holidays"),
      alt: imageAlt("moments.holidays"),
      overlay: overlay("255,253,244"),
    },
    {
      icon: "home",
      title: es ? "Para tu hogar" : "Para a tua casa",
      body: es
        ? "Llena tus paredes de vida y significado."
        : "Enche as tuas paredes de vida e significado.",
      tile: "bg-[#e4e6f7] text-[#4b52b8]",
      glow: "bg-[#4b52b8]/15",
      span: "sm:col-span-2 lg:col-span-3",
      image: img("moments.home"),
      alt: imageAlt("moments.home"),
      overlay: overlay("244,245,253"),
    },
  ];

  return (
    <>
      <SiteHeader />
      <main>
        <section
          id="top"
          className="relative overflow-hidden border-b border-[#ebdfd6] bg-[#fffaf5]"
        >
          <div className="absolute -left-24 bottom-0 h-72 w-72 rounded-full bg-[#ee5264]/10 blur-3xl" />
          <div className="absolute -right-20 top-0 h-80 w-80 rounded-full bg-[#f8c75e]/15 blur-3xl" />
          <div className="container grid items-center gap-12 py-14 md:py-20 lg:grid-cols-[.9fr_1.1fr] lg:gap-16 lg:py-24">
            <div className="relative z-10 max-w-[600px]">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#f0d3c9] bg-white px-4 py-2 text-[10px] font-black uppercase tracking-[.2em] text-[#ee5264] shadow-sm">
                <MomentIcon name="sparkles" size={14} />
                {es
                  ? "TUS RECUERDOS, HECHOS REGALO"
                  : "AS TUAS MEMÓRIAS, FEITAS PRESENTE"}
              </span>
              <h1 className="serif mt-6 text-[46px] font-bold leading-[1] tracking-[-.05em] text-[#182443] sm:text-[58px] lg:text-[60px]">
                {es ? (
                  <>
                    Regalos personalizados con fotos para cada ocasión
                  </>
                ) : (
                  <>
                    Torna-o pessoal.
                    <br />
                    <span className="text-[#ee5264]">Torna-o teu.</span>
                  </>
                )}
              </h1>
              <p className="mt-6 max-w-[500px] text-[17px] leading-8 text-[#68718a]">
                {es
                  ? "Convierte tus fotos favoritas y palabras especiales en regalos personalizados, recuerdos y cosas bonitas para tu hogar."
                  : "Transforma as tuas fotografias favoritas e palavras especiais em presentes personalizados, recordações e coisas bonitas para a tua casa."}
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/templates"
                  className="focus-ring inline-flex items-center justify-center gap-3 rounded-full bg-[#ee5264] px-7 py-4 text-sm font-black text-white shadow-lg shadow-[#ee5264]/25 transition hover:-translate-y-0.5 hover:bg-[#d83d54]"
                >
                  {es ? "Crea el tuyo" : "Cria o teu"}
                  <Icon name="arrow" size={17} />
                </Link>
                <a
                  href="#categories"
                  className="focus-ring inline-flex items-center justify-center rounded-full border border-[#d9cbc4] bg-white px-7 py-4 text-sm font-black text-[#182443] transition hover:border-[#ee5264]"
                >
                  {es ? "Ver todos los productos" : "Ver todos os produtos"}
                </a>
              </div>
              <div className="mt-10 flex flex-wrap gap-x-7 gap-y-4 border-t border-[#ecdcd3] pt-7">
                {[
                  {
                    icon: "camera",
                    label: es ? "Sube tu foto" : "Carrega a fotografia",
                  },
                  {
                    icon: "pen",
                    label: es ? "Añade tu mensaje" : "Adiciona a mensagem",
                  },
                  {
                    icon: "sparkles",
                    label: es ? "Crea algo único" : "Cria algo único",
                  },
                ].map((item) => (
                  <span key={item.icon} className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-[#ee5264] shadow-sm ring-1 ring-[#eadbd3]">
                      <MomentIcon name={item.icon} size={19} />
                    </span>
                    <span className="text-[13px] font-black text-[#182443]">
                      {item.label}
                    </span>
                  </span>
                ))}
              </div>
            </div>
            <div className="relative">
              <div className="absolute -inset-5 rotate-2 rounded-[34px] bg-[#f4d4c7]" />
              <div className="relative overflow-hidden rounded-[28px] border-[10px] border-white shadow-2xl shadow-[#8a564c]/20">
                <img
                  src={webImage(img("hero"))}
                  alt={
                    es
                      ? "Tarjeta, cuadro, calendario, funda, taza e imanes personalizados"
                      : "Cartão, quadro, calendário, capa, caneca e ímanes personalizados"
                  }
                  className="aspect-[3/2] h-full w-full object-cover"
                />
              </div>
              <div className="float absolute -bottom-5 -left-3 rounded-2xl bg-white px-5 py-3.5 card-shadow sm:left-6">
                <p className="text-[10px] font-black uppercase tracking-wider text-[#ee5264]">
                  {es ? "CREADO POR TI" : "CRIADO POR TI"}
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-sm font-black">
                  {es ? "Único, como ellos" : "Único, como eles"}
                  <span className="text-[#ee5264]">
                    <MomentIcon name="heart" size={15} filled />
                  </span>
                </p>
              </div>
            </div>
          </div>
        </section>

        <section
          id="categories"
          className="scroll-mt-28 bg-white py-16 md:py-24"
        >
          <div className="container">
            <SectionHeading
              eyebrow={es ? "¿QUÉ PUEDES CREAR?" : "O QUE PODES CRIAR?"}
              title={
                es
                  ? "Tus fotos pueden convertirse en mucho más"
                  : "As tuas fotografias podem tornar-se muito mais"
              }
              body={
                es
                  ? "Elige una idea. Después añade tus recuerdos y hazla completamente tuya."
                  : "Escolhe uma ideia. Depois adiciona as tuas memórias e torna-a completamente tua."
              }
            />

            <div className="mx-auto mt-14 grid max-w-[1180px] gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8">
              {categories.map((category) => (
                <Link
                  key={category.href}
                  href={category.href}
                  className="group focus-ring flex flex-col overflow-hidden rounded-[28px] border border-[#eadbd3] bg-white shadow-sm transition duration-300 hover:-translate-y-2 hover:border-[#ee5264]/40 hover:shadow-2xl hover:shadow-[#8a564c]/15"
                >
                  {/* Image */}
                  <div
                    className={`relative aspect-[4/3] overflow-hidden ${category.accent}`}
                  >
                    {category.frameImage ? (
                      <>
                        <img
                          src={webImage(category.image)}
                          loading="lazy"
                          decoding="async"
                          alt={category.alt ?? ""}
                          className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-105"
                          style={{ objectPosition: category.position }}
                        />
                        <img
                          src={category.frameImage}
                          alt=""
                          className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-105"
                        />
                      </>
                    ) : (
                      <img
                        src={webImage(category.image)}
                        loading="lazy"
                        decoding="async"
                        alt={category.alt ?? ""}
                        className={`h-full w-full object-cover transition duration-700 group-hover:scale-105 ${
                          // The built-in phone case image is a collage that needs the zoom; an uploaded image is shown as is.
                          category.href === "/phone-cases" && category.image === HOMEPAGE_IMAGE_DEFAULTS["category.PHONE_CASE"] ? "scale-[2.15]" : ""
                        }`}
                        style={{ objectPosition: category.position }}
                      />
                    )}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#182443]/15 via-transparent to-transparent" />
                    {category.price && <span className="absolute right-4 top-4 rounded-full bg-white/95 px-4 py-1.5 text-sm font-black text-[#182443] shadow-lg shadow-black/10 backdrop-blur">
                      {category.price}
                    </span>}
                  </div>

                  {/* Content */}
                  <div className="flex flex-1 flex-col p-7 lg:p-8">
                    <h3 className="serif text-2xl font-bold tracking-[-.02em] text-[#182443] lg:text-[26px]">
                      {category.name}
                    </h3>
                    <p className="mt-3 flex-1 text-[15px] leading-6 text-[#68718a]">
                      {category.description}
                    </p>

                    <div className="mt-6 flex items-center justify-between border-t border-[#f0e4dc] pt-5">
                      <span className="text-sm font-black text-[#ee5264]">
                        Personalizar
                      </span>
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#fff0e8] text-[#ee5264] transition duration-300 group-hover:translate-x-1 group-hover:bg-[#ee5264] group-hover:text-white">
                        <Icon name="arrow" size={17} />
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* The packs on sale, part of the shop ("Tienda" in the menu opens the categories just above). */}
        <BundlesSection bundles={bundles} language={language} />

        <section
          id="how"
          className="scroll-mt-28 border-y border-[#ebdfd6] bg-[#fff7f1] py-16 md:py-24"
        >
          <div className="container">
            <SectionHeading
              eyebrow={es ? "ASÍ DE FÁCIL" : "É ASSIM TÃO FÁCIL"}
              title={
                es
                  ? "Crea algo personal en 3 pasos"
                  : "Cria algo pessoal em 3 passos"
              }
              body={
                es
                  ? "Tú pones los recuerdos. Nosotros hacemos que el proceso sea sencillo."
                  : "Tu trazes as memórias. Nós tornamos o processo simples."
              }
            />

            <ol className="relative mx-auto mt-14 grid max-w-[1180px] gap-6 md:grid-cols-3 lg:gap-8">
              <div className="pointer-events-none absolute left-[17%] right-[17%] top-[72px] hidden border-t-2 border-dashed border-[#e6b8ac] md:block" />
              {[
                {
                  number: "01",
                  icon: "grid",
                  title: es ? "Elige tu producto" : "Escolhe o produto",
                  body: es
                    ? "Empieza por una tarjeta, arte de pared, imanes, calendario, taza o funda."
                    : "Começa por um cartão, arte de parede, ímanes, calendário, caneca ou capa.",
                  tile: "bg-[#fde8e4] text-[#ee5264]",
                  glow: "bg-[#ee5264]/15",
                  image: img("how.1"),
                  alt: imageAlt("how.1"),
                  overlay: overlay("255,249,246"),
                  watermark: "text-[#ee5264]/20",
                },
                {
                  number: "02",
                  icon: "image",
                  title: es
                    ? "Añade fotos y palabras"
                    : "Adiciona fotos e palavras",
                  body: es
                    ? "Sube tus imágenes favoritas y escribe tu propio mensaje."
                    : "Carrega as imagens favoritas e escreve a tua mensagem.",
                  tile: "bg-[#e3f1e9] text-[#2f7d57]",
                  glow: "bg-[#2f7d57]/15",
                  image: img("how.2"),
                  alt: imageAlt("how.2"),
                  overlay: overlay("243,249,245"),
                  watermark: "text-[#2f7d57]/20",
                },
                {
                  number: "03",
                  icon: "package",
                  title: es ? "Previsualiza y pide" : "Vê e encomenda",
                  body: es
                    ? "Comprueba tu creación y nosotros nos encargamos del resto."
                    : "Confere a tua criação e nós tratamos do resto.",
                  tile: "bg-[#efe7f9] text-[#7a52c7]",
                  glow: "bg-[#7a52c7]/15",
                  image: img("how.3"),
                  alt: imageAlt("how.3"),
                  overlay: overlay("249,245,253"),
                  watermark: "text-[#7a52c7]/20",
                },
              ].map((step) => (
                <li
                  key={step.number}
                  className="group relative z-10 flex min-h-[340px] flex-col justify-between overflow-hidden rounded-[28px] border border-[#eadbd3] p-8 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-[#8a564c]/15 lg:p-10"
                >
                  {/* Photo background + readability overlay */}
                  <div className="absolute inset-0 overflow-hidden">
                    <img
                      src={webImage(step.image)}
                      loading="lazy"
                      decoding="async"
                      alt={step.alt}
                      className="h-full w-full object-cover transition duration-700 group-hover:scale-105"
                    />
                    <div
                      className="absolute inset-0"
                      style={{ background: step.overlay }}
                    />
                  </div>

                  <div
                    className={`pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full blur-3xl transition duration-500 group-hover:scale-125 ${step.glow}`}
                  />
                  <span
                    className={`serif pointer-events-none absolute right-7 top-5 text-[84px] font-bold leading-none tracking-[-.05em] ${step.watermark}`}
                  >
                    {step.number}
                  </span>

                  <span
                    className={`relative z-10 flex h-[72px] w-[72px] items-center justify-center rounded-[22px] shadow-sm ring-1 ring-black/5 transition duration-300 group-hover:scale-105 ${step.tile}`}
                  >
                    <MomentIcon name={step.icon} size={34} />
                  </span>

                  <div className="relative z-10 mt-16">
                    <h3 className="serif text-2xl font-bold tracking-[-.02em] text-[#182443] lg:text-[28px]">
                      {step.title}
                    </h3>
                    <p className="mt-2 max-w-[340px] text-[15px] font-semibold leading-6 text-[#3f4863]">
                      {step.body}
                    </p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mx-auto mt-10 flex max-w-[900px] flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-full border border-[#eadbd3] bg-white px-6 py-4 text-[11px] font-black uppercase tracking-[.12em] text-[#59627b] shadow-sm">
              {(es
                ? ["Elige", "Sube", "Personaliza", "Previsualiza", "Pide"]
                : [
                    "Escolhe",
                    "Carrega",
                    "Personaliza",
                    "Pré-visualiza",
                    "Encomenda",
                  ]
              ).map((label, index, all) => (
                <span key={label} className="flex items-center gap-3">
                  <span>{label}</span>
                  {index < all.length - 1 && (
                    <span className="text-[#ee5264]">→</span>
                  )}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section id="moments" className="bg-white py-16 md:py-24">
          <div className="container">
            <SectionHeading
              eyebrow={es ? "HECHO PARA EMOCIONAR" : "FEITO PARA EMOCIONAR"}
              title={
                es
                  ? "Para los momentos que importan"
                  : "Para os momentos que importam"
              }
              body={
                es
                  ? "No es solo lo que regalas. Es todo lo que ese recuerdo significa."
                  : "Não é apenas o que ofereces. É tudo o que essa memória significa."
              }
            />

            <div className="mx-auto mt-14 grid max-w-[1180px] gap-6 sm:grid-cols-2 lg:grid-cols-6 lg:gap-8">
              {moments.map((moment) => (
                <article
                  key={moment.title}
                  className={`group relative flex min-h-[320px] flex-col justify-between overflow-hidden rounded-[28px] border border-[#eadbd3] p-8 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-[#8a564c]/15 lg:p-10 ${moment.span}`}
                >
                  {/* Photo background + readability overlay */}
                  <div className="absolute inset-0 overflow-hidden">
                    <img
                      src={webImage(moment.image)}
                      loading="lazy"
                      decoding="async"
                      alt={moment.alt}
                      className="h-full w-full object-cover transition duration-700 group-hover:scale-105"
                    />
                    <div
                      className="absolute inset-0"
                      style={{ background: moment.overlay }}
                    />
                  </div>

                  <div
                    className={`pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full blur-3xl transition duration-500 group-hover:scale-125 ${moment.glow}`}
                  />
                  <div className="pointer-events-none absolute -bottom-8 -right-6 opacity-[.06] transition duration-500 group-hover:opacity-[.1] group-hover:-rotate-6">
                    <MomentIcon name={moment.icon} size={190} stroke={1.2} />
                  </div>

                  <span
                    className={`relative z-10 flex h-[68px] w-[68px] items-center justify-center rounded-[20px] shadow-sm ring-1 ring-black/5 transition duration-300 group-hover:scale-105 ${moment.tile}`}
                  >
                    <MomentIcon name={moment.icon} size={32} />
                  </span>

                  <div className="relative z-10 mt-16">
                    <h3 className="serif text-2xl font-bold tracking-[-.02em] text-[#182443] lg:text-[28px]">
                      {moment.title}
                    </h3>
                    <p className="mt-2 max-w-[380px] text-[15px] font-semibold leading-6 text-[#3f4863]">
                      {moment.body}
                    </p>
                    {moment.detail && (
                      <p className="mt-2 max-w-[380px] text-[15px] font-semibold leading-6 text-[#3f4863]">
                        {moment.detail}
                      </p>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 3 Visual Categories Section — client images */}
        <section id="visual-categories" className="bg-[#fffaf5] py-16 md:py-24">
          <div className="container">
            <SectionHeading
              eyebrow={es ? "INSPÍRATE" : "INSPIRA-TE"}
              title={
                es
                  ? "Ideas para tu próximo regalo"
                  : "Ideias para o teu próximo presente"
              }
              body={
                es
                  ? "De la foto a algo que se puede tocar, colgar y recordar para siempre."
                  : "Da fotografia a algo que se pode tocar, pendurar e recordar para sempre."
              }
            />
            <div className="mx-auto mt-14 grid max-w-[1180px] gap-6 sm:grid-cols-3 lg:gap-8">
              <Link
                href="/wall-art"
                className="group focus-ring relative overflow-hidden rounded-[28px] shadow-sm transition duration-300 hover:-translate-y-2 hover:shadow-2xl hover:shadow-[#8a564c]/20"
              >
                <div className="relative aspect-[3/4] overflow-hidden">
                  <img
                    src={webImage(img("inspire.single"))}
                    loading="lazy"
                    decoding="async"
                    alt={
                      es
                        ? "Arte de pared personalizada — póster enmarcado"
                        : "Arte de parede personalizada — poster emoldurado"
                    }
                    className="h-full w-full object-cover transition duration-700 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#182443]/80 via-[#182443]/20 to-transparent" />
                  <div className="absolute bottom-0 left-0 right-0 p-6">
                    <p className="text-[10px] font-black uppercase tracking-[.18em] text-[#f8c75e]">
                      {es ? "ARTE DE PARED" : "ARTE DE PAREDE"}
                    </p>
                    <h3 className="serif mt-2 text-2xl font-bold text-white">
                      {es
                        ? "Tus fotos, enmarcadas para siempre"
                        : "As tuas fotos, emolduradas para sempre"}
                    </h3>
                    <span className="mt-3 inline-flex items-center gap-2 text-xs font-black text-white/80 transition group-hover:text-[#f8c75e]">
                      {es ? "Personalizar" : "Personalizar"}{" "}
                      <Icon name="arrow" size={13} />
                    </span>
                  </div>
                </div>
              </Link>

              <Link
                href="/wall-art"
                className="group focus-ring relative overflow-hidden rounded-[28px] shadow-sm transition duration-300 hover:-translate-y-2 hover:shadow-2xl hover:shadow-[#8a564c]/20"
              >
                <div className="relative aspect-[3/4] overflow-hidden">
                  <img
                    src={webImage(img("inspire.sizes"))}
                    loading="lazy"
                    decoding="async"
                    alt={imageAlt("inspire.sizes")}
                    className="h-full w-full object-cover transition duration-700 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#182443]/80 via-[#182443]/20 to-transparent" />
                  <div className="absolute bottom-0 left-0 right-0 p-6">
                    <p className="text-[10px] font-black uppercase tracking-[.18em] text-[#f8c75e]">
                      {es ? "DIFERENTES TAMAÑOS" : "DIFERENTES TAMANHOS"}
                    </p>
                    <h3 className="serif mt-2 text-2xl font-bold text-white">
                      {es
                        ? "Del más pequeño al más grande, tú eliges el tamaño"
                        : "Do mais pequeno ao maior, tu escolhes o tamanho"}
                    </h3>
                    <span className="mt-3 inline-flex items-center gap-2 text-xs font-black text-white/80 transition group-hover:text-[#f8c75e]">
                      {es ? "Elegir tamaño" : "Escolher tamanho"}{" "}
                      <Icon name="arrow" size={13} />
                    </span>
                  </div>
                </div>
              </Link>

              <Link
                href="/templates"
                className="group focus-ring relative overflow-hidden rounded-[28px] shadow-sm transition duration-300 hover:-translate-y-2 hover:shadow-2xl hover:shadow-[#8a564c]/20"
              >
                <div className="relative aspect-[3/4] overflow-hidden">
                  <img
                    src={webImage(img("inspire.gifts"))}
                    loading="lazy"
                    decoding="async"
                    alt={
                      es
                        ? "Productos personalizados — tarjetas, tazas, calendarios, imanes, fundas"
                        : "Produtos personalizados — cartões, canecas, calendários, ímanes, capas"
                    }
                    className="h-full w-full object-cover transition duration-700 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#182443]/80 via-[#182443]/20 to-transparent" />
                  <div className="absolute bottom-0 left-0 right-0 p-6">
                    <p className="text-[10px] font-black uppercase tracking-[.18em] text-[#f8c75e]">
                      {es ? "REGALOS" : "PRESENTES"}
                    </p>
                    <h3 className="serif mt-2 text-2xl font-bold text-white">
                      {es
                        ? "Mucho más que una foto"
                        : "Muito mais do que uma fotografia"}
                    </h3>
                    <span className="mt-3 inline-flex items-center gap-2 text-xs font-black text-white/80 transition group-hover:text-[#f8c75e]">
                      {es ? "Explorar todo" : "Explorar tudo"}{" "}
                      <Icon name="arrow" size={13} />
                    </span>
                  </div>
                </div>
              </Link>
            </div>
          </div>
        </section>

        <section
          id="transformations"
          className="scroll-mt-28 border-y border-[#ebdfd6] bg-[#182443] py-16 text-white md:py-24"
        >
          <div className="container">
            <SectionHeading
              dark
              eyebrow={
                es
                  ? "TU FOTO. TUS PALABRAS. TU HISTORIA."
                  : "A TUA FOTO. AS TUAS PALAVRAS. A TUA HISTÓRIA."
              }
              title={
                es
                  ? "Mira cómo un recuerdo cobra vida"
                  : "Vê como uma memória ganha vida"
              }
              body={
                es
                  ? "Cada creación empieza con algo que ya es importante para ti."
                  : "Cada criação começa com algo que já é importante para ti."
              }
            />

            <div className="mx-auto mt-14 grid max-w-[1180px] gap-6 md:grid-cols-2 lg:gap-8">
              <Transformation
                before={img("transform.wall-before")}
                after={img("transform.wall-after")}
                beforeAlt={imageAlt("transform.wall-before")}
                afterAlt={imageAlt("transform.wall-after")}
                label={
                  es
                    ? "Tu foto → arte de pared personalizada"
                    : "A tua foto → arte de parede personalizada"
                }
              />
              <Transformation
                before={img("transform.card-before")}
                after={img("transform.card-after")}
                label={
                  es
                    ? "Tu foto + tu mensaje → una tarjeta única"
                    : "A tua foto + a tua mensagem → um cartão único"
                }
              />
            </div>
          </div>
        </section>

        <section id="story" className="scroll-mt-28 bg-white py-16 md:py-24">
          <div className="container">
            <div className="mx-auto max-w-[760px] text-center">
              <h2 className="serif text-4xl font-bold tracking-[-.04em] text-[#182443] sm:text-5xl">
                {es
                  ? "Celebra momentos. Crea recuerdos."
                  : "Celebra momentos. Cria memórias."}
              </h2>
            </div>

            <div className="mx-auto mt-10 max-w-[760px] space-y-5 text-center text-base leading-8 text-[#68718a]">
              <p>
                {es ? (
                  <>
                    En{" "}
                    <strong className="font-black text-[#182443]">
                      Celebra Momentos
                    </strong>{" "}
                    creemos que los momentos especiales merecen ser recordados
                    de una forma especial.
                  </>
                ) : (
                  <>
                    Na{" "}
                    <strong className="font-black text-[#182443]">
                      Celebra Momentos
                    </strong>{" "}
                    acreditamos que os momentos especiais merecem ser recordados
                    de forma especial.
                  </>
                )}
              </p>
              <p>
                {es ? (
                  <>
                    Una sonrisa, un cumpleaños, una fecha importante, una
                    persona que quieres o simplemente ese recuerdo que te hace
                    feliz. Transformamos tus fotos, tus palabras y tus ideas en
                    productos personalizados para{" "}
                    <strong className="font-black text-[#182443]">
                      regalar, decorar y conservar
                    </strong>
                    .
                  </>
                ) : (
                  <>
                    Um sorriso, um aniversário, uma data importante, uma pessoa
                    de quem gostas ou simplesmente aquela memória que te faz
                    feliz. Transformamos as tuas fotografias, as tuas palavras e
                    as tuas ideias em produtos personalizados para{" "}
                    <strong className="font-black text-[#182443]">
                      oferecer, decorar e guardar
                    </strong>
                    .
                  </>
                )}
              </p>
              <p>
                {es ? (
                  <>
                    Creamos{" "}
                    <strong className="font-black text-[#182443]">
                      tarjetas personalizadas, fotos con marcos, imanes y tazas
                    </strong>
                    , diseñados por ti y hechos para cada ocasión.
                  </>
                ) : (
                  <>
                    Criamos{" "}
                    <strong className="font-black text-[#182443]">
                      cartões personalizados, fotografias com molduras, ímanes e
                      canecas
                    </strong>
                    , desenhados por ti e feitos para cada ocasião.
                  </>
                )}
              </p>
            </div>

            <div className="mx-auto mt-12 grid max-w-[1000px] gap-6 md:grid-cols-2 lg:gap-8">
              <article className="relative overflow-hidden rounded-[28px] border border-[#eadbd3] bg-gradient-to-b from-white to-[#fffaf5] p-8 shadow-sm lg:p-10">
                <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#ee5264]/15 blur-3xl" />
                <span className="relative flex h-[68px] w-[68px] items-center justify-center rounded-[20px] bg-[#fde8e4] text-[#ee5264] shadow-sm ring-1 ring-black/5">
                  <MomentIcon name="heart" size={32} />
                </span>
                <h3 className="serif relative mt-7 text-2xl font-bold tracking-[-.02em] text-[#182443] lg:text-[28px]">
                  {es
                    ? "Hecho especialmente para ti"
                    : "Feito especialmente para ti"}
                </h3>
                <div className="relative mt-4 space-y-3 text-[15px] leading-7 text-[#68718a]">
                  <p>
                    {es
                      ? "Porque cada persona, cada historia y cada momento es diferente."
                      : "Porque cada pessoa, cada história e cada momento é diferente."}
                  </p>
                  <p>
                    {es
                      ? "Tú eliges la foto, el mensaje y los detalles. Nosotros nos encargamos de convertirlos en algo único que puedas tener entre tus manos y compartir con las personas que más quieres."
                      : "Tu escolhes a fotografia, a mensagem e os detalhes. Nós tratamos de os transformar em algo único que podes ter nas tuas mãos e partilhar com as pessoas de quem mais gostas."}
                  </p>
                </div>
              </article>

              <article className="relative overflow-hidden rounded-[28px] border border-[#eadbd3] bg-gradient-to-b from-white to-[#fffaf5] p-8 shadow-sm lg:p-10">
                <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#f2af27]/20 blur-3xl" />
                <span className="relative flex h-[68px] w-[68px] items-center justify-center rounded-[20px] bg-[#fff1c7] text-[#b7791f] shadow-sm ring-1 ring-black/5">
                  <MomentIcon name="gift" size={32} />
                </span>
                <h3 className="serif relative mt-7 text-2xl font-bold tracking-[-.02em] text-[#182443] lg:text-[28px]">
                  {es
                    ? "Pequeños detalles, grandes recuerdos"
                    : "Pequenos detalhes, grandes memórias"}
                </h3>
                <div className="relative mt-4 space-y-3 text-[15px] leading-7 text-[#68718a]">
                  <p>
                    {es
                      ? "Un regalo no tiene que ser grande para ser especial."
                      : "Um presente não tem de ser grande para ser especial."}
                  </p>
                  <p>
                    {es ? (
                      <>
                        A veces, una foto, unas palabras o un pequeño detalle
                        son suficientes para decir{" "}
                        <strong className="font-black text-[#182443]">
                          “te quiero”, “feliz cumpleaños”, “gracias” o “me
                          acuerdo de ti”
                        </strong>
                        .
                      </>
                    ) : (
                      <>
                        Por vezes, uma fotografia, algumas palavras ou um
                        pequeno detalhe bastam para dizer{" "}
                        <strong className="font-black text-[#182443]">
                          “amo-te”, “parabéns”, “obrigado” ou “lembro-me de ti”
                        </strong>
                        .
                      </>
                    )}
                  </p>
                  <p>
                    {es ? (
                      <>
                        En{" "}
                        <strong className="font-black text-[#182443]">
                          Celebra Momentos
                        </strong>
                        , queremos ayudarte a convertir esos sentimientos en
                        recuerdos que duren.
                      </>
                    ) : (
                      <>
                        Na{" "}
                        <strong className="font-black text-[#182443]">
                          Celebra Momentos
                        </strong>
                        , queremos ajudar-te a transformar esses sentimentos em
                        memórias que perduram.
                      </>
                    )}
                  </p>
                </div>
              </article>
            </div>

            <p className="serif mx-auto mt-12 flex max-w-[760px] flex-wrap items-center justify-center gap-3 text-center text-2xl font-bold text-[#ee5264] sm:text-3xl">
              {es
                ? "Celebra hoy. Personaliza tu momento. Guárdalo para siempre."
                : "Celebra hoje. Personaliza o teu momento. Guarda-o para sempre."}
              <MomentIcon name="heart" size={28} />
            </p>
          </div>
        </section>

        <section id="made-by-you" className="bg-[#fffaf5] py-16 md:py-24">
          <div className="container">
            <SectionHeading
              eyebrow={es ? "HECHO POR VOSOTROS" : "FEITO POR VOCÊS"}
              title={
                es
                  ? "Creaciones de personas como tú"
                  : "Criações de pessoas como tu"
              }
              body={
                es
                  ? "Ideas reales para cumpleaños, bodas, aniversarios y días que merecen quedarse."
                  : "Ideias reais para aniversários, casamentos e dias que merecem ficar."
              }
            />
            <div className="mx-auto mt-10 grid max-w-[1180px] gap-6 sm:grid-cols-2 lg:grid-cols-3">
              <CustomerCreationCard id="made.graduation" language={language} image={homepageImages["made.graduation"]} />
              <CustomerCreationCard id="made.romantic" language={language} image={homepageImages["made.romantic"]} />
              <CustomerCreationCard id="made.magazine" language={language} image={homepageImages["made.magazine"]} />
            </div>
            <div className="mx-auto mt-10 max-w-[760px] rounded-[28px] border border-[#eadbd3] bg-white p-6 text-center shadow-sm sm:p-9">
              <p className="text-sm font-black sm:text-base">
                {es ? "Comparte tu creación" : "Partilha a tua criação"}{" "}
                <span className="text-[#ee5264]">#CelebraMomentos</span>
              </p>
              <p className="mt-3 text-sm leading-6 text-[#59627b] sm:text-base">
                {es
                  ? "Publica tu creación en Instagram o Facebook, etiquétanos con #CelebraMomentos y consigue un "
                  : "Publica a tua criação no Instagram ou no Facebook, identifica-nos com #CelebraMomentos e recebe "}
                <strong className="text-[#182443]">{es ? "10% de descuento en tu próximo pedido" : "10% de desconto na tua próxima encomenda"}</strong>.
              </p>
              <SocialLinks className="mt-5 justify-center" />
              <p className="mt-5 text-xs leading-5 text-[#7c8191]">
                {es
                  ? "Revisamos cada publicación manualmente. Cuando la hayamos comprobado, te enviaremos tu código de descuento por email. "
                  : "Revemos cada publicação manualmente. Depois de a confirmarmos, enviamos-te o teu código de desconto por email. "}
                <Link href="/contact" className="font-black text-[#ee5264] underline underline-offset-4">
                  {es ? "Envíanos el enlace de tu publicación" : "Envia-nos a ligação da tua publicação"}
                </Link>
                .
              </p>
            </div>
          </div>
        </section>

        <section id="reviews" className="bg-gradient-to-b from-[#fff7f1] via-[#fffaf7] to-[#fff7f1] py-16 md:py-24">
          <div className="container">
            <SectionHeading
              eyebrow={es ? "OPINIONES REALES" : "OPINIÕES REAIS"}
              title={es ? "Lo que dicen nuestros clientes" : "O que dizem os nossos clientes"}
            />

            <div className="mx-auto mt-10 max-w-[1180px]">
              <div
                ref={reviewTrackRef}
                role="region"
                aria-roledescription={es ? "carrusel" : "carrossel"}
                aria-label={es ? "Opiniones de clientes" : "Opiniões dos clientes"}
                tabIndex={0}
                className="focus-ring flex snap-x snap-mandatory gap-5 overflow-x-auto scroll-smooth rounded-[28px] pb-6 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
              {reviews.map((review) => {
                const t = es ? review.es : review.pt;
                const pair = review.photos.length > 1;
                return (
                  <figure
                    key={review.name}
                    className="group flex w-[86%] shrink-0 snap-start flex-col overflow-hidden rounded-[28px] border border-[#eee0d8] bg-white shadow-[0_10px_30px_rgba(80,48,38,.07)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_18px_44px_rgba(80,48,38,.13)] motion-reduce:transform-none md:w-[calc(50%_-_0.625rem)] lg:w-[calc(33.333%_-_0.834rem)]"
                  >
                    {/* Every card has the same frame, and every photo the same 3:4 shape. The photos are
                        small files, so they sit inside the frame over a soft copy of themselves. */}
                    <div className="relative h-[340px] shrink-0 overflow-hidden bg-[#f6ebe4]">
                      <Image
                        src={review.photos[0].src}
                        alt=""
                        aria-hidden="true"
                        fill
                        sizes="64px"
                        className="scale-125 object-cover opacity-60 blur-2xl"
                      />
                      <div className="absolute inset-0 flex items-center justify-center gap-3 px-4 pb-5 pt-14">
                        {review.photos.map((photo) => (
                          <div
                            key={photo.src}
                            className={`relative aspect-[3/4] overflow-hidden rounded-2xl shadow-[0_14px_30px_rgba(40,24,20,.28)] ring-4 ring-white transition duration-500 group-hover:scale-[1.03] motion-reduce:transform-none ${pair ? "w-[calc(50%_-_0.375rem)] max-w-[176px]" : "h-full"}`}
                          >
                            <Image
                              src={photo.src}
                              alt={es ? photo.alt.es : photo.alt.pt}
                              fill
                              sizes="220px"
                              className="object-cover"
                            />
                          </div>
                        ))}
                      </div>
                      <span className="absolute left-4 top-4 rounded-full bg-white/90 px-3.5 py-1.5 text-[11px] font-black text-[#ee5264] shadow-sm backdrop-blur">
                        {t.detail}
                      </span>
                    </div>

                    <div className="flex flex-1 flex-col p-6 sm:p-7">
                      <span className="text-[#ee5264]">
                        <MomentIcon name="quote" size={26} />
                      </span>
                      <blockquote className="mt-4 text-[15px] leading-7 text-[#4f586e]">
                        {t.quote}
                      </blockquote>
                      <figcaption className="mt-auto pt-6">
                        <span className="flex items-center gap-3 border-t border-[#f0e4dc] pt-5">
                          <span aria-hidden="true" className="serif flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ff8a7a] to-[#ee5264] text-base font-bold text-white">
                            {review.name.charAt(0)}
                          </span>
                          <span className="text-sm font-black text-[#182443]">{review.name}</span>
                        </span>
                      </figcaption>
                    </div>
                  </figure>
                );
              })}
              </div>
              <div className="mt-2 flex justify-center gap-3">
                <button
                  type="button"
                  aria-label={es ? "Opiniones anteriores" : "Opiniões anteriores"}
                  onClick={() => moveReviewTrack(-1)}
                  className="focus-ring flex h-12 w-12 items-center justify-center rounded-full border border-[#eadbd3] bg-white text-2xl text-[#182443] shadow-sm transition hover:border-[#182443] hover:bg-[#182443] hover:text-white"
                >
                  <span aria-hidden="true">‹</span>
                </button>
                <button
                  type="button"
                  aria-label={es ? "Opiniones siguientes" : "Opiniões seguintes"}
                  onClick={() => moveReviewTrack(1)}
                  className="focus-ring flex h-12 w-12 items-center justify-center rounded-full border border-[#eadbd3] bg-white text-2xl text-[#182443] shadow-sm transition hover:border-[#182443] hover:bg-[#182443] hover:text-white"
                >
                  <span aria-hidden="true">›</span>
                </button>
              </div>
            </div>

            <div className="mx-auto mt-8 grid max-w-[1180px] gap-6 rounded-[28px] border border-[#eadbd3] bg-white p-6 shadow-sm sm:grid-cols-2 lg:grid-cols-4 lg:p-8">
              {[
                {
                  icon: "eye",
                  label: es
                    ? "Vista previa antes de continuar"
                    : "Pré-visualização antes de continuar",
                },
                {
                  icon: "pen",
                  label: es ? "Personalizado por ti" : "Personalizado por ti",
                },
                {
                  icon: "shield",
                  label: es ? "Preparado con cuidado" : "Preparado com cuidado",
                },
                {
                  icon: "package",
                  label: es ? "Hecho por encargo" : "Feito por encomenda",
                },
              ].map((item) => (
                <span
                  key={item.icon}
                  className="flex items-center gap-4 text-sm font-black text-[#182443]"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#e8f5ed] text-[#24714b]">
                    <MomentIcon name={item.icon} size={22} />
                  </span>
                  {item.label}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-[#fff0e8] py-14 md:py-24">
          <div className="container">
            <div className="relative mx-auto flex max-w-[1180px] flex-col items-center justify-between gap-10 overflow-hidden rounded-[36px] bg-gradient-to-br from-[#f0596b] via-[#ee5264] to-[#d73f55] px-8 py-14 text-center text-white shadow-2xl shadow-[#ee5264]/25 sm:px-14 md:flex-row md:py-16 md:text-left">
              <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-white/10" />
              <div className="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-white/[.07]" />
              <div className="relative max-w-[640px]">
                <p className="text-[10px] font-black uppercase tracking-[.2em] text-white/70">
                  {es
                    ? "UN REGALO QUE SOLO PUEDE SER SUYO"
                    : "UM PRESENTE QUE SÓ PODE SER DELES"}
                </p>
                <h2 className="serif mt-4 text-4xl font-bold leading-[1.05] tracking-[-.03em] sm:text-5xl lg:text-[54px]">
                  {es
                    ? "Regálales algo verdaderamente suyo."
                    : "Oferece algo verdadeiramente deles."}
                </h2>
                <p className="mt-4 text-base leading-7 text-white/85">
                  {es
                    ? "Una foto favorita. Un mensaje especial. Un recuerdo que conservarán."
                    : "Uma fotografia favorita. Uma mensagem especial. Uma memória para guardar."}
                </p>
              </div>
              <Link
                href="/templates"
                className="focus-ring relative inline-flex shrink-0 items-center gap-3 rounded-full bg-white px-8 py-4 text-base font-black text-[#182443] shadow-xl shadow-black/10 transition hover:-translate-y-0.5"
              >
                {es ? "Crear mi regalo personalizado" : "Criar o meu presente"}
                <Icon name="arrow" size={18} />
              </Link>
            </div>
          </div>
        </section>

        <section id="sustainability" className="border-t border-[#ece0d6] bg-white py-16 md:py-24">
          <div className="container">
            <SectionHeading
              eyebrow={es ? "HECHO CON CUIDADO" : "FEITO COM CUIDADO"}
              title={es ? "Bonito para ti, mejor para el planeta" : "Bonito para ti, melhor para o planeta"}
              body={
                es
                  ? "Trabajamos con imprentas que producen bajo pedido y cuidan cada material."
                  : "Trabalhamos com gráficas que produzem por encomenda e cuidam de cada material."
              }
            />
            <ul className="mx-auto mt-10 grid max-w-[1000px] gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {SUSTAINABILITY.map((item) => (
                <li key={item.icon} className="flex gap-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#eef6ef] text-[#2f7d4f]">
                    <MomentIcon name={item.icon} size={21} />
                  </span>
                  <div>
                    <p className="text-sm font-black text-[#182443]">{es ? item.es.title : item.pt.title}</p>
                    <p className="mt-1 text-sm leading-6 text-[#737b90]">{es ? item.es.body : item.pt.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

// Sustainability promises shown at the bottom of the home page. These describe how the
// print shops work, so check them with the shops before changing the wording.
const SUSTAINABILITY = [
  { icon: "package", es: { title: "Hecho bajo pedido", body: "Producimos solo lo que pides: sin stock ni excedentes." }, pt: { title: "Feito por encomenda", body: "Produzimos apenas o que pedes: sem stock nem excedentes." } },
  { icon: "droplet", es: { title: "Impresión al agua", body: "Tintas de base acuosa, sin disolventes agresivos." }, pt: { title: "Impressão à base de água", body: "Tintas à base de água, sem solventes agressivos." } },
  { icon: "tree", es: { title: "Papel de origen responsable", body: "De bosques gestionados de forma sostenible." }, pt: { title: "Papel de origem responsável", body: "De florestas geridas de forma sustentável." } },
  { icon: "leaf", es: { title: "100 % vegano", body: "Sin materiales de origen animal." }, pt: { title: "100 % vegano", body: "Sem materiais de origem animal." } },
  { icon: "recycle", es: { title: "Materiales reciclables", body: "Pensados para reciclarse al final de su vida." }, pt: { title: "Materiais recicláveis", body: "Pensados para serem reciclados no fim de vida." } },
  { icon: "gift", es: { title: "Envío sin plástico", body: "Embalamos sin plásticos de un solo uso." }, pt: { title: "Envio sem plástico", body: "Embalamos sem plásticos de uso único." } },
] as const;

function SectionHeading({
  eyebrow,
  title,
  body,
  dark = false,
}: {
  eyebrow: string;
  title: string;
  body?: string;
  dark?: boolean;
}) {
  return (
    <div className="mx-auto max-w-[880px] text-center">
      <p
        className={`text-[10px] font-black uppercase tracking-[.2em] ${dark ? "text-[#f8c75e]" : "text-[#ee5264]"}`}
      >
        {eyebrow}
      </p>
      <h2
        className={`serif mt-3 text-4xl font-bold tracking-[-.04em] sm:text-5xl ${dark ? "text-white" : "text-[#182443]"}`}
      >
        {title}
      </h2>
      {body && (
        <p
          className={`mx-auto mt-4 max-w-[580px] text-sm leading-6 ${dark ? "text-white/65" : "text-[#737b90]"}`}
        >
          {body}
        </p>
      )}
    </div>
  );
}
function Transformation({
  before,
  after,
  beforeAlt,
  afterAlt,
  label,
}: {
  before: string;
  after: string;
  beforeAlt?: string;
  afterAlt?: string;
  label: string;
}) {
  return (
    <article className="group rounded-[32px] border border-white/10 bg-white/[.06] p-5 shadow-2xl shadow-black/10 transition duration-300 hover:bg-white/[.09] sm:p-8">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-5">
        <div className="relative aspect-square overflow-hidden rounded-[22px] bg-white/10 ring-1 ring-white/10">
          <img src={webImage(before)} loading="lazy" decoding="async" alt={beforeAlt ?? ""} className="h-full w-full object-cover" />
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#f8c75e] text-[#182443] shadow-lg shadow-[#f8c75e]/25 transition duration-300 group-hover:translate-x-0.5">
          <Icon name="arrow" size={18} />
        </span>
        <div className="relative aspect-square overflow-hidden rounded-[22px] bg-white ring-1 ring-white/10">
          <img src={webImage(after)} loading="lazy" decoding="async" alt={afterAlt ?? ""} className="h-full w-full object-cover" />
        </div>
      </div>
      <h3 className="mt-7 text-center text-base font-black">{label}</h3>
    </article>
  );
}
function GalleryTile({
  image,
  label,
  className = "",
}: {
  image: string;
  label: string;
  className?: string;
}) {
  return (
    <figure
      className={`group relative min-h-[190px] overflow-hidden rounded-[22px] ${className}`}
    >
      <img
        src={image}
        alt={label}
        className="absolute inset-0 h-full w-full object-cover object-center transition duration-500 group-hover:scale-105"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#182443]/75 via-transparent to-transparent" />
      <figcaption className="absolute bottom-4 left-4 text-sm font-black text-white">
        {label}
      </figcaption>
    </figure>
  );
}
function MomentIcon({
  name,
  size = 28,
  stroke = 1.7,
  filled = false,
}: {
  name: string;
  size?: number;
  stroke?: number;
  filled?: boolean;
}) {
  const paths: Record<string, ReactNode> = {
    gift: (
      <>
        <rect x="3" y="8" width="18" height="4" rx="1" />
        <path d="M12 8v13" />
        <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
        <path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5" />
      </>
    ),
    users: (
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
    heart: (
      <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
    ),
    tree: (
      <>
        <path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z" />
        <path d="M12 22v-3" />
      </>
    ),
    grid: (
      <>
        <rect width="7" height="7" x="3" y="3" rx="1.5" />
        <rect width="7" height="7" x="14" y="3" rx="1.5" />
        <rect width="7" height="7" x="14" y="14" rx="1.5" />
        <rect width="7" height="7" x="3" y="14" rx="1.5" />
      </>
    ),
    image: (
      <>
        <path d="M16 5h6" />
        <path d="M19 2v6" />
        <path d="M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5" />
        <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
        <circle cx="9" cy="9" r="2" />
      </>
    ),
    package: (
      <>
        <path d="m16 16 2 2 4-4" />
        <path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14" />
        <path d="m7.5 4.27 9 5.15" />
        <polyline points="3.29 7 12 12 20.71 7" />
        <line x1="12" x2="12" y1="22" y2="12" />
      </>
    ),
    camera: (
      <>
        <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
        <circle cx="12" cy="13" r="3" />
      </>
    ),
    droplet: (
      <path d="M12 2.7 6.7 8a7.5 7.5 0 1 0 10.6 0Z" />
    ),
    leaf: (
      <>
        <path d="M11 20A7 7 0 0 1 4 13c0-5.5 4.5-9 16-9 0 10-4.6 14-12 14Z" />
        <path d="M4 21c2.5-5.5 6.5-9 12-11" />
      </>
    ),
    recycle: (
      <>
        <path d="M12 3.5 14.6 8H9.4Z" />
        <path d="M18.6 10.8 21 15h-5.2" />
        <path d="M5.4 10.8 3 15h5.2" />
        <path d="M8.2 20.5h7.6" />
        <path d="M15.8 15v5.5l3.2-3M8.2 15v5.5L5 17.5" />
      </>
    ),
    pen: (
      <>
        <path d="M12 20h9" />
        <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
      </>
    ),
    sparkles: (
      <>
        <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
        <path d="M20 3v4" />
        <path d="M22 5h-4" />
        <path d="M4 17v2" />
        <path d="M5 18H3" />
      </>
    ),
    eye: (
      <>
        <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    shield: (
      <>
        <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
        <path d="m9 12 2 2 4-4" />
      </>
    ),
    quote: (
      <>
        <path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" />
        <path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" />
      </>
    ),
    home: (
      <>
        <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <path d="M9 22V12h6v10" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
