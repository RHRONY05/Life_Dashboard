/**
 * Characters Postgres and PostgREST cannot store (V16d, fuzz finding F1).
 * - U+0000 (NUL): `text` and `jsonb` refuse it (22P05 "unsupported Unicode escape sequence").
 * - A lone UTF-16 surrogate (a high surrogate not followed by a low one, or a low one on its own):
 *   it is not valid Unicode, so PostgREST answers "Empty or invalid json".
 * Pure (no imports): used by runTool, the owner schemas and the audit sanitiser.
 */

const INVALID_TEXT = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const INVALID_TEXT_ALL = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** The message both front doors use (05 §5: `invalid_input: text contains invalid characters`). */
export const INVALID_TEXT_MESSAGE = "text contains invalid characters";

/** True when the string has a NUL character or an unpaired surrogate. */
export function hasInvalidText(value: string): boolean {
  return INVALID_TEXT.test(value);
}

/** Removes NUL characters and unpaired surrogates (keeps everything else, emoji included). */
export function stripInvalidText(value: string): string {
  return value.replace(INVALID_TEXT_ALL, "");
}

/**
 * True when any string inside `value` (object values, object keys, array items, at any depth)
 * has invalid characters. Iterative, so a 5000-deep argument cannot overflow the stack.
 */
export function containsInvalidText(value: unknown): boolean {
  const stack: unknown[] = [value];
  let seen = 0;
  while (stack.length > 0) {
    const v = stack.pop();
    // A hard cap keeps a hostile 3000 x 3000 payload from spinning; Zod rejects such input anyway.
    if (++seen > 200_000) return false;
    if (typeof v === "string") {
      if (hasInvalidText(v)) return true;
    } else if (Array.isArray(v)) {
      for (const item of v) stack.push(item);
    } else if (v !== null && typeof v === "object") {
      for (const [k, item] of Object.entries(v as Record<string, unknown>)) {
        if (hasInvalidText(k)) return true;
        stack.push(item);
      }
    }
  }
  return false;
}
