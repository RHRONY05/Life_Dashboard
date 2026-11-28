import { SupabaseClient } from "@supabase/supabase-js";
import { Database } from "@/types/database";

export type OwnerActor = {
  type: "owner";
  email: string;
};

export type AgentActor = {
  type: "agent";
  keyId: string;
  name: string;
  scopes: string[];
};

export type Actor = OwnerActor | AgentActor;

export interface Ctx {
  db: SupabaseClient<Database>;
  userId: string;
  actor: Actor;
}

export class ScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScopeError";
  }
}

/**
 * True when `scopes` grant `requiredScope`. Write includes read: a required "money:read" is also
 * satisfied by "money:write" (same family), because write services read what they change
 * (e.g. settle reads the balance). Nothing else is implied.
 */
export function scopeSatisfies(scopes: readonly string[], requiredScope: string): boolean {
  if (scopes.includes(requiredScope)) return true;
  if (requiredScope.endsWith(":read")) {
    const family = requiredScope.slice(0, -":read".length);
    return scopes.includes(`${family}:write`);
  }
  return false;
}

/**
 * Asserts that the caller has the required scope.
 * - For owner: always passes (no-op).
 * - For agent: requiredScope must be granted (scopeSatisfies: write includes read).
 */
export function assertScope(ctx: Ctx, requiredScope: string): void {
  if (ctx.actor.type === "owner") {
    return;
  }

  if (!scopeSatisfies(ctx.actor.scopes, requiredScope)) {
    throw new ScopeError(
      `Permission denied: Agent '${ctx.actor.name}' lacks scope '${requiredScope}'`
    );
  }
}
