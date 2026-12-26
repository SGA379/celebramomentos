"use client";

import type { BundleRef } from "./bundles";
import { configureStore, createSlice, Middleware, PayloadAction } from "@reduxjs/toolkit";
import { CARD_SIZE_IDS, DEFAULT_CARD_SIZE, DELIVERY_METHOD, resolveFrameId, type CardSize, type DeliveryMethod, type DesignCategoryId, type RecipientMode } from "./data";
import type { ImageCrop, MugCrops } from "./crop";
import type { PhotoFrame } from "./photo-frame";
import type { StudioProductKind } from "./products";
import { defaultEmojiPosition, type EmojiElement, type EmojiPosition, type EmojiTone } from "./emojis";
import { enqueueCartMutation, isCartSyncReady } from "./cart-sync";

export type CardCustomization = {
    categoryId: DesignCategoryId;
    templateId: string;
    frameId: string | null;
    message: string;
    frontHeadline: string;
    frontSubheadline: string;
    insideLeftText: string;
    insideRightText: string;
    backText: string;
    emoji: string;
    emojiTone: EmojiTone;
    emojiSize: number;
    emojiPosition: EmojiPosition;
    emojiElements: EmojiElement[];
    photoDataUrl: string | null;
    photoDataUrls: (string | null)[];
    photoZoom: number;
    photoPosition: "center" | "top" | "bottom" | "left" | "right";
    size: CardSize;
    delivery: DeliveryMethod;
    recipientMode: RecipientMode;
    magazineDate?: string;
    magazineCategory?: string;
    magazineBadge?: string;
    magazineHeadlineTag?: string;
    magazineFooter?: string;
    // Cover text of Tradicional and Collage cards (the Magazine card ignores these).
    // Scale: 1 is the built-in size. Position: where the text was dragged to, as 0–1
    // fractions of the room left inside the card (so it can never leave the card) plus
    // its width in % of the card; null keeps the template's own place.
    frontTextScale?: number;
    frontTextAlign?: TextAlign;
    frontTextPosition?: TextPosition | null;
    // Set only on the copy sent at checkout: the card pages rendered from this design.
    design?: CardDesign;
};

export type TextAlign = "left" | "center" | "right";
export type TextPosition = { x: number; y: number; w: number };
export const FRONT_TEXT_SCALE = { min: 0.6, max: 2, step: 0.05 } as const;

export type CardDesignSide = "front" | "inside-left" | "inside-right" | "back";
export type CardDesign = { panels: { side: CardDesignSide; url: string; width: number; height: number }[] };

// Studio products (every category except Cards) are admin-created catalog
// products. They reuse the cart line but carry their own options instead of a
// postcard design.
// priceCents, name and detail are display snapshots only; the server always
// recalculates them from the database.
export type CatalogSelection = {
  kind: "CATALOG";
  productKind: StudioProductKind;
  productId: string;
  variantId: string | null;
  options: Record<string, string>;
  photos: (string | null)[];
  name: string;
  detail: string;
  image: string | null;
  // Picture of the finished design as the studio showed it (mug, case, magnets…), captured when it was
  // added to the cart. Display only: print files always come from `photos`.
  preview?: string | null;
  // Mugs use one crop across the complete Printful wrap canvas; both preview angles share it.
  crop?: ImageCrop | null;
  // New mug customizations keep independent framing for the front and back images.
  mugCrops?: MugCrops | null;
  // Calendars: how each photo sits in its frame, in the order of `photos` (cover last). Phone cases: how the photo
  // sits in the print area (photoFrames[0]). Used for the preview and for the print file (lib/photo-frame.ts);
  // missing for products designed before photos could be placed.
  photoFrames?: (PhotoFrame | null)[];
  priceCents: number;
  // Set by the server for fulfilment: the print shop and its SKU for the chosen size.
  provider?: string | null;
  sku?: string | null;
  // Phone cases sold through Printeers: the chosen phone model (a Printeers product) and
  // the crop of cases designed before photoFrames (used only when there is none). printMm is filled in by the server from the Printeers API.
  printeers?: { productReference: string; crop: ImageCrop; printMm?: { width: number; height: number } | null } | null;
  // The customer was warned that a photo is smaller than recommended and confirmed they want it anyway
  // (product studio); the print order is then sent without waiting for an admin.
  qualityAccepted?: boolean;
};
export type ProductSelection = CatalogSelection;

export type CartItem = {
  id: string;
  quantity: number;
  // Set when this line was added for a promotional pack (lib/bundles.ts). The pack's saving is decided by the
  // server from the lines of one pack instance; the browser never sets a price.
  bundle?: BundleRef | null;
  productId?: string | null;
  product?: ProductSelection | null;
  // Cards created from an admin product: display snapshot of the product price/name.
  productPriceCents?: number | null;
  productName?: string | null;
  card: CardCustomization;
};

export type CartItemDraft = Omit<CartItem, "id" | "quantity"> & { id?: string; quantity?: number };

export type CartState = {
  card: CardCustomization;
  items: CartItem[];
  discountCode: string;
  // null means the browser currently holds a guest cart; a customer id means
  // these lines came from that account and must never be merged into another one.
  cartOwnerId: string | null;
  cartSyncStatus: "idle" | "syncing" | "error";
  // True once the cart saved on this device has been loaded (pages that read the draft on first load wait for it).
  hydrated?: boolean;
};

export type LanguageState = { language: "es" | "pt" };

const initialState: CartState = {
  card: {
    categoryId: "especial",
    templateId: "template-3",
    frameId: "floral",
    message: "Enhorabuena",
    frontHeadline: "Enhorabuena",
    frontSubheadline: "",
    insideLeftText: "Escribe aquí tu dedicatoria personal.",
    insideRightText: "Con todo mi cariño.",
    backText: "Hecha especialmente para ti.",
    emoji: "",
    emojiTone: "natural",
    emojiSize: 32,
    emojiPosition: defaultEmojiPosition,
    emojiElements: [],
    photoDataUrl: null,
    photoDataUrls: [null, null, null, null],
    photoZoom: 1,
    photoPosition: "center",
    size: DEFAULT_CARD_SIZE,
    delivery: "standard",
    recipientMode: "recipient",
    magazineDate: "26 SEPTIEMBRE 2026 • Nº 01",
    magazineCategory: "LA NOTICIA DEL DÍA",
    magazineBadge: "¡FELIZ CUMPLEAÑOS!",
    magazineHeadlineTag: "¡Atención!",
    magazineFooter: "ROBERTO GARCÍA CELEBRA CON SU FAMILIA",
    frontTextScale: 1,
    frontTextAlign: "center",
    frontTextPosition: null,
  },
  items: [],
  discountCode: "",
  cartOwnerId: null,
  cartSyncStatus: "idle",
  hydrated: false,
};

const cloneCard = (card: CardCustomization): CardCustomization => ({
  ...card,
  size: (CARD_SIZE_IDS as string[]).includes(card.size) ? card.size : DEFAULT_CARD_SIZE,
  emojiPosition: { ...(card.emojiPosition || defaultEmojiPosition) },
  emojiElements: Array.isArray(card.emojiElements) ? card.emojiElements.map((item) => ({ ...item, position: { ...item.position } })) : [],
  frontTextPosition: card.frontTextPosition ? { ...card.frontTextPosition } : null,
  photoDataUrls: Array.isArray(card.photoDataUrls) ? [...card.photoDataUrls] : [],
});

const cartSlice = createSlice({
  name: "cart",
  initialState,
  reducers: {
    setCardCategory: (state, action: PayloadAction<DesignCategoryId>) => { state.card.categoryId = action.payload; },
    setTemplate: (state, action: PayloadAction<string>) => { state.card.templateId = action.payload; },
    setFrame: (state, action: PayloadAction<string | null>) => { state.card.frameId = action.payload; },
    setMessage: (state, action: PayloadAction<string>) => {
      state.card.message = action.payload;
      state.card.frontHeadline = action.payload;
    },
    setFrontHeadline: (state, action: PayloadAction<string>) => {
      state.card.frontHeadline = action.payload;
      state.card.message = action.payload;
    },
    setFrontSubheadline: (state, action: PayloadAction<string>) => { state.card.frontSubheadline = action.payload; },
    setFrontTextScale: (state, action: PayloadAction<number>) => { state.card.frontTextScale = Math.min(FRONT_TEXT_SCALE.max, Math.max(FRONT_TEXT_SCALE.min, action.payload)); },
    setFrontTextAlign: (state, action: PayloadAction<TextAlign>) => { state.card.frontTextAlign = action.payload; },
    setFrontTextPosition: (state, action: PayloadAction<TextPosition | null>) => { state.card.frontTextPosition = action.payload; },
    setInsideLeftText: (state, action: PayloadAction<string>) => { state.card.insideLeftText = action.payload; },
    setInsideRightText: (state, action: PayloadAction<string>) => { state.card.insideRightText = action.payload; },
    setBackText: (state, action: PayloadAction<string>) => { state.card.backText = action.payload; },
    setEmoji: (state, action: PayloadAction<string>) => { state.card.emoji = action.payload; if (state.card.emojiElements[0]) state.card.emojiElements[0].emoji = action.payload; },
    setEmojiTone: (state, action: PayloadAction<EmojiTone>) => { state.card.emojiTone = action.payload; if (state.card.emojiElements[0]) state.card.emojiElements[0].tone = action.payload; },
    setEmojiSize: (state, action: PayloadAction<number>) => { const size = Math.min(96, Math.max(14, action.payload)); state.card.emojiSize = size; if (state.card.emojiElements[0]) state.card.emojiElements[0].size = size; },
    setEmojiPosition: (state, action: PayloadAction<EmojiPosition>) => { state.card.emojiPosition = action.payload; if (state.card.emojiElements[0]) state.card.emojiElements[0].position = action.payload; },
    addEmojiElement: (state, action: PayloadAction<EmojiElement>) => { state.card.emojiElements.push(action.payload); },
    setEmojiElements: (state, action: PayloadAction<EmojiElement[]>) => { state.card.emojiElements = action.payload; },
    updateEmojiElement: (state, action: PayloadAction<{ id: string; changes: Partial<Omit<EmojiElement, "id">> }>) => { const item = state.card.emojiElements.find((element) => element.id === action.payload.id); if (item) Object.assign(item, action.payload.changes); },
    removeEmojiElement: (state, action: PayloadAction<string>) => { state.card.emojiElements = state.card.emojiElements.filter((element) => element.id !== action.payload); },
    setPhoto: (state, action: PayloadAction<string | null>) => { state.card.photoDataUrl = action.payload; state.card.photoDataUrls[0] = action.payload; },
    setPhotoAt: (state, action: PayloadAction<{ index: number; dataUrl: string | null }>) => { state.card.photoDataUrls[action.payload.index] = action.payload.dataUrl; if (action.payload.index === 0) state.card.photoDataUrl = action.payload.dataUrl; },
    setPhotoSlots: (state, action: PayloadAction<number>) => { state.card.photoDataUrls = Array.from({ length: action.payload }, (_, index) => state.card.photoDataUrls[index] || null); state.card.photoDataUrl = state.card.photoDataUrls[0] || null; },
    setPhotoZoom: (state, action: PayloadAction<number>) => { state.card.photoZoom = action.payload; },
    setPhotoPosition: (state, action: PayloadAction<"center" | "top" | "bottom" | "left" | "right">) => { state.card.photoPosition = action.payload; },
    setSize: (state, action: PayloadAction<CardSize>) => { state.card.size = action.payload; },
    setDelivery: (state, action: PayloadAction<DeliveryMethod>) => { state.card.delivery = action.payload; },
    setRecipientMode: (state, action: PayloadAction<RecipientMode>) => { state.card.recipientMode = action.payload; },
    setMagazineDate: (state, action: PayloadAction<string>) => { state.card.magazineDate = action.payload; },
    setMagazineCategory: (state, action: PayloadAction<string>) => { state.card.magazineCategory = action.payload; },
    setMagazineBadge: (state, action: PayloadAction<string>) => { state.card.magazineBadge = action.payload; },
    setMagazineHeadlineTag: (state, action: PayloadAction<string>) => { state.card.magazineHeadlineTag = action.payload; },
    setMagazineFooter: (state, action: PayloadAction<string>) => { state.card.magazineFooter = action.payload; },
    setDiscountCode: (state, action: PayloadAction<string>) => { state.discountCode = action.payload; },
    resetCurrentDraft: (state) => {
      state.card = cloneCard(initialState.card);
    },
    saveCartItem: (state, action: PayloadAction<CartItemDraft>) => {
      const id = action.payload.id || `cart-item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const item: CartItem = {
        id,
        quantity: Math.max(1, action.payload.quantity || 1),
        bundle: action.payload.bundle ?? null,
        productId: action.payload.productId || null,
        product: action.payload.product ? { ...action.payload.product, photos: [...action.payload.product.photos] } : null,
        productPriceCents: action.payload.productPriceCents ?? null,
        productName: action.payload.productName ?? null,
        card: cloneCard(action.payload.card),
      };
      const existingIndex = state.items.findIndex((current) => current.id === id);
      if (existingIndex >= 0) state.items[existingIndex] = item;
      else state.items.push(item);
    },
    loadCartItem: (state, action: PayloadAction<string>) => {
      const item = state.items.find((current) => current.id === action.payload);
      if (!item) return;
      state.card = cloneCard(item.card);
    },
    setCartItemQuantity: (state, action: PayloadAction<{ id: string; quantity: number }>) => {
      const item = state.items.find((current) => current.id === action.payload.id);
      if (item) item.quantity = Math.max(1, Math.min(99, action.payload.quantity));
    },
    removeCartItem: (state, action: PayloadAction<string>) => {
      state.items = state.items.filter((item) => item.id !== action.payload);
    },
    clearCartItems: (state) => { state.items = []; },
    // After a paid order: removes the lines that were bought (lines added since then stay).
    removeCartItems: (state, action: PayloadAction<string[]>) => { const bought = new Set(action.payload); state.items = state.items.filter((item) => !bought.has(item.id)); },
    replaceCartItems: (state, action: PayloadAction<CartItem[]>) => { state.items = action.payload; },
    setCartOwner: (state, action: PayloadAction<string | null>) => { state.cartOwnerId = action.payload; },
    setCartSyncStatus: (state, action: PayloadAction<CartState["cartSyncStatus"]>) => { state.cartSyncStatus = action.payload; },
    setAllItemsDelivery: (state, action: PayloadAction<DeliveryMethod>) => {
      state.card.delivery = action.payload;
      state.items.forEach((item) => { item.card.delivery = action.payload; });
    },
    hydrateCart: (state, action: PayloadAction<CartState>) => {
      const savedCard = action.payload?.card || state.card;
      const card = cloneCard(cleanCard({ ...state.card, ...savedCard, frameId: resolveFrameId(savedCard.frameId) }));
      // Remove the old built-in graduation-cap emoji from carts saved before
      // emojis became optional. User-added emojis remain untouched.
      if (card.emoji === "🎓") card.emoji = "";
      card.emojiElements = (Array.isArray(card.emojiElements) ? card.emojiElements : []).filter((item) => !(item.id === "emoji-initial" && item.emoji === "🎓"));
      card.photoDataUrls = Array.isArray(card.photoDataUrls) ? card.photoDataUrls : [card.photoDataUrl || null];
      // Express delivery was withdrawn: carts saved before then switch to the single option.
      card.delivery = DELIVERY_METHOD;
      // Saved carts may come from older versions: drop retired extras (stickers,
      // envelope text, gift packaging) and the old built-in Wall Art/Magnet lines,
      // which are no longer sold.
      const items = Array.isArray(action.payload?.items)
        ? action.payload.items
          .filter((item) => item && item.card && (!item.product || item.product.kind === "CATALOG"))
          .map((item): CartItem => ({
            id: item.id,
            quantity: Math.max(1, item.quantity || 1),
            bundle: item.bundle ?? null,
            productId: item.productId ?? null,
            product: item.product ?? null,
            productPriceCents: item.productPriceCents ?? null,
            productName: item.productName ?? null,
            card: cloneCard(cleanCard({ ...state.card, ...item.card, frameId: resolveFrameId(item.card.frameId), delivery: DELIVERY_METHOD })),
          }))
        : [];
      return { card, items, discountCode: typeof action.payload?.discountCode === "string" ? action.payload.discountCode : "", cartOwnerId: action.payload?.cartOwnerId || null, cartSyncStatus: "idle", hydrated: true };
    },
    // Nothing was saved on this device: the (empty) cart is ready as it is.
    markCartHydrated: (state) => { state.hydrated = true; },
    resetCart: () => initialState,
  },
});

const languageSlice = createSlice({
  name: "language",
  initialState: { language: "es" } as LanguageState,
  reducers: { setLanguage: (state, action: PayloadAction<"es" | "pt">) => { state.language = action.payload; }, hydrateLanguage: (_, action: PayloadAction<"es" | "pt">) => ({ language: action.payload }) },
});

export const defaultCardCustomization = (): CardCustomization => cloneCard(initialState.card);

// Keeps only current CardCustomization fields (drops e.g. the retired "packaging").
function cleanCard(card: CardCustomization & Record<string, unknown>): CardCustomization {
  const keys = Object.keys(initialState.card).concat(["magazineDate", "magazineCategory", "magazineBadge", "magazineHeadlineTag", "magazineFooter"]);
  return Object.fromEntries(Object.entries(card).filter(([key]) => keys.includes(key))) as CardCustomization;
}

export const {
  setCardCategory,
  setTemplate,
  setFrame,
  setMessage,
  setFrontHeadline,
  setFrontSubheadline,
  setFrontTextScale,
  setFrontTextAlign,
  setFrontTextPosition,
  setInsideLeftText,
  setInsideRightText,
  setBackText,
  setEmoji,
  setEmojiTone,
  setEmojiSize,
  setEmojiPosition,
  addEmojiElement,
  setEmojiElements,
  updateEmojiElement,
  removeEmojiElement,
  setPhoto,
  setPhotoAt,
  setPhotoSlots,
  setPhotoZoom,
  setPhotoPosition,
  setSize,
  setDelivery,
  setRecipientMode,
  setMagazineDate,
  setMagazineCategory,
  setMagazineBadge,
  setMagazineHeadlineTag,
  setMagazineFooter,
  setDiscountCode,
  resetCurrentDraft,
  saveCartItem,
  loadCartItem,
  setCartItemQuantity,
  removeCartItem,
  clearCartItems,
  removeCartItems,
  replaceCartItems,
  setCartOwner,
  setCartSyncStatus,
  setAllItemsDelivery,
  hydrateCart,
  markCartHydrated,
  resetCart,
} = cartSlice.actions;
export const { setLanguage, hydrateLanguage } = languageSlice.actions;

const accountCartMiddleware: Middleware = ({ dispatch, getState }) => (next) => (action) => {
  const result = next(action);
  if (typeof window === "undefined") return result;
  const type = (action as { type?: string }).type;
  const cart = getState().cart as CartState;
  const owner = cart.cartOwnerId;
  if (!owner || !isCartSyncReady(owner)) return result;
  const apply = (items: CartItem[]) => { dispatch(replaceCartItems(items)); dispatch(setCartSyncStatus("idle")); };
  const failed = () => dispatch(setCartSyncStatus("error"));
  if (type === "cart/saveCartItem") {
    const id = (action as { payload?: { id?: string } }).payload?.id;
    const item = id ? cart.items.find((current) => current.id === id) : cart.items[cart.items.length - 1];
    if (item) { dispatch(setCartSyncStatus("syncing")); enqueueCartMutation(owner, { type: "save", item }, apply, failed); }
  } else if (type === "cart/setCartItemQuantity") {
    const payload = (action as { payload: { id: string; quantity: number } }).payload;
    dispatch(setCartSyncStatus("syncing")); enqueueCartMutation(owner, { type: "quantity", id: payload.id, quantity: payload.quantity }, apply, failed);
  } else if (type === "cart/removeCartItem") {
    dispatch(setCartSyncStatus("syncing")); enqueueCartMutation(owner, { type: "remove", id: (action as { payload: string }).payload }, apply, failed);
  } else if (type === "cart/removeCartItems") {
    dispatch(setCartSyncStatus("syncing")); enqueueCartMutation(owner, { type: "remove-many", ids: (action as { payload: string[] }).payload }, apply, failed);
  } else if (type === "cart/clearCartItems") {
    dispatch(setCartSyncStatus("syncing")); enqueueCartMutation(owner, { type: "clear" }, apply, failed);
  } else if (type === "cart/setAllItemsDelivery") {
    dispatch(setCartSyncStatus("syncing")); enqueueCartMutation(owner, { type: "save-many", items: cart.items }, apply, failed);
  }
  return result;
};

export const store = configureStore({ reducer: { cart: cartSlice.reducer, language: languageSlice.reducer }, middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(accountCartMiddleware) });
// A separate store holding one card, so the card previews can render a design other
// than the one open in the editor (used to export the card pages).
export const createCardStore = (card: CardCustomization, language: LanguageState["language"]) => configureStore({ reducer: { cart: cartSlice.reducer, language: languageSlice.reducer }, preloadedState: { cart: { ...initialState, card: cloneCard(card) }, language: { language } } });
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
