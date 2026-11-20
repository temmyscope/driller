/**
 * GHSA-jm63-cq47-j5jp: how the Agent-Facing Query Surface answers an HTTP
 * request — with a server and transport of its own.
 *
 * Driller once shared one stateless transport across every request. Agents
 * number their own JSON-RPC requests, so two agents' first calls are both
 * id 1, and with one transport a reply could go to the wrong agent's stream
 * (`mcp-http.test.ts` showed one agent never answered). A stateless server
 * keeps nothing between calls, so building one per request costs only the
 * tool registration, and no reply can cross between requests.
 *
 * Replies are plain JSON (`enableJsonResponse`): every driller tool is one
 * request and one reply, so nothing needs a stream, and the server and
 * transport are closed as soon as the reply is in hand.
 *
 * Free of `index.ts` (which starts the Graph Service when imported), so it is
 * testable on its own.
 */
import { WebStandardStreamableHTTPServerTransport, type McpServer } from '@modelcontextprotocol/server';

export function createMcpRequestHandler(buildServer: () => McpServer): (request: Request) => Promise<Response> {
  return async (request) => {
    const server = buildServer();
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  };
}
