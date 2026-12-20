import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubError } from "../src/client.js";
import { createMcpHandler } from "../src/mcp.js";
import { compactLog } from "../src/tools/ci-failure.js";

function fixture(response) {
  const calls = [];
  const handler = createMcpHandler({
    async request(method, path, options) {
      calls.push({ method, path, options });
      return response(path);
    },
  });
  async function call(args, name = "get_ci_failure_summary") {
    const { result } = await handler.handleMessage({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name, arguments: { owner: "octo", repo: "example", ...args } },
    });
    const text = result.content[0].text;
    return result.isError || name === "get_job_logs" ? text : JSON.parse(text);
  }
  return { calls, call };
}

const makeJob = (id, conclusion = "failure", steps = []) => ({
  id, name: "Job " + id, status: "completed", conclusion, started_at: "2026-01-01",
  html_url: "https://github.com/octo/example/actions/runs/9/job/" + id, steps,
});

test("compactLog finds the real error, omits cleanup chatter and is bounded", () => {
  const prefix = "2026-12-20T06:21:09.123Z ";
  const raw = [
    ...Array(100).fill(prefix + "debug " + "x".repeat(900)),
    prefix + "\x1b[31mAssertionError: expected 2 but received 1\x1b[0m",
    prefix + " at tests/scheduler.js:62",
    prefix + "##[error]Process completed with exit code 1.",
    prefix + "##[group]Print service container logs: postgres",
    prefix + "ERROR: intentional unique constraint violation",
  ].join("\n");
  const out = compactLog(raw);
  assert.equal(out.log_status, "diagnostic");
  assert.match(out.excerpt, /AssertionError: expected 2 but received 1/);
  assert.match(out.excerpt, /tests\/scheduler/);
  assert.doesNotMatch(out.excerpt, /unique constraint|2026-12-20|\x1b/);
  assert.ok(out.excerpt.length <= 1600);
  assert.ok(out.excerpt.split("\n").length <= 30);
});

test("compactLog supports plain logs without inventing a root cause", () => {
  assert.deepEqual(compactLog(""), { log_status: "empty" });
  assert.deepEqual(compactLog("setup\nlast output"), { log_status: "tail_only", excerpt: "setup\nlast output" });
});

test("MCP returns short job evidence and keeps the full log endpoint unchanged", async () => {
  const long = "setup output\n".repeat(1200) + "##[error]Connection refused\n";
  const { call, calls } = fixture((path) => path.endsWith("/logs") ? long
    : makeJob(1, "failure", [{ name: "Migrations", status: "completed", conclusion: "failure" }]));
  const result = await call({ job_id: 1 });
  assert.equal(result.failed_step, "Migrations");
  assert.match(result.url, /\/runs\/9\/job\/1$/);
  assert.match(result.excerpt, /Connection refused/);
  assert.ok(JSON.stringify(result).length < 2150);
  assert.equal(calls.find((c) => c.path.endsWith("/logs")).options.raw, true);
  assert.equal(await call({ job_id: 1 }, "get_job_logs"), long);
});

test("MCP run diagnostics limit failed jobs and preserve metadata without logs", async () => {
  const { call, calls } = fixture((path) => {
    if (path.endsWith("/runs/9/jobs")) return { total_count: 101, jobs: [
      makeJob(7, "success"), makeJob(1, "failure", [
        { name: "Apply migrations", status: "completed", conclusion: "success" },
        { name: "Worker suite", status: "in_progress", started_at: "2026-01-01", completed_at: null },
        { name: "Post job cleanup", status: "pending" },
      ]), makeJob(2, "timed_out"), makeJob(3), makeJob(4),
    ] };
    if (path.endsWith("/1/logs")) throw new GitHubError("missing", 404);
    return "##[error]step timed out";
  });
  const result = await call({ run_id: 9 });
  assert.equal(result.jobs_list_truncated, true);
  assert.equal(result.failed_jobs_omitted, 1);
  assert.equal(result.jobs[0].log_http_status, 404);
  assert.equal(result.jobs[0].log_status, "unavailable");
  assert.equal(result.jobs[0].last_unfinished_step, "Worker suite");
  assert.deepEqual(result.jobs.map((j) => j.job_id), [1, 2, 3]);
  assert.equal(calls.filter((c) => c.path.endsWith("/logs")).length, 3);
  assert.ok(calls.every((c) => c.method === "GET"));
  assert.deepEqual(calls[0].options.query, { filter: "latest", per_page: 100 });
});

test("MCP does not fetch logs for successful jobs or hide permission errors", async () => {
  const good = fixture((path) => path.endsWith("/runs/9/jobs")
    ? { total_count: 1, jobs: [makeJob(1, "success")] } : makeJob(1, "success"));
  assert.equal((await good.call({ run_id: 9 })).result, "no_failed_jobs_found");
  assert.equal((await good.call({ job_id: 1 })).log_status, "not_requested");
  assert.equal(good.calls.length, 2);
  assert.match(await good.call({}), /exactly one/);
  assert.match(await good.call({ job_id: 1, run_id: 9 }), /exactly one/);
  const denied = fixture((path) => {
    if (path.endsWith("/logs")) throw new GitHubError("Forbidden", 403);
    return makeJob(1);
  });
  assert.equal(await denied.call({ job_id: 1 }), "Forbidden");
});

test("compactLog distinguishes cache input keys from Lighthouse and test failures", () => {
  const log = [
    "fail-on-cache-miss: false",
    ...Array(35).fill("unrelated build output"),
    "\x1b[31m✘\x1b[0m largest-contentful-paint failure for maxNumericValue assertion",
    "expected: <=2000",
    "found: 2240.01",
    "##[error]Process completed with exit code 1.",
    "Post job cleanup.",
  ].join("\n");
  const result = compactLog(log);
  assert.match(result.excerpt, /largest-contentful-paint/);
  assert.match(result.excerpt, /expected: <=2000\nfound: 2240\.01/);
  assert.doesNotMatch(result.excerpt, /fail-on-cache-miss/);
  assert.equal(compactLog("fail-on-cache-miss: false").log_status, "tail_only");
  assert.equal(compactLog("FAIL tests\/scheduler.test.js").log_status, "diagnostic");
});
