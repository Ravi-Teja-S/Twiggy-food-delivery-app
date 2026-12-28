# Twiggy Genie

Twiggy is a food-ordering assistant for discovering dishes, maintaining a cart, reviewing delivery details, and placing simulated orders. It supports the web app, authenticated chat, and the same commerce contract through MCP.

## Evaluation-ready setup

Requirements: Node.js, Docker Desktop, PostgreSQL via the test harness, and a Sarvam API key for live model evaluation.

```powershell
npm install
Copy-Item .env.example .env.local
# Set SARVAM_API_KEY and database values in .env.local
npm run db:setup
npm run dev
```

The supplied dataset is authoritative: `restaurants.json` has 120 restaurants, `dishes.json` has 3,000 dishes, and `intents.json` has the 40-intent benchmark. Prices are dataset prices multiplied by quantity.

## Core behavior

- Search results show dish, restaurant, price, ETA, orderability, and relevant diet/allergen warnings.
- A cart contains one restaurant and quantities from 1–50 per dish.
- Cart questions use verified cart data and do not change Shopping Constraints or an open Order Preview.
- Clear quantity/removal edits are deterministic; model-inferred edits require **Apply change** or **Keep my cart**.
- Cart edits use snapshots and locks. Changed or expired proposals are rejected safely.
- Every cart change invalidates the previous Order Preview. Order Approval remains separate and single-use.
- Delivery City, saved addresses, diet, allergens, budget, restaurant hours, and serviceability are rechecked server-side.

## Verification

```powershell
npm test
npm run typecheck
npm run lint
npm run build
npm run test:competition   # Docker
npm run test:sessions      # Docker + Chrome
npm run test:eval -- current # 40-intent Sarvam run
```

Latest local evidence: 171 unit tests passed; competition and browser session suites passed; the 40-intent run scored 37/40 with zero constraint violations. Intents 5, 15, and 29 had no checkout candidate in the supplied catalog.

## MCP and security

The MCP server exposes 12 public commerce tools with typed schemas. MCP uses bearer sessions; REST uses authenticated web sessions. Commerce queries are scoped by user ID. Models cannot place orders directly in Genie. Placement rechecks ownership, expiry, cart fingerprint, destination, limits, diet, allergens, serviceability, and restaurant availability.

## Known limitations

- Live language quality depends on Sarvam and its configured model.
- MCP clients assert human approval; the server cannot prove a person saw the preview.
- Allergen matching uses the repository’s bounded synonym list.
- Payments and delivery tracking are simulated.

See [ARCHITECTURE.md](ARCHITECTURE.md), [the routing spec](docs/specs/genie-cart-routing.md), and [the acceptance plan](docs/specs/genie-cart-acceptance.md).
