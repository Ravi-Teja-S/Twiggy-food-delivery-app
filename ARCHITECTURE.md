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

## AI agent design

`src/lib/agent.ts` is a bounded ReAct-style orchestrator around Sarvam Chat Completions:

```mermaid
flowchart TD
  User[Diner request] --> Context[Build Conversation context]
  Context --> Route{Deterministic shortcut?}
  Route -->|Yes| Local[Handle clear follow-up or cart control]
  Route -->|No| Model[Sarvam bounded tool loop]
  Model --> Tools[Typed tools: search, cart, preview, orders]
  Tools --> Commerce[Commerce + guardrails]
  Commerce --> Result[Verified tool result]
  Result --> Model
  Model --> Answer[Answer diner]
  Local --> Answer
  Answer --> Decision{Cart edit proposed?}
  Decision -->|No| Done[End turn]
  Decision -->|Yes| Review[Apply change / Keep my cart]
  Review --> Check[Lock, snapshot, ownership, policy checks]
  Check -->|Approved| Mutate[Update cart; invalidate preview]
  Check -->|Rejected or stale| Safe[No mutation; recovery message]
  Mutate --> Done
  Safe --> Done
```

- **Input context:** current Conversation, Search City, visible suggestions, cart snapshot, Shopping Constraints, and relevant profile state.
- **Routing:** deterministic shortcuts handle clear follow-ups and explicit cart controls; unresolved requests are sent to Sarvam without a second classifier.
- **Tools:** Sarvam receives the 12 typed commerce tools from `tool-specs.ts`. Tool calls are sequential, validated with Zod, and executed by server code.
- **Cart questions:** `view_cart` is the factual source of truth. Answers distinguish listed allergens from unknown ingredients and never persist an inferred preference.
- **Cart edits:** model-proposed edits become expiring, Conversation-bound proposals. The UI requires **Apply change** or **Keep my cart**.
- **Authority:** the model cannot bypass ownership, cart snapshots, diet/allergen checks, budget, serviceability, preview expiry, or Order Approval. It cannot place an order from Genie.
- **Failure handling:** malformed, timed-out, stale, duplicate, or unsafe actions fail closed and return a recovery step; mutations are not silently replayed.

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
