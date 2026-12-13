import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { OPS, callOp } from '@speckeel/core';

/** MCP tools generated from the shared op list; each call goes to the HTTP API with the agent's token. */
export function createMcpServer(conn: { url: string; token: string }) {
  const server = new McpServer({ name: 'speckeel', version: '0.1.0' });
  for (const op of OPS) {
    if (!op.mcp) continue;
    server.registerTool(op.mcp, { description: op.description, inputSchema: op.input.shape }, async (input: Record<string, unknown>) => {
      try {
        return { content: [{ type: 'text' as const, text: JSON.stringify(await callOp(op, input, conn), null, 2) }] };
      } catch (e) {
        return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] };
      }
    });
  }
  return server;
}
