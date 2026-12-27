# bskills

A Blood port of `vercel-labs/skills` at commit `cf40f6eb937e8ec9212250622e95d59b276f6802`: release v1.12.2
plus one commit, which adds `git.minimumAge` and `git.verifiedOnly`.
Upstream's lock files, install paths, flags, exit codes and `--json` shapes must match. Wording may
differ, but keep upstream's `SKILLS_*` codes.

## Layout

One namespace per folder: `src/<area>/` is `namespace bskills.<area>`, and `src/main.blood` is
`bskills`. Areas mirror upstream: `core`, `skills`, `agents`, `sources`, `security`, `lock`,
`config`, `ui`, `utils`, `commands`. Tests sit beside the code as `*_tests.blood`.

Three or more files about one subject go in a subfolder, such as `src/sources/git/`. A subfolder keeps the
namespace of its area, so moving a file changes no code. File names do not repeat the folder: `git/auth.blood`.

A large command has its own folder, `src/commands/<command>/`, and a small one its own file. What
several commands share is in `src/commands/steps/`; see "Commands". `src/commands/cli/` reads the
command line: each command declares its names, options and examples once, in `<name>_command()`, and
the dispatch, the option parser and every help text come from that. All of it is
`namespace bskills.commands`: a `priv` function is visible in every one of these files, a `priv`
method only in its own.

## Commands

`run_<name>(mut ctx: Context, args)` gets the values of the run in a `Context`
(`src/commands/context.blood`). A `Context` only carries them. Below `run_<name>`, a function takes
the values that it uses, not the `Context`: its signature then says what it reads and what it changes.
Only `Context.load_config` is a method of it. Add no other.

| Value | Type | Pass it |
|---|---|---|
| `console` | `bskills.ui.Console` | by borrow to print, by `mut` to ask a question |
| `host` | `bskills.agents.Host` | by borrow; often only `host.cwd` |
| `config`, `policy` | `bskills.config.SkillsConfig`, `RuntimePolicy` | by borrow, or the one field that is used |
| `github` | `bskills.sources.GitHubApi` | by `mut` where the API is asked |
| `checkouts` | `Checkouts` | by `mut` to fetch and release; `checkouts.roots` to read files |
| `telemetry` | `bskills.utils.Telemetry` | by `mut` to track an event |

An installation goes through these types, one folder of `steps/` for each step. A later step takes
what the step before it returns, so the steps cannot be called in a wrong order.

1. `fetch/`: `SourceRequest` to `FetchedSource`, with `fetch_source` or `fetch_sources`. A
   `FetchedSource` is `linear`, because it holds a temporary folder: every path must end in
   `checkouts.release(move fetched)` or in a function that takes it by `move`. The compiler refuses
   the rest, also a `?` between the fetch and the release, so write the `defer` first.
2. Select: `fetched.select_skills(names)` or the command's own rule gives `Vec<SourceSkill>`.
3. `targets/`: `AgentRequest.plan` decides the agents or names the question; `choose_target_agents`
   asks it. The result becomes an `InstallPlacement`.
4. `install/`: `install_to_targets` gives `Vec<TargetInstallResult>`, and `collect_installed` the
   `Vec<InstalledSource>` with the hashes. `install_from_source` does steps 4 and 5 for a project.
5. `lock/`: `project_lock_entries` plans the entries; `write_project_lock` writes them.
6. `report/`: telemetry and the closing lines.

```blood
let fetched = fetch_source(ctx.console, ctx.github, ctx.policy, mut ctx.checkouts, request)?
defer ctx.checkouts.release(move fetched)
let skills = fetched.select_skills([])?
let results = install_to_targets(ctx.console, ctx.host, ctx.checkouts.roots, skills, project_placement(agents, .Symlink, []))?
let installed = collect_installed(ctx.checkouts.roots, skills, results)?
let failures = record_project_lock(ctx.console, ctx.host.cwd, fetched.origin, installed, LockNotes { })
```

This is `install_all` in `src/commands/steps/steps_tests.blood`, which a test runs. Change both together.

- Decide, then do. A function that decides returns a value and prints nothing: `AgentRequest.plan`,
  `InstallPlacement.plan_writes`, `project_lock_entries`. Warnings come back in `mut warnings`. Test
  it directly. A small function carries the plan out; whole-run tests cover that one.
- A loop over fetched sources (`for source in move fetched`) cannot fail in its body, because the
  sources that are left would leak. Keep the first error in a local and fail after the loop.
- `needs`: name the services. `blood lint` reports `unused_needs` for a service that is named
  itself, but not for one inside a bundle. `FetchServices` and `PromptServices` are for functions
  that use all of their services; `CommandServices` is for `run_<name>` and the dispatch.
- A `bskills.ui.Output` says how a command prints: quiet, JSON, the style of warnings. Set it once with
  `console.print_as(output)`, at the start of the command, and do not set it back. Shared code never
  changes it: for silent work it takes `console.silent_spinner()`.

## Rules

- User-facing failures are `bskills.core.Diag`. Build each in the area that raises it.
- Reach the machine only through `needs`: `std.sys.Fs`, `Env`, `Clock`, `Process`, `Stdio`,
  `http.Client`. Tests provide fakes and never touch the network or the real HOME.
- Mark items `pub` or `priv`. No `unsafe`, no FFI, no new dependency without the owner's approval.
- Never print tokens, and strip terminal escapes from any text a source controls.
- Port the test, then the code. Keep upstream's test title so that it can be searched.
- A test that finds a real difference stays, with the code fixed. Never weaken an assertion about
  files, locks, exit codes or security to make it pass.
- Update the file's row in `PARITY.md` with true counts. `ported` means every case that applies.
  `n/a` cases need a reason.

## Style

This repository is also an example of good Blood. Write Blood, not translated TypeScript. `blood guide style`,
`naming` and `ownership` are the standard.

- Make wrong states impossible: an enum instead of booleans that exclude each other, or of text such as `"local"`.
- Leave out types that the value already shows: `let n = names.len()`.
- Build lists with a comprehension. Use a loop when the body does more than collect.
- Borrow, or `move`, before you `.clone()`. A clone means that two owners are needed.
- In a `catch`, bind the last failure (`d => ..`) instead of taking it apart and building it again.
- Name the services a function needs. A bundle is for functions that use nearly all of it.
- A comment says why, or what a caller cannot see. It does not repeat the code.
- One rule has one home. Look for an existing helper, first in `std`, then in `utils`.

Before a commit: `blood check`, `blood test` and `blood lint` pass.

CI runs the tests on Linux and macOS, and `tools/compare-upstream.mjs` against upstream. The live tests run nightly.
CI reads `toolchain` from `package.blood`. When updating the vendored action in `.github/actions/setup-blood/`,
copy `tools/install/install.sh` from the same Blood commit and keep Linux ARM64 support.

## Releases

1. Set the new version in `package.blood` and in `VERSION` of `src/main.blood`, and merge that.
2. Tag that commit `v<version>` and push the tag. `.github/workflows/release.yml` runs the tests, builds
   the archives and makes a draft release with checksums and a benchmark.
3. Read the draft on the releases page and publish it. A person publishes it, because GitHub starts no
   other workflow, such as one that updates a Homebrew formula, for a release that a workflow published.

A wrong draft costs nothing: delete it and its tag, fix, and tag again.

`node tools/live-tests.mjs --skip-unreachable -- <program>` runs upstream's e2e cases on a built program with live
sources. Run it after changes to fetching, installing or lock files. A `SKIPPED` case was not verified.
