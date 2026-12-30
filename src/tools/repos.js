import {
  InputError,
  READ,
  WRITE,
  DESTRUCTIVE,
  OWNER_PROP,
  REPO_PROP,
  PAGE_PROPS,
  checkRepoName,
  checkBranch,
  checkPath,
  checkNonEmpty,
  encodeSegments,
  toBase64,
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  resolveRepo,
} from "../client.js";

function repoSummary(r) {
  return {
    id: r.id,
    full_name: r.full_name,
    private: r.private,
    html_url: r.html_url,
    description: r.description,
    default_branch: r.default_branch,
  };
}

function isEmptyRepoError(err) {
  if (!err || err.status !== 409) return false;
  const msg = err.details && typeof err.details === "object" ? err.details.message : err.details;
  return typeof msg === "string" && /git repository is empty/i.test(msg);
}

async function getBranchHead(client, root, branch) {
  try {
    return await client.request("GET", root + "/git/ref/heads/" + encodeSegments(branch), { allow404: true });
  } catch (err) {
    if (isEmptyRepoError(err)) return null;
    throw err;
  }
}

async function initialCommit(client, root, branch, message, prepared) {
  // GitHub rejects the Git Data API on an empty repository, so the first file goes through the Contents API.
  const [firstFile, ...others] = prepared;
  const first = await client.request("PUT", root + "/contents/" + checkPath(firstFile.path), {
    body: { message, content: firstFile.content, branch },
  });
  const firstCommitSha = first.commit.sha;
  if (others.length === 0) {
    return { branch, commit_sha: firstCommitSha, commit_url: first.commit.html_url, parent_sha: null, files: [firstFile.path] };
  }
  let firstTreeSha = first.commit.tree && first.commit.tree.sha;
  if (!firstTreeSha) {
    const c = await client.request("GET", root + "/git/commits/" + firstCommitSha);
    firstTreeSha = c.tree.sha;
  }
  const entries = [];
  for (const f of others) {
    const blob = await client.request("POST", root + "/git/blobs", { body: { content: f.content, encoding: "base64" } });
    entries.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const tree = await client.request("POST", root + "/git/trees", { body: { base_tree: firstTreeSha, tree: entries } });
  const commit = await client.request("POST", root + "/git/commits", { body: { message, tree: tree.sha, parents: [firstCommitSha] } });
  await client.request("PATCH", root + "/git/refs/heads/" + encodeSegments(branch), { body: { sha: commit.sha, force: false } });
  return { branch, commit_sha: commit.sha, commit_url: commit.html_url, parent_sha: firstCommitSha, files: prepared.map((f) => f.path) };
}

export const repoTools = [
  {
    name: "get_me",
    description: "Return the GitHub account the configured token belongs to.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ,
    async run(client) {
      const me = await client.request("GET", "/user");
      return { login: me.login, id: me.id, name: me.name, html_url: me.html_url };
    },
  },
  {
    name: "list_my_repositories",
    description: "List repositories accessible to the authenticated account.",
    inputSchema: {
      type: "object",
      properties: {
        affiliation: { type: "string", description: "Comma-separated: owner, collaborator, organization_member. Default owner." },
        visibility: { type: "string", enum: ["all", "public", "private"] },
        sort: { type: "string", enum: ["created", "updated", "pushed", "full_name"] },
        direction: { type: "string", enum: ["asc", "desc"] },
        ...PAGE_PROPS,
      },
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const list = await client.request("GET", "/user/repos", {
        query: {
          affiliation: args.visibility ? undefined : args.affiliation || "owner",
          visibility: args.visibility,
          sort: args.sort || "updated",
          direction: args.direction,
          per_page: args.per_page || 30,
          page: args.page || 1,
        },
      });
      return list.map(repoSummary);
    },
  },
  {
    name: "get_repository",
    description: "Get basic information about a repository, including its default branch and visibility.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return repoSummary(await client.request("GET", root));
    },
  },
  {
    name: "create_repository",
    description:
      "Create a new repository in the authenticated account. Visibility is 'public' or 'private' (default 'private'). Set auto_init to true to add an initial README.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Repository name" },
        visibility: { type: "string", enum: ["public", "private"], description: "Default 'private'" },
        description: { type: "string", description: "Short repository description" },
        auto_init: { type: "boolean", description: "Create an initial commit with a README. Default false." },
      },
      required: ["name"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const name = checkRepoName(args.name);
      const visibility = args.visibility === undefined ? "private" : args.visibility;
      if (visibility !== "public" && visibility !== "private") throw new InputError("visibility must be 'public' or 'private'");
      const body = { name, private: visibility === "private", auto_init: args.auto_init === true };
      if (args.description !== undefined) {
        if (typeof args.description !== "string") throw new InputError("description must be a string");
        body.description = args.description;
      }
      return repoSummary(await client.request("POST", "/user/repos", { body }));
    },
  },
  {
    name: "list_branches",
    description: "List branches of a repository.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, protected: { type: "boolean" }, ...PAGE_PROPS },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const list = await client.request("GET", root + "/branches", {
        query: { protected: args.protected, per_page: args.per_page || 100, page: args.page },
      });
      return list.map((b) => ({ name: b.name, sha: b.commit && b.commit.sha, protected: b.protected }));
    },
  },
  {
    name: "get_branch",
    description: "Get details of a single branch.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        branch: { type: "string", description: "Branch name" },
      },
      required: ["repo", "branch"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const branch = checkBranch(args.branch);
      return client.request("GET", root + "/branches/" + encodeSegments(branch));
    },
  },
  {
    name: "create_branch",
    description: "Create a branch from another branch (or from the default branch). Fails if the branch already exists.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        branch: { type: "string", description: "Name of the new branch" },
        from_branch: { type: "string", description: "Source branch. Defaults to the default branch." },
      },
      required: ["repo", "branch"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { owner, repo, root } = await resolveRepo(client, args, { write: true });
      const branch = checkBranch(args.branch);
      let from = args.from_branch;
      if (from === undefined || from === "") {
        const info = await client.request("GET", root);
        from = info.default_branch;
      }
      checkBranch(from);
      const source = await getBranchHead(client, root, from);
      if (!source) throw new InputError("Source branch '" + from + "' does not exist in " + owner + "/" + repo + ".");
      const existing = await getBranchHead(client, root, branch);
      if (existing) throw new InputError("Branch '" + branch + "' already exists in " + owner + "/" + repo + ".");
      const created = await client.request("POST", root + "/git/refs", {
        body: { ref: "refs/heads/" + branch, sha: source.object.sha },
      });
      return { branch, from_branch: from, sha: created.object.sha };
    },
  },
  {
    name: "list_commits",
    description: "List commits on a branch or repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        sha: { type: "string", description: "Branch name or commit SHA" },
        path: { type: "string", description: "Only commits containing this file path" },
        author: { type: "string" },
        since: { type: "string" },
        until: { type: "string" },
        ...PAGE_PROPS,
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/commits", {
        query: {
          sha: args.sha,
          path: args.path,
          author: args.author,
          since: args.since,
          until: args.until,
          per_page: args.per_page || 30,
          page: args.page,
        },
      });
    },
  },
  {
    name: "get_commit",
    description: "Get details of a single commit.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        sha: { type: "string", description: "Commit SHA, branch name, or tag name" },
      },
      required: ["repo", "sha"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const sha = checkNonEmpty(args.sha, "sha");
      return client.request("GET", root + "/commits/" + encodeSegments(sha));
    },
  },
  {
    name: "compare_commits",
    description: "Compare two commits, branches, or tags.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        base: { type: "string", description: "Base branch, tag, or commit SHA" },
        head: { type: "string", description: "Head branch, tag, or commit SHA" },
      },
      required: ["repo", "base", "head"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const base = checkNonEmpty(args.base, "base");
      const head = checkNonEmpty(args.head, "head");
      return client.request("GET", root + "/compare/" + encodeSegments(base) + "..." + encodeSegments(head));
    },
  },
  {
    name: "get_file_contents",
    description:
      "Read a file or list a directory in a repository. For a file it returns the content and the blob sha.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        path: { type: "string", description: "File or directory path. Empty or omitted for the repository root." },
        ref: { type: "string", description: "Branch, tag or commit. Defaults to the default branch." },
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const encoded = args.path ? checkPath(args.path) : "";
      const data = await client.request("GET", root + "/contents/" + encoded, { query: { ref: args.ref } });
      if (Array.isArray(data)) {
        return {
          type: "dir",
          path: args.path || "",
          entries: data.map((e) => ({ name: e.name, path: e.path, type: e.type, size: e.size, sha: e.sha })),
        };
      }
      if (data.type !== "file") return { type: data.type, path: data.path, sha: data.sha };
      if (data.encoding !== "base64" || (data.content === "" && data.size > 0)) {
        const blob = await client.request("GET", root + "/git/blobs/" + data.sha);
        data.content = blob.content;
      }
      const bytes = base64ToBytes(String(data.content || "").replace(/\s+/g, ""));
      let text = null;
      let isText = !bytes.includes(0);
      if (isText) {
        try {
          text = bytesToUtf8(bytes, { fatal: true });
        } catch {
          isText = false;
        }
      }
      return {
        type: "file",
        path: data.path,
        sha: data.sha,
        size: data.size,
        encoding: isText ? "utf-8" : "base64",
        content: isText ? text : bytesToBase64(bytes),
      };
    },
  },
  {
    name: "create_or_update_file",
    description:
      "Create or replace one file and commit it to a branch. To replace an existing file, pass its current blob sha from get_file_contents on the same branch. Editing .github/workflows/ requires Workflows: Read and write on a fine-grained PAT, or the workflow scope on a classic PAT.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        path: { type: "string", description: "Path of the file in the repository" },
        content: { type: "string", description: "Full new content of the file" },
        encoding: { type: "string", enum: ["utf-8", "base64"], description: "Encoding of content. Default 'utf-8'." },
        message: { type: "string", description: "Commit message" },
        branch: { type: "string", description: "Branch to commit to" },
        sha: { type: "string", description: "Current blob sha of the file being replaced" },
      },
      required: ["repo", "path", "content", "message", "branch"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const encoded = checkPath(args.path);
      const branch = checkBranch(args.branch);
      const message = checkNonEmpty(args.message, "message");
      const content = toBase64(args.content, args.encoding, "content");
      const body = { message, content, branch };
      if (args.sha !== undefined && args.sha !== "") {
        if (typeof args.sha !== "string" || !/^[0-9a-f]{40}$/i.test(args.sha)) {
          throw new InputError("sha must be a 40 character blob sha");
        }
        body.sha = args.sha;
      } else {
        const head = await getBranchHead(client, root, branch);
        if (head) {
          const current = await client.request("GET", root + "/contents/" + encoded, { query: { ref: branch }, allow404: true });
          if (current && !Array.isArray(current)) {
            throw new InputError(args.path + " already exists on " + branch + ". Pass its current sha (" + current.sha + ") to replace it.");
          }
          if (current && Array.isArray(current)) throw new InputError(args.path + " is a directory on " + branch + ".");
        }
      }
      const res = await client.request("PUT", root + "/contents/" + encoded, { body });
      return {
        path: res.content && res.content.path,
        blob_sha: res.content && res.content.sha,
        commit_sha: res.commit && res.commit.sha,
        commit_url: res.commit && res.commit.html_url,
        branch,
      };
    },
  },
  {
    name: "push_files",
    description:
      "Commit several files to a branch in a single commit using the Git Data API. Other files on the branch stay as they are, and branch updates are never forced. Editing .github/workflows/ requires Workflows: Read and write on a fine-grained PAT, or the workflow scope on a classic PAT.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        branch: { type: "string", description: "Branch to commit to" },
        message: { type: "string", description: "Commit message" },
        files: {
          type: "array",
          minItems: 1,
          description: "Files to add or replace",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              content: { type: "string" },
              encoding: { type: "string", enum: ["utf-8", "base64"] },
            },
            required: ["path", "content"],
            additionalProperties: false,
          },
        },
      },
      required: ["repo", "branch", "message", "files"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    async run(client, args) {
      const { owner, repo, root } = await resolveRepo(client, args, { write: true });
      const branch = checkBranch(args.branch);
      const message = checkNonEmpty(args.message, "message");
      if (!Array.isArray(args.files) || args.files.length === 0) throw new InputError("files must be a non-empty array");
      const seen = new Set();
      const prepared = args.files.map((f, i) => {
        if (!f || typeof f !== "object") throw new InputError("files[" + i + "] must be an object");
        checkPath(f.path);
        if (seen.has(f.path)) throw new InputError("files lists " + f.path + " more than once");
        seen.add(f.path);
        return { path: f.path, content: toBase64(f.content, f.encoding, "files[" + i + "].content"), encoding: f.encoding };
      });
      const head = await getBranchHead(client, root, branch);
      if (!head) {
        const branches = await client.request("GET", root + "/branches", { query: { per_page: 1 } });
        if (Array.isArray(branches) && branches.length === 0) {
          return initialCommit(client, root, branch, message, prepared);
        }
        throw new InputError("Branch '" + branch + "' does not exist in " + owner + "/" + repo + ". Create it with create_branch first.");
      }
      const headSha = head.object.sha;
      const headCommit = await client.request("GET", root + "/git/commits/" + headSha);
      const baseTreeSha = headCommit.tree.sha;
      const baseTree = await client.request("GET", root + "/git/trees/" + baseTreeSha, { query: { recursive: 1 } });
      const modes = new Map();
      if (!baseTree.truncated && Array.isArray(baseTree.tree)) {
        for (const e of baseTree.tree) modes.set(e.path, e);
      }
      const entries = [];
      for (const f of prepared) {
        const existing = modes.get(f.path);
        if (existing && existing.type === "tree") throw new InputError(f.path + " is a directory on " + branch + ".");
        if (existing && existing.mode === "120000") {
          throw new InputError(f.path + " is a symbolic link on " + branch + ". This server does not change symbolic links.");
        }
        const blob = await client.request("POST", root + "/git/blobs", { body: { content: f.content, encoding: "base64" } });
        entries.push({ path: f.path, mode: existing && existing.mode === "100755" ? "100755" : "100644", type: "blob", sha: blob.sha });
      }
      const tree = await client.request("POST", root + "/git/trees", { body: { base_tree: baseTreeSha, tree: entries } });
      if (tree.sha === baseTreeSha) throw new InputError("Nothing to commit: the files already have this content on " + branch + ".");
      const commit = await client.request("POST", root + "/git/commits", { body: { message, tree: tree.sha, parents: [headSha] } });
      await client.request("PATCH", root + "/git/refs/heads/" + encodeSegments(branch), {
        body: { sha: commit.sha, force: false },
      });
      return {
        branch,
        commit_sha: commit.sha,
        commit_url: commit.html_url,
        parent_sha: headSha,
        files: prepared.map((f) => f.path),
      };
    },
  },
  {
    name: "get_git_tree",
    description: "Get a git tree by branch, tag, commit SHA, or tree SHA.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        tree_sha: { type: "string", description: "Branch, tag, commit SHA, or tree SHA" },
        recursive: { type: "boolean", description: "List the subtree recursively" },
      },
      required: ["repo", "tree_sha"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const sha = checkNonEmpty(args.tree_sha, "tree_sha");
      return client.request("GET", root + "/git/trees/" + encodeSegments(sha), {
        query: { recursive: args.recursive ? 1 : undefined },
      });
    },
  },
  {
    name: "list_tags",
    description: "List tags in a repository.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, ...PAGE_PROPS },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/tags", { query: { per_page: args.per_page || 30, page: args.page } });
    },
  },
  {
    name: "get_tag",
    description: "Get details for a tag by name, including the annotated tag object if it is an annotated tag.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        tag: { type: "string", description: "Tag name" },
      },
      required: ["repo", "tag"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const tag = checkNonEmpty(args.tag, "tag");
      const ref = await client.request("GET", root + "/git/ref/tags/" + encodeSegments(tag));
      let tagObj = null;
      if (ref && ref.object && ref.object.type === "tag") {
        tagObj = await client.request("GET", root + "/git/tags/" + ref.object.sha);
      }
      return { ref, tag: tagObj };
    },
  },
  {
    name: "list_releases",
    description: "List releases in a repository.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, ...PAGE_PROPS },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/releases", { query: { per_page: args.per_page || 30, page: args.page } });
    },
  },
  {
    name: "get_latest_release",
    description: "Get the latest published release of a repository.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/releases/latest");
    },
  },
  {
    name: "get_release_by_tag",
    description: "Get a release by its tag name.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        tag: { type: "string", description: "Release tag name" },
      },
      required: ["repo", "tag"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const tag = checkNonEmpty(args.tag, "tag");
      return client.request("GET", root + "/releases/tags/" + encodeSegments(tag));
    },
  },
  {
    name: "list_repository_collaborators",
    description: "List collaborators on a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        affiliation: { type: "string", enum: ["outside", "direct", "all"] },
        ...PAGE_PROPS,
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/collaborators", {
        query: { affiliation: args.affiliation, per_page: args.per_page || 30, page: args.page },
      });
    },
  },
];
