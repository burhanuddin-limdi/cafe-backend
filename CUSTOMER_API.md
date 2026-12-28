# Thoughtfully Café — Customer App API Reference

Base URL (local): `http://localhost:4000/api/v1`  
All monetary values are in **minor units (pence)** (`340` = `£3.40`).

> **Note (Pre-Auth Mode):** Until the Auth branch is merged, `Authorization: Bearer <accessToken>` is **not required** on any endpoint — requests automatically use the seeded demo customer (`Sara M.`), or you can pass an optional `x-customer-id` header. Once Auth is merged, endpoints marked _"Requires `Authorization: Bearer <accessToken>`"_ will enforce the JWT.

---

## 1. Auth Endpoints (Centralized in `src/http/routes/auth.ts`)

### `POST /auth/firebase` *(Primary Phone OTP Flow)*
Verifies a Firebase Phone Auth `idToken` sent by Flutter. Creates the customer if new (`firstName` & `lastName` required; `email` optional; `phone` unique), links Square Customer ID, and returns long-lived JWT + refresh tokens.

**Request:**
```json
{
  "idToken": "<firebase-id-token>",
  "firstName": "Sara",
  "lastName": "M.",
  "email": "sara@example.com"
}
```
**Response (`200 OK`):** Same `{ tokenType, accessToken, expiresInSeconds, refreshToken, user, posCustomerId }` format as below.

### `POST /me/push-token` & `DELETE /me/push-token` *(Requires `Authorization: Bearer <accessToken>`)*
Registers or removes an FCM device token for order/delivery push notifications.

**Request:**
```json
{ "token": "<fcm-device-token>" }
```

---

### `POST /auth/phone/request-otp`

Sends a 6-digit OTP to the user's phone number. In `NODE_ENV=development`, returns `devOtp` in the response for easy testing.

**Request:**

```json
{ "phone": "+447700900123" }
```

**Response (`200 OK`):**

```json
{
  "sent": true,
  "expiresInSeconds": 300,
  "devOtp": "482910"
}
```

### `POST /auth/phone/verify-otp`

Verifies the OTP, creates or loads the customer, links them to Square Customers (best-effort), and returns JWT tokens.

**Request:**

```json
{
  "phone": "+447700900123",
  "code": "482910",
  "firstName": "Sara",
  "lastName": "M."
}
```

**Response (`200 OK`):**

```json
{
  "tokenType": "Bearer",
  "accessToken": "eyJhbGciOiJIUzI1NiJ9...",
  "expiresInSeconds": 3600,
  "refreshToken": "x9K2...",
  "user": {
    "id": "8c1f2a10-...",
    "firstName": "Sara",
    "lastName": "M.",
    "email": null,
    "phone": "+447700900123",
    "authProvider": "phone",
    "marketingConsent": false
  },
  "posCustomerId": "mock-cust-8c1f2a10"
}
```

### `POST /auth/apple` & `POST /auth/google`

Verifies an Apple or Google OIDC `idToken` against Apple/Google public keys and returns the same `{ tokenType, accessToken, expiresInSeconds, refreshToken, user, posCustomerId }` payload.

**Request:**

```json
{
  "idToken": "<apple-or-google-id-token>",
  "firstName": "Sara",
  "lastName": "M."
}
```

### `POST /auth/refresh`

Rotates an expired `accessToken` using `refreshToken`.

**Request:**

```json
{ "refreshToken": "x9K2..." }
```

**Response (`200 OK`):** Returns a new `{ tokenType, accessToken, expiresInSeconds, refreshToken }`.

### `POST /auth/logout`

Revokes the `refreshToken`.

**Request:**

```json
{ "refreshToken": "x9K2..." }
```

---

## 2. Store, Menu & Table QR (Public — No Token Required)

### `GET /store`

Returns café info (Visit Us), pause status (`acceptingOrders`), featured bundle, and category counts for the Home screen.

**Response (`200 OK`):**

```json
{
  "id": "thoughtfully-liverpool",
  "name": "Thoughtfully Café",
  "addressLine": "15 Cleveland Square, Liverpool",
  "postcode": "L1 5BE",
  "phone": "0151 709 1516",
  "instagram": "@thoughtfully.uk",
  "openingHours": "Mon–Sun 08:00–17:00 (confirm with owner)",
  "currency": "GBP",
  "acceptingOrders": true,
  "pausedUntil": null,
  "featuredBundle": {
    "id": "morning-bundle",
    "title": "Morning Bundle",
    "subtitle": "Flat White + Butter Croissant",
    "priceMinor": 550,
    "wasPriceMinor": 620
  },
  "categories": [
    { "name": "Coffee", "count": 1 },
    { "name": "Pastries", "count": 1 }
  ]
}
```

### `GET /categories`

Returns all categories with their `id`, `name`, `imageUrl` (from Square Category image, or first in-stock item's image as fallback), and `itemCount`. Call this on Home, then fetch items when the user taps a category using `GET /menu?category=<name>`.

**Response (`200 OK`):**

```json
{
  "provider": "square",
  "categories": [
    {
      "id": "CAT_COFFEE_123",
      "name": "Coffee",
      "imageUrl": "https://items-images-production.s3.us-west-2.amazonaws.com/...",
      "itemCount": 2
    },
    {
      "id": "CAT_PASTRIES_456",
      "name": "Pastries",
      "imageUrl": "https://items-images-production.s3.us-west-2.amazonaws.com/...",
      "itemCount": 6
    }
  ]
}
```

### `GET /menu?category=Coffee&q=flat`

Returns active, in-stock menu items with modifiers (`Size`, `Milk`). Items with `hideInAppAtZero=true` and `onHand <= 0` are automatically hidden.

**Response (`200 OK`):**

```json
{
  "provider": "mock",
  "items": [
    {
      "id": "mock-flat-white",
      "name": "Flat White",
      "description": "Smooth double espresso with velvety steamed milk.",
      "category": "Coffee",
      "priceMinor": 340,
      "currency": "GBP",
      "available": true,
      "inStock": true,
      "modifiers": [
        {
          "id": "size",
          "name": "Size",
          "required": true,
          "multiSelect": false,
          "options": [
            { "id": "s", "name": "S", "priceDeltaMinor": 0 },
            { "id": "m", "name": "M", "priceDeltaMinor": 40 },
            { "id": "l", "name": "L", "priceDeltaMinor": 80 }
          ]
        }
      ]
    }
  ],
  "categories": [{ "name": "Coffee", "count": 1 }]
}
```

### `GET /menu/:itemId`

Returns a single product detail object (for the Product Page).

### `GET /tables/:qrToken`

Resolves a scanned QR code (e.g. `thoughtfully-table-6`) to a table number.

**Response (`200 OK`):**

```json
{ "tableNumber": "6", "storeId": "thoughtfully-liverpool", "valid": true }
```

---

## 3. Customer Profile & UK GDPR (Requires `Authorization: Bearer <accessToken>`)

- `GET /me` — Returns profile, `savedAddresses`, `marketingConsent`, and linked POS customer refs.
- `PATCH /me` — Updates `firstName`, `lastName`, `email`, `savedAddresses`, `pushTokens`, or `marketingConsent`.
- `GET /me/export` — Downloads all customer data (profile, orders, wallet ledger, stamp ledger) as JSON.
- `DELETE /me` — Anonymizes PII and revokes all refresh tokens (App Store & UK GDPR compliant).

---

## 4. The Club: Wallet, Top-Ups & Stamps (Requires `Authorization: Bearer <accessToken>`)

### `GET /me/club`

Returns wallet balance, top-up presets, bonus %, recent ledger activity, stamp count, reward tiers, and the customer's Club QR payload.

**Response (`200 OK`):**

```json
{
  "wallet": {
    "balanceMinor": 2400,
    "currency": "GBP",
    "bonusPct": 20,
    "presetsMinor": [1000, 2000, 3000, 5000],
    "customMinMinor": 500,
    "customMaxMinor": 20000,
    "recentActivity": [
      {
        "id": "...",
        "entryType": "topup",
        "amountPaidMinor": 2000,
        "bonusMinor": 400,
        "creditDeltaMinor": 2400,
        "balanceAfterMinor": 2400,
        "note": "Top-up £20.00 + £4.00 bonus",
        "createdAt": "2026-12-20T16:00:00.000Z"
      }
    ]
  },
  "stamps": {
    "count": 8,
    "cap": 10,
    "tiers": [
      {
        "tier": "coffee_pastry",
        "label": "Coffee or pastry",
        "stampsRequired": 6,
        "unlocked": true
      },
      {
        "tier": "specialty_cold_tart",
        "label": "Specialty, iced or tart",
        "stampsRequired": 8,
        "unlocked": true
      },
      {
        "tier": "dessert",
        "label": "Any dessert",
        "stampsRequired": 10,
        "unlocked": false
      }
    ]
  },
  "clubQrPayload": "thoughtfully:club:8c1f2a10-..."
}
```

### `POST /wallet/topup`

Charges `amountMinor` (£5–£200) via the configured `PaymentProvider` and credits `amountMinor + bonusPct` to the customer's wallet ledger.

**Request:**

```json
{
  "amountMinor": 2000,
  "sourceToken": "cnon:card-nonce-ok",
  "idempotencyKey": "topup-uuid-123"
}
```

**Response (`201 Created`):**

```json
{
  "ledgerEntryId": "...",
  "amountPaidMinor": 2000,
  "bonusMinor": 400,
  "creditAddedMinor": 2400,
  "balanceAfterMinor": 2400,
  "externalPaymentId": "mock-pay-..."
}
```

### `GET /rewards/options`

Returns each stamp tier (`6`, `8`, `10`), whether it is unlocked, and the eligible menu items the customer can pick.

### `POST /rewards/claim`

Validates the customer has enough stamps for the selected item and returns a £0 reward item object to include in the cart. _(Stamps are deducted when the order is paid.)_

**Request:**

```json
{ "catalogItemId": "mock-butter-croissant" }
```

**Response (`200 OK`):**

```json
{
  "eligible": true,
  "cartItem": {
    "catalogItemId": "mock-butter-croissant",
    "name": "Butter Croissant",
    "quantity": 1,
    "unitPriceMinor": 0,
    "isReward": true,
    "rewardTierStamps": 6,
    "label": "Club reward · 6 stamps"
  }
}
```

---

## 5. Orders & Checkout (Requires `Authorization: Bearer <accessToken>`)

### `POST /orders`

Creates a `pending_payment` order with server-calculated totals, modifiers, and reward discounts.

**Request:**

```json
{
  "fulfillmentType": "pickup",
  "notes": "Extra hot please",
  "items": [
    {
      "catalogItemId": "mock-flat-white",
      "quantity": 1,
      "selectedModifierOptionIds": ["l", "oat"]
    },
    {
      "catalogItemId": "mock-butter-croissant",
      "quantity": 1,
      "isReward": true
    }
  ]
}
```

**Response (`201 Created`):**

```json
{
  "id": "ord-uuid",
  "orderNumber": "TC-4821-A9F2",
  "status": "pending_payment",
  "fulfillmentType": "pickup",
  "subtotalMinor": 470,
  "deliveryFeeMinor": 0,
  "discountMinor": 280,
  "totalMinor": 470,
  "items": [...]
}
```

### `POST /orders/:id/pay`

Pays for a `pending_payment` order using either `wallet` or `card` / `apple_pay` / `google_pay`:

- Deducts wallet balance (or charges Square payment token + creates Square POS order)
- Deducts stamps for any reward items
- Awards **+1 stamp per paid item** (up to `stampCap`)
- Transitions order status to `new`

**Request (Wallet):**

```json
{ "paymentMethod": "wallet" }
```

**Request (Card / Apple Pay / Google Pay):**

```json
{
  "paymentMethod": "card",
  "sourceToken": "cnon:card-nonce-ok",
  "idempotencyKey": "pay-uuid-123"
}
```

**Response (`200 OK`):**

```json
{
  "order": { "id": "ord-uuid", "orderNumber": "TC-4821-A9F2", "status": "new", ... },
  "stampsEarned": 1,
  "stampsAfter": 9,
  "walletBalanceAfterMinor": 1930
}
```

### `GET /orders`

Returns the customer's recent orders.

### `GET /orders/:id`

Returns a single order with its step-by-step confirmation/delivery `timeline`.
