import {
  InputError,
  READ,
  WRITE,
  DESTRUCTIVE,
  OWNER_PROP,
  REPO_PROP,
  PAGE_PROPS,
  checkNonEmpty,
  checkInt,
  resolveRepo,
} from "../client.js";

const PR_NUM = { type: "integer", minimum: 1, description: "Pull request number" };

export const pullTools = [
  {
    name: "list_pull_requests",
    description: "List pull requests in a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        state: { type: "string", enum: ["open", "closed", "all"] },
        head: { type: "string" },
        base: { type: "string" },
        sort: { type: "string", enum: ["created", "updated", "popularity", "long-running"] },
        direction: { type: "string", enum: ["asc", "desc"] },
        ...PAGE_PROPS,
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/pulls", {
        query: {
          state: args.state || "open",
          head: args.head,
          base: args.base,
          sort: args.sort,
          direction: args.direction,
          per_page: args.per_page || 30,
          page: args.page,
        },
      });
    },
  },
  {
    name: "get_pull_request",
    description: "Get details of a pull request.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, pull_number: PR_NUM },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.pull_number, "pull_number");
      return client.request("GET", root + "/pulls/" + n);
    },
  },
  {
    name: "get_pull_request_diff",
    description: "Get the unified diff of a pull request.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, pull_number: PR_NUM },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.pull_number, "pull_number");
      return client.request("GET", root + "/pulls/" + n, {
        accept: "application/vnd.github.v3.diff",
        raw: true,
      });
    },
  },
  {
    name: "list_pull_request_files",
    description: "List files changed in a pull request.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, pull_number: PR_NUM, ...PAGE_PROPS },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.pull_number, "pull_number");
      return client.request("GET", root + "/pulls/" + n + "/files", {
        query: { per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "list_pull_request_commits",
    description: "List commits on a pull request.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, pull_number: PR_NUM, ...PAGE_PROPS },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.pull_number, "pull_number");
      return client.request("GET", root + "/pulls/" + n + "/commits", {
        query: { per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "list_pull_request_comments",
    description: "List top-level conversation comments on a pull request.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, pull_number: PR_NUM, since: { type: "string" }, ...PAGE_PROPS },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.pull_number, "pull_number");
      return client.request("GET", root + "/issues/" + n + "/comments", {
        query: { since: args.since, per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "list_pull_request_review_comments",
    description: "List inline code review comments on a pull request.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        sort: { type: "string", enum: ["created", "updated"] },
        direction: { type: "string", enum: ["asc", "desc"] },
        since: { type: "string" },
        ...PAGE_PROPS,
      },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.pull_number, "pull_number");
      return client.request("GET", root + "/pulls/" + n + "/comments", {
        query: {
          sort: args.sort,
          direction: args.direction,
          since: args.since,
          per_page: args.per_page || 30,
          page: args.page,
        },
      });
    },
  },
  {
    name: "list_pull_request_reviews",
    description: "List reviews submitted on a pull request.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, pull_number: PR_NUM, ...PAGE_PROPS },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.pull_number, "pull_number");
      return client.request("GET", root + "/pulls/" + n + "/reviews", {
        query: { per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "create_pull_request",
    description: "Create a pull request from a head branch into a base branch.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        title: { type: "string", description: "Pull request title" },
        head: { type: "string", description: "Source branch name" },
        base: { type: "string", description: "Target branch name" },
        body: { type: "string", description: "Pull request description" },
        draft: { type: "boolean" },
        maintainer_can_modify: { type: "boolean" },
      },
      required: ["repo", "title", "head", "base"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const body = {
        title: checkNonEmpty(args.title, "title"),
        head: checkNonEmpty(args.head, "head"),
        base: checkNonEmpty(args.base, "base"),
      };
      if (args.body !== undefined) body.body = args.body;
      if (args.draft !== undefined) body.draft = args.draft;
      if (args.maintainer_can_modify !== undefined) body.maintainer_can_modify = args.maintainer_can_modify;
      return client.request("POST", root + "/pulls", { body });
    },
  },
  {
    name: "update_pull_request",
    description: "Update a pull request title, body, state, base branch, or maintainer edit setting.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        title: { type: "string" },
        body: { type: "string" },
        state: { type: "string", enum: ["open", "closed"] },
        base: { type: "string" },
        maintainer_can_modify: { type: "boolean" },
      },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.pull_number, "pull_number");
      const body = {};
      for (const k of ["title", "body", "state", "base", "maintainer_can_modify"]) {
        if (args[k] !== undefined) body[k] = args[k];
      }
      return client.request("PATCH", root + "/pulls/" + n, { body });
    },
  },
  {
    name: "set_pull_request_draft",
    description: "Convert a pull request to draft (draft: true) or mark it ready for review (draft: false) via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        draft: { type: "boolean", description: "True for draft, false for ready for review" },
      },
      required: ["repo", "pull_number", "draft"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.pull_number, "pull_number");
      if (typeof args.draft !== "boolean") throw new InputError("draft must be a boolean");
      const pr = await client.request("GET", root + "/pulls/" + n);
      if (Boolean(pr.draft) === args.draft) {
        return { id: pr.node_id, number: pr.number, isDraft: Boolean(pr.draft), url: pr.html_url };
      }
      const mutation = args.draft
        ? "mutation($id: ID!) { convertPullRequestToDraft(input: { pullRequestId: $id }) { pullRequest { id number isDraft url } } }"
        : "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { id number isDraft url } } }";
      const data = await client.graphql(mutation, { id: pr.node_id });
      const key = args.draft ? "convertPullRequestToDraft" : "markPullRequestReadyForReview";
      return data[key].pullRequest;
    },
  },
  {
    name: "update_pull_request_branch",
    description: "Update a pull request branch with the latest changes from its base branch.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        expected_head_sha: { type: "string", description: "Optional expected head SHA" },
      },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.pull_number, "pull_number");
      const body = args.expected_head_sha ? { expected_head_sha: args.expected_head_sha } : {};
      return client.request("PUT", root + "/pulls/" + n + "/update-branch", { body });
    },
  },
  {
    name: "merge_pull_request",
    description: "Merge a pull request. Requires confirm: true because merging cannot be undone.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        confirm: { type: "boolean", description: "Must be true to execute the merge" },
        commit_title: { type: "string" },
        commit_message: { type: "string" },
        sha: { type: "string", description: "Expected head SHA" },
        merge_method: { type: "string", enum: ["merge", "squash", "rebase"] },
      },
      required: ["repo", "pull_number", "confirm"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    async run(client, args) {
      if (args.confirm !== true) {
        throw new InputError("Refusing to merge pull request: pass confirm: true to confirm this merge.");
      }
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.pull_number, "pull_number");
      const body = {};
      for (const k of ["commit_title", "commit_message", "sha", "merge_method"]) {
        if (args[k] !== undefined) body[k] = args[k];
      }
      return client.request("PUT", root + "/pulls/" + n + "/merge", { body });
    },
  },
  {
    name: "create_pull_request_review",
    description: "Create a pull request review. Omit event to start a pending review.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        commit_id: { type: "string" },
        body: { type: "string" },
        event: { type: "string", enum: ["APPROVE", "REQUEST_CHANGES", "COMMENT"] },
        comments: {
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              body: { type: "string" },
              line: { type: "integer" },
              side: { type: "string", enum: ["LEFT", "RIGHT"] },
              start_line: { type: "integer" },
              start_side: { type: "string", enum: ["LEFT", "RIGHT"] },
            },
            required: ["path", "body"],
            additionalProperties: false,
          },
        },
      },
      required: ["repo", "pull_number"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.pull_number, "pull_number");
      const body = {};
      for (const k of ["commit_id", "body", "event", "comments"]) {
        if (args[k] !== undefined) body[k] = args[k];
      }
      return client.request("POST", root + "/pulls/" + n + "/reviews", { body });
    },
  },
  {
    name: "reply_to_pull_request_review_comment",
    description: "Reply to an existing pull request review comment.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        comment_id: { type: "integer", minimum: 1, description: "Review comment ID" },
        body: { type: "string", description: "Reply text" },
      },
      required: ["repo", "pull_number", "comment_id", "body"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.pull_number, "pull_number");
      const cid = checkInt(args.comment_id, "comment_id");
      return client.request("POST", root + "/pulls/" + n + "/comments/" + cid + "/replies", {
        body: { body: checkNonEmpty(args.body, "body") },
      });
    },
  },
  {
    name: "add_comment_to_pending_review",
    description: "Add an inline comment to a pending pull request review via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        review_id: { type: "string", description: "GraphQL node ID of the pending pull request review" },
        path: { type: "string", description: "Relative file path in the diff" },
        body: { type: "string", description: "Comment text" },
        line: { type: "integer", minimum: 1, description: "Line number in the diff" },
        side: { type: "string", enum: ["LEFT", "RIGHT"], description: "Diff side, default RIGHT" },
        start_line: { type: "integer", minimum: 1 },
        start_side: { type: "string", enum: ["LEFT", "RIGHT"] },
      },
      required: ["repo", "pull_number", "review_id", "path", "body", "line"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      await resolveRepo(client, args, { write: true });
      checkInt(args.pull_number, "pull_number");
      const input = {
        pullRequestReviewId: checkNonEmpty(args.review_id, "review_id"),
        path: checkNonEmpty(args.path, "path"),
        body: checkNonEmpty(args.body, "body"),
        line: checkInt(args.line, "line"),
        side: args.side || "RIGHT",
      };
      if (args.start_line !== undefined) input.startLine = checkInt(args.start_line, "start_line");
      if (args.start_side !== undefined) input.startSide = args.start_side;
      const mutation =
        "mutation($input: AddPullRequestReviewThreadInput!) { addPullRequestReviewThread(input: $input) { thread { id path line comments(first: 1) { nodes { id body } } } } }";
      const data = await client.graphql(mutation, { input });
      return data.addPullRequestReviewThread.thread;
    },
  },
  {
    name: "submit_pending_pull_request_review",
    description: "Submit a pending pull request review as APPROVE, REQUEST_CHANGES, or COMMENT.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        review_id: { type: "integer", minimum: 1, description: "Pending review ID" },
        event: { type: "string", enum: ["APPROVE", "REQUEST_CHANGES", "COMMENT"] },
        body: { type: "string" },
      },
      required: ["repo", "pull_number", "review_id", "event"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.pull_number, "pull_number");
      const rid = checkInt(args.review_id, "review_id");
      const body = { event: checkNonEmpty(args.event, "event") };
      if (args.body !== undefined) body.body = args.body;
      return client.request("POST", root + "/pulls/" + n + "/reviews/" + rid + "/events", { body });
    },
  },
  {
    name: "delete_pending_pull_request_review",
    description: "Discard a pending pull request review and its queued comments.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        pull_number: PR_NUM,
        review_id: { type: "integer", minimum: 1, description: "Pending review ID" },
      },
      required: ["repo", "pull_number", "review_id"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.pull_number, "pull_number");
      const rid = checkInt(args.review_id, "review_id");
      return client.request("DELETE", root + "/pulls/" + n + "/reviews/" + rid);
    },
  },
];
