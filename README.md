# GitHub Toolkit MCP

A zero-dependency local [Model Context Protocol](https://modelcontextprotocol.io) server for GitHub over stdio.

## Why this exists

Hosted and built-in GitHub integrations often stop at read-only access or block write operations behind extra prompts and limits. GitHub Toolkit MCP runs locally on your machine using your own fine-grained personal access token and gives an assistant direct access to repositories, branches, file commits, pull requests, reviews, issues, labels, sub-issues, Actions, discussions, and search.

Reads work on any repository the token can access. Write operations are restricted to repositories owned by the authenticated token account. Merging a pull request requires `confirm: true`, and there are no tools to delete repositories or force push.

## Tools (78 total)

* **Repositories and Git (20):** `get_me`, `list_my_repositories`, `get_repository`, `create_repository`, `list_branches`, `get_branch`, `create_branch`, `list_commits`, `get_commit`, `compare_commits`, `get_file_contents`, `create_or_update_file`, `push_files`, `get_git_tree`, `list_tags`, `get_tag`, `list_releases`, `get_latest_release`, `get_release_by_tag`, `list_repository_collaborators`
* **Pull requests and reviews (18):** `list_pull_requests`, `get_pull_request`, `get_pull_request_diff`, `list_pull_request_files`, `list_pull_request_commits`, `list_pull_request_comments`, `list_pull_request_review_comments`, `list_pull_request_reviews`, `create_pull_request`, `update_pull_request`, `set_pull_request_draft`, `update_pull_request_branch`, `merge_pull_request`, `create_pull_request_review`, `reply_to_pull_request_review_comment`, `add_comment_to_pending_review`, `submit_pending_pull_request_review`, `delete_pending_pull_request_review`
* **Issues, labels, and sub-issues (16):** `list_issues`, `get_issue`, `create_issue`, `update_issue`, `list_issue_comments`, `get_issue_comment`, `add_issue_comment`, `list_labels`, `get_label`, `create_label`, `update_label`, `delete_label`, `list_sub_issues`, `add_sub_issue`, `remove_sub_issue`, `reprioritize_sub_issue`
* **Actions and statuses (9):** `get_commit_combined_status`, `list_check_runs_for_ref`, `list_workflows`, `get_workflow`, `list_workflow_runs`, `get_workflow_run`, `list_workflow_run_jobs`, `get_job`, `get_job_logs`
* **Discussions (8):** `list_discussion_categories`, `list_discussions`, `get_discussion`, `get_discussion_comments`, `add_discussion_comment`, `update_discussion_comment`, `delete_discussion_comment`, `mark_discussion_comment_as_answer`
* **Search (7):** `search_code`, `search_commits`, `search_issues`, `search_pull_requests`, `search_repositories`, `search_users`, `search_orgs`

## Requirements

* Node.js 18.17 or newer
* A GitHub personal access token with the permissions you want to use:
  * **Contents** (read and write) for files, branches, and commits
  * **Pull requests** (read and write) for creating, updating, reviewing, and merging PRs
  * **Issues** (read and write) for issues, comments, labels, and sub-issues
  * **Discussions** (read and write) for repository discussions
  * **Actions** (read) for workflows, runs, jobs, and logs

No extra permissions are required unless you want to create new repositories via `create_repository`.

## Quick start

See [INSTALL.md](INSTALL.md) for local connector setup.

```bash
export GITHUB_TOKEN=your_token_here
node src/index.js
```

## Configuration

| Variable | Purpose |
| --- | --- |
| `GITHUB_TOKEN` | The GitHub token. Required for any tool call. |
| `GITHUB_PERSONAL_ACCESS_TOKEN` | Fallback variable used if `GITHUB_TOKEN` is not set. |
| `GITHUB_API_URL` | API base URL. Defaults to `https://api.github.com`. Useful for GitHub Enterprise Server or local tests. Plain `http` is accepted only for localhost. |

## Tests

```bash
npm test
```

The tests run the server as a child process over stdio against a local mock of the GitHub API. They do not contact live GitHub.

## Issues

Bug reports and feature requests can be opened in the [issue tracker](https://github.com/Anton4ikk/github-toolkit-mcp/issues).

## Credits

* [GitHub MCP Server](https://github.com/github/github-mcp-server), GitHub's official MCP server, whose tool naming inspired many of the tool names here.
* [Model Context Protocol specification](https://modelcontextprotocol.io/specification/2025-11-25), in particular the [stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) and [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).
* [GitHub REST API](https://docs.github.com/en/rest) and [GitHub GraphQL API](https://docs.github.com/en/graphql).

## Dependencies

None. The server and test suite use only built-in Node.js modules.

## License

[GNU Affero General Public License v3.0](LICENSE), copyright (c) 2026 Anton Bazhenov.
