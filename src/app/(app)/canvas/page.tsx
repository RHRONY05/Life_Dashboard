import React from "react";
import { requireOwner } from "@/lib/auth";
import { CanvasClient } from "@/components/canvas/CanvasClient";
import { HydrationMark } from "@/components/shell/HydrationMark";

export default async function CanvasPage() {
  const ctx = await requireOwner();

  return (
    <>
      <HydrationMark />
      <CanvasClient userId={ctx.userId} />
    </>
  );
}
