# Review of MCP session recovery

The change restores tool listing and view reads when the client sends the same token to a fresh bridge. I would fix the stream recovery and deletion cases before merging. Both depend on which request arrives next, and the current tests miss that ordering.

## 1. High — A reconnecting stream can permanently lose notifications for the session

**Assumption.** A token-backed client can reconnect its SSE stream using only its session ID, before sending another authenticated POST. The Cloudflare router explicitly supports that request shape in `packages/bridge/src/adapters/cloudflare.ts:633`.

At `packages/bridge/src/core.ts:1132`, the GET creates a session with an undefined token before returning 405. Later requests find that entry at line 2801 and keep its missing token. I confirmed that an ID-only GET against a fresh bridge returned 405, an authenticated tool listing returned 200, and even an authenticated stream retry still returned 405. A user can keep calling tools while the host stops receiving tool and resource list changes.

Avoid caching a token-free session when the bridge lacks the information to recover its notification subscription. For full ID-only recovery, retain enough information to identify the original subscription across restarts. In the regression test at `packages/bridge/src/mcp-app.test.ts:358`, open the stream first and trigger an actual list change. The current test restores the session through an authenticated tool listing first and checks only that the stream initially sends nothing.

## 2. Medium — A successful DELETE can be undone by the next request

**Assumption.** A successful session close is final for that ID. A delayed request or automatic stream reconnect can arrive after the client closes the session.

At `packages/bridge/src/core.ts:2802`, an ID that matches the pattern is enough to create a session. Explicit deletion at line 2821 and loss of the in-memory map therefore look identical. I confirmed that DELETE returned 200 and a subsequent tool listing with the same ID also returned 200. The existing deletion test stops at the DELETE response.

Keep explicit termination distinguishable from recoverable loss, and check that a subsequent POST and stream reconnect reject the closed ID. If the bridge cannot retain termination state for the supported lifetime of an ID, change the DELETE behavior to reflect the guarantee it can provide.

## 3. Medium — The first deployment changes what some existing clients see

**Assumption.** Clients can keep an ID issued by the previous release across deployment. Some of those clients explicitly declared capabilities without view support.

The previous initializer issued a plain UUID to every client. At `packages/bridge/src/core.ts:2779`, recovery interprets every plain UUID as a view-capable session. An existing client that had no view support can therefore gain an unusable `open_app` tool after deployment. The two-bridge test issues both IDs with the new code, so it covers subsequent restarts only.

Give newly issued IDs an explicit marker for both capability states. Choose and document a fallback for ambiguous legacy IDs. If showing the app to every legacy session is the intended compatibility trade-off, document that exception and test it with a bare UUID.

## 4. Low — Describe exactly what recovery infers from an ID

**Assumption.** The comments should help a maintainer understand the wire format and its limits independently of any particular host.

“Ends the ID” at `packages/bridge/src/core.ts:462` is hard to parse. The recovery docstring at line 2789 and the adapter comment at `packages/bridge/src/adapters/cloudflare.ts:32` repeat the eviction story, while omitting the fact that a missing entry is accepted based on its shape alone. A shorter suffix comment would be “Session IDs ending in .noviews hide the app from tool listings.” Describe the lookup and fallback once on the recovery method, and leave the adapter comment to explain which state eviction clears. The changelog is the appropriate place for the observed Claude behavior.

## Verification

All 31 tests in `packages/bridge/src/mcp-app.test.ts` and `packages/client/src/client.test.ts` passed. I also exercised the stream-first, post-delete, and bare-UUID cases through the core's HTTP handlers. These were local checks. I did not run a deployed Durable Object or a live Claude client.
