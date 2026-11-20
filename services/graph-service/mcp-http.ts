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
    let server: McpServer | undefined;
    try {
      server = buildServer();
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await server.connect(transport);
      return await transport.handleRequest(request);
    } catch (error) {
      // W-070: a server that cannot be built or connected is answered with
      // a JSON-RPC internal error, never a dropped connection.
      console.error('[mcp-server] could not serve an agent request:', error);
      return internalError(error);
    } finally {
      await server?.close();
    }
  };
}

/** A JSON-RPC 2.0 internal error (-32603) as an HTTP 500 response. */
function internalError(error: unknown): Response {
  const detail = error instanceof Error ? error.message : String(error);
  return Response.json(
    { jsonrpc: '2.0', id: null, error: { code: -32603, message: `driller could not serve this request: ${detail}` } },
    { status: 500 },
  );
}
