---
# https://vitepress.dev/reference/default-theme-home-page
layout: home

hero:
  name: "MCP-Web"
  text: "Expose frontend state, actions, and UIs as tools"
  tagline: "Integrate AI through structured function calls"
  actions:
    - theme: brand
      text: Get Started
      link: /get-started
    - theme: alt
      text: API Reference
      link: /api-reference

features:
  - title: AI Controllable Frontend Apps
    details: Expose state, actions, and UIs as MCP tools and apps without backend changes to enable AI agents to control your app.
    icon:
      light: https://data.mcp-web.dev/ai-to-frontend-light.svg
      dark: https://data.mcp-web.dev/ai-to-frontend-dark.svg

  - title: Frontend-Triggered AI Queries
    details: Query AI agents from your frontend using the same tools it exposes, enabling bidirectional integration from a single interface.
    icon:
      light: https://data.mcp-web.dev/frontend-to-ai-light.svg
      dark: https://data.mcp-web.dev/frontend-to-ai-dark.svg

  - title: Human-AI Parity
    details: Ensure both humans and AI interact through the same state interface to preserve user agency while enabling automation.
    icon:
      light: https://data.mcp-web.dev/human-ai-parity-light.svg
      dark: https://data.mcp-web.dev/human-ai-parity-dark.svg

  - title: Code Mode for Large State
    details: Let AI change large state or combine many tools in one short program that runs in a sandbox, so the state never has to pass through AI.
    link: /tools/code

  - title: Multiple Browser Sessions
    details: Let AI interact with multiple browser sessions of your frontend app independently.

  - title: Framework Agnostic
    details: Works with React, Vue, Svelte, or any other frontend framework that runs in the browser.
---
