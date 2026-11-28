import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";
import { UpdateKeyScopesSchema } from "@/lib/schemas";
import { updateKeyScopes } from "@/lib/services/keys";
import { handleApiError } from "@/lib/api-handler";
import { NotFoundError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/keys/[id] { scopes } (V14): replaces an active key's scopes, e.g. to switch a delete
 * scope on or off. Takes effect on the agent's next MCP request. 404 unknown key, 409 revoked.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireOwner();
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      throw new NotFoundError("API key not found");
    }
    const body = await req.json().catch(() => ({}));
    const parsed = UpdateKeyScopesSchema.parse(body);
    const result = await updateKeyScopes(ctx, id, parsed);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
