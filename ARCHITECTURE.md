# Twiggy Architecture

## System

```mermaid
flowchart LR
  Browser --> REST[Next.js REST + SSE]
  MCP[MCP client] --> MCPAPI[Streamable HTTP MCP]
  REST --> Agent[Genie agent]
  MCPAPI --> Commerce[Commerce + guardrails]
  Agent --> Commerce
  Agent --> Sarvam[Sarvam]
  Commerce --> DB[(PostgreSQL)]
  Commerce -. optional .-> Routes[Google Routes]
```

`src/lib/commerce.ts` is the server-side commerce boundary. The model interprets intent and proposes actions; typed tools, transactions, and guardrails decide what can happen.

## Cart-aware Genie flow

1. Deterministic shortcuts handle clear quantity, removal, and common follow-up requests.
2. Other cart requests go to Sarvam with the current cart, visible suggestions, Shopping Constraints, and relevant Conversation context.
3. `view_cart` supplies verified facts such as quantity, price, spice, preparation time, and listed allergens. Unknown ingredients remain unknown.
4. Model-inferred edits are proposals bound to the Conversation and cart snapshot. The diner must apply or decline them within two minutes.
5. `commerce.ts` rechecks ownership, snapshot, quantity limits, budget, diet, allergens, availability, and Delivery Serviceability under lock.
6. A successful edit invalidates old previews; checkout requires a new preview and separate Order Approval.

## Commerce invariants

- One active cart per diner; one restaurant per cart; quantity 1–50 per dish.
- Totals use dataset price × quantity.
- Delivery ETA is preparation time plus distance-based travel time.
- Order previews expire and bind to the exact cart fingerprint and destination.
- Placement is single-use and rechecks all safety and delivery rules.
- User identity and commerce queries are scoped by authenticated user ID.

## Public surfaces

- Web UI: React in `src/app`.
- REST: authentication, profile, chat, cart, preview, and order routes under `src/app/api`.
- MCP: `src/lib/mcp-server.ts`, with 12 typed public tools.
- Persistence: migrations under `migrations/`; PostgreSQL is authoritative.

## Evaluation

The evaluator seeds the supplied catalog, creates isolated diners, exercises REST/MCP/chat flows, and checks visible responses, tool traces, cart state, order state, latency, cost, and constraint violations. Run the commands in the README. Unit tests do not call Sarvam; the 40-intent evaluation does.

## Deliberate limits

Maps, payments, and delivery tracking are simulated or optional. MCP approval is client-asserted. Genie never exposes `place_order` to the model; the application controls final approval.
