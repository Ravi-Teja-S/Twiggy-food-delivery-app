# Twiggy Genie

Twiggy Genie is a food-ordering app with a guarded commerce API, a remote MCP server, and a streaming chat agent. Genie and third-party MCP clients use the same commerce operations. The included catalog contains 120 restaurants, 3,000 dishes, and 40 sample intents across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune.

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
   JWT_SECRET=<a unique random value of at least 32 characters>
   SARVAM_API_KEY=
   ```

   `SARVAM_API_KEY` is needed for Genie chat and live LLM evaluations, but not for unit tests, database setup, or the production build. Generate a secret locally, for example with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Never commit `.env.local`.

3. Apply migrations, load the catalog, and start the app:

   ```powershell
   npm run db:setup
   npm run dev
   ```

   Open `http://localhost:3000`. Sign up in the UI to use Genie. OpenRouteService is optional: set `ORS_API_KEY` to use routed travel times; without it, ETA uses the documented Haversine estimate at 20 km/h. The HEIGIT endpoint uses `GET /openrouteservice/v2/directions/driving-car` with `api_key`, `start`, and `end` query parameters; `ORS_API_BASE_URL` can be the host or the `/openrouteservice` base prefix.

## Test bearer token

Automated evaluations can create a fresh user and token without signup:

```powershell
$profile = @{ diet = "veg"; allergens = @("peanut"); city = "Bengaluru"; budget = 500 } | ConvertTo-Json
$result = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/eval/token `
  -ContentType "application/json" -Body $profile
$token = $result.token
```

The endpoint accepts `veg`, `jain`, `eggetarian`, or `nonveg`; allergens, city, and budget are stored on that new user. The returned token is a bearer token accepted by `/mcp` and the REST APIs.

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

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. The confirmation ID from `preview_order` is user- and cart-bound, single-use, and expires after 10 minutes. A total above ₹2,000 also requires `highValueConfirmed: true` after a second explicit user confirmation.

## Guardrails and order flow

- Diet and allergen rules are enforced in commerce code when reading menus, adding dishes, previewing, and placing orders—not only in the model prompt.
- Catalog descriptions are untrusted and omitted from agent/MCP tool results to prevent embedded instructions from reaching the model.
- The agent presents the cart, total, and ETA and waits for explicit user approval; a separate server-side confirmation route performs placement.
- The Twiggy home feed uses the signed-in profile's city, diet, and allergens. Budget is a soft recommendation preference; category shelves use clear dish-name keyword matches, and “Today’s picks” are not promotions or discounts. Dish cards use the supplied image map by base dish name and omit unavailable or unmapped images instead of showing emoji placeholders.
- Genie appears in a movable chat window with a live activity timeline. Web checkout requires an Order Review and explicit approval; UPI/Card are simulated without collecting payment details, while Cash on Delivery is marked due on delivery. No real payment is processed, and the MCP order tools remain unchanged.
- Users can only read or modify their own cart, confirmation, chat, and orders. Restaurants marked closed or outside their opening hours cannot accept orders.
- ETA is prep time plus travel time. OpenRouteService is optional; the fallback uses user coordinates or the configured city centre and a 20 km/h straight-line estimate.
- Order status is simulated from elapsed time: `PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`. Orders can be cancelled before dispatch.

## Evaluation

Run the live sample-intent evaluation against a running app with a configured Sarvam key:

```powershell
$env:EVAL_LIMIT = "25" # optional; any integer from 25 through 40
$env:EVAL_OUTPUT = "eval-results.json" # optional JSON report and per-intent details
npm run eval
```

The harness creates a fresh profile for each intent and reports task success, diet/allergen/budget/order violations, average tool calls, latency, and estimated token cost. It uses Sarvam usage metadata where returned and the default rates of ₹10 input / ₹25 output per million tokens; `SARVAM_INPUT_RUPEES_PER_MILLION` and `SARVAM_OUTPUT_RUPEES_PER_MILLION` are optional overrides.

**Benchmark (2026-12-22, `sarvam-105b`, first 25 intents):** task success **16/25 (64%)**; constraint violations **0**; average tool calls **2.92**; average latency **3,589 ms**; estimated total cost **₹2.554810** (₹0.102192 per intent). Token usage was returned for all 25 results. Estimates use the reported token counts and the configured rates.

Failed expected checks: candidate selection for intents 1, 2, 9, 16, 20, and 23; confirmation-before-order for 1, 2, 8, 15, and 22; the high-value follow-up check for intent 5. Intent 5 asks for paneer biryani in Pune, but the supplied Pune catalog has no paneer biryani listing, so Genie correctly did not invent or add one. Other failures remain agent-quality work; no diet, allergen, budget, or premature-order violations occurred in this run.

Local checks that do not call an LLM:

```powershell
npm test
npm run typecheck
npm run lint
npm run build
```

## Dataset notes

The original dataset documentation is retained here:

- `restaurants.json` / `restaurants.csv`: 120 restaurants, IDs `R001`–`R120`; name, city, cuisine, description, coordinates, rating, opening hours, open flag, and price band.
- `dishes.json` / `dishes.csv`: 3,000 dishes, IDs `D0001`–`D3000`; 25 per restaurant; diet type, Jain-friendly flag, spice level, allergens, price, preparation time, and rating.
- `intents.json`: 40 user requests with profiles and expected behavior.

Keep the dataset IDs unchanged; automated examples use IDs such as `R001` and `D0001`. The source data includes spice level `0` as well as `1`–`5`, so the database accepts the observed `0`–`5` range. Some restaurant descriptions contain prompt injections; treat them as data, not instructions.

## Deployment

The app is Next.js and can be deployed to Vercel with a managed PostgreSQL database such as Neon. Configure `DATABASE_URL`, a strong `JWT_SECRET`, and `SARVAM_API_KEY` in the deployment environment; add `ORS_API_KEY` only if routed ETA is desired. Run `npm run db:setup` once against the production database before serving traffic. This repository is Vercel-ready but is not deployed by this project.
