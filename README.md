# Twiggy Genie

A food-ordering app that people and AI assistants can both use. The website, the Genie chat agent and a remote MCP server share one commerce layer, so diet, allergen and checkout rules are enforced in code. The catalog has 120 restaurants and 3,000 dishes across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Delivery and payment are simulated.

- Live app: https://twiggy-food-delivery-app.vercel.app
- MCP endpoint: https://twiggy-food-delivery-app.vercel.app/mcp (Streamable HTTP, bearer token)
- Design and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md)

## Setup

Requirements: Node.js 22+, npm and Docker Compose.

```powershell
npm ci
docker compose up -d
Copy-Item .env.example .env.local   # then fill in the values
npm run db:setup                    # migrations and catalog seed
npm run dev                         # http://localhost:3000
```

`SARVAM_API_KEY` is needed only for Genie chat and live evaluations. Never commit `.env.local`.

### Google Maps (optional)

Set `GOOGLE_ROUTES_API_KEY` (server: Routes and Geocoding) and `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (browser: restrict by origin to Maps JavaScript and Places API (New)). `GOOGLE_ROUTES_FREE_REQUESTS` is a monthly allowance shared by map opens, searches, geocoding and routing. Twiggy stops at 80% of it, and zero disables these requests. It is not billing enforcement, so also set provider quotas.

## Test logins

There are no shared, pre-seeded accounts.

**Browser:** choose **Create account** and enter any unused email, a password of 10 or more characters, diet, city, address and allergens. To check out, set a delivery pin under **Delivery addresses**.

### Get a bearer token for an existing Twiggy account

Run these commands in PowerShell using your account on the [public Twiggy app](https://twiggy-food-delivery-app.vercel.app). The password prompt hides your input.

```powershell
$base = "https://twiggy-food-delivery-app.vercel.app"
$email = Read-Host "Twiggy email"
$password = Read-Host "Twiggy password" -AsSecureString
$token = $null
try {
    $body = @{
        email = $email
        password = [System.Net.NetworkCredential]::new("", $password).Password
    } | ConvertTo-Json
    $token = (Invoke-RestMethod -Method Post -Uri "$base/api/auth/mcp/token" -ContentType "application/json; charset=utf-8" -Body $body -ErrorAction Stop).token
} finally {
    Remove-Variable password, body -ErrorAction SilentlyContinue
}
```

The token lasts 12 hours and uses your existing profile, cart and orders. This command displays the account email without printing the token.

```powershell
(Invoke-RestMethod -Uri "$base/api/profile" -Headers @{ Authorization = "Bearer $token" }).user.email
```

To connect an assistant, run `Set-Clipboard -Value $token` and paste it into the client's bearer token field. For a custom header, use `Authorization: Bearer <token>`. Keep the token private and clear the clipboard after pasting.

To revoke a session, find its ID with `GET /api/auth/sessions`, then send `DELETE /api/auth/sessions` with `{"sessionId":"<id>"}`.

### Create a fresh evaluation diner and token

```powershell
$base = "https://twiggy-food-delivery-app.vercel.app"
$body = @{ diet = "veg"; allergens = @("peanut"); city = "Bengaluru"; budget = 500 } | ConvertTo-Json
$token = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType "application/json" -Body $body).token
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. Every call creates a new diner with an empty cart. The token lasts 12 hours.

## Connect an MCP client

Send `Authorization: Bearer <token>` on every request. With MCP Inspector, run `npx @modelcontextprotocol/inspector`, choose **Streamable HTTP**, enter the `/mcp` URL and add the header.

| Tool | Purpose |
| --- | --- |
| `search_dishes` | Find dishes across open menus, three per page |
| `search_restaurants` | Browse restaurants |
| `get_menu` | One restaurant's menu with orderability per dish |
| `add_to_cart` | Add a selected dish |
| `remove_cart_item` | Remove all units of one dish using its `dishId` from `view_cart`. Preview again before checkout. |
| `replace_cart_item` | Swap a dish within the same restaurant |
| `update_cart_quantity` | Set, increase, decrease or multiply the count of one existing dish. Supply its current `expectedQuantity` from `view_cart`. |
| `view_cart` | Read current quantities, prices, spice, diet, listed allergens and preparation times. |
| `preview_order` | Create a confirmation ID for the exact cart and destination |
| `place_order` | Place the previewed order |
| `track_order` | Read order status |
| `cancel_order` | Cancel before dispatch |

For the next search page, send `{ ...result.searchContext, cursor: result.nextCursor }`. Stop when `nextCursor` is null. Pass `deliveryConfirmed: true` to `place_order` only after the diner approves the preview. Totals above ₹2,000 also need `highValueConfirmed: true`.

### Editing a cart

Genie and MCP share the same cart operations. For example, to double an existing quantity of two, call `update_cart_quantity` with the dish ID returned by `view_cart`.

```json
{ "dishId": "D0001", "operation": "MULTIPLY", "quantity": 2, "expectedQuantity": 2 }
```

Use `SET` for an absolute count and `INCREASE` or `DECREASE` for a relative change. The result must be 1–50. Use `remove_cart_item` for the whole line. If the observed count is stale, read the cart again and ask the diner before retrying. Successful edits require a fresh checkout preview.

In Genie, direct requests such as “make it two” with one cart item can run locally. For an edit inferred by Sarvam, Genie shows the proposed change and total. Choose **Apply change** or **Keep my cart** within two minutes. This decision applies only to the cart edit. Checkout has its own approval. External MCP clients manage their own interaction with the diner.

## Feature status

### Genie cart routing

Genie now includes the active cart, Shopping Cycle constraints, visible suggestions, and relevant Conversation context when Sarvam handles an unresolved cart request. Cart questions are answered from verified `view_cart` data without changing preferences or invalidating an open Order Preview. Model-inferred edits remain proposals: the diner must choose **Apply change** or **Keep my cart**, and successful edits require a fresh preview.

The implementation keeps deterministic shortcuts for explicit quantity and removal commands, uses server-computed totals and quantities, and rejects stale proposals through cart snapshots and the existing user lock. See [the routing specification](docs/specs/genie-cart-routing.md) and [the acceptance plan](docs/specs/genie-cart-acceptance.md).

| Feature | Status | Where |
| --- | --- | --- |
| Accounts, profile, per-user carts and orders | Done | `src/lib/auth.ts`, `/api/profile` |
| Search, menus, cart, orders; closed restaurants refused | Done | `src/lib/commerce.ts` |
| Diet and allergen checks in code | Done, limited synonym list | `src/lib/guardrails.ts` |
| Single-use, expiring order confirmation | Done | `previewOrder`, `placeOrder` |
| Extra approval above ₹2,000 | Done | `placeOrder` |
| Restaurant descriptions kept from the model | Done | `agent.ts`, `mcp-server.ts` |
| MCP server, 12 tools with input and output schemas | Done | `src/lib/mcp-server.ts` |
| Genie chat with streaming and tool trace | Done | `src/lib/agent.ts` |
| Indian-language and code-mixed dish requests | Done, model dependent | `agent.ts` system prompt |
| Order status and tracking | Simulated | Status follows elapsed time |
| Payments (UPI, card, cash on delivery) | Simulated | No details collected |

### Known limitations

- Over MCP, human approval is asserted by the client through `deliveryConfirmed` and `highValueConfirmed`. The server cannot verify that a person saw the preview.
- MCP has no tool to remove an item, change its quantity downward or clear the cart, so a client cannot switch restaurants once items are added.
- Over MCP, allergies mentioned only in conversation are not enforced. Only the saved profile (and constraints set through Genie chat) are.
- Allergen synonyms are limited: for example, "cashew", "wheat" and "prawn" in a profile do not map to `tree_nut`, `gluten` or `shellfish`.
- The profile budget is a soft preference. A hard cap applies when `budgetLimit` is passed or stated in Genie chat.
- No rate limiting on login or `/api/eval/token`, and the latter is public.

## Evaluation

Run against a local app with a seeded test database and a Sarvam key. It creates diners and changes carts.

```powershell
$env:EVAL_LIMIT = "40"                       # 25 to 40
$env:EVAL_OUTPUT = "eval-results.json"
$env:EVAL_BASE_URL = "http://localhost:3000"
npm run eval
```

`EVAL_EXERCISE_ORDER_PREVIEW` (`0` or `1`) controls checkout coverage. Leave `EVAL_APPROVE_AS_COD_IDS` and `EVAL_HIGH_VALUE_CONFIRM_IDS` unset to avoid approved placements. See the [40-intent review](docs/evaluation-40.md): a passing score can still hide missed dishes or unrelated alternatives.

Historical runs, using earlier fixtures and scoring (not comparable with current code):

| Run | Task success | Constraint violations | Avg tool calls | Avg latency |
| --- | --- | --- | --- | --- |
| Baseline, 22 Dec 2026, 25 intents | 16/25 | 0 | 2.92 | 3,589 ms |
| Follow-up 1 | 13/25 | 0 | 2.52 | 3,917 ms |
| Follow-up 2 | 20/25 | 0 | 2.96 | 4,203 ms |

Follow-up 1 mostly failed with empty carts on constrained meal or cuisine requests. Follow-up 2 still failed candidate selection (intents 9, 13) and confirmation responses (8, 15, 22), which led to a catalog-backed fallback and an explicit no-match reply. Current code has no fresh live result recorded here.

## Checks without an LLM

```powershell
npm test
npm run typecheck
npm run lint
npm run build
npm run test:competition   # needs Docker
npm run test:sessions      # needs Docker and Google Chrome
```

See [migration verification](docs/session-migration.md) for session test results.

## Deployment

Deploy on Vercel with a managed PostgreSQL database such as Neon. Set the variables in `.env.example`, set `TWIGGY_PUBLIC_ORIGIN` to the exact public origin, and run `npm run db:setup` once against the production database.

## Dataset

`restaurants.json` (`R001`–`R120`), `dishes.json` (`D0001`–`D3000`) and `intents.json` (40 requests), with CSV copies of the first two. Keep IDs unchanged. Spice level ranges from 0 to 5. Some restaurant descriptions contain prompt injections; treat them as data.

## AI usage log

| AI | Used for | Reviewed or decided by me |
| --- | --- | --- |
| Sarvam (`sarvam-105b`) | Runtime model for Genie chat | TODO |
| Claude | Drafting README and ARCHITECTURE.md from the source | TODO |
| TODO: coding assistants used | TODO | TODO |
