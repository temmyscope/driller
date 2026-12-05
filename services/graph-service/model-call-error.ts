/**
 * W-180: the reason a failed model call shows on its card and in Node
 * Detail, as a sentence. The Anthropic SDK's own `error.message` is the HTTP
 * status followed by the raw response body as JSON, request id included;
 * shown as it was, the card read `400 {"type":"error","error":{…}}`.
 *
 * Classified by the SDK's typed errors (`instanceof`, never by matching the
 * message text, as `cloud-summary-generator.ts` does), with Anthropic's own
 * sentence from the body where it gave one: that sentence already says what
 * to do (out of credit: "Please go to Plans & Billing…"). The full error,
 * request id included, still goes to the diagnostic log at the call site.
 */
import Anthropic from '@anthropic-ai/sdk';

/** Anthropic's own sentence from an API error's body (`{ error: { message } }`), if it has one. */
function apiMessage(error: InstanceType<typeof Anthropic.APIError>): string | undefined {
  const body: unknown = error.error;
  if (typeof body !== 'object' || body === null) return undefined;
  const inner = (body as { error?: unknown }).error;
  if (typeof inner !== 'object' || inner === null) return undefined;
  const message = (inner as { message?: unknown }).message;
  return typeof message === 'string' && message.trim() !== '' ? message.trim() : undefined;
}

/** Why the model call failed, in a sentence fit for the card. */
export function describeModelCallError(error: unknown): string {
  // `APIConnectionError` extends `APIError` with no status or body: test it first.
  if (error instanceof Anthropic.APIConnectionError) {
    return 'Anthropic’s API could not be reached. Check the network connection.';
  }
  if (error instanceof Anthropic.APIError) {
    const said = apiMessage(error);
    const aside = said === undefined ? '' : ` (${said})`;
    if (error instanceof Anthropic.AuthenticationError) {
      return `Anthropic refused the API key${aside}. Replace it in Settings.`;
    }
    if (error instanceof Anthropic.RateLimitError) {
      return `Anthropic is rate-limiting this key${aside}. Try again in a minute.`;
    }
    if (typeof error.status === 'number' && error.status >= 500) {
      return `Anthropic’s API is unavailable right now${aside}. Try again later.`;
    }
    return said === undefined ? `Anthropic refused the request (HTTP ${String(error.status)}).` : `Anthropic refused the request. ${said}`;
  }
  return error instanceof Error ? error.message : String(error);
}
