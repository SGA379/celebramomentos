# Celebramomentos backend

The project now includes a PostgreSQL/Prisma backend foundation. Copy `.env.example` to `.env.local` and fill in deployment values; local secrets are ignored by git.

## Database

```bash
npm run db:generate
npm run db:validate
npm run db:migrate -- --name init
```

The schema covers admin roles, catalog products and variants, postcard templates, assets, customers, addresses, orders, payments, discounts, shipping, contact messages, site content/settings, and audit logs.

## Admin API

- `POST /api/admin/login` authenticates the single active admin and sets an httpOnly session cookie. Admin credentials are created or rotated only through the controlled `ADMIN_BOOTSTRAP_CONFIRM=RESET_ADMIN npm run admin:bootstrap` command; there is no public admin registration endpoint.
- `POST /api/admin/logout` clears the session.
- `GET /api/admin/me` returns the current admin without the password hash.
- `GET|POST|PATCH|DELETE /api/admin/products` provides authenticated catalog CRUD (OWNER/ADMIN can write, EDITOR can read). DELETE removes the product; past orders keep their line name/price, and carts that still reference it are rejected at checkout. Setting `active: false` hides a product without deleting it.
- `POST /api/uploads/presign` creates a signed Cloudinary upload request; `/api/uploads/complete` verifies the returned Cloudinary signature and records asset metadata, with the image's width and height (a print file of unknown size is never sent to a print shop).
- `GET /api/admin/stats` returns the dashboard figures. On the production site, test payments are left out.
- `POST /api/admin/messages` saves a reply to a contact message and emails it to the customer (`lib/server/customer-email.ts`). A guest has no account page to read it on, so their message stays open when the email could not be sent, and the admin page says so.

## Customer accounts

- `POST /api/auth/password` emails a link to set a new password; `PUT` sets it. The link lasts one hour, works once, and stops working when the password changes. The answer is the same whether or not the account exists. It needs the SMTP settings used by the order emails.
- A customer session stops working on every device when the password changes. Changing the email or the password needs the current password.
- Emails to customers are only sent by the production site. Elsewhere they go to `ORDER_EMAIL_TEST_RECIPIENT`, or nowhere if it is not set.

## Product catalog

`Product.kind` is the storefront category; each kind has one page:

| Kind | Category | Page |
| --- | --- | --- |
| `POSTCARD` | Cards (Tarjetas) | `/templates` → `/customize` |
| `WALL_ART` | Wall Art (Arte de pared) | `/wall-art` |
| `MAGNET` | Magnets (Imanes) | `/magnets` |
| `PHONE_CASE` | Phone Cases (Fundas de móvil) | `/phone-cases` |
| `MUG` | Mugs (Tazas) | `/mugs` |
| `CALENDAR` | Calendars (Calendarios) | `/calendars` |

- `GET /api/products?kind=…` is the public catalog: active products with their active sizes (`ProductVariant`, including the per-size photo count) and options (`PersonalizationOption`). Category pages read it at request time, so admin changes show up on the next page load.
- Every non-Card category page (`components/product-studio.tsx`) sells **only** the products created in admin → Products. Sizes, prices and options come from the database. The studio adds the photo upload and a live preview. If a category has no visible product, its page shows "Muy pronto disponible".
  - Wall Art: the preview is a poster with a hanger (`components/poster-hanger.tsx`). An option named like "Marco"/"Frame" drives the hanger colour (Blanco, Madera natural, Madera oscura, Negro), and one named "Orientación" drives vertical/horizontal.
  - Magnets: rectangular 7,6 × 5,1 cm. Each pack is a size whose "Photos" value is the number of magnets (1/3/5/10).
  - Phone cases: case types (Clear, Tough) are sizes. An option named "Modelo" lists the phone models; long lists show as a dropdown.
    - The photo is placed by the customer: whole photo or filled case, zoom, and moves in both directions (`lib/photo-frame.ts`, shared with the calendars). What a whole photo leaves free is filled with a blurred copy of it. There is no face detection: a photo whose shape does not suit the case starts whole, and the customer decides what is cut.
    - The placement is saved with the cart line, and the print file is made from it at the exact size of the model's print area (`lib/pod/artwork.ts`), so it matches the preview. Lines saved before placements existed keep their old crop.
    - Admin → Print orders → an unsent, failed or cancelled phone case → "Adjust or replace the photo" (`POST /api/admin/pod`, action `place`) makes a new print file from the same photo or another uploaded one. The customer's order and photo are kept as they were.
  - Mugs: sizes 11 oz / 15 oz. Handle/inside colours follow PRODUCTS.pdf (11 oz: Negro, Rojo, Naranja, Azul, Rosa, Amarillo; 15 oz: Negro, Azul marino, Rojo, Azul, Rosa) unless the product defines its own "Color" option.
  - Calendars: 12 month slots, one photo per month. The product's photo count is how many are required (new calendars default to 12).
- The three card templates (Tradicional `template-3`, Collage `template-2`, Magazine `template-magazine`) are for Cards only. A Card product stores its template in `metadata.templateSlug`; other kinds cannot have one, and the API rejects any attempt to add one.
- Card sizes are the Prodigi sizes from PRODUCTS.pdf: `5x7` (shown to customers as **Small**, `CLASSIC-GRE-FEDR-7X5-BLA`) and `A5` (`CLASSIC-GRE-FEDR-A5-BLA`), defined in `lib/data.ts` (`CARD_SIZES`). The price added for each size is set in admin → Settings (`SiteSetting` `card_size_prices`, size id → cents); until it is saved there the defaults are Small +0 and A5 +1,00 €, so with the 8,90 € card price Small costs 8,90 € and A5 9,90 €. The customer picks the size on every face of the card editor (`CardSizePicker` in `app/customize/page.tsx`); the id stored in carts and orders stays `5x7`. Cards have no extras: stickers, gift packaging and envelope text were removed (26 Oct feedback). Carts saved before that are cleaned on load, and the server ignores those fields.
- Non-Card products can have sizes (each with its own price, an optional photo count, a print-shop SKU and a print-shop override, stored in `ProductVariant.attributes`), select options (`{ name, choices[], required }`), `metadata.photoCount` (1–12) and `metadata.provider` (PRODIGI, PRINTFUL, GELATO, ALERIO_PRINT). Sizes that are removed are deactivated rather than deleted, so past orders keep their reference. The server copies the provider and SKU onto each order line's `personalization.product`; Card lines get `provider: "PRODIGI"` and the size SKU.
- The cart and checkout re-price every line on the server (`resolveCartLine` in `lib/server/catalog.ts`). `POST /api/catalog/quote` (public, saves nothing) returns those prices per line, and the cart and checkout pages show them. A line is rejected if its product was deleted or deactivated, if it uses a product from another category, if its Card template is archived, if its size or option is no longer offered, if photos are missing, or if it is an old built-in Wall Art/Magnet line.

## Delivery

Standard and express delivery prices and their free-shipping thresholds are stored in the `ShippingMethod` table (slugs `standard`, `express`) and edited in admin → Settings (`GET|PUT /api/admin/shipping`, OWNER/ADMIN). `GET /api/settings` exposes them to the storefront (header banner, cart, checkout, card summary). The checkout charges the same values.

## Payments

`POST /api/checkout/session` resolves product/template prices from PostgreSQL, creates a pending order, and creates a Stripe Checkout Session. Client prices are never trusted. Supply an `Idempotency-Key` header for retry-safe requests.

Configure Stripe to send Checkout events to `/api/stripe/webhook` and set `STRIPE_WEBHOOK_SECRET`. The webhook verifies signatures and updates orders idempotently.

### PayPal (Orders v2)

Environment variables (server-side only):

| Variable | Value |
| --- | --- |
| `PAYPAL_CLIENT_ID` | REST app Client ID (Sandbox or Live) |
| `PAYPAL_CLIENT_SECRET` | REST app Secret. Never exposed to the browser |
| `PAYPAL_MODE` | `sandbox` (default) or `live` |
| `PAYPAL_WEBHOOK_ID` | Webhook ID from the PayPal app dashboard; required for signed asynchronous payment events |
| `NEXT_PUBLIC_APP_URL` | Base URL that PayPal returns customers to |

Flow:

1. `POST /api/checkout/paypal/order` (customer session required; same body as the Stripe route with `payment: "paypal"`; optional `Idempotency-Key` header). It re-prices the server-side cart, creates a `PENDING` order and payment (`provider: "paypal"`), creates a PayPal order (`intent: CAPTURE`, EUR, with an item/shipping/discount breakdown) and returns `approvalUrl`.
2. The customer approves on PayPal, which redirects to `/checkout/paypal/return?token=<PayPal order id>`.
3. That page calls `POST /api/checkout/paypal/capture`. The server looks up the order for the signed-in customer, and if PayPal reports `APPROVED` it captures (`PayPal-Request-Id: capture-<paymentId>`). The order is marked `PAID` only when the capture is `COMPLETED` and its amount, currency and `custom_id` match the order. The `PENDING → PAID` update is conditional, so a payment cannot be finalised twice. Calling capture again on a paid order returns `paid` without contacting PayPal.
4. If the customer cancels, PayPal redirects to `/checkout?payment=cancelled&provider=paypal&token=…`. The checkout page calls `POST /api/checkout/paypal/cancel`, which checks PayPal first: an approved or completed order is reconciled, not cancelled. Otherwise the order and payment become `CANCELLED`. The cart is kept.
5. A declined funding source (`INSTRUMENT_DECLINED`) sends the customer back to PayPal to pick another one. Other capture rejections mark the payment `FAILED` and the order `CANCELLED`. A `PENDING` capture (PayPal review) leaves the order pending.

Nothing is charged until step 3 runs on the server, so an abandoned approval leaves the order `PENDING` with no money taken. For payments that settle asynchronously or when the customer closes the return page, register PayPal's webhook at `/api/paypal/webhook`, set `PAYPAL_WEBHOOK_ID`, and subscribe to `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.PENDING`, `PAYMENT.CAPTURE.DENIED`, and `CHECKOUT.ORDER.COMPLETED`. The endpoint verifies the signed delivery through `/v1/notifications/verify-webhook-signature`, then re-reads the PayPal order before changing local payment state.

Setup:

1. Apply the migrations (`npm run db:deploy`). `20261026120000_paypal_payments` adds the PayPal payment IDs and `20261125120000_paypal_webhook_events` adds idempotent webhook event storage.
2. Sandbox: create a REST app under *Sandbox* in the PayPal Developer Dashboard, set the three `PAYPAL_*` variables, and pay with a sandbox **personal** account (Dashboard → Testing tools → Sandbox accounts).
3. Live: create a *Live* REST app, set its credentials with `PAYPAL_MODE=live`, set `NEXT_PUBLIC_APP_URL` to the production domain, and make a small real payment (refund it afterwards) before announcing PayPal. Live payments have not been tested yet.

## Cloudinary

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the deployment secret manager. The upload endpoint sends image bytes to Cloudinary, stores the returned secure URL and provider metadata in PostgreSQL, and never uses local filesystem storage.

## Security notes

Use a unique `AUTH_SECRET`, rotate the supplied test credentials if they were exposed outside this development workspace, and set production SMTP/admin credentials only through the hosting provider's secret manager. Never commit `.env.local`.
