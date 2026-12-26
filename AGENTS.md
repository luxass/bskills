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
several commands share is in `src/commands/steps/`, one folder for each step of an installation: `fetch`, `targets`, `install`, `lock`, `report`. `src/commands/cli/` reads the command line: each command declares its
names, options and examples once, in `<name>_command()`, and the dispatch, the option parser and every
help text come from that. All of it
is `namespace bskills.commands`: a `priv` function is visible in every one of these files, a `priv`
method only in its own.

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
The Blood version is in `package.blood` and `.github/actions/setup-blood/action.yml`; change both together.

## Releases

1. Set the new version in `package.blood` and in `VERSION` of `src/main.blood`, and merge that.
2. Tag that commit `v<version>` and push the tag. `.github/workflows/release.yml` runs the tests, builds
   the archives and makes a draft release with checksums and a benchmark.
3. Read the draft on the releases page and publish it. A person publishes it, because GitHub starts no
   other workflow, such as one that updates a Homebrew formula, for a release that a workflow published.

A wrong draft costs nothing: delete it and its tag, fix, and tag again.

`node tools/live-tests.mjs --skip-unreachable -- <program>` runs upstream's e2e cases on a built program with live
sources. Run it after changes to fetching, installing or lock files. A `SKIPPED` case was not verified.
