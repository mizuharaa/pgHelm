import type { Envelope } from './envelope.js';

export type HandlerContext = {
  signal: AbortSignal;
  jobId: string;
  attemptId: string;
  attemptNo: number;
  idempotencyScope: string;
  idempotencyKey: string;
};
/** Resolve only when work is fully complete. Early cancellation must reject (signal.throwIfAborted());
 * never return success for incomplete work. */
export type HandlerRegistry = Partial<Record<Envelope['jobType'],
  (payload: Envelope['payload'], context: HandlerContext) => Promise<void>>>;

// Deterministic local validation only; no external effect or stored result is implied.
export const demoHandlers: HandlerRegistry = {
  'demo.text': async (payload, context) => {
    context.signal.throwIfAborted();
    if (payload.text.trim().length === 0) throw new Error('EMPTY_TEXT');
  },
};
