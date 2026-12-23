import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { GENERAL_WORKFLOW, OPS, SKILLS, VERSION, callOp, localConn, type OpDef } from '@speckeel/core';

/** Runs one op for the connected agent: over HTTP (stdio bridge) or straight on the core (remote /mcp). Throws "rule: reason". */
export type Call = (op: OpDef, input: Record<string, unknown>) => unknown;

export const INSTRUCTIONS = `SpecKeel holds this project's reviewed specs: terms, rules, state machines, scenarios and decisions, approved by a person or by an agent an owner turned on yolo mode for.
Build only from approved records. How to work:
${GENERAL_WORKFLOW.map((s, i) => `${i + 1}. ${s}`).join('\n')}
The sk-workflow and sk-backfill prompts (also resources speckeel://skills/...) have the full steps.`;

const frontmatter = /^---\n[\s\S]*?\n---\n+/;

/**
 * The MCP server agents see, the same over stdio and HTTP: tools generated from the shared op list (kb_briefing first),
 * the starter skills as prompts and resources, and the workflow as server instructions.
 */
export function createMcpServer(target: Call | { url: string; token: string }, opts?: { instructions?: string }) {
  // Stdio talks to one project over HTTP, so a project field stays on the tool list (parity) and is not sent on.
  const call: Call = typeof target === 'function' ? target : (op, input) => {
    const { project: _project, ...rest } = input;
    return callOp(op, rest, target);
  };
  const server = new McpServer({ name: 'speckeel', title: 'SpecKeel', version: VERSION }, { instructions: opts?.instructions ?? INSTRUCTIONS });
  const projectField = z.string().optional().describe('Project id this call is for. Required when the connection covers more than one project.');
  for (const op of OPS) {
    if (!op.mcp) continue;
    server.registerTool(op.mcp, { description: op.description, inputSchema: { ...op.input.shape, project: projectField } }, async (input: Record<string, unknown>) => {
      try {
        return { content: [{ type: 'text' as const, text: JSON.stringify(await call(op, input), null, 2) }] };
      } catch (e) {
        return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] };
      }
    });
  }
  for (const [name, text] of Object.entries(SKILLS)) {
    const description = text.match(/^description: (.*)$/m)?.[1] ?? name;
    server.registerPrompt(name, { title: name, description }, () => ({
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text: text.replace(frontmatter, '') } }],
    }));
    server.registerResource(name, `speckeel://skills/${name}`, { title: name, description, mimeType: 'text/markdown' },
      (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text }] }));
  }
  return server;
}

/** The local stdio bridge: tools call the HTTP API with the agent token from env or .speckeel/. */
export const runStdio = () => createMcpServer(localConn()).connect(new StdioServerTransport());
