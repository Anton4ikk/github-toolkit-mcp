// Actions diagnostics are deliberately small: callers can use get_job_logs to drill down.
const FAILED = new Set(["failure", "timed_out", "startup_failure", "action_required"]);
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\s*/;
const MAX_CONTEXT_LINES = 30;
const MAX_EXCERPT = 1600;
const MAX_LINE = 350;

function clip(text, max) {
  const value = typeof text === "string" ? text : "";
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}

function clean(line) {
  return line.replace(ANSI, "").replace(STAMP, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").trim();
}

function score(line) {
  // Prefer evidence over the generic runner exit code or unsupported warnings.
  if (/^(?:##\[error\]\s*|::error(?: [^:]*)?::\s*)?Process completed with exit code\b/i.test(line)) return 1;
  if (/^##\[error\]|^::error(?: [^:]*)?::/i.test(line)) return 4;
  if (/\b(?:AssertionError|TypeError|ReferenceError|SyntaxError|TimeoutError|Error|fatal|panic):|\bELIFECYCLE\b/i.test(line) ||
      /^(?:FAIL(?:\s|:|$)|not ok\b|[✖✘×])|\b(?:timed out|timeout exceeded)\b/i.test(line)) return 3;
  return 0;
}

export function compactLog(log) {
  const lines = String(log ?? "").split(/\r?\n/).map(clean);
  let anchor = -1;
  let rank = 0;
  let fallback = -1;
  let cleanup = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:##\[group\]\s*)?(?:Post job cleanup|Cleaning up orphan processes|Stop and remove container|Print service container logs|Remove container network)\b/i.test(line)) cleanup = true;
    if (cleanup || !line || line.startsWith("##[") && !line.startsWith("##[error]")) continue;
    fallback = i;
    const r = score(line);
    if (r > 0 && r >= rank) {
      anchor = i;
      rank = r;
    }
  }
  if (fallback < 0) return { log_status: "empty" };
  const center = anchor < 0 ? fallback : anchor;
  const start = Math.max(0, center - (anchor < 0 ? 29 : 14));
  const end = Math.min(fallback + 1, start + MAX_CONTEXT_LINES);
  const picked = new Map([[center, clip(lines[center], MAX_LINE)]]);
  let size = picked.get(center).length;
  // Grow out from the anchor so truncation never drops the primary diagnostic.
  for (let distance = 1; distance < MAX_CONTEXT_LINES; distance++) {
    for (const i of [center - distance, center + distance]) {
      if (i < start || i >= end || !lines[i] || /^##\[(?:group|endgroup|command|debug)\]/.test(lines[i])) continue;
      const line = clip(lines[i], MAX_LINE);
      if (size + line.length + 1 <= MAX_EXCERPT) {
        picked.set(i, line);
        size += line.length + 1;
      }
    }
  }
  return {
    log_status: anchor < 0 ? "tail_only" : "diagnostic",
    excerpt: [...picked].sort(([i], [j]) => i - j).map(([, line]) => line).join("\n"),
  };
}

export function failedJob(job) {
  return FAILED.has(job.conclusion) || (job.conclusion === "cancelled" && job.started_at);
}

export function compactJob(job) {
  const steps = job.steps ?? [];
  const failed = steps.find((step) => FAILED.has(step.conclusion) || step.conclusion === "cancelled");
  const unfinished = !failed && job.status === "completed" &&
    [...steps].reverse().find((step) => step.status === "in_progress" && step.started_at && !step.completed_at);
  return {
    job_id: job.id,
    name: clip(job.name, 160),
    status: job.status,
    conclusion: job.conclusion,
    url: clip(job.html_url, 300),
    ...(failed ? { failed_step: clip(failed.name, 160) } : {}),
    ...(unfinished ? { last_unfinished_step: clip(unfinished.name, 160) } : {}),
  };
}
