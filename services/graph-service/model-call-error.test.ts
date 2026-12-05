/**
 * W-180: a failed cloud summary used to show the Anthropic SDK's own error
 * message on the card — the HTTP status followed by the raw response body
 * as JSON, request id included ("400 {"type":"error","error":{…}}"). The
 * reason shown is now a sentence: what went wrong, in Anthropic's own words
 * when it gave some, and what to do about it. The full error still goes to
 * the diagnostic log (`summary-generator.ts`).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import Anthropic from '@anthropic-ai/sdk';

import { describeModelCallError } from './model-call-error';

const body = (type: string, message: string) => ({
  type: 'error',
  error: { type, message },
  request_id: 'req_011ChimA1gX5VbwwGdfmU3V8',
});

describe('W-180: a failed model call is described in a sentence', () => {
  it('out of credit (HTTP 400): Anthropic’s own sentence, with no JSON and no request id', () => {
    const credit = 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.';
    const error = new Anthropic.BadRequestError(400, body('invalid_request_error', credit), undefined, new Headers());
    assert.match(error.message, /^400 \{/, 'the SDK’s own message is the raw body this replaces');
    const described = describeModelCallError(error);
    assert.equal(described, `Anthropic refused the request. ${credit}`);
    assert.doesNotMatch(described, /[{}]|request_id|req_/);
  });

  it('a key Anthropic refuses (HTTP 401): says to replace it in Settings', () => {
    const error = new Anthropic.AuthenticationError(401, body('authentication_error', 'invalid x-api-key'), undefined, new Headers());
    assert.equal(describeModelCallError(error), 'Anthropic refused the API key (invalid x-api-key). Replace it in Settings.');
  });

  it('rate limited after the SDK’s retries (HTTP 429): says to try again shortly', () => {
    const error = new Anthropic.RateLimitError(429, body('rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit'), undefined, new Headers());
    assert.equal(
      describeModelCallError(error),
      'Anthropic is rate-limiting this key (Number of request tokens has exceeded your per-minute rate limit). Try again in a minute.',
    );
  });

  it('Anthropic overloaded or failing (HTTP 5xx): says it is Anthropic’s side, try later', () => {
    const error = new Anthropic.InternalServerError(529, body('overloaded_error', 'Overloaded'), undefined, new Headers());
    assert.equal(describeModelCallError(error), 'Anthropic’s API is unavailable right now (Overloaded). Try again later.');
  });

  it('no connection: says Anthropic could not be reached', () => {
    const error = new Anthropic.APIConnectionError({ message: 'Connection error.' });
    assert.equal(describeModelCallError(error), 'Anthropic’s API could not be reached. Check the network connection.');
  });

  it('an API error with no readable body falls back to its status, never to JSON', () => {
    const error = new Anthropic.APIError(418, { unexpected: true }, undefined, new Headers());
    assert.equal(describeModelCallError(error), 'Anthropic refused the request (HTTP 418).');
  });

  it('anything else — a local model’s error — keeps its own message', () => {
    assert.equal(describeModelCallError(new Error('llama context exhausted')), 'llama context exhausted');
    assert.equal(describeModelCallError('plain text'), 'plain text');
  });
});
