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

const ISSUE_NUM = { type: "integer", minimum: 1, description: "Issue number" };

export const issueTools = [
  {
    name: "list_issues",
    description: "List issues in a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        state: { type: "string", enum: ["open", "closed", "all"] },
        labels: { type: "string", description: "Comma-separated label names" },
        assignee: { type: "string" },
        creator: { type: "string" },
        sort: { type: "string", enum: ["created", "updated", "comments"] },
        direction: { type: "string", enum: ["asc", "desc"] },
        since: { type: "string" },
        ...PAGE_PROPS,
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/issues", {
        query: {
          state: args.state || "open",
          labels: args.labels,
          assignee: args.assignee,
          creator: args.creator,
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
    name: "get_issue",
    description: "Get details of an issue.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, issue_number: ISSUE_NUM },
      required: ["repo", "issue_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.issue_number, "issue_number");
      return client.request("GET", root + "/issues/" + n);
    },
  },
  {
    name: "create_issue",
    description: "Create a new issue in a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        title: { type: "string" },
        body: { type: "string" },
        labels: { type: "array", items: { type: "string" } },
        assignees: { type: "array", items: { type: "string" } },
        milestone: { type: "integer", minimum: 1 },
      },
      required: ["repo", "title"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const body = { title: checkNonEmpty(args.title, "title") };
      for (const k of ["body", "labels", "assignees", "milestone"]) {
        if (args[k] !== undefined) body[k] = args[k];
      }
      return client.request("POST", root + "/issues", { body });
    },
  },
  {
    name: "update_issue",
    description: "Update an existing issue.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        issue_number: ISSUE_NUM,
        title: { type: "string" },
        body: { type: "string" },
        state: { type: "string", enum: ["open", "closed"] },
        state_reason: { type: "string", enum: ["completed", "not_planned", "reopened"] },
        labels: { type: "array", items: { type: "string" } },
        assignees: { type: "array", items: { type: "string" } },
        milestone: { type: ["integer", "null"] },
      },
      required: ["repo", "issue_number"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.issue_number, "issue_number");
      const body = {};
      for (const k of ["title", "body", "state", "state_reason", "labels", "assignees", "milestone"]) {
        if (args[k] !== undefined) body[k] = args[k];
      }
      return client.request("PATCH", root + "/issues/" + n, { body });
    },
  },
  {
    name: "list_issue_comments",
    description: "List comments on an issue.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, issue_number: ISSUE_NUM, since: { type: "string" }, ...PAGE_PROPS },
      required: ["repo", "issue_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.issue_number, "issue_number");
      return client.request("GET", root + "/issues/" + n + "/comments", {
        query: { since: args.since, per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "get_issue_comment",
    description: "Get a single issue comment by ID.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        comment_id: { type: "integer", minimum: 1 },
      },
      required: ["repo", "comment_id"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const cid = checkInt(args.comment_id, "comment_id");
      return client.request("GET", root + "/issues/comments/" + cid);
    },
  },
  {
    name: "add_issue_comment",
    description: "Add a comment to an issue or pull request.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        issue_number: ISSUE_NUM,
        body: { type: "string" },
      },
      required: ["repo", "issue_number", "body"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.issue_number, "issue_number");
      return client.request("POST", root + "/issues/" + n + "/comments", {
        body: { body: checkNonEmpty(args.body, "body") },
      });
    },
  },
  {
    name: "list_labels",
    description: "List labels in a repository.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, ...PAGE_PROPS },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      return client.request("GET", root + "/labels", { query: { per_page: args.per_page || 30, page: args.page } });
    },
  },
  {
    name: "get_label",
    description: "Get a label by name.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, name: { type: "string" } },
      required: ["repo", "name"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const name = checkNonEmpty(args.name, "name");
      return client.request("GET", root + "/labels/" + encodeURIComponent(name));
    },
  },
  {
    name: "create_label",
    description: "Create a label in a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        name: { type: "string" },
        color: { type: "string", description: "6-character hex color without #" },
        description: { type: "string" },
      },
      required: ["repo", "name"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const body = { name: checkNonEmpty(args.name, "name") };
      if (args.color !== undefined) body.color = String(args.color).replace(/^#/, "");
      if (args.description !== undefined) body.description = args.description;
      return client.request("POST", root + "/labels", { body });
    },
  },
  {
    name: "update_label",
    description: "Update a label's name, color, or description.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        name: { type: "string", description: "Current label name" },
        new_name: { type: "string" },
        color: { type: "string", description: "6-character hex color without #" },
        description: { type: "string" },
      },
      required: ["repo", "name"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const name = checkNonEmpty(args.name, "name");
      const body = {};
      if (args.new_name !== undefined) body.new_name = args.new_name;
      if (args.color !== undefined) body.color = String(args.color).replace(/^#/, "");
      if (args.description !== undefined) body.description = args.description;
      return client.request("PATCH", root + "/labels/" + encodeURIComponent(name), { body });
    },
  },
  {
    name: "delete_label",
    description: "Delete a label from a repository.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, name: { type: "string" } },
      required: ["repo", "name"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const name = checkNonEmpty(args.name, "name");
      await client.request("DELETE", root + "/labels/" + encodeURIComponent(name));
      return { deleted: name };
    },
  },
  {
    name: "list_sub_issues",
    description: "List sub-issues of an issue.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, issue_number: ISSUE_NUM, ...PAGE_PROPS },
      required: ["repo", "issue_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.issue_number, "issue_number");
      return client.request("GET", root + "/issues/" + n + "/sub_issues", {
        query: { per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "add_sub_issue",
    description: "Attach an existing issue as a sub-issue of issue_number.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        issue_number: ISSUE_NUM,
        sub_issue_id: { type: "integer", minimum: 1, description: "Database ID of the sub-issue" },
        replace_parent: { type: "boolean" },
      },
      required: ["repo", "issue_number", "sub_issue_id"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.issue_number, "issue_number");
      const body = { sub_issue_id: checkInt(args.sub_issue_id, "sub_issue_id") };
      if (args.replace_parent !== undefined) body.replace_parent = args.replace_parent;
      return client.request("POST", root + "/issues/" + n + "/sub_issues", { body });
    },
  },
  {
    name: "remove_sub_issue",
    description: "Detach a sub-issue from its parent issue without deleting the issue.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        issue_number: ISSUE_NUM,
        sub_issue_id: { type: "integer", minimum: 1, description: "Database ID of the sub-issue" },
      },
      required: ["repo", "issue_number", "sub_issue_id"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.issue_number, "issue_number");
      const subId = checkInt(args.sub_issue_id, "sub_issue_id");
      return client.request("DELETE", root + "/issues/" + n + "/sub_issue", { body: { sub_issue_id: subId } });
    },
  },
  {
    name: "reprioritize_sub_issue",
    description: "Reorder a sub-issue relative to after_id or before_id (pass exactly one).",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        issue_number: ISSUE_NUM,
        sub_issue_id: { type: "integer", minimum: 1 },
        after_id: { type: "integer", minimum: 1 },
        before_id: { type: "integer", minimum: 1 },
      },
      required: ["repo", "issue_number", "sub_issue_id"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const { root } = await resolveRepo(client, args, { write: true });
      const n = checkInt(args.issue_number, "issue_number");
      const hasAfter = args.after_id !== undefined;
      const hasBefore = args.before_id !== undefined;
      if (hasAfter === hasBefore) throw new InputError("Pass exactly one of after_id or before_id");
      const body = { sub_issue_id: checkInt(args.sub_issue_id, "sub_issue_id") };
      if (hasAfter) body.after_id = checkInt(args.after_id, "after_id");
      if (hasBefore) body.before_id = checkInt(args.before_id, "before_id");
      return client.request("PATCH", root + "/issues/" + n + "/sub_issues/priority", { body });
    },
  },
];
