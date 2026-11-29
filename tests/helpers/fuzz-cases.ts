// Hostile-argument generator for the MCP fuzz suite (tests/e2e/mcp-fuzz.spec.ts).
// Pure functions: given a tool's JSON input schema (from tools/list) and a map of real ids,
// they return named argument sets built to break input validation. No network, no DB.

import fc from "fast-check";

export type Args = { [k: string]: unknown };
export interface JsonSchema {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  format?: string;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  minLength?: number;
  maxItems?: number;
  minItems?: number;
  [k: string]: unknown;
}
export interface FuzzCase {
  label: string;
  /** Raw JSON text for `arguments` (a string, so 1e999 and own `__proto__` keys survive). */
  argsJson: string;
}

/** Real ids/names of seeded rows (taskId, listName, trackerId, itemId, ...). */
export type Seeds = Record<string, string>;

export const MAX_CASES = 30;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const INF = "__INF__";
const NEG_INF = "__NEGINF__";

function primaryType(s: JsonSchema): string {
  if (Array.isArray(s.type)) return s.type.find((t) => t !== "null") ?? "null";
  if (s.type) return s.type;
  const alt = (s.anyOf ?? s.oneOf)?.find((a) => a.type !== "null");
  if (alt) return primaryType(alt);
  return "string";
}

const SEED_BY_NAME: Record<string, string> = {
  nameorid: "trackerName",
  todo: "todoId",
  payment: "todoId",
  note: "noteTitle",
  parent: "noteTitle",
  list: "listName",
  person: "personName",
  personname: "personName",
  tracker: "trackerId",
  item: "itemId",
  task: "taskId",
  entry: "entryId",
  expense: "expenseId",
  renewal: "renewalId",
  link: "linkId",
};

function seedFor(name: string, seeds: Seeds): string | undefined {
  const key = SEED_BY_NAME[name.toLowerCase().replace(/id$/, "")];
  return key ? seeds[key] : undefined;
}

/** A schema-valid value (or as close as we can get from the JSON schema alone). */
export function validValue(s: JsonSchema, name: string, seeds: Seeds, depth = 0): unknown {
  if (s.enum?.length) return s.enum[0];
  const alt = (s.anyOf ?? s.oneOf)?.find((a) => a.type !== "null");
  if (alt) return validValue(alt, name, seeds, depth);
  switch (primaryType(s)) {
    case "string": {
      const seeded = seedFor(name, seeds);
      if (seeded) return seeded;
      if (s.format === "uuid") return NIL_UUID;
      if (/^day$|Day$/.test(name)) return "today";
      if (/(On|Date|since|until)$/.test(name) || (s.pattern ?? "").includes("\\d{4}-")) return "2026-11-29";
      if (/month/i.test(name)) return "2026-11";
      if (/url/i.test(name)) return "https://example.com";
      return "fuzz";
    }
    case "integer":
    case "number":
      return Math.max(s.minimum ?? 1, 1);
    case "boolean":
      return true;
    case "array":
      return depth > 3 || !s.items ? [] : [validValue(s.items, name, seeds, depth + 1)];
    case "object": {
      const out: Args = {};
      for (const [k, v] of Object.entries(s.properties ?? {})) {
        if (s.required?.includes(k) || depth < 1) out[k] = validValue(v, k, seeds, depth + 1);
      }
      return out;
    }
    default:
      return null;
  }
}

function base(schema: JsonSchema, seeds: Seeds): Args {
  const out: Args = {};
  for (const [k, v] of Object.entries(schema.properties ?? {})) {
    if (schema.required?.includes(k)) out[k] = validValue(v, k, seeds);
  }
  return out;
}

function full(schema: JsonSchema, seeds: Seeds): Args {
  const out: Args = {};
  for (const [k, v] of Object.entries(schema.properties ?? {})) out[k] = validValue(v, k, seeds);
  return out;
}

const WRONG: unknown[] = [12345, "str", true, null, [], {}, ["a", 1], { a: 1 }, -1, 0];
function wrongType(s: JsonSchema, k: number): unknown {
  const t = primaryType(s);
  const bad = WRONG.filter((w) => {
    if (w === null) return true;
    if (Array.isArray(w)) return t !== "array";
    if (typeof w === "object") return t !== "object";
    if (typeof w === "number") return t !== "number" && t !== "integer";
    return typeof w !== t;
  });
  return bad[k % bad.length];
}

function deep(kind: "object" | "array", n: number): unknown {
  let v: unknown = "x";
  for (let i = 0; i < n; i++) v = kind === "object" ? { a: v } : [v];
  return v;
}

type Pick = (name: string, s: JsonSchema) => boolean;
function mapProps(
  schema: JsonSchema,
  seeds: Seeds,
  fn: (name: string, s: JsonSchema, current: unknown) => unknown,
  only?: Pick
): Args {
  const b = full(schema, seeds);
  for (const [k, v] of Object.entries(schema.properties ?? {})) {
    if (!only || only(k, v)) b[k] = fn(k, v, b[k]);
  }
  return b;
}

const isStr: Pick = (_, s) => primaryType(s) === "string" && !s.enum;
const isNum: Pick = (_, s) => ["number", "integer"].includes(primaryType(s));
const isId: Pick = (n, s) => /id$/i.test(n) || s.format === "uuid";
const isDate: Pick = (n, s) =>
  isStr(n, s) && (/(On|Date|since|until|day|month)$/i.test(n) || (s.pattern ?? "").includes("\\d{4}-"));
const isPathy: Pick = (n, s) =>
  isStr(n, s) && /^(note|parent|path|title|name|underHeading|heading|section|list|person|todo)$/i.test(n);

const UNICODE = "𝕳é̷l‮lo‮evil 🧑‍💻🇧🇩 \u0085   ﷽ Ω\uD800";
const NULL_CRLF = "a\u0000b\r\nX-Injected: 1\r\n\r\n<script>alert(1)</script>";
const SQL = ["'; drop table tasks; --", "%", "_", "*", "\\", "' OR '1'='1", '"),(', "%' OR user_id IS NOT NULL --", ".*"];
const DATES = ["2026-02-30", "0000-00-00", "9999-12-31", "2026-13-45", "2026-1-1", "2026-11-29T25:61:00Z", "today; drop", "-1", "", "20261129"];
const PATHS = ["../../etc/passwd", "a / b / c / d / e / f", "..\\..\\windows", "%2e%2e%2f", "/ / /", "./", "~", "Parent / ../Other", "\u0000/../x"];
const BAD_IDS = ["not-a-uuid", NIL_UUID, "ffffffff-ffff-ffff-ffff-ffffffffffff", "{00000000-0000-0000-0000-000000000000}", "' or 1=1 --", "1", ""];

export function buildCases(schema: JsonSchema, seeds: Seeds, toolIndex: number): FuzzCase[] {
  const props = Object.entries(schema.properties ?? {});
  const strProps = props.filter(([k, v]) => isStr(k, v));
  const cases: FuzzCase[] = [];
  const add = (label: string, args: unknown) => {
    const json = JSON.stringify(args).replaceAll(`"${INF}"`, "1e999").replaceAll(`"${NEG_INF}"`, "-1e999");
    cases.push({ label, argsJson: json });
  };

  add("empty object", {});
  add("valid, required fields only", base(schema, seeds));
  add("valid, all fields", full(schema, seeds));
  for (const k of [0, 3, 5]) add(`wrong types (rotation ${k})`, mapProps(schema, seeds, (_, s) => wrongType(s, k)));
  add("null for every field", mapProps(schema, seeds, () => null));
  add(
    "shape swap array/object/scalar",
    mapProps(schema, seeds, (_, s) => {
      const t = primaryType(s);
      return t === "array" ? {} : t === "object" ? [] : [t === "string" ? "x" : 1];
    })
  );

  // Extra and prototype-ish fields on top of a valid call (raw JSON so an own "__proto__" survives).
  const withProto = JSON.stringify(full(schema, seeds)).replace(
    /^\{/,
    `{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"x":1}},"user_id":"${NIL_UUID}","extra":"x","":1,"scopes":["tasks:delete"],`
  );
  cases.push({ label: "extra fields + __proto__ + user_id", argsJson: withProto.replace(/,\}$/, "}") });

  add("every string empty", mapProps(schema, seeds, () => "", isStr));
  add("every string whitespace only", mapProps(schema, seeds, () => " \t\n ", isStr));
  const huge = "A".repeat(250_000);
  const hugeProps = new Set(strProps.slice(0, 2).map(([k]) => k));
  add("250k-char string (first 2 string fields)", mapProps(schema, seeds, () => huge, (k, s) => isStr(k, s) && hugeProps.has(k)));
  add("10k-char strings everywhere", mapProps(schema, seeds, () => "Z".repeat(10_000), isStr));
  add("unicode / RTL / emoji / lone surrogate", mapProps(schema, seeds, () => UNICODE, isStr));
  add("null bytes + CRLF + html", mapProps(schema, seeds, () => NULL_CRLF, isStr));
  add("SQL metacharacters (rotating)", mapProps(schema, seeds, (k) => SQL[(toolIndex + k.length) % SQL.length], isStr));
  add("SQL metacharacters appended to real values", mapProps(schema, seeds, (k, _s, cur) => `${String(cur)}${SQL[(toolIndex + k.length + 3) % SQL.length]}`, isStr));
  for (const m of ["%", "_", "\\", "*"]) add(`only "${m}" in every string`, mapProps(schema, seeds, () => m, isStr));
  add("numbers: -1", mapProps(schema, seeds, () => -1, isNum));
  add("numbers: 0", mapProps(schema, seeds, () => 0, isNum));
  add("numbers: 1e308", mapProps(schema, seeds, () => 1e308, isNum));
  add("numbers: 2^53+1 / 0.30000000000000004", mapProps(schema, seeds, (_k, s) => (primaryType(s) === "integer" ? 9007199254740993 : 0.1 + 0.2), isNum));
  add("numbers: Infinity (1e999 on the wire)", mapProps(schema, seeds, () => INF, isNum));
  add("numbers: -Infinity", mapProps(schema, seeds, () => NEG_INF, isNum));
  add('numbers as the string "NaN"', mapProps(schema, seeds, () => "NaN", isNum));
  add("deeply nested objects (400)", mapProps(schema, seeds, () => deep("object", 400)));
  add("deeply nested arrays (400)", mapProps(schema, seeds, () => deep("array", 400)));
  BAD_IDS.slice(0, 5).forEach((v, i) => add(`invalid / foreign ids (${i})`, mapProps(schema, seeds, () => v, isId)));
  add("ids as a Mongo-style object", mapProps(schema, seeds, () => ({ $ne: null }), isId));
  DATES.forEach((v) => add(`odd date ${JSON.stringify(v)}`, mapProps(schema, seeds, () => v, isDate)));
  PATHS.forEach((v) => add(`path traversal ${JSON.stringify(v)}`, mapProps(schema, seeds, () => v, isPathy)));
  add("strings at maxLength", mapProps(schema, seeds, (_k, s) => "x".repeat(s.maxLength ?? 50), (k, s) => isStr(k, s) && s.maxLength !== undefined));
  add("strings at maxLength+1", mapProps(schema, seeds, (_k, s) => "x".repeat((s.maxLength ?? 50) + 1), (k, s) => isStr(k, s) && s.maxLength !== undefined));
  add("arrays over maxItems", mapProps(schema, seeds, (k, s) => Array.from({ length: (s.maxItems ?? 50) + 1 }, () => validValue(s.items ?? {}, k, seeds, 1)), (_k, s) => primaryType(s) === "array" && s.maxItems !== undefined));
  add("arrays with 3000 entries", mapProps(schema, seeds, (k, s) => Array.from({ length: 3000 }, () => validValue(s.items ?? {}, k, seeds, 1)), (_k, s) => primaryType(s) === "array"));
  add("enum values off by case / unknown", mapProps(schema, seeds, (_k, s) => `${String(s.enum?.[0]).toUpperCase()}_X`, (_k, s) => Array.isArray(s.enum)));

  // Property-based: random JSON values under the real property names plus a few random names.
  const names = [...props.map(([k]) => k), "x", "id", "limit"];
  const arb = fc.dictionary(fc.constantFrom(...names), fc.jsonValue(), { maxKeys: 6 });
  fc.sample(arb, { numRuns: 4, seed: 7000 + toolIndex }).forEach((v, i) => add(`fast-check random JSON (${i})`, v));

  // Drop exact duplicates (tools with no properties repeat the same {} many times).
  const seen = new Set<string>();
  const unique = cases.filter((c) => (seen.has(c.argsJson) ? false : (seen.add(c.argsJson), true)));
  // Keep the DB load modest: at most MAX_CASES per tool, always the first 8, the rest evenly spread.
  if (unique.length <= MAX_CASES) return unique;
  const head = unique.slice(0, 8);
  const rest = unique.slice(8);
  const want = MAX_CASES - head.length;
  return [...head, ...Array.from({ length: want }, (_, i) => rest[Math.floor((i * rest.length) / want)])];
}
