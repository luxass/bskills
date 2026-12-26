# Parity with upstream commit `cf40f6e` (v1.12.2 plus one commit)

Each upstream test definition counts once, including `it.each`, conditional tests and the `unixOnly` helper.
A table or loop can run one definition many times. The numbers below count definitions, not runs.
For a test that also uses the JavaScript API, `ported` covers only the behavior that the CLI shares.

| Upstream test file | Cases | Ported | State | Notes |
| --- | ---: | ---: | --- | --- |
| `cli-preview/preview.test.ts` | 4 | 0 | n/a | preview image tooling |
| `e2e/api.e2e.ts` | 9 | 7 | ported | run by `tools/live-tests.mjs` through the CLI; the interop case (CLI and library on one project) and the type declarations are n/a, as the JavaScript API has no port |
| `e2e/blob.e2e.ts` | 2 | 2 | ported | run by `tools/live-tests.mjs`, with `tools/skill-server.mjs` in place of skills.sh; they pass in the nightly CI run |
| `e2e/github.e2e.ts` | 7 | 7 | ported | run by `tools/live-tests.mjs` |
| `e2e/notion.e2e.ts` | 7 | 7 | ported | run by `tools/live-tests.mjs` with a stand-in for `ntn`, as upstream does |
| `e2e/npm.e2e.ts` | 3 | 3 | ported | run by `tools/live-tests.mjs` with a prepared `node_modules` in place of `npm install` |
| `e2e/package.e2e.ts` | 8 | 0 | n/a | npm tarball |
| `e2e/rename.e2e.ts` | 6 | 6 | ported | run by `tools/live-tests.mjs`; the `installSkills` case renames one skill per run |
| `e2e/well-known.e2e.ts` | 3 | 3 | ported | run by `tools/live-tests.mjs`, with `tools/skill-server.mjs` in place of vercel.com |
| `src/agents/definitions.test.ts` | 14 | 14 | ported | the `parseUseOptions` checks are in `src/commands/use/use_tests.blood` |
| `src/agents/detect.test.ts` | 4 | 4 | ported |  |
| `src/api/search.test.ts` | 3 | 2 | ported | tested on `fetch_search_matches`; the other case passes a cancellation signal to the JavaScript API, which has no port; `find` cancels its searches by ending their task scope |
| `src/cli.test.ts` | 3 | 3 | ported |  |
| `src/commands/add/add-global-scope.test.ts` | 2 | 2 | ported |  |
| `src/commands/add/add-prompt.test.ts` | 8 | 8 | ported |  |
| `src/commands/add/add.test.ts` | 57 | 57 | ported |  |
| `src/commands/args.test.ts` | 4 | 4 | ported |  |
| `src/commands/config.test.ts` | 7 | 7 | ported |  |
| `src/commands/find.test.ts` | 20 | 20 | ported | the install case checks the arguments for `add`, not a call to it |
| `src/commands/init.test.ts` | 5 | 5 | ported |  |
| `src/commands/list.test.ts` | 7 | 7 | ported |  |
| `src/commands/migrate.test.ts` | 7 | 7 | ported | `sort_like_locale_compare` orders names with other than ASCII characters by code point |
| `src/commands/notion-test.test.ts` | 11 | 11 | ported |  |
| `src/commands/remove.test.ts` | 20 | 20 | ported |  |
| `src/commands/update/relocation.test.ts` | 2 | 2 | ported |  |
| `src/commands/update/source.test.ts` | 12 | 12 | ported |  |
| `src/commands/use.test.ts` | 9 | 9 | ported | launch cases use a stand-in for starting the agent program |
| `src/config/config.test.ts` | 22 | 22 | ported |  |
| `src/lock/global.test.ts` | 9 | 9 | ported |  |
| `src/security/audit.test.ts` | 8 | 8 | ported |  |
| `src/security/commit-policy.test.ts` | 4 | 4 | ported |  |
| `src/skills/frontmatter.test.ts` | 11 | 11 | ported | time limits became large inputs without a clock |
| `src/sources/git.test.ts` | 63 | 62 | ported | the other case checks options of the simple-git library |
| `src/sources/parser.test.ts` | 7 | 7 | ported | see `src/sources/parser_tests.blood` |
| `src/ui/color.test.ts` | 7 | 6 | ported | n/a: the import check for `picocolors`, which this port does not use |
| `src/ui/prompts.test.ts` | 3 | 3 | ported | warnings go through `Console` in place of a global handler |
| `src/ui/search-multiselect.test.ts` | 11 | 11 | ported |  |
| `src/utils/gitignore.test.ts` | 9 | 9 | ported | the time limit became large inputs without a clock |
| `src/utils/test-utils.test.ts` | 7 | 0 | n/a | tests upstream's vitest helpers |
| `tests/agent-profile-paths.test.ts` | 2 | 2 | ported | tested with the commands `add` and `remove`; the Node API is not ported |
| `tests/antigravity-global-install.test.ts` | 15 | 15 | ported |  |
| `tests/api.test.ts` | 35 | 30 | ported | See `src/commands/library_behavior_tests.blood` for shared behavior, including the default handling of symlinks. See `src/sources/git/clone_tests.blood` for clone errors and `src/commands/add/option_tests.blood` for name collisions. Five cases require the JavaScript API: `isDiagnostic`, cancellation in `install:start`, `dispose` during an install, a renamed duplicate with `duplicates: error`, and silence on a GitHub rate limit. The CLI warns on rate limits (`src/commands/add/snapshot_tests.blood`). Both CLIs ignore `duplicates: error` and `symlinks: reject`. |
| `tests/blob-fallback-output.test.ts` | 5 | 5 | ported |  |
| `tests/blob-fallback-reason.test.ts` | 1 | 1 | ported |  |
| `tests/blob-fetch-tree-auth.test.ts` | 16 | 16 | ported | the two private-repository 404 cases have the same title and share one test |
| `tests/blob-project-lock-hash.test.ts` | 1 | 1 | ported | the `restore` rows are in `src/commands/install/install_tests.blood`, the updates in `src/commands/update/update_source_tests.blood` |
| `tests/blob-root-skill.test.ts` | 2 | 2 | ported |  |
| `tests/blob-snapshot-consistency.test.ts` | 5 | 5 | ported | the case that updates is in `src/commands/update/update_source_tests.blood` |
| `tests/clone-submodules.test.ts` | 20 | 20 | ported |  |
| `tests/concurrency.test.ts` | 5 | 5 | ported |  |
| `tests/direct-download-add.test.ts` | 13 | 13 | ported |  |
| `tests/dist.test.ts` | 1 | 0 | n/a | npm build output |
| `tests/download-lock.test.ts` | 6 | 6 | ported | the updates are in `src/commands/update/update_source_tests.blood` |
| `tests/download-source.test.ts` | 13 | 13 | ported |  |
| `tests/eve-agent.test.ts` | 12 | 12 | ported |  |
| `tests/flagged-audits.test.ts` | 2 | 2 | ported |  |
| `tests/git-caller-env.test.ts` | 9 | 9 | ported |  |
| `tests/git-transport-allowlist.test.ts` | 7 | 7 | ported |  |
| `tests/github-rename.test.ts` | 1 | 1 | ported |  |
| `tests/github-repo-info.test.ts` | 2 | 2 | ported |  |
| `tests/global-agent-skip.test.ts` | 8 | 8 | ported |  |
| `tests/install-from-lock.test.ts` | 23 | 23 | ported |  |
| `tests/installer-symlink.test.ts` | 12 | 12 | ported |  |
| `tests/license-checker-execution.test.ts` | 2 | 0 | n/a | npm licence tooling |
| `tests/list-installed.test.ts` | 7 | 7 | ported |  |
| `tests/local-lock.test.ts` | 11 | 11 | ported | the case with separate processes is in `tools/live-tests.mjs`; the same race runs between tasks |
| `tests/lock-commit-pin.test.ts` | 11 | 11 | ported | in `src/commands/steps/lock/pin_commits_tests.blood` and `src/commands/update/update_pin_tests.blood` |
| `tests/networking-perf.test.ts` | 4 | 4 | ported |  |
| `tests/parallel-source-fetch.test.ts` | 6 | 6 | ported |  |
| `tests/plugin-manifest-discovery.test.ts` | 11 | 11 | ported | time limits became large inputs without a clock |
| `tests/private-repo-add-security.test.ts` | 5 | 5 | ported |  |
| `tests/reasonix-agent.test.ts` | 4 | 4 | ported |  |
| `tests/remove-telemetry-source.test.ts` | 4 | 4 | ported | in `src/commands/remove/remove_telemetry_tests.blood` |
| `tests/rename-telemetry.test.ts` | 9 | 9 | ported |  |
| `tests/rename.test.ts` | 3 | 3 | ported |  |
| `tests/sanitize-terminal.test.ts` | 9 | 9 | ported | the archive path case is in `src/sources/archive/limits_tests.blood`, without its time limit |
| `tests/skill-discovery.test.ts` | 13 | 13 | ported |  |
| `tests/skill-hash.test.ts` | 4 | 4 | ported |  |
| `tests/skill-matching.test.ts` | 4 | 4 | ported |  |
| `tests/skills-field.test.ts` | 3 | 3 | ported |  |
| `tests/source-parser.test.ts` | 16 | 15 | ported | the other case runs only on Windows |
| `tests/sync-agent-memory.test.ts` | 1 | 1 | ported |  |
| `tests/sync-confirmation.test.ts` | 1 | 1 | ported |  |
| `tests/sync-lock-race.test.ts` | 1 | 1 | ported |  |
| `tests/sync.test.ts` | 37 | 37 | ported |  |
| `tests/telemetry-endpoints.test.ts` | 3 | 2 | ported | the exit-timer case is n/a: `flush` is a call, and leaves no timer behind |
| `tests/update-discover-new.test.ts` | 12 | 12 | ported |  |
| `tests/update-global-agent.test.ts` | 7 | 7 | ported |  |
| `tests/update-lock-only-walk.test.ts` | 13 | 13 | ported | the two deletion cases are in `src/commands/update/update_deletion_tests.blood` |
| `tests/update-notice.test.ts` | 4 | 4 | ported |  |
| `tests/update-placement.test.ts` | 3 | 3 | ported |  |
| `tests/update.test.ts` | 36 | 36 | ported | the deletion case is in `src/commands/update/update_deletion_tests.blood` |
| `tests/use-security-audits.test.ts` | 7 | 7 | ported |  |
| `tests/wellknown-eve.test.ts` | 5 | 5 | ported |  |
| `tests/wellknown-provider.test.ts` | 33 | 33 | ported | the limit is an option; the case for the global setter is tested through `wellKnown.maxIndexSize` |
| `tests/wellknown-update.test.ts` | 9 | 9 | ported |  |

## Differences on purpose

The compatibility tests compare files, flags, exit codes, `--json` output and `SKILLS_*` codes.
The following differences are intentional.

**Telemetry**

- Usage events go to skills.sh only when `telemetry` is set to `true`. Upstream sends them unless you opt out. `DISABLE_TELEMETRY`, `DO_NOT_TRACK` and `--no-telemetry` work as in upstream.
- Security audits run by default, and stop when you refuse telemetry, as in upstream.

**What you see**

- The output has its own compact layout, a red logo, and names `bskills` in hints.
- `bskills <command> --help` shows help for that command. Upstream shows general help for most commands.
- Errors start with `Error: `. Parser errors for JSON and YAML, system errors and an invalid search response have other wording.
- The version is that of bskills, not upstream's.
- The notice about updates of other skills is checked after the install, for at most 1.5 seconds.

**Safer where upstream is loose**

- `update` does not overwrite a skill folder that is read-only: it fails and keeps the old copy.
- `update --prune` keeps the shared copy and the lock entry of a skill whose agent copy it could not remove, and fails.
- An install is skipped when the agent folder reaches the source through a linked parent folder.
- A `migrate` copy that fails halfway is removed.
- Errors of `git clone` are shown without credentials and terminal escapes.
- A `config` edit changes only the lines of its key. An edit that would damage the layout of the file fails with `SKILLS_CONFIG_PARSE_ERROR`.

**Limits**

- Notion packs are downloaded one after another.
- A missing home folder fails with `SKILLS_HOME_NOT_FOUND`. A missing editor for `config edit` gives a short error.
- File names that are not Unicode cannot be copied.
- Entries of a version 1 lock with non-ASCII paths migrate as unverified, and `migrate` sorts non-ASCII names by code point.
- Glob classes such as `[:alpha:]` match ASCII only.
