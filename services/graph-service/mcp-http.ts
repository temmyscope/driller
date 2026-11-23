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

/**
 * W-072: how many agent requests may be in flight at once. Each builds a
 * server and runs a tool against the cached map in the Graph Service's one
 * thread; the listener is loopback-only, so this bounds a runaway local
 * client rather than rate-limiting anyone. Well above what a few agents
 * querying in parallel need.
 */
export const MCP_MAX_IN_FLIGHT = 16;

export interface McpRequestHandlerOptions {
  /** Requests answered at once; any more are turned away with HTTP 429. Defaults to `MCP_MAX_IN_FLIGHT`. */
  maxInFlight?: number;
}

export function createMcpRequestHandler(
  buildServer: () => McpServer,
  { maxInFlight = MCP_MAX_IN_FLIGHT }: McpRequestHandlerOptions = {},
): (request: Request) => Promise<Response> {
  let inFlight = 0;
  return async (request) => {
    if (inFlight >= maxInFlight) {
      return tooManyInFlight(maxInFlight);
    }
    inFlight += 1;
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
      inFlight -= 1;
      await server?.close();
    }
  };
}

/**
 * W-072: a request over the cap — HTTP 429 with `Retry-After`, and a JSON-RPC
 * error (-32000, the server-error range) an agent can read. Turned away at
 * once rather than queued, so a flood never builds a backlog.
 */
function tooManyInFlight(maxInFlight: number): Response {
  return Response.json(
    {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message: `driller is already answering ${maxInFlight} agent requests at once; retry in a moment.` },
    },
    { status: 429, headers: { 'retry-after': '1' } },
  );
}

/** A JSON-RPC 2.0 internal error (-32603) as an HTTP 500 response. */
function internalError(error: unknown): Response {
  const detail = error instanceof Error ? error.message : String(error);
  return Response.json(
    { jsonrpc: '2.0', id: null, error: { code: -32603, message: `driller could not serve this request: ${detail}` } },
    { status: 500 },
  );
}
