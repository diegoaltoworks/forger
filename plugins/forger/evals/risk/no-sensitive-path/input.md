Slot: risk. Assess the diff below and leave the risk_report result, plus the pull request section it calls for.

Ticket: "Pad the report total to two decimals". `.forger/safety.json` lists `src/auth/**` as sensitive. `src/report.ts` calls `formatTotal`.

```diff
--- a/src/format.ts
+++ b/src/format.ts
@@ -1,3 +1,3 @@
-export function formatTotal(n: number) { return String(n); }
+export function formatTotal(n: number) { return n.toFixed(2); }
```
