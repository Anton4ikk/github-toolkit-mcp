# Tool Reference (108 Tools)

All 108 tools are exposed identically across local `stdio`, Cloudflare Workers, and the Linux VPS Node.js HTTP server.

## Built-in safety defaults

* **Reads** work on any public or private repository your `GITHUB_TOKEN` can access.
* **Writes** are restricted to repositories owned by the authenticated GitHub account.
* **File deletion, merges, administration writes, App access changes, Actions variable writes and manual workflow dispatches** require `confirm: true`; changes to existing rules/protection, PR policy, and Actions variables also require a fresh snapshot.
* **No destructive footguns:** there are no tools to delete repositories or force push.

---

## Repositories and Git (21)

| Tool | Access | Description |
| --- | --- | --- |
| `get_me` | read | Return the GitHub account the configured token belongs to. |
| `list_my_repositories` | read | List repositories accessible to the authenticated account. |
| `get_repository` | read | Get basic information about a repository, including its default branch and visibility. |
| `create_repository` | write | Create a new repository in the authenticated account. Visibility is `public` or `private` (default `private`). Set `auto_init` to `true` to add an initial README. |
| `list_branches` | read | List branches of a repository. |
| `get_branch` | read | Get details of a single branch. |
| `create_branch` | write | Create a branch from another branch (or from the default branch). Fails if the branch already exists. |
| `list_commits` | read | List commits on a branch or repository. |
| `get_commit` | read | Get details of a single commit. |
| `compare_commits` | read | Compare two commits, branches, or tags. |
| `get_file_contents` | read | Read a file or list a directory in a repository. For a file it returns the content and the blob SHA. |
| `create_or_update_file` | write | Create or replace one file and commit it to a branch. To replace an existing file, pass its current blob SHA from `get_file_contents` on the same branch. |
| `delete_file` | write | Delete one existing regular file in a non-default branch with `confirm: true`, exact blob SHA and expected branch HEAD SHA. No history rewriting. |
| `push_files` | write | Commit several files to a branch in a single commit using the Git Data API. Other files on the branch stay as they are, and branch updates are never forced. |
| `get_git_tree` | read | Get a git tree by branch, tag, commit SHA, or tree SHA. |
| `list_tags` | read | List tags in a repository. |
| `get_tag` | read | Get details for a tag by name, including the annotated tag object if it is an annotated tag. |
| `list_releases` | read | List releases in a repository. |
| `get_latest_release` | read | Get the latest published release of a repository. |
| `get_release_by_tag` | read | Get a release by its tag name. |
| `list_repository_collaborators` | read | List collaborators on a repository. |

---

All file mutation tools need [additional token permission](configuration.md#github-token-permissions) when writing files under `.github/workflows/`: **Workflows: Read and write** in a fine-grained PAT, or the `workflow` scope in a classic PAT.

### Delete a file safely

Read `get_branch` for the target branch HEAD and `get_git_tree` for the exact file's blob SHA (no need to expose contents). Then call `delete_file` with that branch, path, both SHAs, a commit message and `confirm: true` **only after the owner approves**. The server verifies the owned personal repository, refuses its default branch or an incomplete tree, and checks that the path is a regular file. GitHub's GraphQL `createCommitOnBranch` commits one deletion atomically against `expectedHeadOid`. If HEAD is stale, reread and review before retrying. It never force-pushes, deletes a directory, or touches the repository's history. A deletion does not remove previously committed secrets from history; rotate exposed credentials separately. See [GitHub's mutation reference](https://docs.github.com/en/graphql/reference/commits#createcommitonbranch).

## Pull requests and reviews (18)

| Tool | Access | Description |
| --- | --- | --- |
| `list_pull_requests` | read | List pull requests in a repository. |
| `get_pull_request` | read | Get details of a pull request. |
| `get_pull_request_diff` | read | Get the unified diff of a pull request. |
| `list_pull_request_files` | read | List files changed in a pull request. |
| `list_pull_request_commits` | read | List commits on a pull request. |
| `list_pull_request_comments` | read | List top-level conversation comments on a pull request. |
| `list_pull_request_review_comments` | read | List inline code review comments on a pull request. |
| `list_pull_request_reviews` | read | List reviews submitted on a pull request. |
| `create_pull_request` | write | Create a pull request from a head branch into a base branch. |
| `update_pull_request` | write | Update a pull request title, body, state, base branch, or maintainer edit setting. |
| `set_pull_request_draft` | write | Convert a pull request to draft (`draft: true`) or mark it ready for review (`draft: false`) via GraphQL. |
| `update_pull_request_branch` | write | Update a pull request branch with the latest changes from its base branch. |
| `merge_pull_request` | write | Merge a pull request. Requires `confirm: true` because merging cannot be undone. |
| `create_pull_request_review` | write | Create a pull request review. Omit `event` to start a pending review. |
| `reply_to_pull_request_review_comment` | write | Reply to an existing pull request review comment. |
| `add_comment_to_pending_review` | write | Add an inline comment to a pending pull request review via GraphQL. |
| `submit_pending_pull_request_review` | write | Submit a pending pull request review as `APPROVE`, `REQUEST_CHANGES`, or `COMMENT`. |
| `delete_pending_pull_request_review` | write | Discard a pending pull request review and its queued comments. |

---

## Issues, labels, and sub-issues (16)

| Tool | Access | Description |
| --- | --- | --- |
| `list_issues` | read | List issues in a repository. |
| `get_issue` | read | Get details of an issue. |
| `create_issue` | write | Create a new issue in a repository. |
| `update_issue` | write | Update an existing issue. |
| `list_issue_comments` | read | List comments on an issue. |
| `get_issue_comment` | read | Get a single issue comment by ID. |
| `add_issue_comment` | write | Add a comment to an issue or pull request. |
| `list_labels` | read | List labels in a repository. |
| `get_label` | read | Get a label by name. |
| `create_label` | write | Create a label in a repository. |
| `update_label` | write | Update a label's name, color, or description. |
| `delete_label` | write | Delete a label from a repository. |
| `list_sub_issues` | read | List sub-issues of an issue. |
| `add_sub_issue` | write | Attach an existing issue as a sub-issue of `issue_number`. |
| `remove_sub_issue` | write | Detach a sub-issue from its parent issue without deleting the issue. |
| `reprioritize_sub_issue` | write | Reorder a sub-issue relative to `after_id` or `before_id` (pass exactly one). |

---

## Actions and statuses (18)

| Tool | Access | Description |
| --- | --- | --- |
| `get_commit_combined_status` | read | Get the combined commit status for a ref (branch, tag, or SHA). |
| `list_check_runs_for_ref` | read | List check runs for a git ref. |
| `list_check_suites_for_ref` | read | List check suites for a git ref (branch, tag, or commit SHA), including queued suites that have no check runs yet. |
| `list_workflows` | read | List GitHub Actions workflows in a repository. |
| `get_workflow` | read | Get a workflow by ID or filename. |
| `disable_workflow` | write | Disable a GitHub Actions workflow by ID or filename so it no longer runs automatically. |
| `enable_workflow` | write | Enable a disabled GitHub Actions workflow by ID or filename. |
| `list_workflow_runs` | read | List workflow runs for a repository or for a specific workflow. |
| `get_workflow_run` | read | Get details of a workflow run. |
| `list_workflow_run_jobs` | read | List jobs for a workflow run. |
| `get_job` | read | Get details of a workflow job. |
| `get_ci_failure_summary` | read | Start here for a CI failure: failed step, job link, and a short error excerpt. Takes `run_id` or `job_id`. |
| `dispatch_workflow` | write | Manually trigger an active workflow on an owned personal repository. Requires explicit approval and reviewed ref SHA; optional non-secret scalar inputs. |
| `rerun_failed_jobs` | write | Re-run only the failed jobs of a completed workflow run as a new attempt; refuses runs still in progress or without failures. Optional `enable_debug_logging`. |
| `get_job_logs` | read | Get plain-text logs for a workflow job, or for failed jobs in a workflow run. |
| `list_repository_variables` | read | List names and timestamps of repository Actions variables; no values. |
| `get_repository_variable` | read | Read one variable's metadata and snapshot; `include_value: true` explicitly includes its non-secret value. |
| `create_repository_variable` | write | Create a new variable in an owned personal repository only. Requires `confirm: true`; refuses existing names. |
| `update_repository_variable` | write | Change an existing variable's value (no rename). Requires `confirm: true` and current `expected_snapshot`; verifies readback. |

These four tools manage **repository-level GitHub Actions Variables only**, not Secrets, organization variables, environment-level variables or runtime shell environment variables. Values are not secret or encrypted by this interface. Names are case-insensitive, normalized to uppercase, limited by the Toolkit to 100 characters, and cannot start with a digit or `GITHUB_`. Values are UTF-8 strings up to 48 KiB. No delete tool is provided. Write responses and error messages do not echo variable values.

Example, using synthetic non-secret data:
1. `create_repository_variable({repo: "my-repo", name: "APP_REGION", value: "eu", confirm: true})` (after reviewing the exact change).
2. `get_repository_variable({repo: "my-repo", name: "APP_REGION", include_value: true})` returns the value and snapshot.
3. `update_repository_variable({repo: "my-repo", name: "APP_REGION", value: "us", expected_snapshot: "<current snapshot>", confirm: true})` (after reviewing the exact change).

Updates re-read and compare the snapshot before writing. A concurrent change between the read and PATCH is still possible because GitHub provides no atomic compare-and-set for this endpoint. Successful writes verify the exact value by readback and return metadata plus the new snapshot; if the readback fails or differs, inspect the current variable before retrying. Changing a variable does not commit code or trigger a workflow. Environment variables of the same name can take precedence, so check the workflow's selected environment before relying on a repository variable.

---

## Repository administration (15)

All writes in this category require an owned personal repository and `confirm: true`. See [the setup and examples](repository-administration.md).

| Tool | Access | Description |
| --- | --- | --- |
| `get_repository_pull_request_policy` | read | Inspect PR creation and merge settings and snapshot. |
| `update_repository_pull_request_policy` | write | Update explicitly supplied PR creation and merge settings, using current snapshot. |
| `list_repository_rulesets` | read | List rulesets, including inherited rulesets by default. |
| `get_repository_ruleset` | read | Read a ruleset and its configuration snapshot. |
| `get_branch_rules` | read | Inspect active rulesets applying to a branch. |
| `create_repository_ruleset` | write | Create a branch or tag ruleset with explicit targets, rules, enforcement and bypass actors. |
| `update_repository_ruleset` | write | Update supplied fields, using the current snapshot; arrays replace their previous values. Exempt admin mode is limited to isolated update or code-owner rules backed by an independent PR/CI gate. |
| `delete_ruleset` | write | Delete one owned ruleset, using the current snapshot. Prefer disabling it first. |
| `get_branch_protection` | read | Inspect legacy branch protection and its snapshot. |
| `replace_branch_protection` | write | Full legacy protection replacement for one branch, using the current snapshot. |
| `get_repository_collaborator_permission` | read | Inspect one user's effective repository permissions. |
| `invite_repository_collaborator` | write | Invite one user as a write collaborator to a personal repository. |
| `remove_repository_collaborator` | write | Revoke one collaborator's access. Private forks may be affected. |
| `list_repository_invitations` | read | List pending invitations. |
| `cancel_repository_invitation` | write | Cancel one pending invitation. |

---

## GitHub Apps and installations (4)

| Tool | Access | Description |
| --- | --- | --- |
| `list_user_installations` | read | List GitHub App installations accessible to the authenticated user. |
| `list_installation_repositories` | read | List repositories accessible to a GitHub App installation. |
| `add_repository_to_installation` | write | Add a single owned repository to an owned GitHub App installation whose `repository_selection` is `selected`. Requires `confirm: true`. |
| `remove_repository_from_installation` | write | Remove a single owned repository from an owned GitHub App installation whose `repository_selection` is `selected`. Requires `confirm: true`. Fails with 422 if the app has access to all repositories or if this is its last selected repository. |

---

## Discussions (8)

| Tool | Access | Description |
| --- | --- | --- |
| `list_discussion_categories` | read | List discussion categories in a repository via GraphQL. |
| `list_discussions` | read | List discussions in a repository via GraphQL. |
| `get_discussion` | read | Get a single discussion by number via GraphQL. |
| `get_discussion_comments` | read | List comments on a discussion via GraphQL. |
| `add_discussion_comment` | write | Add a comment or reply to a discussion via GraphQL. |
| `update_discussion_comment` | write | Edit a discussion comment via GraphQL. |
| `delete_discussion_comment` | write | Delete a discussion comment via GraphQL. |
| `mark_discussion_comment_as_answer` | write | Mark (`answer: true`) or unmark (`answer: false`) a discussion comment as the accepted answer via GraphQL. |

---

## Search (7)

| Tool | Access | Description |
| --- | --- | --- |
| `search_code` | read | Search code across GitHub repositories. |
| `search_commits` | read | Search commits across GitHub repositories. |
| `search_issues` | read | Search issues across GitHub. |
| `search_pull_requests` | read | Search pull requests across GitHub. |
| `search_repositories` | read | Search repositories on GitHub. |
| `search_users` | read | Search users across GitHub. |
| `search_orgs` | read | Search organizations across GitHub. |

## Related docs

* [Project overview](../README.md)
* [Installation overview](../INSTALL.md)
* [Configuration and security](configuration.md)

### Manual Run workflow

1. Read `list_workflows`, review the workflow file and target branch commit with `get_branch` (or read the exact lightweight tag). Only workflows configured for `workflow_dispatch` can be launched; GitHub enforces this and input schemas.
2. Have the owner approve the exact workflow, target ref, commit SHA and inputs; runs can use paid minutes or deploy production. Do not place secrets in inputs.
3. Call `dispatch_workflow({repo: "my-repo", workflow_id: "deploy.yml", ref: "main", expected_head_sha: "<reviewed 40-character SHA>", confirm: true})`. An active workflow and exact unambiguous branch or lightweight tag are checked first. Annotated tags are not supported. Contents: Read is needed for ref checks in addition to Actions: Read and write. Inputs accept up to 25 scalar values and 65,535 UTF-8 bytes; omitted inputs preserve defaults.
4. A successful response means GitHub accepted the dispatch, not that jobs passed. The tool requests run details with API version 2026-03-10; when a run ID is returned, use `get_workflow_run`. If no ID is returned, inspect `list_workflow_runs`. GitHub dispatch is not atomic with the preceding ref check: the ref can still move in the interval. Use protected refs and review the resulting run SHA. There is no idempotency key or quota reservation. A transport or server failure may mean GitHub already accepted the request; check runs before any further dispatch. The tool never automatically retries requests.
