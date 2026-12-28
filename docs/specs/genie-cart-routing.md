# Genie cart questions and edits with Sarvam

**Status** — Proposed · ready-for-agent · 60-minute timebox

**Release decision** — Ship only if the [acceptance plan](genie-cart-acceptance.md) passes. Otherwise retain the current local hybrid version.

## Problem Statement

A diner who asks how spicy a dosa is can get a menu search or a generic fallback even though the answer is already in their cart. In the live pilot, the English question triggered a search, the Hindi question got a clarification, and the Telugu question got the correct spice level. All six quantity and removal scenarios succeeded. Diners need factual answers without losing their cart, changing Shopping Constraints or interrupting an Order Preview.

## Solution

Give Sarvam the current cart and Conversation context when interpreting free-form cart requests. Let Genie answer from verified cart data, clarify an ambiguous reference, or propose a single edit. Keep the existing fast paths for clear commands and explicit controls. A model-proposed change shows the dish, count and revised total before the diner chooses **Apply change** or **Keep my cart**. Order Approval remains separate.

## User Stories

1. As a diner, I want to ask about dishes in English, Hindi or Telugu, so that I can use familiar phrasing.
2. As a diner, I want Genie to recognize a dish already in my cart, so that I can ask about it without restarting discovery.
3. As a diner, I want the correct spice level and scale, so that I can decide whether to keep a dish.
4. As a diner, I want listed allergens distinguished from unknown ingredients, so that I understand the limits of the menu data.
5. As a diner, I want to ask about price or diet without saving a new preference, so that my Shopping Constraints stay intact.
6. As a diner, I want a question about a pending Order Preview to leave it valid, so that I can resume checkout.
7. As a diner, I want Genie to clarify which dosa I mean when several match, so that it edits the right line.
8. As a diner, I want to set, increase, decrease or multiply a quantity, so that I can adjust portions naturally.
9. As a diner, I want “one less” to preserve remaining servings, so that I do not lose the entire dish.
10. As a diner, I want to drop one dish while keeping the others, so that I can change my mind without rebuilding the cart.
11. As a diner, I want hypothetical and negative requests to leave the cart untouched, so that I can explore options safely.
12. As a diner, I want to review a proposed edit and its price, so that I can catch a misunderstanding before it takes effect.
13. As a diner, I want to decline an edit without cancelling checkout, so that my existing Order Preview survives.
14. As a diner using multiple clients, I want stale proposals rejected, so that a change made elsewhere is preserved.
15. As a diner, I want a fresh Order Preview after an edit, so that I approve the exact total and destination.
16. As a diner, I want failed requests to leave a clear next step, so that I can recover without duplicating an edit.
17. As an external MCP client user, I want the same cart rules to apply across clients, so that I can continue a Shopping Cycle in Genie.
18. As a judge, I want city-only profiles and existing bearer tokens to work, so that I can use the competition workflow.

## Implementation Decisions

- **Prioritize question routing.** Inspect the model response, tool events and final text for the two failures. Distinguish a wrong tool proposal from an application fallback replacing a valid answer. Change only the affected paths.
- **Reuse the existing bounded ReAct loop.** Give Sarvam first choice for unresolved conversational cart requests. Include the current cart, recent visible suggestions, Shopping Constraints and relevant Conversation context. Keep explicit controls, clear shortcuts and safety checks deterministic. Avoid a second classification call.
- **Separate reading from editing.** Use the existing `view_cart` result for questions. A verified answer may use the current turn’s snapshot. Do not force another tool call. A dish name alone must not trigger discovery after a cart question has been answered. Preserve explicit new Dish Queries.
- **Ground answers.** Match the requested line and report only verified facts. Distinguish preparation time from Delivery ETA. If information is missing, say so. Never promise that an unlisted allergen is absent. Resolve questions before persisting inferred preferences. Continue to honor explicit allergy declarations.
- **Keep shared edits.** Use `update_cart_quantity` and `remove_cart_item`. The server computes the new count and total. Keep the 1–50 limit. Never convert a decrease to zero into silent removal. Reject conflicting or duplicate proposals.
- **Preserve the existing edit decision.** Model-inferred edits require a separate affirmative cart action. Keep the two-minute expiry, Conversation binding and cart snapshot check under lock. Recheck ownership, applicable budget, diet, allergens, availability and Delivery Serviceability. Invalidate earlier previews on successful edits. Leave unrelated lines unchanged.
- **Preserve checkout.** A cart action cannot authorize placement or cancellation. Keep single-use Order Approval, expiry, destination validation and the extra confirmation above ₹2,000.
- **Handle failures conservatively.** On invalid arguments, timeout or uncertain execution, read the current state before retrying. Never silently replay a mutation or claim success without a verified result.
- **Preserve the commerce contract.** Keep all 12 public MCP tools, schemas, REST routes, authentication and storage unchanged. Keep dataset prices times quantities, optional maps, city-centre fallback, same-city ordering and preparation plus travel time for Delivery ETA.

## Testing Decisions

Use the existing authenticated chat endpoint as the primary test surface. Assert the diner-visible answer and independently read the cart and orders. Check Shopping Constraints and pending previews for unintended changes. Reuse existing competition integration tests and Chrome session tests for shared state, approvals and controls. Scripted model responses cover orchestration faults. Live Sarvam calls measure interpretation. See the [test matrix and release gates](genie-cart-acceptance.md).

## Out of Scope

Multi-agent orchestration, separate classifiers, planning frameworks, parallel tool execution, automatic optimization loops, new commerce tools, schema migrations, major UI changes, wholesale removal of shortcuts, and changes to scoring or supplied fixtures. Full translation of the interface is deferred.

## Further Notes

The scope is the smallest change that fixes both known question failures while preserving working edits. The original benchmark contains 13 distinct prompt texts across 40 profiles and cases. Its score alone cannot establish multilingual reliability. The local competition suite cannot certify the hidden evaluator.
