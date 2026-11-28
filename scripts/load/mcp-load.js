// k6 load / stress test of the MCP endpoint (V16). Runs in Docker, against a LOCAL server only
// (see scripts/load/README.md; never point BASE_URL at production).
//
// SCENARIO=load    ramp 1 -> 5 -> 10 -> 20 virtual users (VUs), ~3 min, 1 s think time (default)
// SCENARIO=stress  1 -> 10 -> 20 -> 40 VUs in 1 min, 0.1 s think time: pushes past the keys' rate limit
// SCENARIO=hammer  1 VU, 1 key, 150 calls back to back: must answer rate_limited, never an error
import http from "k6/http";
import { sleep } from "k6";
import { Trend, Counter } from "k6/metrics";
import exec from "k6/execution";

const BASE_URL = __ENV.BASE_URL || "http://host.docker.internal:3700";
if (!/^http:\/\/(localhost|127\.0\.0\.1|host\.docker\.internal)(:\d+)?$/.test(BASE_URL)) {
  throw new Error("BASE_URL must be a local server (refusing to load-test " + BASE_URL + ")");
}
const SCENARIO = __ENV.SCENARIO || "load";
const KEYS = JSON.parse(open("/load/.keys.json"));
const BUCKETS = [1, 5, 10, 20, 40];

const lat = {};
const calls = {};
const errAt = {};
const rlAt = {};
for (const b of BUCKETS) {
  lat[b] = new Trend("latency_at_" + b + "_vus", true);
  calls[b] = new Counter("calls_at_" + b + "_vus");
  errAt[b] = new Counter("errors_at_" + b + "_vus");
  rlAt[b] = new Counter("rate_limited_at_" + b + "_vus");
}
const rateLimited = new Counter("rate_limited_calls");
const toolErrors = new Counter("tool_errors"); // isError that is NOT rate_limited (invalid_input, server_error...)
const httpErrors = new Counter("http_errors"); // non-200, transport failure, unparsable body
const okCalls = new Counter("ok_calls");

const think = Number(__ENV.THINK || (SCENARIO === "stress" ? 0.1 : SCENARIO === "hammer" ? 0 : 1));
const rampStages = [
  { duration: "20s", target: 1 },
  { duration: "20s", target: 5 },
  { duration: "30s", target: 5 },
  { duration: "20s", target: 10 },
  { duration: "30s", target: 10 },
  { duration: "20s", target: 20 },
  { duration: "40s", target: 20 },
  { duration: "10s", target: 0 },
];

// stress: shorter and steeper, up to 40 VUs, so the volume stays modest (a few thousand calls)
const stressStages = [
  { duration: "10s", target: 10 },
  { duration: "20s", target: 20 },
  { duration: "20s", target: 40 },
  { duration: "10s", target: 0 },
];

export const options = {
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  scenarios:
    SCENARIO === "hammer"
      ? { hammer: { executor: "per-vu-iterations", vus: 1, iterations: 150, maxDuration: "2m" } }
      : { ramp: { executor: "ramping-vus", startVUs: 1, stages: SCENARIO === "stress" ? stressStages : rampStages, gracefulRampDown: "10s" } },
};

function bucketFor(vus) {
  return BUCKETS.find((b) => vus <= b) || BUCKETS[BUCKETS.length - 1];
}

function callTool(key, name, args) {
  return http.post(
    BASE_URL + "/api/mcp",
    JSON.stringify({ jsonrpc: "2.0", id: exec.scenario.iterationInTest + 1, method: "tools/call", params: { name: name, arguments: args } }),
    {
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      timeout: "60s",
    }
  );
}

export default function () {
  // hammer uses the last key alone; load/stress use the other keys (VUs share keys when there are more VUs than keys)
  const pool = SCENARIO === "hammer" ? [KEYS[KEYS.length - 1]] : KEYS.slice(0, KEYS.length - 1);
  const key = pool[(exec.vu.idInTest - 1) % pool.length];
  const useAdd = SCENARIO !== "hammer" && Math.random() < 0.2;
  const res = useAdd
    ? callTool(key, "add_task", { title: "load " + exec.vu.idInTest + "-" + exec.vu.iterationInScenario, dueOn: "today" })
    : callTool(key, "get_board", {});

  const b = bucketFor(exec.instance.vusActive);
  lat[b].add(res.timings.duration);
  calls[b].add(1);

  let body = null;
  try {
    body = res.json();
  } catch (e) {
    body = null;
  }
  const text = body && body.result && body.result.content && body.result.content[0] ? body.result.content[0].text || "" : "";
  if (res.status !== 200 || !body || body.error) {
    httpErrors.add(1);
    errAt[b].add(1);
  } else if (body.result.isError) {
    if (text.indexOf("rate_limited:") === 0) {
      rateLimited.add(1);
      rlAt[b].add(1);
    } else {
      toolErrors.add(1);
      errAt[b].add(1);
    }
  } else {
    okCalls.add(1);
  }
  if (think > 0) sleep(think);
}

function ms(v) {
  return v === undefined ? "n/a" : v.toFixed(0) + " ms";
}

export function handleSummary(data) {
  const m = data.metrics;
  const val = (name, stat) => (m[name] && m[name].values ? m[name].values[stat] : undefined);
  const cnt = (name) => val(name, "count") || 0;
  const total = cnt("http_reqs") || 1;
  const lines = [];
  lines.push("== MCP " + SCENARIO + " test, " + BASE_URL + " ==");
  lines.push("requests: " + cnt("http_reqs") + "   ok: " + cnt("ok_calls") + "   rate_limited: " + cnt("rate_limited_calls") + "   tool errors: " + cnt("tool_errors") + "   http errors: " + cnt("http_errors"));
  lines.push("error rate (rate_limited not counted): " + (((cnt("tool_errors") + cnt("http_errors")) / total) * 100).toFixed(2) + " %");
  lines.push("latency overall   p50 " + ms(val("http_req_duration", "med")) + "  p95 " + ms(val("http_req_duration", "p(95)")) + "  p99 " + ms(val("http_req_duration", "p(99)")) + "  max " + ms(val("http_req_duration", "max")));
  lines.push("throughput: " + (val("http_reqs", "rate") || 0).toFixed(1) + " req/s average");
  lines.push("by active VUs     calls    p50      p95      p99      errors  rate_limited");
  for (const b of BUCKETS) {
    const n = "latency_at_" + b + "_vus";
    lines.push(
      "  <= " + String(b).padEnd(3) + " VUs    " + String(cnt("calls_at_" + b + "_vus")).padEnd(9) + ms(val(n, "med")).padEnd(9) + ms(val(n, "p(95)")).padEnd(9) + ms(val(n, "p(99)")).padEnd(9) + String(cnt("errors_at_" + b + "_vus")).padEnd(8) + cnt("rate_limited_at_" + b + "_vus")
    );
  }
  const text = lines.join("\n") + "\n";
  const out = { stdout: text };
  out["/load/results/" + SCENARIO + ".json"] = JSON.stringify(data, null, 2);
  out["/load/results/" + SCENARIO + ".txt"] = text;
  return out;
}
