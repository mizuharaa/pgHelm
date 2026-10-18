import { z } from 'zod';

export const maxPayloadBytes = 65_536;
const key = z.string().min(1).refine(value => Buffer.byteLength(value, 'utf8') <= 256);
const schema = z.object({
  jobId: z.uuid(), jobType: z.literal('demo.text'), schemaVersion: z.literal(1),
  idempotencyScope: key, idempotencyKey: key, groupingKey: key.optional(),
  createdAt: z.iso.datetime().refine(value => !value.startsWith('0000-')), payload: z.object({ text: z.string() }).passthrough(),
}).passthrough();
export type Envelope = z.infer<typeof schema>;

export function validateEnvelope(raw: string | null): { value: Envelope; reason?: never } | { reason: string; value?: never } {
  if (raw === null) return { reason: 'null_payload' };
  if (Buffer.byteLength(raw, 'utf8') > maxPayloadBytes) return { reason: 'payload_too_large' };
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const char of raw) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{' || char === '[') {
      if (++depth > 32) return { reason: 'nesting_too_deep' };
    } else if (char === '}' || char === ']') depth--;
  }
  try {
    const parsed = schema.safeParse(JSON.parse(raw) as unknown);
    return parsed.success ? { value: parsed.data } : { reason: 'unsupported_envelope' };
  } catch { return { reason: 'malformed_json' }; }
}
