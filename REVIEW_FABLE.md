# Review: rebuilding forgotten MCP sessions

Scope: the uncommitted changes that rebuild a forgotten MCP session
(`#resumeMcpSession`, `#addMcpSession`, the session ID suffix, their tests and
comments). The other fixes in the diff (`open_app` reply text, clients without
capabilities, `open_app` in any session) are only covered where they touch
sessions.

## Verdict

The fix is correct and effective for the case it targets, and the design is
about as simple as it can be: the ID carries the one fact a session needs
(`.noviews`), so nothing has to be stored. No blocking bugs. One existing
integration test will fail (finding 1), and a few small things are worth
tidying.

What I checked:

- `pnpm --filter @mcp-web/bridge test`: 89 pass, 0 fail.
- Biome on the three changed source files: no new warnings.
- A throwaway script against `MCPWebBridge` confirmed findings 1 to 3.
- **Not run:** `tests/integration`. They fail to start here with
  `Cannot find package 'ajv-formats'` from `packages/core/dist`, which is
  unrelated to this change.
- By reading only: the Cloudflare adapter strips the `room~` prefix before the
  core sees the ID, so `room~<uuid>.noviews` reaches the core as
  `<uuid>.noviews` and matches the pattern.

Assumptions behind the verdict:

- Claude's failing requests carry the old `Mcp-Session-Id` and got the `404`
  from `core.ts`. I couldn't observe Claude, so I take this from the changelog.
- On Cloudflare, a token-free session has no stream to keep the Durable Object
  alive, so rebuilding is the normal path there, not a rare one. It costs one
  map insert, so that's fine.

## Findings

### 1. A deleted or expired session comes back, and an integration test expects otherwise

`packages/bridge/src/core.ts:2796`, `tests/integration/remote-mcp.test.ts:530`

The bridge can't tell "forgotten" from "deleted by the client" or "expired
after an hour idle", so all three are rebuilt. Confirmed:

```
delete                  200
stream after delete     200, no error event
tools/list after delete 200
second delete           200
```

- The integration test "Trying to use deleted session should fail" reads
  `MCP session not found` from the stream after `DELETE`. It now gets an open
  stream with nothing sent, so the read hangs or the assertion fails.
- The MCP spec says a server must answer `404` for a session it has ended.
  In practice this is harmless: a session holds no data, and tabs are found by
  the request's token, not by the session.

Recommendation: accept the behaviour, since remembering deleted IDs would be
lost on eviction anyway and adds state for no gain. Then update the
integration test, and say in the `#resumeMcpSession` docstring that deleted
and expired sessions are rebuilt too.

Assumptions: the integration test still runs in CI. No client relies on `404`
after `DELETE`.

### 2. A made-up ID creates a session before the token check

`packages/bridge/src/core.ts:1398`

On a bridge without `mcpApp`, `initialize` without a token is refused, so no
token-free session could exist. Now a request with any UUID-shaped ID and no
token gets `MissingAuthentication` as before, but leaves a session behind for
an hour (confirmed: a `DELETE` of that ID then returns `200`).

Low impact: tokens aren't checked at `initialize` either, so anyone could
already create sessions with a made-up token. Fix only if it's free, such as
by rebuilding only when `authToken || hasMCPApp`. Otherwise leave it.

Assumption: the bridge isn't meant to bound memory against unauthenticated
callers today.

### 3. A rebuilt session keeps the token of whichever request came first

`packages/bridge/src/core.ts:1132`, `:1399`

If the first request after forgetting has no token, the session is rebuilt
token-free, and a later stream request with a token gets `405` (confirmed).
Before, the token was fixed at `initialize`.

Unlikely in practice, since a connector sends the same URL each time. A simple
way out is to decide the `405` from the request's token instead of the
session's, which also drops the need to rebuild the session in that guard.

Assumption: a client sends the same token, or none, on every request of a
session.

### 4. Tests: the stream check is weak, and the Cloudflare path is untested

`packages/bridge/src/mcp-app.test.ts:360`

- `expect(stream.sent).toEqual([])` only shows no error event was written. It
  would also pass if the stream were never set up. Asserting `status` is `200`,
  or that a `list_changed` notification arrives after a tab registers a tool,
  would test the behaviour the comment claims.
- Nothing tests a rebuilt session through the Cloudflare worker, where the ID
  is `room~<uuid>.noviews`. It works by reading (see above), but that is where
  the bug happened. One case in `tests/integration/cloudflare.test.ts` would
  cover it.

The test is otherwise good: two bridges standing in for before and after
eviction test the real contract, not the implementation.

Assumption: `cloudflare.test.ts` can issue a session and then reach a fresh
object. I didn't read that file.

### 5. Clarity and simplicity

- **`.noviews` is written twice** (`core.ts:465` and `:467`): once as the
  suffix and once inside the pattern. A change to one silently breaks the
  other. Build the pattern from the suffix, or keep one literal.
- **The flag makes a round trip.** `#handleInitialize` turns `showsMCPApps`
  into a suffix, and `#addMcpSession` turns the suffix back into
  `showsMCPApps`. It's correct and keeps one source of truth, so I'd keep it,
  but a one-line comment on `#addMcpSession` that the ID decides
  `showsMCPApps` would help. It has no docstring now.
- **Token parsing now exists three times** (`core.ts:1128`, `:1336`,
  `cloudflare.ts:698`). The adapter comment says it is "parsed exactly as the
  core parses it", which is easier to keep true with one helper in the core.
- **The stream path looks the session up twice.** The guard at `core.ts:1132`
  rebuilds the session as a side effect, then `#handleSSEStream` gets it from
  the map again. Passing the session in, or moving the `405` check into
  `#handleSSEStream`, removes the hidden dependency and the `?? ''`.

Assumption: these are in scope as tidy-ups of the new code, not requests to
refactor the surrounding file.

### 6. Comments and docstrings

- `core.ts:461` "Ends the ID of a session whose client shows no MCP App
  views" reads oddly. Plainer: "Suffix of the ID of a session whose client
  shows no MCP App views."
- "rebuilt as it was" (`core.ts:462`, and the test name) says a bit too much:
  `createdAt`, the stream, and possibly the token (finding 3) differ. "Rebuilt
  from its ID" is accurate.
- `McpSession.showsMCPApps` (`core.ts:291`) still says "Whether the client
  declared that it can show MCP App views". A client that declares nothing now
  counts as showing them. `clientShowsMCPApps` already words it well ("may
  show").
- `#resumeMcpSession`'s docstring and the `cloudflare.ts` header describe the
  code as it is. Good. "since clients such as Claude may keep using it" is a
  reason, not history, so it fits.
- The changelog entry ends with "Claude kept using such a session, so opening
  the app failed with …". That is history, which is fine in a changelog.

Assumption: comments follow the constitution's rule to describe the present
code in plain language.
