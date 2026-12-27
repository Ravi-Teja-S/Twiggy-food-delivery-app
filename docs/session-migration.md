# Session cutover verification

## Approved cutover policy

The project owner confirmed the following settings during the branch review for #7, after implementation and before rollout. WEB sessions last 30 days and MCP sessions last 12 hours. Neither renews automatically. JWTs are rejected immediately at cutover with no grace period. Browser users sign in again, registered assistants obtain replacement credentials with the password endpoint, and evaluation clients request fresh diners. See the [replacement procedure](../README.md#browser-and-assistant-sessions).

## Branch verification after review

All 127 Vitest tests, TypeScript, ESLint, Chrome session checks and real MCP/REST competition checks passed. The browser suite exercised signup through the form, restart, differing internal and public hostnames, rejection of a mixed bearer and cookie, and a stale sign-out retry after switching diners. The local test used HTTP with a configured public origin. Production proxy and TLS verification remain rollout checks.

The [two live evaluation commands](competition.md#comparing-live-evaluation-runs) each ran 40 intents against a separate seeded database with `sarvam-105b`. Both recorded zero orders and zero reported constraint violations.

| Runner | Passed intents | Remaining checks |
| --- | --- | --- |
| Original at `2099cf1` | 38/40 | Confirmation failed on 15 and 29. The default runner deferred the high-value check on 5. |
| Current | 38/40 | 295 checks passed, none failed. Confirmation was untested on 15 and 29. |

Genie found no eligible chicken biryani for 15 and 29, so neither had an Order Preview. The original scorer requires a suggestion or preview, while the current scorer reports these checks as untested. Both final runs returned chicken biryani for intent 8 after the alias correction. The original runner now sees the actual cuisine filters sent to search. Its scoring and inputs remain frozen.

## Original migration checks

Checked locally against [#1](https://github.com/Ravi-Teja-S/Twiggy-food-delivery-app/issues/1) for [#7](https://github.com/Ravi-Teja-S/Twiggy-food-delivery-app/issues/7). The prerequisite issues were open on GitHub. Verification used their implementations on the current branch.

| Prerequisite | Evidence before JWT removal |
| --- | --- |
| #2 | Migration 009 applied on empty PostgreSQL. Failed session insertion rolled back diner creation. Expired MCP credentials failed on REST and MCP. A correctly signed JWT still worked. |
| #3 | Chrome restarted with a saved profile. Page scripts could not read the cookie value, and startup removed the obsolete token. Cookie-only MCP, wrong-type credentials, invalid bearer fallback and cross-site profile updates failed. |
| #4 | Signing out invalidated replay while another browser and assistant stayed connected. Only the owner could revoke a session. Saved work survived. |
| #5 | Network and 503 failures on profile, cart and orders allowed retry. Reauthentication restored authorized work, kept other diners isolated and required fresh approval after cart changes. |
| #6 | Real Streamable HTTP initialization, tools and REST passed for all diets, including duplicate concurrent city-only profiles. Guardrails, cart isolation, confirmation checks and order ownership passed. |

Before removal, two assistants also obtained independent credentials through the registered password endpoint. No client required JWT issuance. See the [replacement procedure](../README.md#browser-and-assistant-sessions).

## Post-cutover results

- `npm run test:sessions` passed in Chrome. The signed JWT returned 401 on REST and MCP even with the old secret configured and a valid WEB cookie. Cookie checkout rejected missing, expired, changed and consumed approvals and placed one order.
- `npm run test:competition` passed with the SDK and REST, including the unchanged 201 token-only response, diet and allergen checks, cross-diner rejection and single placement. The rollback check deliberately produces one HTTP 500.
- `npm test` passed 96 tests across 20 files. TypeScript and ESLint passed.

Both integration suites use temporary apps and disposable PostgreSQL containers. The tests simulate expiry by aging fixtures. Deployment, production data and real client reconnection were outside this check.

## Historical live evaluation before review

Ran the unchanged `scripts/eval.ts` against a temporary app seeded with the full catalog and the configured Sarvam model (`sarvam-105b`). All 40 intents completed. **17/40 passed**, with zero reported constraint violations and no authentication failures. Estimated model cost was ₹5.67.

All 23 failures included `dish_search_has_required_cuisine`. The evaluator requires a nonempty cuisines array on every search, while `src/lib/dish-search.ts` permits omission for all categories. Intents 5 and 16 also failed `displayed_suggestions_safe`. Each suggested dish occurred twice in the tool results with orderability allowed. The evaluator compares the number of matching rows with the number of displayed suggestions. Catalog checks confirmed the four dishes met those profiles' diet and allergen restrictions.

The live run used default settings, which defer the high-value checkout check. Intent 5 supplies a ₹400 budget for a scenario requiring a total above ₹2,000. These scoring and fixture discrepancies remain open. No scoring or commerce rules changed.
