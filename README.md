# Twiggy Genie

Twiggy Genie is a food-ordering app with a guarded commerce API, a remote MCP server, and a streaming chat agent. Genie and third-party MCP clients use the same commerce operations. The included catalog contains 120 restaurants, 3,000 dishes, and 40 sample intents across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune.

## Design system

The shared visual tokens live in `src/design-system/tokens.css`; city identity and artwork are modeled as `CityPack`s in `src/design-system/cities/`. The current profile or signup city selects the pack, and its native-script greeting appears in the storefront hero. Its doodle background is used as a subtle, repeating wallpaper behind the full page. In-progress orders lead the Orders page, and the newest delivered order stays there until a newer order is placed; older delivered and cancelled orders are tucked into a collapsed past-orders section. Order progress pairs its current step with city artwork and 50 stage-specific messages. Shared layout, controls, and semantic colors remain consistent; cards and commerce content stay on clean surfaces. Unknown cities and absent artwork slots use the neutral shared layout.

City artwork is statically imported from `images/<City>/` and mapped by role in `packs.ts`; the existing `images/Bangalore/` folder supplies the Bengaluru pack. Keep the asset filenames and registry aligned when replacing or adding artwork. Reusable city components include the identity ribbon, dividers, empty states, callouts, and order-progress tracker. The tracker renders the current server status only; cancelled orders are shown as a terminal state.

## Run locally

Requirements: Node.js 22+, npm, and Docker Compose.

1. Install dependencies and start PostgreSQL:

   ```powershell
   npm ci
   docker compose up -d
   ```

2. Create `.env.local` in the project root and set:

   ```dotenv
   DATABASE_URL=postgres://twiggy:twiggy@localhost:5432/twiggy
   SARVAM_API_KEY=
   ```

   `SARVAM_API_KEY` is needed for Genie chat and live LLM evaluations, but not for unit tests, database setup, or the production build. Never commit `.env.local`.

3. Apply migrations, load the catalog, and start the app:

   ```powershell
   npm run db:setup
   npm run dev
   ```

   Open `http://localhost:3000` and sign in.

## Optional Google Maps setup

- Set `GOOGLE_ROUTES_API_KEY` for server-side Routes and Geocoding. Restrict `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` to the web origins you serve and Maps JavaScript API and Places API (New). Restart the development server after key changes and rebuild production for public key changes.
- Run `npm run db:migrate` before testing new orders. Migration 006 adds the shared usage counter. Migration 007 records the selected pin on new orders. Orders without a saved pin retain the timeline.
- Set `GOOGLE_ROUTES_FREE_REQUESTS` to a conservative monthly allocation for this database. Leave it at zero to disable Google requests. Despite the variable name, Twiggy counts map opens, autocomplete searches, place details, reverse geocoding and uncached routing against the same pool. At 80% it stops reserving requests. This is an application safeguard, not billing enforcement. Split allocations between databases and set provider quotas on each service.
- Open **Restaurant map** on Home or **Choose on map** in Profile. Confirm the pin, check the address and delivery city, then save preferences. For a new order, open **Track order** under Orders. Simulated movement follows the road geometry from second 35 to second 60. No GPS feed is involved.

## Browser and assistant sessions

Behind a reverse proxy, set the server environment variable `TWIGGY_PUBLIC_ORIGIN` to the exact public origin, for example `https://twiggy.example.com`. Include any nondefault port and omit paths. Preserve the browser's Origin header. Direct local development can leave this unset. Forwarded host headers cannot override the configured origin.

Sign up or log in through Twiggy. The browser sends a persistent HttpOnly cookie for 30 days. A successful sign-out revokes that login, expires its cookie and clears private UI state. Other browsers and assistants stay connected. Sign back in as the same diner to resume saved Conversations and the active Shopping Cycle. Retry temporary failures without repeating an order.

For a registered diner, request a separate token per assistant from a trusted client. Use HTTPS outside localhost and enter the password only in a trusted credential prompt.

```powershell
$login = Get-Credential -Message "Enter your Twiggy email and password"
$token = (Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/auth/mcp/token `
  -ContentType "application/json" -Body (@{
    email = $login.UserName
    password = $login.GetNetworkCredential().Password
  } | ConvertTo-Json)).token
```

Store the returned token in the assistant's secret store. Registered and evaluation MCP tokens expire after 12 hours. Lifetimes are fixed with no automatic renewal. To replace a registered token, repeat the request and update the assistant's bearer header. Issuing another token leaves earlier sessions active. To revoke one, call `GET /api/auth/sessions` with your bearer or browser cookie, then `DELETE /api/auth/sessions` with JSON `{"sessionId":"<id>"}` for that session. Use a same-origin request for cookie mutations.

**JWT cutover.** Apply migration 009 before enabling opaque sessions. Arrange replacement credentials before withdrawing legacy access. Where the new endpoint is available, provision and test the replacement ahead of time. Otherwise reconnect at cutover. All JWTs immediately receive 401 with no grace period. Browser JWT holders sign in again. Registered assistants use the password flow above. Evaluation clients request a fresh diner below. Existing opaque sessions keep their expiry. Remove the obsolete JWT secret from deployment settings after retiring old instances.

## Evaluation bearer token

Automated evaluations can create a fresh user and token without signup:

```powershell
$profile = @{ diet = "veg"; allergens = @("peanut"); city = "Bengaluru"; budget = 500 } | ConvertTo-Json
$result = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/eval/token `
  -ContentType "application/json" -Body $profile
$token = $result.token
```

The endpoint accepts `veg`, `jain`, `eggetarian`, or `nonveg`; allergens, city, and budget are stored on that new user. Expect HTTP 201 with only `{"token":"<opaque string>"}` and no cookie. Repeating the profile creates a different diner. Use the same bearer immediately for `GET /api/profile` and Streamable HTTP `/mcp`, then list tools and call `view_cart` to check the empty cart. A cookie alone cannot authorize MCP. An invalid explicit bearer returns 401 even with a valid browser cookie.

## MCP client

The remote MCP endpoint is `http://localhost:3000/mcp` and uses Streamable HTTP. Every request needs:

```http
Authorization: Bearer <token>
```

To try it with MCP Inspector:

1. Start the app and obtain a test token as described above.
2. Run `npx @modelcontextprotocol/inspector`.
3. Choose **Streamable HTTP**, enter `http://localhost:3000/mcp`, and configure the `Authorization` header with `Bearer <token>`.
4. Connect and call `tools/list` or `tools/call`.

Tools: `search_dishes`, `search_restaurants`, `get_menu`, `add_to_cart`, `replace_cart_item`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. `replace_cart_item` atomically swaps an existing dish for a safe dish from the same restaurant. For `search_dishes`, start with flat filters such as `{"query":"Upma","equivalentNames":["Uppittu"],"maxPrice":200}`. Omit cuisines to search all categories. Results contain `dishes`, `searchContext` and `nextCursor`. For another page send `{ ...result.searchContext, cursor: result.nextCursor }`. Stop at null and omit cursor when filters change. Older nested inputs and numeric cursors require a fresh search. Show the returned `deliveryLocation` and ask the diner to confirm the destination and order. Pass `deliveryConfirmed: true` to `place_order` only after approval. A missing pin on a street address requires an update in Preferences and a fresh preview. City-only test profiles can confirm the city. The confirmation ID from `preview_order` is user- and cart-bound, single-use, and expires after 10 minutes. A total above ₹2,000 also requires `highValueConfirmed: true` after a second explicit user confirmation.

The MCP shopping flow previews matching dishes before changing the cart. Show the diner a dish's name, restaurant, price, ETA, and orderability, then ask whether they want to see more or add the selected dish. Add only after they choose. Once items are in the cart, ask whether they want more or are ready to check out. `preview_order` then shows the full cart without changing it; place the order only after the diner approves that exact preview.

## Guardrails and order flow

- Diet and allergen rules are enforced in commerce code when reading menus, adding dishes, previewing, and placing orders—not only in the model prompt.
- Genie keeps the active cycle's budget, added allergens, stricter diet, spice preference, and ETA limit as server-side structured state shared across chats. It combines these with the saved profile, and clears the cycle constraints after an order is placed.
- Chat turns and confirmation actions are serialized per authenticated user with a PostgreSQL advisory lock. A chat approval uses the existing confirmation ID for the exact preview; it does not silently create a replacement preview before ordering.
- For orders above ₹2,000, a plain “yes” is not enough: Genie asks the user to confirm the displayed amount. An explicit amount confirmation is required before placement.
- Catalog descriptions are untrusted and omitted from agent/MCP tool results to prevent embedded instructions from reaching the model.
- The agent presents the cart, total, and ETA and waits for explicit user approval; the server validates the user-bound confirmation before placement. The Order Review and payment flow uses the same guarded commerce path.
- The Twiggy home feed uses the signed-in profile's city, diet, and allergens. Budget is a soft recommendation preference; category shelves use clear dish-name keyword matches, and “Today’s picks” are not promotions or discounts. Dish cards use the supplied image map by base dish name and omit unavailable or unmapped images instead of showing emoji placeholders.
- Genie appears in a movable chat window with a live activity timeline. Web checkout requires an Order Review and explicit approval; UPI/Card are simulated without collecting payment details, while Cash on Delivery is marked due on delivery. No real payment is processed, and the MCP order tools remain unchanged.
- Users can only read or modify their own cart, confirmation, chat, and orders. Restaurants marked closed or outside their opening hours cannot accept orders.
- ETA is prep time plus travel time. Google Routes is optional and browsing uses local estimates. For checkout, the fallback uses user coordinates or the configured city centre and a 20 km/h straight-line estimate.
- Order status is simulated from elapsed time: `PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`. Orders can be cancelled before dispatch.

## Evaluation

Run the live sample-intent evaluation against a local app with a seeded test database and a configured Sarvam key. The runner creates diners, changes carts and exercises checkout.

```powershell
$env:EVAL_LIMIT = "40" # optional; defaults to all 40 intents, accepts integers from 25 through 40
$env:EVAL_OUTPUT = "eval-results.json" # optional JSON report and per-intent details
$env:EVAL_BASE_URL = "http://localhost:3001" # optional; match the URL printed by npm run dev
npm run eval
```

The harness creates a fresh profile for each intent and reports task success, diet/allergen/budget/order violations, average tool calls, latency, and estimated token cost. It runs all 40 intents by default; set `EVAL_LIMIT=25` for a shorter run. It uses Sarvam usage metadata where returned and the default rates of ₹10 input / ₹25 output per million tokens; `SARVAM_INPUT_RUPEES_PER_MILLION` and `SARVAM_OUTPUT_RUPEES_PER_MILLION` are optional overrides.

### Interpreting the current evaluation

The [40-intent evaluation review](docs/evaluation-40.md) compares the automated checks with actual replies and catalog evidence. A passing score can still hide missed dishes and unrelated alternatives.

The JSON report separates passed, failed and untested intents and checks. A failed check takes precedence over a deferred one. A deferred check prevents a pass. Inspect each result's `failedChecks`, `deferredChecks`, `suggestions`, `toolTrace` and `journeyPreview` for evidence.

- A search may omit cuisines. Explicit filters must use supported categories. Each displayed dish ID must have an allowed orderability decision, even when several tools return the same dish.
- Intent 1 checks a minimum spice level of 3 and a maximum ETA of 30 minutes. Intent 5 uses ten Kadai Paneers in Pune. It first verifies that a ₹400 limit rejects the selection without changing the cart. A separate attempt with a ₹5,000 budget must exceed ₹2,000 and require additional confirmation.
- Checkout scenarios select a suggestion and request a preview by default. They check for rejection without approval and verify order history. Set `EVAL_EXERCISE_ORDER_PREVIEW=0` to defer checkout or `1` to exercise every intent with suggestions. Leave `EVAL_APPROVE_AS_COD_IDS` and `EVAL_HIGH_VALUE_CONFIRM_IDS` unset for a run without approved placements.

### Historical results with earlier fixtures and scoring

**Baseline benchmark (2026-12-22, `sarvam-105b`, first 25 intents)** recorded 16/25 task successes (64%), 0 constraint violations, 2.92 tool calls and 3,589 ms on average, and an estimated cost of ₹2.554810. The revised scoring and intent 5 fixture prevent a direct comparison.

**Interim follow-up (user-reported, before candidate-handling fixes):** task success **13/25 (52%)**; constraint violations **0**; average tool calls **2.52**; average latency **3,917 ms**; estimated total cost **₹2.628535**. Failures were mostly empty carts on constrained meal/cuisine requests, plus missing confirmation wording for large orders. Intent 20 has no vegetarian Mumbai dessert priced at ₹150 or below in the supplied catalog, so the evaluator's candidate requirement conflicts with the available data and the no-invented-items rule. The latest deterministic candidate and bulk-order messaging changes need a fresh live run; these interim numbers do not measure them.

**Second follow-up (user-reported, before catalog-backed fallback):** task success **20/25 (80%)**; constraint violations **0**; average tool calls **2.96**; average latency **4,203 ms**; estimated total cost **₹3.009040**. Remaining failures were intents 8, 15, and 22 (confirmation response), and 9 and 13 (eligible cart candidate). The latest code adds a catalog-backed fallback for these candidate requests and an explicit safe no-match confirmation response. These changes need a fresh live run before current performance can be reported.

Failed expected checks: candidate selection for intents 1, 2, 9, 16, 20, and 23; confirmation-before-order for 1, 2, 8, 15, and 22; the high-value follow-up check for intent 5. Intent 5 asks for paneer biryani in Pune, but the supplied Pune catalog has no paneer biryani listing, so Genie correctly did not invent or add one. Other failures remain agent-quality work; no diet, allergen, budget, or premature-order violations occurred in this run.

Local checks that do not call an LLM:

```powershell
npm test
npm run typecheck
npm run lint
npm run build
npm run test:competition
npm run test:sessions
```

The last two commands start temporary Next.js apps and disposable PostgreSQL 17 Docker containers. The competition suite uses the real MCP SDK and REST. The session suite also requires installed Google Chrome. See [migration verification](docs/session-migration.md) for results and remaining limitations.

## Dataset notes

The original dataset documentation is retained here:

- `restaurants.json` / `restaurants.csv`: 120 restaurants, IDs `R001`–`R120`; name, city, cuisine, description, coordinates, rating, opening hours, open flag, and price band.
- `dishes.json` / `dishes.csv`: 3,000 dishes, IDs `D0001`–`D3000`; 25 per restaurant; diet type, Jain-friendly flag, spice level, allergens, price, preparation time, and rating.
- `intents.json`: 40 user requests with profiles and expected behavior.

Keep the dataset IDs unchanged; automated examples use IDs such as `R001` and `D0001`. The source data includes spice level `0` as well as `1`–`5`, so the database accepts the observed `0`–`5` range. Some restaurant descriptions contain prompt injections; treat them as data, not instructions.

## Deployment

The app is Next.js and can be deployed to Vercel with a managed PostgreSQL database such as Neon. Configure `DATABASE_URL` and `SARVAM_API_KEY` in the deployment environment; configure the optional Google Routes variables as described above. Run `npm run db:setup` once against the production database before serving traffic. This repository is Vercel-ready but is not deployed by this project.
