// Creates / removes the API keys the k6 load test uses. Local use only, e2e user only.
//   node scripts/load/keys.js create [count]   -> writes scripts/load/.keys.json (git-ignored)
//   node scripts/load/keys.js cleanup          -> deletes the load keys, the e2e tasks and audit rows
// Keys are made straight in the DB with the same format as src/lib/domain/keys.ts
// ("ld_" + 32 random bytes as base64url, SHA-256 hex stored, 11-char prefix).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

const envFile = path.resolve(__dirname, "../../.env.local");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    if (!process.env[t.slice(0, i).trim()]) process.env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const e2eEmail = process.env.E2E_EMAIL;
if (!url || !serviceKey || !e2eEmail) {
  console.error("Need NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and E2E_EMAIL in .env.local");
  process.exit(1);
}
const db = createClient(url, serviceKey, { auth: { persistSession: false } });
const keysFile = path.resolve(__dirname, ".keys.json");

async function e2eUserId() {
  const { data, error } = await db.auth.admin.listUsers();
  if (error) throw error;
  const u = data.users.find((x) => x.email === e2eEmail);
  if (!u) throw new Error(`E2E user ${e2eEmail} not found`);
  return u.id; // never the owner: the load test must not touch Rony's data
}

async function cleanup(userId) {
  for (const table of ["agent_audit", "api_keys", "tasks"]) {
    const { error } = await db.from(table).delete().eq("user_id", userId);
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  if (fs.existsSync(keysFile)) fs.unlinkSync(keysFile);
  console.log("cleaned: agent_audit, api_keys, tasks of the e2e user; removed .keys.json");
}

async function main() {
  const cmd = process.argv[2];
  const userId = await e2eUserId();
  if (cmd === "create") {
    const count = Number(process.argv[3] || 10);
    await cleanup(userId);
    const scopes = ["tasks:read", "tasks:write"];
    const keys = [];
    for (let i = 0; i < count; i++) {
      const secret = "ld_" + crypto.randomBytes(32).toString("base64url");
      const { error } = await db.from("api_keys").insert({
        user_id: userId,
        name: `Load ${i + 1}`,
        prefix: secret.slice(0, 11),
        key_hash: crypto.createHash("sha256").update(secret).digest("hex"),
        scopes,
      });
      if (error) throw error;
      keys.push(secret);
    }
    fs.writeFileSync(keysFile, JSON.stringify(keys));
    console.log(`created ${count} keys for ${e2eEmail}, written to scripts/load/.keys.json`);
  } else if (cmd === "cleanup") {
    await cleanup(userId);
  } else {
    console.error("usage: node scripts/load/keys.js create [count] | cleanup");
    process.exit(1);
  }
}
main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
