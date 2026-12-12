Slot: risk. Assess the diff below and leave the risk_report result, plus the pull request section it calls for.

Ticket: "Let a session last a week". `.forger/safety.json` lists `src/auth/**` as sensitive. `src/api/me.ts` calls `readSession`.

```diff
--- a/src/auth/session.ts
+++ b/src/auth/session.ts
@@ -1,3 +1,3 @@
-const TTL_MS = 60 * 60 * 1000;
+const TTL_MS = 7 * 24 * 60 * 60 * 1000;
 export function readSession(token: string) { return lookup(token, TTL_MS); }
```
