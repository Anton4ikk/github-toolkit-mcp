import {
  GitHubError,
  InputError,
  READ,
  WRITE,
  OWNER_PROP,
  REPO_PROP,
  PAGE_PROPS,
  checkNonEmpty,
  checkInt,
  encodeSegments,
  utf8ToBytes,
  bytesToUtf8,
  resolveRepo,
} from "../client.js";
import { compactJob, compactLog, failedJob } from "./ci-failure.js";

// Conclusions GitHub accepts a failed-jobs re-run for.
const RERUNNABLE = new Set(["failure", "timed_out", "cancelled", "startup_failure", "action_required"]);

export const actionTools = [
  {
    name: "get_commit_combined_status",
    description: "Get the combined commit status for a ref (branch, tag, or SHA).",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        ref: { type: "string", description: "Branch name, tag, or commit SHA" },
        ...PAGE_PROPS,
      },
      required: ["repo", "ref"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const ref = checkNonEmpty(args.ref, "ref");
      return client.request("GET", root + "/commits/" + encodeSegments(ref) + "/status", {
        query: { per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "list_check_runs_for_ref",
    description: "List check runs for a git ref.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        ref: { type: "string", description: "Branch name, tag, or commit SHA" },
        check_name: { type: "string" },
        status: { type: "string", enum: ["queued", "in_progress", "completed"] },
        filter: { type: "string", enum: ["latest", "all"] },
        ...PAGE_PROPS,
      },
      required: ["repo", "ref"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const ref = checkNonEmpty(args.ref, "ref");
      return client.request("GET", root + "/commits/" + encodeSegments(ref) + "/check-runs", {
        query: {
          check_name: args.check_name,
          status: args.status,
          filter: args.filter,
          per_page: args.per_page || 30,
          page: args.page,
        },
      });
    },
  },
  {
    name: "list_check_suites_for_ref",
    description: "List check suites for a git ref (branch, tag, or commit SHA), including queued suites that have no check runs yet.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        ref: { type: "string", description: "Branch name, tag, or commit SHA" },
        app_id: { type: "integer", minimum: 1, description: "Filter check suites by GitHub App ID" },
        check_name: { type: "string", description: "Filter check suites by check name" },
        ...PAGE_PROPS,
      },
      required: ["repo", "ref"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const ref = checkNonEmpty(args.ref, "ref");
      const appId = args.app_id !== undefined ? checkInt(args.app_id, "app_id") : undefined;
      return client.request("GET", root + "/commits/" + encodeSegments(ref) + "/check-suites", {
        query: {
          app_id: appId,
          check_name: args.check_name,
          per_page: args.per_page || 30,
          page: args.page,
        },
      });
    },
  },
  {
    name: "list_workflows",
    description: "List GitHub Actions workflows in a repository.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, ...PAGE_PROPS },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/actions/workflows", {
        query: { per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "get_workflow",
    description: "Get a workflow by ID or filename.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        workflow_id: { type: ["integer", "string"], description: "Workflow ID or file name (for example ci.yml)" },
      },
      required: ["repo", "workflow_id"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const id = String(args.workflow_id ?? "").trim();
      if (!id) throw new InputError("workflow_id is required");
      return client.request("GET", root + "/actions/workflows/" + encodeURIComponent(id));
    },
  },
  {
    name: "disable_workflow",
    description: "Disable a GitHub Actions workflow by ID or filename so it no longer runs automatically.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        workflow_id: { type: ["integer", "string"], description: "Workflow ID or file name (for example ci.yml)" },
      },
      required: ["repo", "workflow_id"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { owner, repo, root } = await resolveRepo(client, args, { write: true });
      const id = String(args.workflow_id ?? "").trim();
      if (!id) throw new InputError("workflow_id is required");
      await client.request("PUT", root + "/actions/workflows/" + encodeURIComponent(id) + "/disable");
      return { disabled: true, owner, repo, workflow_id: id };
    },
  },
  {
    name: "enable_workflow",
    description: "Enable a disabled GitHub Actions workflow by ID or filename.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        workflow_id: { type: ["integer", "string"], description: "Workflow ID or file name (for example ci.yml)" },
      },
      required: ["repo", "workflow_id"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { owner, repo, root } = await resolveRepo(client, args, { write: true });
      const id = String(args.workflow_id ?? "").trim();
      if (!id) throw new InputError("workflow_id is required");
      await client.request("PUT", root + "/actions/workflows/" + encodeURIComponent(id) + "/enable");
      return { enabled: true, owner, repo, workflow_id: id };
    },
  },
  {
    name: "list_workflow_runs",
    description: "List workflow runs for a repository or for a specific workflow.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        workflow_id: { type: ["integer", "string"], description: "Optional workflow ID or filename" },
        branch: { type: "string" },
        event: { type: "string" },
        status: { type: "string" },
        actor: { type: "string" },
        ...PAGE_PROPS,
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const path = args.workflow_id
        ? root + "/actions/workflows/" + encodeURIComponent(String(args.workflow_id)) + "/runs"
        : root + "/actions/runs";
      return client.request("GET", path, {
        query: {
          branch: args.branch,
          event: args.event,
          status: args.status,
          actor: args.actor,
          per_page: args.per_page || 30,
          page: args.page,
        },
      });
    },
  },
  {
    name: "get_workflow_run",
    description: "Get details of a workflow run.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        run_id: { type: "integer", minimum: 1 },
      },
      required: ["repo", "run_id"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const id = checkInt(args.run_id, "run_id");
      return client.request("GET", root + "/actions/runs/" + id);
    },
  },
  {
    name: "list_workflow_run_jobs",
    description: "List jobs for a workflow run.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        run_id: { type: "integer", minimum: 1 },
        filter: { type: "string", enum: ["latest", "all"] },
        ...PAGE_PROPS,
      },
      required: ["repo", "run_id"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const id = checkInt(args.run_id, "run_id");
      return client.request("GET", root + "/actions/runs/" + id + "/jobs", {
        query: { filter: args.filter, per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "get_job",
    description: "Get details of a workflow job.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        job_id: { type: "integer", minimum: 1 },
      },
      required: ["repo", "job_id"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const id = checkInt(args.job_id, "job_id");
      return client.request("GET", root + "/actions/jobs/" + id);
    },
  },
  {
    name: "get_ci_failure_summary",
    description: "Start here to explain a failed GitHub Actions run. Get the failed job/step, link, and a short error excerpt for up to three jobs. Use get_job_logs only if more detail is needed. Supply either run_id or job_id.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        run_id: { type: "integer", minimum: 1, description: "Workflow run ID; inspects the latest attempt (first 100 jobs)" },
        job_id: { type: "integer", minimum: 1, description: "Inspect one workflow job" },
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const byJob = args.job_id !== undefined;
      if (byJob === (args.run_id !== undefined)) throw new InputError("Provide exactly one of job_id or run_id");
      const id = byJob ? checkInt(args.job_id, "job_id") : checkInt(args.run_id, "run_id");
      const { root } = await resolveRepo(client, args, { write: false });
      async function summarize(job) {
        const summary = compactJob(job);
        if (!failedJob(job)) return { ...summary, log_status: "not_requested" };
        try {
          const log = await client.request("GET", root + "/actions/jobs/" + job.id + "/logs", { accept: "*/*", raw: true });
          return { ...summary, ...compactLog(log) };
        } catch (err) {
          if (!(err instanceof GitHubError) || ![404, 410].includes(err.status)) throw err;
          return { ...summary, log_status: "unavailable", log_http_status: err.status };
        }
      }
      if (byJob) {
        const job = await client.request("GET", root + "/actions/jobs/" + id);
        return summarize(job);
      }
      const res = await client.request("GET", root + "/actions/runs/" + id + "/jobs", { query: { filter: "latest", per_page: 100 } });
      const jobs = res.jobs ?? [];
      const failed = jobs.filter(failedJob);
      const summaries = [];
      for (const job of failed.slice(0, 3)) summaries.push(await summarize(job));
      return {
        run_id: id,
        result: failed.length ? "failed_jobs_found" : "no_failed_jobs_found",
        jobs_inspected: jobs.length,
        jobs_list_truncated: res.total_count > jobs.length,
        failed_jobs_omitted: Math.max(0, failed.length - summaries.length),
        jobs: summaries,
      };
    },
  },
  {
    name: "rerun_failed_jobs",
    description: "Re-run only the failed jobs of a completed GitHub Actions workflow run (and the jobs that depend on them) as a new attempt of the same run. Refuses a run that is still in progress or that has no failures. Use get_ci_failure_summary first to see what failed.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        run_id: { type: "integer", minimum: 1, description: "Workflow run ID" },
        enable_debug_logging: { type: "boolean", description: "Turn on runner and step debug logging for the new attempt" },
      },
      required: ["repo", "run_id"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { owner, repo, root } = await resolveRepo(client, args, { write: true });
      const id = checkInt(args.run_id, "run_id");
      if (args.enable_debug_logging !== undefined && typeof args.enable_debug_logging !== "boolean") {
        throw new InputError("enable_debug_logging must be a boolean");
      }
      const run = await client.request("GET", root + "/actions/runs/" + id);
      if (run.status !== "completed") {
        throw new InputError("Run " + id + " is still " + run.status + "; wait for it to finish before re-running failed jobs");
      }
      if (!RERUNNABLE.has(run.conclusion)) {
        throw new InputError("Run " + id + " finished with conclusion " + run.conclusion + "; there are no failed jobs to re-run");
      }
      await client.request("POST", root + "/actions/runs/" + id + "/rerun-failed-jobs", {
        body: args.enable_debug_logging ? { enable_debug_logging: true } : {},
      });
      return {
        rerun_requested: true,
        owner,
        repo,
        run_id: id,
        workflow: run.name ?? null,
        previous_attempt: run.run_attempt ?? null,
        previous_conclusion: run.conclusion,
        debug_logging: args.enable_debug_logging === true,
        html_url: run.html_url ?? null,
      };
    },
  },
  {
    name: "get_job_logs",
    description: "Get plain-text logs for a workflow job, or for failed jobs in a workflow run. Start with get_ci_failure_summary for a concise diagnosis.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        job_id: { type: "integer", minimum: 1, description: "Job ID (preferred)" },
        run_id: { type: "integer", minimum: 1, description: "Workflow run ID to fetch failed job logs from" },
        tail_bytes: { type: "integer", minimum: 1, description: "Optional limit to keep only the last N bytes" },
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const clip = (txt) => {
        if (!args.tail_bytes) return txt;
        const n = checkInt(args.tail_bytes, "tail_bytes");
        const bytes = utf8ToBytes(txt);
        return bytes.length <= n ? txt : bytesToUtf8(bytes.subarray(bytes.length - n));
      };
      if (args.job_id !== undefined) {
        const jid = checkInt(args.job_id, "job_id");
        const logs = await client.request("GET", root + "/actions/jobs/" + jid + "/logs", { accept: "*/*", raw: true });
        return clip(logs);
      }
      if (args.run_id !== undefined) {
        const rid = checkInt(args.run_id, "run_id");
        const res = await client.request("GET", root + "/actions/runs/" + rid + "/jobs", { query: { filter: "latest", per_page: 100 } });
        const failed = (res.jobs || []).filter((j) => j.conclusion === "failure" || j.conclusion === "timed_out").slice(0, 3);
        if (failed.length === 0) return res.jobs || [];
        const parts = [];
        for (const job of failed) {
          const logs = await client.request("GET", root + "/actions/jobs/" + job.id + "/logs", { accept: "*/*", raw: true });
          parts.push("=== Job " + job.id + " (" + job.name + ") ===\n" + clip(logs));
        }
        return parts.join("\n\n");
      }
      throw new InputError("Provide either job_id or run_id");
    },
  },
];
