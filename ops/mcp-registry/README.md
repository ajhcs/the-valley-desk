# MCP Registry entry

`server.json` is The Valley Desk's entry in the public [MCP Registry](https://registry.modelcontextprotocol.io/). The entry is live and active as `org.thevalleydesk/directory`. Version 1.0.0 was published on 2026-11-22.

This file now describes version 1.1.0, which matches the server's `serverInfo.version` (`src/assistant/version.ts`). The registry keeps showing 1.0.0 until the owner republishes. Republishing is an owner step and needs approval. It uses the registry's `mcp-publisher` tool with HTTP proof of control of `thevalleydesk.org`, served from `public/.well-known/mcp-registry-auth`.

To check the live entry:

```bash
curl -s 'https://registry.modelcontextprotocol.io/v0/servers?search=org.thevalleydesk/directory'
```

The same description is served live at `https://thevalleydesk.org/mcp/server-card` as an MCP Server Card (SEP-2127). `test/assistant-access.test.ts` checks that this file, the server card and the WebMCP client use the same version and description.
