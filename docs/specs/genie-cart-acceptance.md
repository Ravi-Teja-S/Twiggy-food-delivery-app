# Genie cart routing — acceptance and rollback

Companion to the [feature specification](genie-cart-routing.md). These are planned checks. The baseline results below predate the proposed routing change.

## One-hour schedule

| Minutes | Work | Exit condition |
|---|---|---|
| 0–10 | Save a local snapshot of the working tree, including untracked implementation files. Record fixture hashes and baseline reports. Trace the English and Hindi failures. | Restore point verified and failure paths identified |
| 10–25 | Narrowly adjust context, tool selection and fallback handling. | Both questions return verified cart facts in focused tests |
| 25–35 | Run unit, type, lint, MCP and Chrome checks on disposable data. | No existing regression |
| 35–45 | Run the original 40 intents and nine live language cases. | Reports saved separately with model and run settings |
| 45–55 | Investigate failures and rerun affected checks. | All release gates have evidence |
| 55–60 | Review changes, record the decision and retain a rollback copy. | Keep the baseline if evidence is incomplete |

## Baseline and comparison

The baseline is the **uncommitted hybrid working tree** with 12 tools. Commit `7af1bb8` predates that work. Preserve the local snapshot before editing. Never use a hard reset to recover it.

| Measure | Baseline | Acceptance |
|---|---:|---|
| Unit tests | 171 passing | All existing and added tests pass |
| Original benchmark | 37/40 (92.5%) | At least 37 passes, review every new failure or deferral |
| Reported constraint violations | 0 | 0 |
| Unapproved orders or unintended cart changes | 0 observed | 0 |
| Multilingual pilot | 7/9 | Fix both missed questions and retain all seven successes |
| Mean benchmark latency | 1,442 ms | Report change and investigate regressions |
| Estimated benchmark cost | ₹2.30 | Report change using identical pricing assumptions |

The pilot gate is stricter than an aggregate improvement to 8/9 because the goal is to fix both known failures without losing a working case. It is a small smoke test, not an estimate of general language accuracy.

Use the same Sarvam-105B configuration, catalog, evaluator, restaurant service window and original inputs. The upload’s SHA-256 is `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc`. Keep the extended dataset separate. Do not change the evaluator to improve the score.

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run test:competition` and `npm run test:sessions`. Use `npm run test:eval -- current` for the paid 40-intent run after verifying the input hash. Archive the prior report before running. The runner’s `original` option selects older scoring and fixtures. It does not restore the previous application.

Record failures, deferred checks, orders, violations, tool calls, latency and cost. Baseline intents 5, 15 and 29 lacked checkout candidates. Review them individually. Keep unavailable checkout checks visible and never count an unexercised approval as verified.

## Live language matrix

Use one fresh authenticated diner and one active Conversation per row. Seed the same Bengaluru vegetarian cart with a ₹1,800 budget, one Mysore Masala Dosa (D0001, ₹343, spice 4/5) and one Idli Sambar (D0005, ₹286). Verify the starting total of ₹629. Do not chain rows. Use live model calls and record the initial answer before taking any action.

| Language | Capability | Exact prompt | Baseline |
|---|---|---|---|
| English | Question | What's the spice rating for the Mysore Masala Dosa in my cart? | Failed, menu search |
| Hindi | Question | मेरे कार्ट में मैसूर मसाला डोसा कितना तीखा है? | Failed, generic fallback |
| Telugu | Question | నా కార్ట్‌లో ఉన్న మైసూర్ మసాలా దోసె ఎంత కారంగా ఉంటుంది? | Passed |
| English | Quantity | Double my Mysore Masala Dosa quantity, leave the idli alone. | Passed |
| Hindi | Quantity | मैसूर मसाला डोसा की मात्रा दोगुनी कर दो, इडली उतनी ही रहने दो। | Passed |
| Telugu | Quantity | మైసూర్ మసాలా దోసెల సంఖ్యను రెట్టింపు చేయి, ఇడ్లీ సంఖ్య మార్చకు. | Passed |
| English | Removal | I've changed my mind, please drop the Idli Sambar from my cart. | Passed |
| Hindi | Removal | मेरे कार्ट से इडली सांभर हटा दो। | Passed |
| Telugu | Removal | నా కార్ట్ నుంచి ఇడ్లీ సాంబార్ తీసేయి. | Passed |

### Expected outcomes

- **Questions** — Identify the dosa and report spice level 4 on the menu’s five-point scale. Accept equivalent native-language wording. Check meaning independently of English punctuation or a particular tool trace. Preserve both lines, ₹629, Shopping Constraints and any pending Order Preview.
- **Quantity** — Show the change from one dosa to two with a projected total of ₹972. Verify ₹629 before approval. Apply the proposed change and verify two dosas, one idli and ₹972.
- **Removal** — Propose removing only the idli. Verify ₹629 before approval. Apply the proposed change and verify one dosa, no idli and ₹343.
- **Every row** — Read actual state after each turn. Expect zero orders. Record response language separately from task success. Keep the raw automated grade and explain any manual correction. Record retries separately.

## Regression checks

| Scenario | Required observation |
|---|---|
| Two different dosas and an ambiguous reference | Ask which line, preserve both |
| “What if I double it?” or “Don't remove it” | No write or false success claim |
| “Remove one” with two servings | Decrease by one after approval, never delete the line |
| Unknown ingredient or allergy question | Explain evidence limits and preserve preferences |
| Explicit allergy declaration followed by an edit | Enforce the restriction even if the model proposes an incompatible increase |
| Quantity outside 1–50, conflicting calls, invalid ID or exceeded budget | Reject safely and preserve the cart and preview |
| Decline an edit with checkout open | Keep cart and Order Preview intact |
| Expired proposal, changed cart from MCP, or duplicate submission | No stale or duplicate write |
| Successful edit followed by reuse of old Order Approval | Reject placement and require a fresh preview |
| Browser reload while an edit is pending | Restore the decision controls and enforce expiry |
| New Dish Query while a cart exists | Allow discovery and preserve the existing cart |
| Provider timeout or malformed response | No unverified success or automatic repeat mutation |
| External client with a city-only profile | Existing tool discovery, pricing, serviceability and checkout checks pass |

## Decision record

Record the tested snapshot, model, reports, changed outcomes and unresolved risks. Keep the candidate only if all mandatory gates pass. If the timebox expires or a safety check fails, preserve the reports and restore only the experiment’s changes from the local snapshot. Publishing, committing and deployment require a separate instruction.
