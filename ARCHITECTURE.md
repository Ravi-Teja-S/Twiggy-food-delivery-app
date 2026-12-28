# Twiggy Genie architecture

## System diagram

```mermaid
flowchart LR
  B[Browser] -->|REST + SSE, cookie| API
  M[MCP client] -->|Streamable HTTP, bearer| MCP
  subgraph N[Next.js app]
    API[REST routes]
    MCP["/mcp"]
    G[Genie agent]
    C[Commerce + guardrails]
    API --> G
    API --> C
    MCP --> C
    G --> C
  end
  C --> DB[(PostgreSQL)]
  G --> S[Sarvam Chat Completions]
  C -. optional .-> R[Google Routes]
```

Every path that changes a cart or places an order goes through `src/lib/commerce.ts`. The model proposes; code checks and executes.

## Order flow

```mermaid
sequenceDiagram
  participant D as Diner
  participant A as Web app or MCP client
  participant S as Commerce
  A->>S: search_dishes
  S-->>A: dishes with orderability
  D->>A: choose dish and quantity
  A->>S: add to cart
  A->>S: preview_order
  S-->>A: cart, total, ETA, destination, confirmationId
  D->>A: approve
  A->>S: place (confirmationId, deliveryConfirmed)
  S->>S: recheck ownership, expiry, fingerprint, rules
  S-->>A: PLACED
```

## Data model

```mermaid
erDiagram
  users ||--o{ auth_sessions : has
  users ||--o{ carts : owns
  users ||--o{ orders : places
  users ||--o{ order_confirmations : approves
  users ||--o{ chat_sessions : has
  users ||--o| user_shopping_state : has
  restaurants ||--o{ dishes : serves
  restaurants ||--o{ carts : scopes
  restaurants ||--o{ orders : fulfils
  carts ||--o{ cart_items : contains
  carts ||--o{ order_confirmations : previewed_by
  orders ||--o{ order_items : contains
  dishes ||--o{ cart_items : referenced_by
  dishes ||--o{ order_items : referenced_by
  chat_sessions ||--o{ chat_messages : contains
```

| Table | Key fields |
| --- | --- |
| `users` | email, password_hash, diet, allergens, city, address, latitude, longitude, default_budget, account_details |
| `auth_sessions` | user_id, session_type (WEB or MCP), credential_digest, expires_at, revoked_at |
| `restaurants` | city, cuisine, rating, open_hours, is_open, coordinates, price_band |
| `dishes` | restaurant_id, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes |
| `carts`, `cart_items` | one active cart per user, one restaurant per cart, quantity |
| `order_confirmations` | user_id, cart_id, cart_fingerprint, total_amount, expires_at, used_at |
| `orders`, `order_items` | status, total, ETA, delivery address and pin, item name and price snapshot |
| `chat_sessions`, `chat_messages` | search city, pending confirmation, message history |
| `user_shopping_state` | active-cycle budget, diet, allergens, spice and ETA limits |
| `google_routes_usage` | monthly request counter |

`migrations/` is the authoritative schema.

## Identity and isolation

Credentials are random opaque strings; only their SHA-256 digest is stored. Passwords use bcrypt. An `Authorization` header selects an MCP session and never falls back to the cookie. Without it, REST accepts a WEB cookie and checks the origin on mutations. `/mcp` never accepts cookies.

WEB sessions last 30 days (`HttpOnly`, `SameSite=Lax`, `Secure` in production); MCP sessions last 12 hours. Sign-out matches both the cookie digest and the `X-Twiggy-Session` ID, so a stale tab cannot sign out a newer login. Commerce queries are scoped by user ID.

## Why the confirmation ID lives in code

A prompt rule can be ignored or overridden by injected text. A database record cannot be invented by the model.

`previewOrder` stores a random ID bound to the user, cart, total and a fingerprint of items, prices and destination. It expires in 10 minutes and is single-use. `placeOrder` runs in one transaction with row locks and rechecks ownership, expiry, fingerprint, delivery location, restaurant hours and city, diet, allergens and limits. Any change requires a new preview.

In the web app the model cannot place an order: `place_order` is not among its tools, and typing "yes" only directs the diner to Order Review, where a button confirms. Orders above ₹2,000 need an extra checkbox there. MCP differs: the client can call `place_order`, so human approval is only as trustworthy as the client.

## How Genie decides to ask or act

- **Ask without calling the model:** vague requests ("anything", "surprise me"), "make it two" with an empty cart, an ambiguous cart item, or an existing cart at the start of a new chat.
- **Act without calling the model:** recognised follow-ups (cheaper, faster, milder, more, quantity) and broad meal requests.
- **Model decides:** other requests go to Sarvam with typed tools, for at most six turns. The server blocks `place_order`. `add_to_cart` works only for dishes already shown to the diner, and `cancel_order` only shows a button the diner must tap.

### Cart-aware routing

For unresolved cart requests, `agent.ts` supplies Sarvam with the current cart snapshot, recent visible suggestions, active Shopping Constraints, and relevant Conversation history. `view_cart` is the source of truth for factual answers: questions about spice, price, preparation time, diet, or listed allergens do not write preferences or mutate the cart. Missing ingredient information is reported as unknown rather than inferred.

Clear quantity and whole-item removal commands remain deterministic. A model-proposed edit is bound to the Conversation and observed cart snapshot, shown with its projected total, expires after two minutes, and requires an explicit cart decision. `commerce.ts` rechecks ownership, quantity limits, budget, diet, allergens, availability, and Delivery Serviceability under lock; a successful edit invalidates earlier order previews. Checkout approval remains an independent, single-use action.

## Safety

- **Diet and allergens:** `guardrails.ts` marks each dish's orderability and rechecks on add, preview and placement. Blocked dishes are shown with a reason, not hidden.
- **Prompt injection:** restaurant descriptions are omitted from agent and MCP output, and tool results are treated as data.
- **Cart:** one active cart, one restaurant, at most 50 of a dish.
- **Concurrency:** Genie turns and chat confirmations take a per-user advisory lock. MCP and REST mutations rely on transactions and row locks.

## ETA and order status

ETA is preparation time plus travel time. Browsing uses a straight-line estimate at 20 km/h. Preview and placement can use Google Routes, with the same fallback. Status is derived from elapsed time and written when read: `ACCEPTED` at 5 s, `PREPARING` at 15 s, `OUT_FOR_DELIVERY` at 35 s, `DELIVERED` at 60 s. Cancellation is allowed before dispatch.

## Trade-offs

| Decision | Gain | Cost |
| --- | --- | --- |
| One Next.js app for UI, API, agent and MCP | One deployment, shared rules | Components cannot scale separately |
| Stateless MCP transport | Fits serverless | No server-pushed updates over MCP |
| Opaque sessions instead of JWT | Immediate revocation | A database lookup per request |
| Deterministic handling of common follow-ups | Predictable, no model cost | Phrase matching misses variations |
| Flagging blocked dishes instead of filtering | Diner learns why | Clients must respect `orderability` |
| Status computed on read | No background worker | Stored status is stale until read |
| Local ETA while browsing | Fast, saves API quota | Differs from checkout ETA |
| Client-asserted approval over MCP | Works with any MCP client | Server cannot prove human consent |

## Evaluation

`scripts/eval.ts` drives the public chat API with 25 to 40 of the supplied intents, one new profile each, and checks cart and order state, violations, tool calls, latency and estimated cost. Unit tests do not call the model. Results and known limitations are in the [README](README.md#evaluation).
