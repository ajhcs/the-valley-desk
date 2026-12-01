// The one version for the assistant server. mcp.ts reports it as serverInfo; the MCP Registry
// entry (ops/mcp-registry/server.json) and the WebMCP clientInfo (public/webmcp.js) are static
// files that repeat it, and test/assistant-access.test.ts fails when either drifts from this value.
export const serverVersion = "1.1.0";
