# Protect a repository

Toolkit can now configure branch and tag rulesets, inspect and replace classic branch protection, control PR creation and merge methods, and manage personal-repository collaborators and invitations. The same tools work on stdio, VPS HTTP and Cloudflare Workers.

## Before you start

- Public repositories support branch protection and rulesets on GitHub Free. For **private personal repositories**, upgrade the account to GitHub Pro. An organization on GitHub Team is not required for this workflow. Learn about [GitHub plans](https://docs.github.com/en/get-started/learning-about-github/githubs-plans).
- On a fine-grained PAT, grant **Administration: Read and write** only on the repositories you intend to administer. For read-only legacy protection or invitations, grant the required read permission instead. Ruleset reads can use Metadata. App access changes need the separate **GitHub App installation repository access: Read and write** permission.
- Keep the server secret private. An assistant with a PAT carrying Administration permission has significant control. Consider a separate, tightly scoped Toolkit instance and token for administration. No new hosting secrets or dependencies are required.
- After deploying this version, refresh the tool catalogue in clients that cache MCP tools. Existing connections may not see the new tools until refreshed.

## Setup order

1. Read PR creation and merge settings with `get_repository_pull_request_policy`. If GitHub exposes the policy, `update_repository_pull_request_policy` can set `pull_request_creation_policy: "collaborators_only"` (or `all`), enable/disable PRs, choose merge methods, and disable auto-merge. It only sends supplied PR settings; pass the returned snapshot and confirmation. Rulesets still decide who can update a protected branch.
2. Read the default branch using `get_repository`. Check collaborators, installed apps and active rules with `list_repository_collaborators`, `list_user_installations`, `list_installation_repositories`, `list_repository_rulesets`, `get_branch_rules` and `get_branch_protection`. A ruleset and classic branch protection may both apply.
3. Use an ordinary feature branch and PR to add `.github/CODEOWNERS` (see [GitHub's syntax](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)). For example, assign a real owner to `.github/workflows/` and `.github/CODEOWNERS` first. Assign all files with `* @your-login` only if you want all changes to require that owner. Codeowners must have write access. Opening a PR does not itself enforce review; enable the corresponding ruleset rule.
4. Identify the exact successful PR CI check contexts using the existing Actions and check-run tools. Do not select post-merge deployment jobs as required pre-merge checks: those would never run before merge.
5. Create a disabled ruleset, inspect it, and approve activation with its current snapshot. Confirm the whole proposed configuration before applying any write. The following example illustrates the API payload; replace the repository, ref and check context with real values.

```json
{
  "repo": "example-private-repo",
  "configuration": {
    "name": "PR and CI gate",
    "target": "branch",
    "enforcement": "disabled",
    "bypass_actors": [],
    "conditions": {"ref_name": {"include": ["refs/heads/master"], "exclude": []}},
    "rules": [
      {"type": "non_fast_forward"},
      {"type": "deletion"},
      {"type": "pull_request", "parameters": {
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": true,
        "require_last_push_approval": false,
        "required_approving_review_count": 1,
        "required_review_thread_resolution": true
      }},
      {"type": "required_status_checks", "parameters": {
        "required_status_checks": [{"context": "REPLACE_WITH_EXACT_PR_CHECK"}],
        "strict_required_status_checks_policy": true
      }}
    ]
  },
  "confirm": true
}
```

This is the input to `create_repository_ruleset`. Read the created ID with `get_repository_ruleset`. Activate with `update_repository_ruleset`, passing `configuration: {"enforcement":"active"}`, that ID, the returned `snapshot` as `expected_snapshot`, and `confirm:true`. Inspect the active rules again and verify a harmless test PR. A disabled ruleset does not enforce anything until enabled.

### Separate merge authority from CI

If collaborators should submit PRs but only the owner may merge, use a **second** branch ruleset with the `update` rule (Restrict updates) and only the repository admin role as a **pull-request-only** bypass actor. Use the actual actor ID from an exported or previously read ruleset / GitHub settings. Keep the CI ruleset separate with no bypass actors; otherwise a merge-authority bypass can also bypass CI. GitHub's [Exempt mode](https://github.blog/changelog/2025-09-10-github-ruleset-exemptions-and-repository-insights-updates/) performs no bypass prompt or bypass audit entry. For normal owner merges without the interactive bypass prompt, Toolkit supports Exempt on an existing isolated branch update or code-owner review ruleset, solely for the repository admin role. It checks for a separate, active, identical-target PR/CI gate with pinned check sources, deletion and force-push protection, and an empty bypass list before each such update. The main gate remains enforced. Exempt cannot be used on creation, on the quality gate itself, or by other roles. This check is not atomic; do not remove or weaken the independent gate later. The PR and ordinary GitHub audit trail are distinct from bypass audit events. A personal-owner PAT acts as the owner, so this does not distinguish an agent using that PAT from the human. To distinguish them, use a distinct GitHub App installation identity or a separately authorized collaborator without bypass.

A PR author cannot approve their own PR. If your automation uses your PAT or you are the sole code owner, mandatory owner review of your own PR will block it. Choose a real second reviewer or a separately approved review policy; do not silently waive review or the CI gate. [GitHub's review behavior](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/approving-a-pull-request-with-required-reviews).

### Change or roll back

`get_repository_ruleset` and `get_branch_protection` return a SHA-256 snapshot of the target and current API configuration. Supply that exact snapshot to update/delete/replace. A stale snapshot is refused; fetch again and approve the revised change. This is a preflight check, not an atomic lock against edits between GitHub's GET and PUT. Do not make parallel admin changes. To roll back a ruleset, prefer changing enforcement to disabled, rather than deleting it. Updates only send supplied fields; any supplied array replaces the whole array.

Classic branch protection is separate. `replace_branch_protection` explicitly replaces all supported settings; it requires all listed fields and a snapshot even when the branch is unprotected. A generic 404 does not establish that protection is absent. Use rulesets for new policies, especially actor restrictions, which legacy branch protection only supports on organization-owned repositories. GitHub validates rule types, rule parameters, plan eligibility, and permission levels. Toolkit intentionally does not create organization-wide or push rulesets (which require additional plans), administer organization roles, or manage billing.

## Control app and collaborator access

`get_repository` returns the numeric repository ID. Inspect the installations and their repository lists before granting or revoking access. Both `add_repository_to_installation` and `remove_repository_from_installation` require `confirm:true` and verify that the installation and repository belong to the authenticated personal account. GitHub controls the app's requested permissions; the tools change repository selection, not the app's internal permissions, and do not convert an all-repositories installation to selected repositories. Use [Installed GitHub Apps](https://github.com/settings/installations) for initial installation, permissions and selection management not covered by the API.

Personal repositories have just owner and write collaborators. Use `get_repository_collaborator_permission`, `invite_repository_collaborator`, `list_repository_invitations`, `cancel_repository_invitation` and `remove_repository_collaborator` to manage that access. Inviting a collaborator may reveal private code; removing one can affect their private forks. Both are explicitly confirmed. The tools never invite organizations or change access on repositories owned by someone else.

References: [Rulesets API](https://docs.github.com/en/rest/repos/rules), [branch protection API](https://docs.github.com/en/rest/branches/branch-protection), [collaborators API](https://docs.github.com/en/rest/collaborators/collaborators), [installation access API](https://docs.github.com/en/rest/apps/installations).
