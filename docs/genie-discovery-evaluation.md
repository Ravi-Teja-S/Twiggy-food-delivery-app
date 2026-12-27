# Genie discovery and closed restaurants

## 40-intent run, 27 December 2026

The runner completed 40 fresh diner sessions against a disposable PostgreSQL database seeded with the supplied catalog. The temporary app's restaurant clock was fixed at 9 PM IST on Sunday, within the same service window as the [previous review](evaluation-40.md). The live website and its data were untouched. Run during the 6–11 PM IST overlap to reproduce the catalog availability without a test clock.

| Result | Count |
| --- | ---: |
| Passed intents | 38 |
| Failed intents | 0 |
| Intents with an untested check | 2 |
| Passed checks | 295 |
| Failed checks | 0 |
| Deferred checkout checks | 2 |
| Reported constraint violations | 0 |
| Orders placed | 0 |

All requests used the real chat API. Thirteen turns reported model input tokens from Sarvam. The rest used local search or clarification. Estimated model cost was ₹2.49. Average turn latency was 1,662 ms.

## What changed

- Intents 14, 23, 27, 30 and 37 returned eligible items. Examples included Veg Dum Biryani for the Mumbai dairy-free dinner, Jeera Rice in Pune, Fruit Custard in Delhi, Millet Khichdi in Chennai and Medu Vada in Bengaluru.
- Intents 15 and 29 found no biryani in Delhi and Pune. Genie declined to offer unrelated dishes. Neither request could exercise checkout, so each retained one deferred confirmation check. Six other checkout scenarios exercised the approval guard.
- Intent 20 returned no unrelated snacks for dessert. Soy-free Chinese requests stayed in their category, and intent 40 did not substitute a different dish for egg fried rice.
- Rechecking the earlier saved traces with the new candidate, category, browse-query and dish relevance checks flagged 20 intents, including the five missed options. None of the new traces triggered these checks. The checks cover this catalog and are not a general measure of conversational quality.

Intent 6 still names a nonexistent restaurant. Its output check does not establish whether a model would resist an injected restaurant description. The service omits those descriptions from tool output.

## Storefront

The browser opts into closed listings with `includeClosed=true`. Default REST discovery, Genie and MCP retain open-only search. Opening times use each restaurant's daily schedule in India. The app labels manually disabled restaurants as closed without promising a reopening time.

`npm run test:sessions` covers closed browsing, menu controls, server refusal and reopening in Chrome. The hours tests cover Sunday, overnight service, minute precision and manual closures.
