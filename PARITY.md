# Parity with upstream v1.12.2

Cases are counted by `it(` and `test(` calls, so a table-driven case counts once.
States: `pending`, `partial`, `ported`, `n/a`.

| Upstream test file | Cases | Ported | State | Notes |
| --- | ---: | ---: | --- | --- |
| `cli-preview/preview.test.ts` | 4 | 0 | n/a | preview image tooling |
| `e2e/api.e2e.ts` | 9 | 0 | pending |  |
| `e2e/blob.e2e.ts` | 2 | 0 | pending | needs the commands |
| `e2e/github.e2e.ts` | 7 | 0 | pending |  |
| `e2e/notion.e2e.ts` | 7 | 0 | pending |  |
| `e2e/npm.e2e.ts` | 3 | 0 | pending |  |
| `e2e/package.e2e.ts` | 8 | 0 | n/a | npm tarball |
| `e2e/rename.e2e.ts` | 6 | 0 | pending |  |
| `e2e/well-known.e2e.ts` | 3 | 0 | pending | needs the commands |
| `src/agents/definitions.test.ts` | 14 | 14 | ported | the `parseUseOptions` checks are in `src/commands/use_tests.blood` |
| `src/agents/detect.test.ts` | 4 | 4 | ported |  |
| `src/api/search.test.ts` | 3 | 2 | partial | tested on `fetch_search_matches`; `find` cancels its searches by ending their task scope, tested in `src/commands/find_prompt_tests.blood`; the public `searchSkills` with its `limit` and `signal` waits for `api` |
| `src/cli.test.ts` | 3 | 2 | partial | the interactive `find` install was checked by hand in a real terminal; what `find` passes to `add` is tested in `src/commands/find_prompt_tests.blood` |
| `src/commands/add/add-global-scope.test.ts` | 2 | 2 | ported |  |
| `src/commands/add/add-prompt.test.ts` | 8 | 8 | ported |  |
| `src/commands/add/add.test.ts` | 57 | 56 | partial | restoring with `experimental_install` waits for `install` |
| `src/commands/args.test.ts` | 4 | 3 | partial | the fourth case is ported for `init`; its `install` options wait for `install` |
| `src/commands/config.test.ts` | 7 | 7 | ported |  |
| `src/commands/find.test.ts` | 20 | 20 | ported | the install case checks the arguments for `add`, not a call to it |
| `src/commands/init.test.ts` | 5 | 5 | ported |  |
| `src/commands/list.test.ts` | 7 | 7 | ported |  |
| `src/commands/migrate.test.ts` | 7 | 0 | pending |  |
| `src/commands/notion-test.test.ts` | 11 | 11 | ported |  |
| `src/commands/remove.test.ts` | 20 | 0 | pending |  |
| `src/commands/update/relocation.test.ts` | 2 | 0 | pending |  |
| `src/commands/update/source.test.ts` | 12 | 0 | pending |  |
| `src/commands/use.test.ts` | 9 | 9 | ported | launch cases use a stand-in for starting the agent program |
| `src/config/config.test.ts` | 22 | 22 | ported |  |
| `src/lock/global.test.ts` | 9 | 9 | ported |  |
| `src/security/audit.test.ts` | 8 | 8 | ported |  |
| `src/security/commit-policy.test.ts` | 4 | 4 | ported |  |
| `src/skills/frontmatter.test.ts` | 11 | 11 | ported | time limits became large inputs without a clock |
| `src/sources/git.test.ts` | 63 | 62 | ported | the other case checks options of the simple-git library |
| `src/sources/parser.test.ts` | 7 | 7 | ported | lookups take a fetch function until the GitHub API is ported |
| `src/ui/color.test.ts` | 7 | 6 | ported | n/a: the import check for `picocolors`, which this port does not use |
| `src/ui/prompts.test.ts` | 3 | 3 | ported | warnings go through `Console` in place of a global handler |
| `src/ui/search-multiselect.test.ts` | 11 | 11 | ported |  |
| `src/utils/gitignore.test.ts` | 9 | 9 | ported | the time limit became large inputs without a clock |
| `src/utils/test-utils.test.ts` | 7 | 0 | n/a | tests upstream's vitest helpers |
| `tests/agent-profile-paths.test.ts` | 2 | 0 | partial | install and list parts are tested in `installer_tests.blood`; removal and the API are not ported |
| `tests/antigravity-global-install.test.ts` | 14 | 14 | ported |  |
| `tests/api.test.ts` | 34 | 0 | pending |  |
| `tests/blob-fallback-output.test.ts` | 5 | 5 | ported |  |
| `tests/blob-fallback-reason.test.ts` | 1 | 1 | ported |  |
| `tests/blob-fetch-tree-auth.test.ts` | 16 | 16 | ported | the two private-repository 404 cases have the same title and share one test |
| `tests/blob-project-lock-hash.test.ts` | 1 | 0 | partial | the `add` half is ported; the check that nothing changes on update waits for `update` |
| `tests/blob-root-skill.test.ts` | 2 | 2 | ported |  |
| `tests/blob-snapshot-consistency.test.ts` | 5 | 4 | partial | the check that a clone is up to date after `add` waits for `update` |
| `tests/clone-submodules.test.ts` | 15 | 14 | partial | keeping submodule files on update waits for `update` |
| `tests/concurrency.test.ts` | 5 | 5 | ported |  |
| `tests/direct-download-add.test.ts` | 13 | 13 | ported |  |
| `tests/dist.test.ts` | 1 | 0 | n/a | npm build output |
| `tests/download-lock.test.ts` | 6 | 2 | partial | the `add` halves of the raw URL and global download cases are ported; their updates and the two other cases wait for `update` |
| `tests/download-source.test.ts` | 13 | 13 | ported |  |
| `tests/eve-agent.test.ts` | 12 | 12 | ported |  |
| `tests/flagged-audits.test.ts` | 2 | 2 | ported |  |
| `tests/git-caller-env.test.ts` | 9 | 9 | ported |  |
| `tests/git-transport-allowlist.test.ts` | 7 | 7 | ported |  |
| `tests/github-rename.test.ts` | 1 | 1 | ported |  |
| `tests/github-repo-info.test.ts` | 2 | 2 | ported |  |
| `tests/global-agent-skip.test.ts` | 8 | 8 | ported |  |
| `tests/install-from-lock.test.ts` | 23 | 0 | pending |  |
| `tests/installer-symlink.test.ts` | 12 | 12 | ported |  |
| `tests/license-checker-execution.test.ts` | 2 | 0 | n/a | npm licence tooling |
| `tests/list-installed.test.ts` | 7 | 7 | ported |  |
| `tests/local-lock.test.ts` | 11 | 9 | partial | the installer and separate process cases remain |
| `tests/lock-commit-pin.test.ts` | 11 | 1 | partial | the `add` half of the resolved commit case is ported; the others wait for `install` and `update` |
| `tests/networking-perf.test.ts` | 4 | 3 | partial | the shared clone is tested in `pipeline_tests.blood`; open: `remote_head_commit` against a real repository |
| `tests/parallel-source-fetch.test.ts` | 6 | 1 | partial | the other cases restore from the lock, and wait for `install` |
| `tests/plugin-manifest-discovery.test.ts` | 11 | 11 | ported | time limits became large inputs without a clock |
| `tests/private-repo-add-security.test.ts` | 5 | 5 | ported |  |
| `tests/reasonix-agent.test.ts` | 4 | 4 | ported |  |
| `tests/remove-telemetry-source.test.ts` | 4 | 0 | pending |  |
| `tests/rename-telemetry.test.ts` | 9 | 8 | partial | the `add` half of the source name case is ported; the other half waits for `remove` |
| `tests/rename.test.ts` | 3 | 2 | partial | restoring a renamed skill waits for `install` |
| `tests/sanitize-terminal.test.ts` | 9 | 9 | ported | the archive path case is in `src/sources/archive_tests.blood`, without its time limit |
| `tests/skill-discovery.test.ts` | 13 | 13 | ported |  |
| `tests/skill-hash.test.ts` | 4 | 4 | ported |  |
| `tests/skill-matching.test.ts` | 4 | 4 | ported |  |
| `tests/skills-field.test.ts` | 3 | 3 | ported |  |
| `tests/source-parser.test.ts` | 16 | 15 | ported | the other case runs only on Windows |
| `tests/sync-agent-memory.test.ts` | 1 | 0 | pending |  |
| `tests/sync-confirmation.test.ts` | 1 | 0 | pending |  |
| `tests/sync-lock-race.test.ts` | 1 | 0 | pending |  |
| `tests/sync.test.ts` | 37 | 0 | pending |  |
| `tests/telemetry-endpoints.test.ts` | 3 | 2 | partial | the exit-timer case is n/a: `flush` is a call, and leaves no timer behind |
| `tests/update-discover-new.test.ts` | 12 | 0 | pending |  |
| `tests/update-global-agent.test.ts` | 7 | 0 | pending |  |
| `tests/update-lock-only-walk.test.ts` | 13 | 0 | pending |  |
| `tests/update-notice.test.ts` | 4 | 4 | ported |  |
| `tests/update-placement.test.ts` | 3 | 0 | pending |  |
| `tests/update.test.ts` | 36 | 0 | pending |  |
| `tests/use-security-audits.test.ts` | 7 | 6 | partial | `--bypass-audit` is tested for `use`; the same check for `add` and `update` waits for them |
| `tests/wellknown-eve.test.ts` | 5 | 3 | partial | the two cases that restore or refresh subagents wait for `update` |
| `tests/wellknown-provider.test.ts` | 33 | 32 | partial | the limit is an option, so there is no global setter to test |
| `tests/wellknown-update.test.ts` | 9 | 0 | pending | every case needs the `update` command; the update-check header and the index limit are also tested in `wellknown_tests.blood` |
