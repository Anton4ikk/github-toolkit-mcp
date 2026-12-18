import {
  InputError,
  READ,
  WRITE,
  DESTRUCTIVE,
  OWNER_PROP,
  REPO_PROP,
  checkNonEmpty,
  checkInt,
  resolveRepo,
} from "../client.js";

export const discussionTools = [
  {
    name: "list_discussion_categories",
    description: "List discussion categories in a repository via GraphQL.",
    inputSchema: {
      type: "object",
      properties: { owner: OWNER_PROP, repo: REPO_PROP, first: { type: "integer", minimum: 1, maximum: 100 } },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { owner, repo } = await resolveRepo(client, args, { write: false });
      const q =
        "query($owner: String!, $repo: String!, $first: Int!) { repository(owner: $owner, name: $repo) { discussionCategories(first: $first) { nodes { id name slug description isAnswerable } } } }";
      const data = await client.graphql(q, { owner, repo, first: args.first || 25 });
      return data.repository.discussionCategories.nodes;
    },
  },
  {
    name: "list_discussions",
    description: "List discussions in a repository via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        category_id: { type: "string" },
        first: { type: "integer", minimum: 1, maximum: 100 },
        after: { type: "string" },
      },
      required: ["repo"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { owner, repo } = await resolveRepo(client, args, { write: false });
      const q =
        "query($owner: String!, $repo: String!, $first: Int!, $after: String, $categoryId: ID) { repository(owner: $owner, name: $repo) { discussions(first: $first, after: $after, categoryId: $categoryId) { nodes { id number title url createdAt updatedAt author { login } category { id name } } pageInfo { hasNextPage endCursor } } } }";
      const data = await client.graphql(q, {
        owner,
        repo,
        first: args.first || 20,
        after: args.after || null,
        categoryId: args.category_id || null,
      });
      return data.repository.discussions;
    },
  },
  {
    name: "get_discussion",
    description: "Get a single discussion by number via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        discussion_number: { type: "integer", minimum: 1 },
      },
      required: ["repo", "discussion_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { owner, repo } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.discussion_number, "discussion_number");
      const q =
        "query($owner: String!, $repo: String!, $number: Int!) { repository(owner: $owner, name: $repo) { discussion(number: $number) { id number title body url createdAt updatedAt author { login } category { id name } answer { id } } } }";
      const data = await client.graphql(q, { owner, repo, number: n });
      return data.repository.discussion;
    },
  },
  {
    name: "get_discussion_comments",
    description: "List comments on a discussion via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        discussion_number: { type: "integer", minimum: 1 },
        first: { type: "integer", minimum: 1, maximum: 100 },
        after: { type: "string" },
      },
      required: ["repo", "discussion_number"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const { owner, repo } = await resolveRepo(client, args, { write: false });
      const n = checkInt(args.discussion_number, "discussion_number");
      const q =
        "query($owner: String!, $repo: String!, $number: Int!, $first: Int!, $after: String) { repository(owner: $owner, name: $repo) { discussion(number: $number) { comments(first: $first, after: $after) { nodes { id body url isAnswer createdAt author { login } replies(first: 20) { nodes { id body createdAt author { login } } } } pageInfo { hasNextPage endCursor } } } } }";
      const data = await client.graphql(q, { owner, repo, number: n, first: args.first || 30, after: args.after || null });
      return data.repository.discussion.comments;
    },
  },
  {
    name: "add_discussion_comment",
    description: "Add a comment or reply to a discussion via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        discussion_id: { type: "string", description: "GraphQL node ID of the discussion" },
        body: { type: "string" },
        reply_to_id: { type: "string", description: "Optional GraphQL node ID of a top-level comment to reply to" },
      },
      required: ["repo", "discussion_id", "body"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      await resolveRepo(client, args, { write: true });
      const input = {
        discussionId: checkNonEmpty(args.discussion_id, "discussion_id"),
        body: checkNonEmpty(args.body, "body"),
      };
      if (args.reply_to_id) input.replyToId = checkNonEmpty(args.reply_to_id, "reply_to_id");
      const m =
        "mutation($input: AddDiscussionCommentInput!) { addDiscussionComment(input: $input) { comment { id body url createdAt } } }";
      const data = await client.graphql(m, { input });
      return data.addDiscussionComment.comment;
    },
  },
  {
    name: "update_discussion_comment",
    description: "Edit a discussion comment via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        comment_id: { type: "string", description: "GraphQL node ID of the discussion comment" },
        body: { type: "string" },
      },
      required: ["repo", "comment_id", "body"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      await resolveRepo(client, args, { write: true });
      const m =
        "mutation($input: UpdateDiscussionCommentInput!) { updateDiscussionComment(input: $input) { comment { id body url updatedAt } } }";
      const data = await client.graphql(m, {
        input: {
          commentId: checkNonEmpty(args.comment_id, "comment_id"),
          body: checkNonEmpty(args.body, "body"),
        },
      });
      return data.updateDiscussionComment.comment;
    },
  },
  {
    name: "delete_discussion_comment",
    description: "Delete a discussion comment via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        comment_id: { type: "string", description: "GraphQL node ID of the discussion comment" },
      },
      required: ["repo", "comment_id"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    async run(client, args) {
      await resolveRepo(client, args, { write: true });
      const m = "mutation($input: DeleteDiscussionCommentInput!) { deleteDiscussionComment(input: $input) { comment { id } } }";
      const data = await client.graphql(m, { input: { id: checkNonEmpty(args.comment_id, "comment_id") } });
      return data.deleteDiscussionComment.comment;
    },
  },
  {
    name: "mark_discussion_comment_as_answer",
    description: "Mark (answer: true) or unmark (answer: false) a discussion comment as the accepted answer via GraphQL.",
    inputSchema: {
      type: "object",
      properties: {
        owner: OWNER_PROP,
        repo: REPO_PROP,
        comment_id: { type: "string", description: "GraphQL node ID of the discussion comment" },
        answer: { type: "boolean", description: "True to mark as answer, false to unmark. Default true." },
      },
      required: ["repo", "comment_id"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      await resolveRepo(client, args, { write: true });
      const id = checkNonEmpty(args.comment_id, "comment_id");
      const mark = args.answer === undefined ? true : args.answer;
      if (typeof mark !== "boolean") throw new InputError("answer must be a boolean");
      const m = mark
        ? "mutation($id: ID!) { markDiscussionCommentAsAnswer(input: { id: $id }) { discussion { id answer { id } } } }"
        : "mutation($id: ID!) { unmarkDiscussionCommentAsAnswer(input: { id: $id }) { discussion { id answer { id } } } }";
      const data = await client.graphql(m, { id });
      const key = mark ? "markDiscussionCommentAsAnswer" : "unmarkDiscussionCommentAsAnswer";
      return data[key].discussion;
    },
  },
];
