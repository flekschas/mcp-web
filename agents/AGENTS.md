# MCP-Web

A bridge architecture that allows web frontends to be controlled by AI agents through the Model Context Protocol (MCP). Web apps expose their state and actions as tools that AI can understand and invoke.

```
Claude Desktop <-> MCP Client <-> Bridge Server <-> Frontend Library (in Web App)
```

In browsers with WebMCP, the frontend library also registers its tools with
the browser, so browser agents can call them without the bridge. See the
`mcp-web` skill for the WebMCP-only setup.

## Packages

| Package | Path | Description |
|---------|------|-------------|
| `@mcp-web/core` | `packages/core/` | Frontend library - MCPWeb class, state tools |
| `@mcp-web/bridge` | `packages/bridge/` | WebSocket/HTTP bridge server - MCPWebBridge class |
| `@mcp-web/client` | `packages/client/` | MCP client connecting Claude Desktop to bridge |
| `@mcp-web/react` | `packages/integrations/react/` | React hooks and components for state management |
| `@mcp-web/app` | `packages/app/` | MCP Apps - visual tools and views, Vite build config |
| `@mcp-web/types` | `packages/types/` | Shared TypeScript type definitions |
| `@mcp-web/decompose-zod-schema` | `packages/decompose-zod-schema/` | Zod schema decomposition utilities |
| `@mcp-web/tools` | `packages/tools/` | Reusable tool implementations |

## Available Skills

Load these skills for detailed guidance on specific tasks:

| Skill | When to Use |
|-------|-------------|
| `mcp-web` | Building MCP-Web apps, exposing frontend state to AI, registering tools, using `@mcp-web/*` packages |
| `mcp-web-agent-docs` | Updating agent documentation in `./agents/` |

## Development Commands

```bash
pnpm install          # Install all dependencies
pnpm build            # Build all packages
pnpm test             # Run all tests
pnpm clean            # Clean build artifacts

# Package-specific
pnpm --filter @mcp-web/core build
pnpm --filter @mcp-web/bridge dev
```

## Code Standards

- TypeScript throughout, ES modules (`"type": "module"`)
- Biome for linting/formatting (single quotes, 2 spaces, 80 char width)
- Use `unknown` instead of `any` for unknown types
- Descriptive variable names

## Key Entry Points

| Purpose | File |
|---------|------|
| Frontend integration | `packages/core/src/index.ts` |
| Bridge server | `packages/bridge/src/bridge.ts` |
| MCP client | `packages/client/src/client.ts` |
| Type definitions | `packages/types/src/index.ts` |

## Testing with Claude

To test a demo or app with Claude as a remote MCP server, expose the bridge
with [ngrok](https://ngrok.com/), such as `ngrok http 3001`, and add the
forwarding URL as a custom connector. `demos/README.md` has the steps for the
HiGlass demo, whose bridge runs on port 3011. Things to know:

- Claude's servers don't reach Cloudflare quick tunnels (`trycloudflare.com`),
  so use ngrok.
- With `mcpApp`, the URL needs no `?token=…`. Add one only if AI should also
  reach the app in the browser.
- Claude caches the view. After rebuilding it, add the connector again under a
  new URL, such as `<FORWARDING_URL>/?v=2`, or Claude keeps showing the old
  one.
- Claude gets the tools of the first view in a conversation only with the
  user's next message, so the request after `open_app` has to wait for a
  reply such as "go ahead".

## Documentation

- **Agent docs**: `agents/` (this file + skills)
- **API docs**: Generated via `pnpm build:api-refs` to `docs/api/`
- **Package READMEs**: `packages/*/README.md`

Before opening a PR that changes the public API, run `pnpm build:api-refs` and
review the agent docs and skills against the code with the
`mcp-web-agent-docs` skill.
