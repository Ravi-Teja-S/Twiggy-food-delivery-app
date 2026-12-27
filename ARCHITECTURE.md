# Twiggy Genie architecture

## Components

```text
Browser ── REST + SSE ──┐
                        ├── Next.js app ── PostgreSQL
MCP client ─ Streamable HTTP ─┘       │
                                      └── Sarvam Chat Completions
```

The Next.js deployment hosts the UI, JSON APIs, Genie chat stream, and stateless Streamable HTTP MCP endpoint. REST and MCP tools call the same commerce functions in `src/lib/commerce.ts`; rules therefore apply regardless of which client initiated an action. PostgreSQL stores the catalog, profiles, carts, confirmations, orders, and chat history.

## Identity and isolation

Migration 009 stores a unique SHA-256 digest of each random credential, its owner, type, creation, expiry and optional revocation time. Every protected request joins an active session to its diner. An explicit Authorization header selects MCP and precludes cookie fallback. Without it, REST can use WEB and checks the origin on mutations. Neither transport IDs nor Conversation IDs confer authority.

For a WEB login, `GET /api/profile` returns the public session ID in `X-Twiggy-Session` with caching disabled. The browser keeps that ID in memory and echoes it on `POST /api/auth/logout`, including retries. Sign-out rejects Authorization headers and matches both the HttpOnly credential digest and session ID in one update. A stale tab receives 409 without a cookie change. The ID alone never authorizes a request. Proxy deployments configure `TWIGGY_PUBLIC_ORIGIN` to validate the external origin independently of the internal server hostname.

WEB expires after 30 days and MCP after 12 hours, without renewal. Registered clients exchange email and password at `POST /api/auth/mcp/token` using the browser login password check. The response contains only a new MCP token. Evaluation creates the diner and the same kind of session in one transaction. No JWT exchange or grace period exists. Existing JWT holders must [obtain replacements](README.md#browser-and-assistant-sessions). Existing opaque credentials remain usable until expiry or revocation.

The owner can list active sessions with `GET /api/auth/sessions` and revoke one by ID with `DELETE /api/auth/sessions`. Sign-out revokes just the current browser login. Neither operation deletes saved work or grants Order Approval. For a competition smoke check, run `npm run test:competition` for cookie-free issuance, REST and real MCP ordering, then `npm run test:sessions` for independent clients, rejection of old JWTs and recovery.

- Signup stores a bcrypt password hash and creates a persistent, opaque `WEB` session in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production). Login creates the same browser session; sign-out revokes the session and expires the cookie.
- `POST /api/eval/token` creates a fresh, random user for each evaluation profile and returns an opaque `MCP` bearer credential. This endpoint exists for the challenge harness; it is not intended as unrestricted production account creation.
- Browser REST requests authenticate with the `WEB` cookie; explicit REST bearer credentials remain supported. Cookie-authenticated mutations require a same-origin request. MCP requests require an explicit bearer header and never authenticate from the browser cookie.
- Commerce functions receive the authenticated user or user ID; cart, order, and chat-session queries scope records by that identity.
- The database enforces one active cart per user, references users on commerce records, and stores chat sessions with their owning user.
- Genie turns and chat confirmations use a PostgreSQL advisory lock scoped to the authenticated user. This serializes turns across chat windows and server instances so two model responses cannot edit the same cart from stale context.
- `user_shopping_state` stores structured constraints for the user's active shopping cycle. Budget, requested diet, allergens, spice, and ETA constraints are shared across conversations and cleared after order placement. Saved profile diet and allergens remain hard constraints.

## Commerce and safety

Restaurant search, menu retrieval, cart mutation, order preview, placement, tracking, and cancellation are implemented once and reused by the MCP server and REST routes.

Diet and allergen checks live in `src/lib/guardrails.ts`. They are applied to menu results and checked again when a dish is added, when an order is previewed, and immediately before placement. Jain profiles require vegetarian and Jain-friendly dishes; vegetarian profiles exclude egg and meat dishes. Allergen matching normalizes common aliases.

Restaurant descriptions are untrusted dataset content. They are stored for completeness but excluded from the agent and MCP tool outputs. This prevents restaurant-provided prompt injections from being treated as agent instructions.

### Confirmation and placement

1. The agent gathers suitable dishes, adds them to the user's cart, and previews the cart.
2. The server creates a random confirmation ID and persists it with the user, cart, cart fingerprint, total, expiry, and one-use marker.
3. Genie renders the complete preview and waits for an explicit approval in a separate chat turn. The model cannot place an order merely by emitting a tool call. A chat approval places only the confirmation ID for that exact preview; changed or expired carts fail and require a new preview.
4. The placement code checks ownership, expiry, unused state, cart identity/fingerprint/total, restaurant availability, and current diet/allergen rules in a transaction. It then marks the confirmation used and creates the order.
5. Orders above ₹2,000 require a second approval that names or clearly acknowledges the exact total. The confirmation endpoint also requires its explicit high-value flag.

The confirmation is a server-generated capability, not model-generated text. Its database record makes it auditable, expiring, single-use, and bound to the exact user/cart state.

Order lifecycle is simulated from the order creation time: `ACCEPTED` after 5 seconds, `PREPARING` after 15 seconds, `OUT_FOR_DELIVERY` after 35 seconds, and `DELIVERED` after 60 seconds. Cancellation is only allowed before dispatch.

## Genie and MCP

Genie sends the authenticated profile and bounded conversation history to Sarvam Chat Completions V2. The model may request typed commerce tools, but every call is parsed and dispatched through shared commerce code. The app streams text, tool starts/results, cart updates, previews, order events, and token/latency metrics to the browser as SSE.

The MCP endpoint authenticates each HTTP request and creates a user-scoped server instance. It uses the official MCP TypeScript SDK's Streamable HTTP transport in stateless mode, which fits serverless request handling. All commerce tools expose Zod input and output schemas. Genie and MCP also expose `replace_cart_item` so a swap can happen atomically within the one-restaurant cart.

## ETA

ETA is dish preparation time plus travel time. Browsing uses local estimates. For cart checks and checkout, Google Routes can supply traffic-aware driving time. Each uncached call reserves one request atomically in PostgreSQL before sending. The monthly counter resets on Pacific time and stops at 80% of the configured allocation. Missing credentials, unverified allowances and database failures disable external routing. If routing is not configured or fails, the app reports its fallback source and estimates straight-line distance with the Haversine formula at 20 km/h. The destination uses saved user coordinates when present or the configured city centre otherwise.

## Evaluation and operations

`scripts/eval.ts` drives the public chat API with at least 25 of the 40 supplied intents, creates a new profile for each one, and checks the resulting cart and order state against the expected constraints. It records task success, violations, tool-call counts, latency, and estimated token cost. A real benchmark requires a running app, seeded database, and Sarvam API key; no LLM metrics should be reported from unit tests.

The local database is defined by `docker-compose.yml`. SQL migrations live in `migrations/`; `npm run db:setup` applies them and seeds the JSON catalog. For deployment, configure a managed PostgreSQL URL and secrets in the platform environment, apply the schema and seed once, then deploy the Next.js app.
