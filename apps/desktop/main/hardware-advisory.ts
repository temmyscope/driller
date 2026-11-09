/**
 * W-114: the hardware-advisory relay's boundary check, free of Electron
 * imports so it can run under `npm test` (same reason `code-map-reply.ts` and
 * `cloud-key-store.ts` sit beside `index.ts` rather than inside it).
 *
 * The advisory crosses the `parentPort` channel untyped at runtime. Its only
 * producer is driller's own Graph Service, so a `reason` outside the union
 * means the Graph Service bundle and the renderer bundle disagree — a version
 * skew, not user input. Before this guard such a message was relayed anyway
 * and `formatHardwareAdvisory`'s switch fell through it, rendering an empty
 * advisory footer: a warning strip with nothing in it.
 *
 * Dropped rather than reworded, because an advisory whose reason we do not
 * recognise carries no text we could honestly show — inventing one would be
 * fabricating an alarm, which this project has removed twice before (the
 * "74% gap", the pooled card's 1.00 cohesion). The caller logs the drop, the
 * same best-effort-but-never-silent shape as the diagnostic log's own
 * malformed-entry path.
 */

import { isHardwareAdvisoryReason, type HardwareAdvisoryMessage } from '@driller/ipc-contracts';

/**
 * Whether `message` is tagged as an advisory at all, by `type` alone — the
 * channel discriminant, the same cheap check `isModelStatusMessage` and
 * `isMcpServerStatusMessage` use, and it narrows the same way so the relay's
 * fall-through still sees a `GraphServiceStatusMessage`. The tag is all it
 * claims: whether the `reason` is one this build can word is
 * `toRelayableHardwareAdvisory`'s question, asked right after.
 *
 * Kept separate from that check so the relay can tell "an advisory we cannot
 * word" (drop it, and say so) from "not an advisory" (fall through to the
 * next handler). Collapsing the two would swallow every other message type.
 */
export function isHardwareAdvisoryPost(message: unknown): message is HardwareAdvisoryMessage {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { type?: unknown }).type === 'graphService:hardwareAdvisory'
  );
}

/**
 * The advisory to relay, or `undefined` when `message` is not an advisory this
 * build can word — either not an advisory at all, or one carrying a `reason`
 * outside `HARDWARE_ADVISORY_REASONS`.
 */
export function toRelayableHardwareAdvisory(message: unknown): HardwareAdvisoryMessage | undefined {
  if (typeof message !== 'object' || message === null) {
    return undefined;
  }
  const candidate = message as { type?: unknown; reason?: unknown };
  if (candidate.type !== 'graphService:hardwareAdvisory' || !isHardwareAdvisoryReason(candidate.reason)) {
    return undefined;
  }
  return message as HardwareAdvisoryMessage;
}
