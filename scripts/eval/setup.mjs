// Usage: node scripts/eval/setup.mjs
// Resets ONLY the e2e user, seeds the dataset, creates the "Eval assistant" key and writes
// scripts/eval/.secret + .mcp.json (both git-ignored). The secret is never printed.
import { admin, getE2EUser, freshSetup } from "./lib.mjs";

const db = admin();
const uid = await getE2EUser(db);
const ctx = await freshSetup(db, uid);
console.log(`Seeded e2e user for ${ctx.today}; key created (secret in scripts/eval/.secret).`);
