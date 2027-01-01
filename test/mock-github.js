import http from "node:http";
import crypto from "node:crypto";

const sha1 = (buf) => crypto.createHash("sha1").update(buf).digest("hex");
const blobSha = (buf) => sha1(Buffer.concat([Buffer.from("blob " + buf.length + "\0"), buf]));

export function createMockGitHub({ token = "test-token", login = "Anton4ikk" } = {}) {
  const state = {
    repos: new Map(),
    installations: new Map(),
    requests: [],
    unauthorized: 0,
    conflictOnRef: null,
    denyWorkflowWrites: false,
    advanceBeforeDelete: false,
    truncateTrees: false,
    denyWorkflowToggle: false,
    denyRerun: false,
    dispatchMode: 200,
    denyInstallationRepoWrite: false,
    denyAdministration: false,
    denyVariableWrite: false,
    variableReadbackMismatch: false,
  };
  let counter = 0;
  const newSha = () => sha1(Buffer.from("obj" + ++counter + Math.random()));

  function addRepo(owner, name, { files = {}, isPrivate = false, defaultBranch = "main", branches } = {}) {
    const repo = {
      id: 1000 + state.repos.size + 1,
      prPolicy: { has_pull_requests: true, pull_request_creation_policy: "all", allow_auto_merge: false,
        allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: true, delete_branch_on_merge: false },
      owner, name, private: isPrivate, description: null, default_branch: defaultBranch,
      blobs: new Map(), trees: new Map(), commits: new Map(), refs: new Map(), pulls: new Map(), issues: new Map(),
      rulesets: new Map(), protections: new Map(), collaborators: new Map(), invitations: new Map(),
      checkSuites: new Map(), workflows: new Map(), runs: new Map(), variables: new Map(), nextNumber: 1,
    };
    const names = branches === undefined ? (Object.keys(files).length ? [defaultBranch] : []) : branches;
    if (names.length) {
      const tree = new Map();
      for (const [p, c] of Object.entries(files)) {
        const buf = Buffer.from(c, "utf8");
        const s = blobSha(buf);
        repo.blobs.set(s, buf);
        tree.set(p, { mode: "100644", type: "blob", sha: s });
      }
      const treeSha = storeTree(repo, tree);
      const commitSha = storeCommit(repo, treeSha, [], "Initial commit");
      for (const b of names) repo.refs.set(b, commitSha);
    }
    state.repos.set(owner + "/" + name, repo);
    return repo;
  }

  function storeTree(repo, tree) {
    const s = newSha();
    repo.trees.set(s, new Map(tree));
    return s;
  }
  function storeCommit(repo, treeSha, parents, message) {
    const s = newSha();
    repo.commits.set(s, { tree: treeSha, parents, message });
    return s;
  }
  function treeOfBranch(repo, branch) {
    const c = repo.refs.get(branch);
    if (!c) return null;
    return repo.trees.get(repo.commits.get(c).tree);
  }
  function filesOn(owner, name, branch) {
    const repo = state.repos.get(owner + "/" + name);
    const tree = treeOfBranch(repo, branch || repo.default_branch);
    const out = {};
    if (tree) for (const [p, e] of tree) out[p] = repo.blobs.get(e.sha).toString("utf8");
    return out;
  }

  function repoJson(repo) {
    return {
      ...repo.prPolicy,
      id: repo.id,
      full_name: repo.owner + "/" + repo.name,
      private: repo.private,
      html_url: "https://github.com/" + repo.owner + "/" + repo.name,
      description: repo.description,
      default_branch: repo.default_branch,
      size: repo.refs.size ? 10 : 0,
      owner: { login: repo.owner, type: "User" },
    };
  }

  function send(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(body === undefined ? "" : JSON.stringify(body));
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    state.requests.push({ method: req.method, path: url.pathname, body });

    if (req.headers.authorization !== "Bearer " + token) {
      state.unauthorized++;
      return send(res, 401, { message: "Bad credentials" });
    }
    const p = decodeURIComponent(url.pathname);
    const parts = p.split("/").filter(Boolean);

    if (p === "/user") return send(res, 200, { login, name: "Anton Bazhenov", html_url: "https://github.com/" + login });
    if (p === "/user/repos" && req.method === "GET") {
      return send(res, 200, [...state.repos.values()].filter((r) => r.owner === login).map(repoJson));
    }
    if (p === "/user/installations" && req.method === "GET") {
      const installations = [...state.installations.values()].map(({ repositories, ...inst }) => inst);
      return send(res, 200, { total_count: installations.length, installations });
    }
    if (parts[0] === "user" && parts[1] === "installations" && parts.length >= 4 && parts[3] === "repositories") {
      const iid = Number(parts[2]);
      const inst = state.installations.get(iid);
      if (!inst) return send(res, 404, { message: "Not Found" });
      if (parts.length === 4 && req.method === "GET") {
        const repositories = [...inst.repositories.values()];
        return send(res, 200, { total_count: repositories.length, repository_selection: inst.repository_selection, repositories });
      }
      if (parts.length === 5 && (req.method === "PUT" || req.method === "DELETE")) {
        if (state.denyInstallationRepoWrite) {
          return send(res, 403, { message: "Resource not accessible by personal access token" });
        }
        const rid = Number(parts[4]);
        if (inst.repository_selection !== "selected") {
          return send(res, 422, { message: "Cannot modify repositories for an installation with repository_selection 'all'" });
        }
        if (req.method === "DELETE") {
          if (!inst.repositories.has(rid)) return send(res, 404, { message: "Not Found" });
          if (inst.repositories.size <= 1) {
            return send(res, 422, { message: "Cannot remove the last repository from an installation" });
          }
          inst.repositories.delete(rid);
          return send(res, 204);
        }
        if (req.method === "PUT") {
          inst.repositories.set(rid, { id: rid, full_name: login + "/repo-" + rid });
          return send(res, 204);
        }
      }
    }

    if (p === "/graphql" && req.method === "POST" && body?.query?.includes("createCommitOnBranch")) {
      const input = body.variables.input;
      // Match the live GraphQL CommittableBranch input schema. Do not silently
      // accept refName (the real GitHub API requires branchName).
      if (!input.branch || typeof input.branch.branchName !== "string" ||
          typeof input.branch.repositoryNameWithOwner !== "string" ||
          Object.keys(input.branch).some(k => !["repositoryNameWithOwner", "branchName"].includes(k))) {
        return send(res, 200, { errors: [{ message: "Invalid CommittableBranch: repositoryNameWithOwner and branchName must be passed" }] });
      }
      const repo = state.repos.get(input.branch.repositoryNameWithOwner);
      const branch = input.branch.branchName;
      if (!repo || !repo.refs.has(branch)) return send(res, 200, { errors: [{ message: "Branch not found" }] });
      const deletions = input.fileChanges?.deletions;
      if (!Array.isArray(deletions) || deletions.length !== 1 || input.fileChanges.additions) {
        return send(res, 200, { errors: [{ message: "Expected exactly one deletion" }] });
      }
      const path = deletions[0].path;
      if (state.denyWorkflowWrites && path.startsWith(".github/workflows/")) {
        return send(res, 200, { errors: [{ type: "FORBIDDEN", message: "Resource not accessible by personal access token" }] });
      }
      if (state.advanceBeforeDelete) {
        const previous = repo.refs.get(branch);
        const competing = storeCommit(repo, repo.commits.get(previous).tree, [previous], "Concurrent commit");
        repo.refs.set(branch, competing);
        state.advanceBeforeDelete = false;
      }
      const parent = repo.refs.get(branch);
      if (parent !== input.expectedHeadOid) return send(res, 200, { errors: [{ type: "STALE_DATA", message: "Expected head oid does not match" }] });
      const tree = new Map(treeOfBranch(repo, branch));
      if (!tree.has(path)) return send(res, 200, { errors: [{ message: "File not found" }] });
      tree.delete(path);
      const commit = storeCommit(repo, storeTree(repo, tree), [parent], [input.message.headline, input.message.body].filter(Boolean).join("\n"));
      repo.refs.set(branch, commit);
      return send(res, 200, { data: { createCommitOnBranch: { commit: { oid: commit, url: "https://github.com/" + repo.owner + "/" + repo.name + "/commit/" + commit } } } });
    }

    if (p === "/user/repos" && req.method === "POST") {
      if (state.repos.has(login + "/" + body.name)) {
        return send(res, 422, { message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] });
      }
      const repo = addRepo(login, body.name, { isPrivate: !!body.private, files: body.auto_init ? { "README.md": "# " + body.name + "\n" } : {} });
      repo.description = body.description ?? null;
      return send(res, 201, repoJson(repo));
    }


    if (p === "/search/repositories" && req.method === "GET") {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const items = [...state.repos.values()]
        .filter((r) => (r.owner + "/" + r.name).toLowerCase().includes(q) || (r.description || "").toLowerCase().includes(q))
        .map(repoJson);
      return send(res, 200, { total_count: items.length, incomplete_results: false, items });
    }
    if (p === "/search/issues" && req.method === "GET") {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const isPr = q.includes("is:pr");
      const items = [];
      for (const r of state.repos.values()) {
        if (isPr) {
          for (const pr of r.pulls.values()) items.push(pr);
        } else {
          for (const iss of r.issues.values()) items.push(iss);
        }
      }
      return send(res, 200, { total_count: items.length, incomplete_results: false, items });
    }

    if (parts[0] === "repos" && parts.length >= 3) {
      const owner = parts[1], name = parts[2];
      const repo = state.repos.get(owner + "/" + name);
      if (!repo) return send(res, 404, { message: "Not Found" });
      const rest = parts.slice(3);

      if (rest.length === 0) {
        if (req.method === "PATCH") {
          if (state.denyAdministration) return send(res, 403, { message: "Resource not accessible by personal access token" });
          Object.assign(repo.prPolicy, body);
        }
        return send(res, 200, repoJson(repo));
      }

      if (["rulesets", "rules", "collaborators", "invitations"].includes(rest[0]) || rest[0] === "branches" && rest.at(-1) === "protection") {
        if (state.denyAdministration) return send(res, 403, { message: "Resource not accessible by personal access token" });
      }

      if (rest[0] === "rulesets") {
        if (rest.length === 1 && req.method === "GET") return send(res, 200, [...repo.rulesets.values()]);
        if (rest.length === 1 && req.method === "POST") {
          const id = ++counter;
          const rule = { ...body, id, source_type: "Repository", source: owner + "/" + name };
          repo.rulesets.set(id, rule);
          return send(res, 201, rule);
        }
        const id = Number(rest[1]);
        const before = repo.rulesets.get(id);
        if (!before) return send(res, 404, { message: "Not Found" });
        if (req.method === "GET") return send(res, 200, before);
        if (req.method === "PUT") {
          const updated = { ...before, ...body };
          repo.rulesets.set(id, updated);
          return send(res, 200, updated);
        }
        if (req.method === "DELETE") {
          repo.rulesets.delete(id);
          return send(res, 204);
        }
      }
      if (rest[0] === "rules" && rest[1] === "branches" && req.method === "GET") {
        const branch = rest.slice(2).join("/");
        return send(res, 200, [...repo.rulesets.values()].filter((r) =>
          r.enforcement === "active" && r.conditions?.ref_name?.include.includes("refs/heads/" + branch)
        ).flatMap((r) => r.rules));
      }
      if (rest[0] === "branches" && rest.at(-1) === "protection") {
        const branch = rest.slice(1, -1).join("/");
        if (!repo.refs.has(branch)) return send(res, 404, { message: "Not Found" });
        if (req.method === "GET") {
          const protection = repo.protections.get(branch);
          return protection ? send(res, 200, protection) : send(res, 404, { message: "Branch not protected" });
        }
        if (req.method === "PUT") {
          repo.protections.set(branch, body);
          return send(res, 200, body);
        }
      }
      if (rest[0] === "collaborators" && rest.length > 1) {
        const user = rest[1];
        if (rest[2] === "permission" && req.method === "GET") {
          const permission = user === owner ? "admin" : repo.collaborators.has(user) ? "write" : "none";
          return send(res, 200, { permission, role_name: permission, user: { login: user } });
        }
        if (req.method === "PUT") {
          if (repo.collaborators.has(user)) return send(res, 204);
          const id = ++counter;
          const invitation = { id, invitee: { login: user }, permissions: body.permission };
          repo.invitations.set(id, invitation);
          return send(res, 201, invitation);
        }
        if (req.method === "DELETE") {
          repo.collaborators.delete(user);
          return send(res, 204);
        }
      }
      if (rest[0] === "invitations") {
        if (req.method === "GET") return send(res, 200, [...repo.invitations.values()]);
        if (req.method === "DELETE") {
          if (!repo.invitations.delete(Number(rest[1]))) return send(res, 404, { message: "Not Found" });
          return send(res, 204);
        }
      }

      if (rest[0] === "branches" && rest.length === 1) {
        return send(res, 200, [...repo.refs].map(([n, sha]) => ({ name: n, commit: { sha }, protected: false })));
      }

      if (rest[0] === "contents") {
        const path = rest.slice(1).join("/");
        if (req.method === "GET") {
          let branch = url.searchParams.get("ref") || repo.default_branch;
          branch = branch.replace(/^refs\/heads\//, "");
          const tree = treeOfBranch(repo, branch);
          if (!tree) return send(res, 404, { message: "No commit found for the ref " + branch });
          if (path === "" || [...tree.keys()].some((k) => k.startsWith(path + "/"))) {
            const prefix = path === "" ? "" : path + "/";
            const entries = [...tree.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({
              name: k.slice(prefix.length).split("/")[0], path: prefix + k.slice(prefix.length).split("/")[0], type: "file", size: repo.blobs.get(tree.get(k).sha).length, sha: tree.get(k).sha,
            }));
            return send(res, 200, entries);
          }
          const e = tree.get(path);
          if (!e) return send(res, 404, { message: "Not Found" });
          const buf = repo.blobs.get(e.sha);
          return send(res, 200, { type: "file", path, sha: e.sha, size: buf.length, encoding: "base64", content: buf.toString("base64") });
        }
        if (req.method === "PUT") {
          if (state.denyWorkflowWrites && path.startsWith(".github/workflows/")) {
            return send(res, 403, { message: "Resource not accessible by personal access token" });
          }
          const branch = body.branch;
          let tree = treeOfBranch(repo, branch);
          const parents = [];
          if (tree) {
            parents.push(repo.refs.get(branch));
            tree = new Map(tree);
            const existing = tree.get(path);
            if (existing && !body.sha) return send(res, 422, { message: "Invalid request.\n\n\"sha\" wasn't supplied." });
            if (existing && body.sha !== existing.sha) return send(res, 409, { message: path + " does not match " + body.sha });
            if (!existing && body.sha) return send(res, 422, { message: "sha is not valid" });
          } else {
            if (repo.refs.size > 0) return send(res, 404, { message: "Branch not found" });
            tree = new Map();
          }
          const buf = Buffer.from(body.content, "base64");
          const bs = blobSha(buf);
          repo.blobs.set(bs, buf);
          tree.set(path, { mode: "100644", type: "blob", sha: bs });
          const ts = storeTree(repo, tree);
          const cs = storeCommit(repo, ts, parents, body.message);
          repo.refs.set(branch, cs);
          return send(res, parents.length ? 200 : 201, {
            content: { path, sha: bs },
            commit: { sha: cs, html_url: "https://github.com/" + owner + "/" + name + "/commit/" + cs, tree: { sha: ts } },
          });
        }
      }


      if (rest[0] === "pulls") {
        if (rest.length === 1 && req.method === "GET") {
          const st = url.searchParams.get("state") || "open";
          const list = [...repo.pulls.values()].filter((pr) => st === "all" || pr.state === st);
          return send(res, 200, list);
        }
        if (rest.length === 1 && req.method === "POST") {
          for (const existing of repo.pulls.values()) {
            if (existing.state === "open" && existing.head.ref === body.head && existing.base.ref === body.base) {
              return send(res, 422, {
                message: "Validation Failed",
                errors: [{ message: "A pull request already exists for " + owner + ":" + body.head + "." }],
              });
            }
          }
          const num = repo.nextNumber++;
          const pr = {
            number: num,
            node_id: "PR_" + num,
            state: "open",
            title: body.title,
            body: body.body || "",
            draft: Boolean(body.draft),
            merged: false,
            html_url: "https://github.com/" + owner + "/" + name + "/pull/" + num,
            user: { login },
            head: { ref: body.head, sha: repo.refs.get(body.head) || "" },
            base: { ref: body.base, sha: repo.refs.get(body.base) || "" },
          };
          repo.pulls.set(num, pr);
          return send(res, 201, pr);
        }
        const num = Number(rest[1]);
        const pr = repo.pulls.get(num);
        if (!pr) return send(res, 404, { message: "Not Found" });
        if (rest.length === 2 && req.method === "GET") {
          return send(res, 200, pr);
        }
        if (rest.length === 2 && req.method === "PATCH") {
          if (body.title !== undefined) pr.title = body.title;
          if (body.body !== undefined) pr.body = body.body;
          if (body.state !== undefined) pr.state = body.state;
          if (body.base !== undefined) pr.base.ref = body.base;
          return send(res, 200, pr);
        }
        if (rest.length === 3 && rest[2] === "merge" && req.method === "PUT") {
          if (pr.state !== "open") return send(res, 405, { message: "Pull Request is not mergeable" });
          pr.state = "closed";
          pr.merged = true;
          return send(res, 200, { sha: newSha(), merged: true, message: "Pull Request successfully merged" });
        }
      }

      if (rest[0] === "issues") {
        if (rest.length === 1 && req.method === "GET") {
          const st = url.searchParams.get("state") || "open";
          const list = [...repo.issues.values()].filter((iss) => st === "all" || iss.state === st);
          return send(res, 200, list);
        }
        if (rest.length === 1 && req.method === "POST") {
          const num = repo.nextNumber++;
          const iss = {
            number: num,
            state: "open",
            title: body.title,
            body: body.body || "",
            labels: (body.labels || []).map((l) => ({ name: l })),
            html_url: "https://github.com/" + owner + "/" + name + "/issues/" + num,
            user: { login },
            comments_list: [],
          };
          repo.issues.set(num, iss);
          return send(res, 201, iss);
        }
        const num = Number(rest[1]);
        const iss = repo.issues.get(num);
        if (!iss) return send(res, 404, { message: "Not Found" });
        if (rest.length === 2 && req.method === "GET") {
          return send(res, 200, iss);
        }
        if (rest.length === 2 && req.method === "PATCH") {
          if (body.title !== undefined) iss.title = body.title;
          if (body.body !== undefined) iss.body = body.body;
          if (body.state !== undefined) iss.state = body.state;
          return send(res, 200, iss);
        }
        if (rest.length === 3 && rest[2] === "comments") {
          if (req.method === "GET") return send(res, 200, iss.comments_list);
          if (req.method === "POST") {
            const c = { id: iss.comments_list.length + 1, body: body.body, user: { login } };
            iss.comments_list.push(c);
            return send(res, 201, c);
          }
        }
      }

      if (rest[0] === "commits" && rest.length === 3 && rest[2] === "check-suites" && req.method === "GET") {
        const ref = rest[1];
        let suites = repo.checkSuites.get(ref) || [];
        const appId = url.searchParams.get("app_id");
        const checkName = url.searchParams.get("check_name");
        if (appId) suites = suites.filter((s) => String(s.app?.id) === appId);
        if (checkName) suites = suites.filter((s) => s.check_name === checkName);
        return send(res, 200, { total_count: suites.length, check_suites: suites });
      }

      if (rest[0] === "actions" && rest[1] === "variables") {
        const name = rest[2]?.toUpperCase();
        if (rest.length === 2 && req.method === "GET") {
          const perPage = Number(url.searchParams.get("per_page") || 30);
          const page = Number(url.searchParams.get("page") || 1);
          const variables = [...repo.variables.values()];
          return send(res, 200, { total_count: variables.length, variables: variables.slice((page-1)*perPage, page*perPage) });
        }
        if (req.method !== "GET" && state.denyVariableWrite) {
          // Simulate an error body that might reflect an input value.
          return send(res, 403, { message: "rejected: " + body?.value });
        }
        if (rest.length === 2 && req.method === "POST") {
          const key = body.name.toUpperCase();
          if (repo.variables.has(key)) return send(res, 409, { message: "Variable exists" });
          const at = new Date(++counter * 1000).toISOString();
          repo.variables.set(key, { name: key, value: body.value, created_at: at, updated_at: at });
          return send(res, 201);
        }
        if (rest.length === 3 && req.method === "GET") {
          const row = repo.variables.get(name);
          return row ? send(res, 200, row) : send(res, 404, { message: "Not Found" });
        }
        if (rest.length === 3 && req.method === "PATCH") {
          const row = repo.variables.get(name);
          if (!row) return send(res, 404, { message: "Not Found" });
          row.value = state.variableReadbackMismatch ? "different value" : body.value;
          row.updated_at = new Date(++counter * 1000).toISOString();
          return send(res, 204);
        }
      }

      if (rest[0] === "actions" && rest[1] === "runs" && rest.length === 3 && req.method === "GET") {
        const run = repo.runs.get(rest[2]);
        return run ? send(res, 200, run) : send(res, 404, { message: "Not Found" });
      }

      if (rest[0] === "actions" && rest[1] === "runs" && rest.length === 4 && rest[3] === "rerun-failed-jobs" && req.method === "POST") {
        if (state.denyRerun) return send(res, 403, { message: "Resource not accessible by personal access token" });
        const run = repo.runs.get(rest[2]);
        if (!run) return send(res, 404, { message: "Not Found" });
        run.reruns = [...(run.reruns || []), body || {}];
        return send(res, 201, {});
      }

      if (rest[0] === "actions" && rest[1] === "workflows" && rest.length === 3 && req.method === "GET") {
        const wf = repo.workflows.get(rest[2]);
        return wf ? send(res, 200, wf) : send(res, 404, { message: "Not Found" });
      }
      if (rest[0] === "actions" && rest[1] === "workflows" && rest[3] === "dispatches" && req.method === "POST") {
        const wf = repo.workflows.get(rest[2]);
        if (!wf) return send(res, 404, { message: "Not Found" });
        if (state.dispatchMode === 403 || state.dispatchMode === 503) return send(res, state.dispatchMode, { message: JSON.stringify(body) });
        wf.dispatches = [...(wf.dispatches || []), body];
        return send(res, state.dispatchMode, state.dispatchMode === 204 ? undefined : { workflow_run_id: 4321, ignored: body.inputs });
      }
      if (rest[0] === "actions" && rest[1] === "workflows" && rest.length === 4 && req.method === "PUT" && (rest[3] === "disable" || rest[3] === "enable")) {
        if (state.denyWorkflowToggle) {
          return send(res, 403, { message: "Resource not accessible by personal access token" });
        }
        const wfId = rest[2];
        const wf = repo.workflows.get(wfId);
        if (!wf) return send(res, 404, { message: "Not Found" });
        wf.state = rest[3] === "disable" ? "disabled_manually" : "active";
        return send(res, 204);
      }

      if (rest[0] === "git") {
        if (state.conflictOnRef && rest[1] === "ref") return send(res, 409, { message: state.conflictOnRef });
        if (repo.refs.size === 0) return send(res, 409, { message: "Git Repository is empty." });
        if (rest[1] === "ref" && rest[2] === "heads" && req.method === "GET") {
          const branch = rest.slice(3).join("/");
          const sha = repo.refs.get(branch);
          if (!sha) return send(res, 404, { message: "Not Found" });
          return send(res, 200, { ref: "refs/heads/" + branch, object: { sha, type: "commit" } });
        }
        if (rest[1] === "refs" && rest[2] === "heads" && req.method === "PATCH") {
          const branch = rest.slice(3).join("/");
          if (!repo.refs.has(branch)) return send(res, 422, { message: "Reference does not exist" });
          if (body.force) return send(res, 500, { message: "force update attempted" });
          const current = repo.commits.get(repo.refs.get(branch));
          const next = repo.commits.get(body.sha);
          if (!next || !next.parents.includes(repo.refs.get(branch))) return send(res, 422, { message: "Update is not a fast forward" });
          repo.refs.set(branch, body.sha);
          return send(res, 200, { ref: "refs/heads/" + branch, object: { sha: body.sha } });
        }
        if (rest[1] === "refs" && req.method === "POST") {
          const branch = body.ref.replace(/^refs\/heads\//, "");
          if (repo.refs.has(branch)) return send(res, 422, { message: "Reference already exists" });
          if (!repo.commits.has(body.sha)) return send(res, 422, { message: "Object does not exist" });
          repo.refs.set(branch, body.sha);
          return send(res, 201, { ref: body.ref, object: { sha: body.sha } });
        }
        if (rest[1] === "commits" && req.method === "GET") {
          const c = repo.commits.get(rest[2]);
          if (!c) return send(res, 404, { message: "Not Found" });
          return send(res, 200, { sha: rest[2], tree: { sha: c.tree }, parents: c.parents.map((s) => ({ sha: s })), message: c.message });
        }
        if (rest[1] === "commits" && req.method === "POST") {
          if (!repo.trees.has(body.tree)) return send(res, 422, { message: "tree not found" });
          const cs = storeCommit(repo, body.tree, body.parents || [], body.message);
          return send(res, 201, { sha: cs, html_url: "https://github.com/" + owner + "/" + name + "/commit/" + cs });
        }
        if (rest[1] === "blobs" && req.method === "POST") {
          const buf = Buffer.from(body.content, body.encoding === "base64" ? "base64" : "utf8");
          const s = blobSha(buf);
          repo.blobs.set(s, buf);
          return send(res, 201, { sha: s });
        }
        if (rest[1] === "blobs" && req.method === "GET") {
          const b = repo.blobs.get(rest[2]);
          if (!b) return send(res, 404, { message: "Not Found" });
          return send(res, 200, { sha: rest[2], content: b.toString("base64"), encoding: "base64" });
        }
        if (rest[1] === "trees" && req.method === "GET") {
          const t = repo.trees.get(rest[2]);
          if (!t) return send(res, 404, { message: "Not Found" });
          return send(res, 200, { sha: rest[2], truncated: state.truncateTrees, tree: [...t].map(([path, e]) => ({ path, ...e })) });
        }
        if (rest[1] === "trees" && req.method === "POST") {
          if (state.denyWorkflowWrites && body.tree.some((entry) => entry.path.startsWith(".github/workflows/"))) {
            return send(res, 403, { message: "Resource not accessible by personal access token" });
          }
          const base = body.base_tree ? repo.trees.get(body.base_tree) : new Map();
          if (!base) return send(res, 422, { message: "base_tree not found" });
          const t = new Map(base);
          for (const e of body.tree) {
            if (e.sha === null) t.delete(e.path);
            else t.set(e.path, { mode: e.mode, type: e.type, sha: e.sha });
          }
          const s = storeTree(repo, t);
          return send(res, 201, { sha: s });
        }
      }
    }
    return send(res, 404, { message: "Not Found: " + req.method + " " + p });
  });

  return {
    state,
    addRepo,
    filesOn,
    repo: (owner, name) => state.repos.get(owner + "/" + name),
    async listen() {
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      return "http://127.0.0.1:" + server.address().port;
    },
    close() {
      return new Promise((r) => server.close(r));
    },
  };
}
