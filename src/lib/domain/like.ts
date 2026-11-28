/**
 * Escapes the LIKE/ILIKE wildcards in user input so it (nearly) matches literally.
 * Postgres uses backslash as the escape character, so `\`, `%` and `_` get a backslash.
 * PostgREST also turns `*` in like/ilike values into `%`, so `*` becomes `_` (a single-character
 * wildcard that still matches a literal `*`). It can therefore over-match, so every exact-name
 * lookup MUST post-filter the rows with exactNameMatches().
 * Use: `.ilike("name", escapeLike(input.trim())).limit(20)` then `exactNameMatches(rows, "name", input)`.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_*]/g, (ch) => (ch === "*" ? "_" : "\\" + ch));
}

/** Keeps only the rows whose `field` equals `value` (trimmed, case-insensitive). */
export function exactNameMatches<T extends object>(
  rows: T[] | null | undefined,
  field: keyof T & string,
  value: string
): T[] {
  const wanted = value.trim().toLowerCase();
  return (rows ?? []).filter((r) => String((r as Record<string, unknown>)[field] ?? "").trim().toLowerCase() === wanted);
}
