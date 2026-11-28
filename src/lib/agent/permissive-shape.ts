// The MCP SDK validates tool arguments itself and answers a bad call with a JSON-RPC error
// (-32602) before runTool runs, so the call is neither audited nor given an `invalid_input:` text.
// permissiveInput() turns a strict Zod object into a schema that ADVERTISES the same JSON schema
// in tools/list (names, types, limits, descriptions, required) but ACCEPTS any value. runTool then
// does the real validation with the strict schema, reports `invalid_input: ...` and writes the audit row.

import { z, ZodObject, ZodRawShape } from "zod";

type JsonSchemaProp = Record<string, unknown>;
type PermissiveInput = ReturnType<typeof build>;

function build(schema: ZodObject<ZodRawShape>) {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as {
    properties?: Record<string, JsonSchemaProp>;
    required?: string[];
  };
  const shape: Record<string, z.ZodType> = {};
  for (const [key, prop] of Object.entries(json.properties ?? {})) {
    // .meta() on z.any() is merged into the JSON schema advertised by tools/list.
    shape[key] = z.any().meta(prop).optional();
  }
  const out = z.object(shape);
  // Every key is optional for parsing, so restate which ones the agent must send.
  return json.required?.length ? out.meta({ required: json.required }) : out;
}

// Tool schemas are static, so the advertised schema is built once per tool name per process.
const cache = new Map<string, PermissiveInput>();

export function permissiveInput(toolName: string, schema: ZodObject<ZodRawShape>): PermissiveInput {
  let hit = cache.get(toolName);
  if (!hit) {
    hit = build(schema);
    cache.set(toolName, hit);
  }
  return hit;
}
