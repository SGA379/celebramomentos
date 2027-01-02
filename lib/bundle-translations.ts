// Portuguese texts of the promotional packs. The admin writes a pack (and its products and sizes) once, in
// Spanish, so the Portuguese version lives here, looked up by the exact Spanish text. A text that is not in the
// list (a new pack, or one the admin has since reworded) is shown as the admin wrote it, never as an outdated
// translation: add its Portuguese version here. Only what is displayed changes; ids, prices, images and links do not.
import type { BundleView } from "@/lib/server/bundles";

const PORTUGUESE: [spanish: string, portuguese: string][] = [
  // Products, their picture descriptions and sizes (sizes written only in numbers read the same in both languages).
  ["Tarjetas personalizadas - Estilo revista", "Cartões personalizados - Estilo revista"],
  ["Tarjetas personalizadas - Estilo collage", "Cartões personalizados - Estilo colagem"],
  ["Tarjetas personalizadas - Estilo tradicional", "Cartões personalizados - Estilo tradicional"],
  ["Tazas de cerámica personalizadas", "Canecas de cerâmica personalizadas"],
  ["Taza de cerámica personalizada con foto", "Caneca de cerâmica personalizada com foto"],
  ["Póster Premium con Marco de Haya, Papel de Calidad de Museo y Listo para Colgar", "Poster Premium com Moldura de Faia, Papel com Qualidade de Museu e Pronto a Pendurar"],
  ["Calendarios de pared personalizados", "Calendários de parede personalizados"],
  ["Calendarios de pared", "Calendários de parede"],
  ["Imanes con tus fotos", "Ímanes com as tuas fotos"],
  ["Imanes de fotos para nevera personalizados", "Ímanes de fotos personalizados para frigorífico"],
  ["Funda rígida personalizada", "Capa rígida personalizada"],
  ["Funda transparente flexible personalizada", "Capa transparente flexível personalizada"],
  ["Funda Cartera personalizada", "Capa carteira personalizada"],
  ["Funda de móvil personalizada con foto", "Capa de telemóvel personalizada com foto"],
  ["Funda transparente flexible", "Capa transparente flexível"],
  ["Funda Cartera", "Capa carteira"],
  ["1 imán", "1 íman"],
  ["3 imanes", "3 ímanes"],
  ["5 imanes", "5 ímanes"],
  ["10 imanes", "10 ímanes"],
  // Packs: name, then description.
  [
    "Pack de 3 Tarjetas Personalizadas | ❤️ Celebra Cada Momento",
    "Pack de 3 Cartões Personalizados | ❤️ Celebra Cada Momento",
  ],
  [
    "Tres tarjetas únicas, tres recuerdos inolvidables. ¡Un pack especial para sorprender a quienes más quieres! Crea tu pack de 3 tarjetas de felicitación totalmente personalizadas y convierte tus mejores fotografías en recuerdos únicos. Elige entre nuestros tres diseños: Revista: Una portada estilo revista con tu foto favorita como protagonista y tres recuerdos especiales en el interior. Collage: Cuatro recuerdos únicos repartidos entre la portada y las páginas interiores, con el marco que tú elijas. Tradicional: Una portada atemporal y elegante, con tu foto y mensaje favorito en el interior. Personaliza cada tarjeta con tus propias fotografías, emojis y textos para crear felicitaciones originales y llenas de emoción.",
    "Três cartões únicos, três recordações inesquecíveis. Um pack especial para surpreender quem mais amas!\n\nCria o teu pack de 3 cartões de felicitações totalmente personalizados e transforma as tuas melhores fotografias em recordações únicas.\n\nEscolhe entre os nossos três designs:\n\nRevista: Uma capa ao estilo de revista com a tua foto favorita como protagonista e três recordações especiais no interior.\n\nColagem: Quatro recordações únicas distribuídas pela capa e pelas páginas interiores, com a moldura que escolheres.\n\nTradicional: Uma capa intemporal e elegante, com a tua foto e mensagem favorita no interior.\n\nPersonaliza cada cartão com as tuas próprias fotografias, emojis e textos para criar felicitações originais e cheias de emoção.",
  ],
  [
    "Pack de 2 Tazas Personalizadas con Foto | ❤️ Dos Sonrisas, Mil Recuerdos",
    "Pack de 2 Canecas Personalizadas com Foto | ❤️ Dois Sorrisos, Mil Recordações",
  ],
  [
    "☕ Dos tazas, dos historias, ¡mil sonrisas\\! ❤️ ¡Hay recuerdos que merecen acompañarte cada día! Convierte tus fotos favoritas en dos tazas únicas, llenas de cariño y momentos especiales. La sonrisa de tu bebé, las travesuras de tu mascota, una foto en pareja o ese instante inolvidable que siempre te hace sonreír. ¡Tú eliges los recuerdos y nosotros les damos vida! 💕 ¿Qué incluye tu pack? - 2 tazas personalizadas con las fotos que tú elijas. - Puedes poner dos fotografías diferentes en cada taza. - Elige el color del asa y del interior de cada una. - 6 colores disponibles: azul, negro, rosa, rojo, verde y amarillo. - ¡Combina los colores como más te guste\\! 🎁 **Un regalo perfecto para compartir** Ideal para parejas, familiares, amigos o para darte un capricho y disfrutar de tus recuerdos favoritos cada mañana. Porque los mejores regalos no son solo objetos... ¡son pequeños momentos de felicidad que nos acompañan cada día! ❤️ ¡Personaliza tus dos tazas y empieza cada mañana con una sonrisa!",
    "☕ Duas canecas, duas histórias, mil sorrisos! ❤️\n\nHá recordações que merecem acompanhar-te todos os dias!\n\nTransforma as tuas fotos favoritas em duas canecas únicas, cheias de carinho e momentos especiais.\n\nO sorriso do teu bebé, as travessuras do teu animal de estimação, uma foto a dois ou aquele instante inesquecível que te faz sempre sorrir. Tu escolhes as recordações e nós damos-lhes vida!\n\n💕 O que inclui o teu pack?\n\n- 2 canecas personalizadas com as fotos que escolheres.\n- Podes colocar duas fotografias diferentes em cada caneca.\n- Escolhe a cor da asa e do interior de cada uma.\n\n- 6 cores disponíveis: azul, preto, rosa, vermelho, verde e amarelo.\n- Combina as cores como mais gostares!\n\n🎁 Um presente perfeito para partilhar\n\nIdeal para casais, familiares, amigos ou para te mimares e desfrutares das tuas recordações favoritas todas as manhãs.\n\nPorque os melhores presentes não são apenas objetos... são pequenos momentos de felicidade que nos acompanham todos os dias!\n\n❤️ Personaliza as tuas duas canecas e começa cada manhã com um sorriso!",
  ],
  [
    "Pack de Póster listo para colgar + Taza con Fotos | ✨ Un detalle para recordar",
    "Pack de Poster pronto a pendurar + Caneca com Fotos | ✨ Um mimo para recordar",
  ],
  [
    "❤️ ¡Un regalo especial, lleno de recuerdos y a un precio irresistible! Convierte tus momentos favoritos en un detalle único con este bonito set personalizado que incluye: 🖼️Póster de 25x25cm con tu foto favorita impresa en papel calidad de museo, con marco de madera de haya bohemio y listo para colgar: transforma tu fotografía favorita en una elegante pieza decorativa de estilo minimalista. ☕ Taza personalizada: disfruta de tu bebida favorita mientras revives tus mejores recuerdos. 📸 Personaliza ambos productos con tus propias fotografías y crea un conjunto único y lleno de significado. ✨ ¡El regalo perfecto para cumpleaños, aniversarios o simplemente para sorprender a alguien especial, sin gastar demasiado!",
    "❤️ Um presente especial, cheio de recordações e a um preço irresistível!\nTransforma os teus momentos favoritos num mimo único com este bonito conjunto personalizado que inclui:\n🖼️Poster de 25x25cm com a tua foto favorita impressa em papel com qualidade de museu, com moldura de madeira de faia em estilo boémio e pronto a pendurar: transforma a tua fotografia favorita numa elegante peça decorativa de estilo minimalista.\n☕ Caneca personalizada: desfruta da tua bebida favorita enquanto revives as tuas melhores recordações.\n📸 Personaliza ambos os produtos com as tuas próprias fotografias e cria um conjunto único e cheio de significado.\n✨ O presente perfeito para dias de anos, aniversários ou simplesmente para surpreender alguém especial, sem gastar demasiado!",
  ],
  [
    "Pack de Póster listo para colgar grande + Taza con tus fotos | 🎁 Pequeños detalles, grandes recuerdos",
    "Pack de Poster grande pronto a pendurar + Caneca com as tuas fotos | 🎁 Pequenos mimos, grandes recordações",
  ],
  [
    "❤️ ¡Un recuerdo especial para decorar y disfrutar cada día! Convierte tus mejores momentos en un regalo único con este precioso set que incluye: 🖼️🖼️Póster de 50x70cm con tu foto favorita impresa en papel calidad de museo, con marco de madera de haya bohemio y listo para colgar: transforma tu fotografía favorita en una elegante pieza decorativa de estilo minimalista. ☕ Taza personalizada: disfruta de tu bebida favorita mientras revives ese momento especial. 📸 Personaliza ambos productos con tus propias fotografías y crea un conjunto lleno de recuerdos. ✨ ¡El regalo perfecto para cumpleaños, aniversarios o cualquier ocasión especial!",
    "❤️ Uma recordação especial para decorar e desfrutar todos os dias!\nTransforma os teus melhores momentos num presente único com este lindo conjunto que inclui:\n🖼️🖼️Poster de 50x70cm com a tua foto favorita impressa em papel com qualidade de museu, com moldura de madeira de faia em estilo boémio e pronto a pendurar: transforma a tua fotografia favorita numa elegante peça decorativa de estilo minimalista.\n☕ Caneca personalizada: desfruta da tua bebida favorita enquanto revives aquele momento especial.\n📸 Personaliza ambos os produtos com as tuas próprias fotografias e cria um conjunto cheio de recordações.\n✨ O presente perfeito para dias de anos, aniversários ou qualquer ocasião especial!",
  ],
  [
    "Pack de Póster listo para colgar+ Taza con tus fotos + Calendario de pared personalizable |❤️ Un año de momentos contigo",
    "Pack de Poster pronto a pendurar + Caneca com as tuas fotos + Calendário de parede personalizável | ❤️ Um ano de momentos contigo",
  ],
  [
    "Tres regalos, mil recuerdos. Hay recuerdos que merecen acompañarnos cada día. ❤️ Sorprende a esa persona especial con un pack lleno de amor y momentos inolvidables. ☕ Una taza personalizada para empezar el día con una sonrisa. 📅 Un calendario con vuestras fotos para disfrutar de vuestros mejores recuerdos durante todo el año. 🖼️ Un precioso arte de pared para decorar vuestro rincón favorito con una fotografía especial. 💕 Tres detalles únicos, una historia que contar: la vuestra. Personalízalos con tus fotografías favoritas y crea un regalo tan especial como la persona que lo recibe. 🎁 Ideal para aniversarios, cumpleaños, San Valentín o simplemente para decir «te quiero».",
    "Três presentes, mil recordações.\nHá recordações que merecem acompanhar-nos todos os dias. ❤️\nSurpreende essa pessoa especial com um pack cheio de amor e momentos inesquecíveis.\n☕ Uma caneca personalizada para começar o dia com um sorriso.\n📅 Um calendário com as vossas fotos para desfrutarem das vossas melhores recordações durante todo o ano.\n🖼️ Uma linda peça de arte de parede para decorar o vosso cantinho favorito com uma fotografia especial.\n💕 Três mimos únicos, uma história para contar: a vossa.\nPersonaliza-os com as tuas fotografias favoritas e cria um presente tão especial como a pessoa que o recebe.\n🎁 Ideal para aniversários, dias de anos, Dia dos Namorados ou simplesmente para dizer «amo-te».",
  ],
  [
    "Pack de 3 imanes de nevera con tus fotos + Taza de cerámica con tus fotos | 🎀 El Detalle Perfecto ✨",
    "Pack de 3 ímanes de frigorífico com as tuas fotos + Caneca de cerâmica com as tuas fotos | 🎀 O Mimo Perfeito ✨",
  ],
  [
    "Pequeños detalles, recuerdos para siempre. Hay regalos que no necesitan ser grandes para emocionar. Este pack está pensado para sorprender a alguien especial con esos momentos que siempre queremos tener cerca. Personaliza una taza con tu fotografía favorita y acompáñala de tres imanes con tus recuerdos más bonitos. ¡Un regalo único, creado especialmente para esa persona! ✨ Ideal para cumpleaños, aniversarios, amigos, parejas y familiares. Porque los mejores regalos son los que tienen una historia detrás.",
    "Pequenos mimos, recordações para sempre.\n\nHá presentes que não precisam de ser grandes para emocionar. Este pack foi pensado para surpreender alguém especial com aqueles momentos que queremos ter sempre por perto.\n\nPersonaliza uma caneca com a tua fotografia favorita e junta-lhe três ímanes com as tuas recordações mais bonitas. Um presente único, criado especialmente para essa pessoa!\n\n✨ Ideal para dias de anos, aniversários, amigos, casais e familiares.\n\nPorque os melhores presentes são os que têm uma história por trás.",
  ],
];

// Spaces and line breaks do not count when looking a text up, so they cannot make a translation go missing.
const key = (text: string) => text.replace(/\s+/g, " ").trim();
const byKey = new Map(PORTUGUESE.map(([spanish, portuguese]) => [key(spanish), portuguese]));
const portuguese = <T extends string | null>(text: T) => (text ? byKey.get(key(text)) ?? text : text) as T;

// A pack with its texts in the language of the site.
export function localizeBundle(bundle: BundleView, es: boolean): BundleView {
  if (es) return bundle;
  return {
    ...bundle,
    name: portuguese(bundle.name),
    description: portuguese(bundle.description),
    items: bundle.items.map((item) => ({ ...item, name: portuguese(item.name), variantName: portuguese(item.variantName), imageAlt: portuguese(item.imageAlt) })),
  };
}
