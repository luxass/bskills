# bskills

The [`skills`](https://github.com/vercel-labs/skills) CLI, written in [Blood](https://github.com/anomalyco/blood).
It installs agent skills for Claude Code, Codex, Cursor and the other agents that upstream knows, as one
program of 6 MB that starts in about a millisecond.

bskills follows upstream commit `cf40f6e` (v1.12.2 plus the `git.minimumAge` and `git.verifiedOnly`
settings). It reads and writes the same lock files and install paths, and takes the same flags, so
you can use both on one project. Message wording differs.

It is also an example of a real program in Blood: about 30,000 lines of code and over 1,100 tests, with a
terminal interface, HTTP, git, YAML and archives.

> [!WARNING]
> Blood is pre-alpha, and its TLS code is unaudited. Your GitHub token passes through that code.
> Use bskills to try it out, not where a wrong install would hurt.

## Speed

| Command | upstream | bskills | Faster | upstream memory | bskills memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| `--version` | 23 ms | 1.1 ms | 22x | 47 MB | 5 MB |
| `--help` | 22 ms | 1.1 ms | 20x | 47 MB | 5 MB |
| `list` with 25 skills | 65 ms | 2.9 ms | 23x | 66 MB | 7 MB |
| `list --json` with 25 skills | 66 ms | 2.9 ms | 23x | 66 MB | 6 MB |
| `add` 25 skills from a folder | 103 ms | 5.2 ms | 20x | 74 MB | 8 MB |
| `remove --all` with 25 skills | 218 ms | 15 ms | 14x | 76 MB | 7 MB |

Median of 15 runs on a GitHub Actions Linux x86-64 runner, with upstream on Node.js 24. A time is the
whole process, from start to exit. The commands use local folders only: with a download or a `git clone`,
the network takes most of the time for both programs. Each release repeats the measurement in its notes,
and `node tools/bench.mjs <upstream cli.mjs> ./bskills` runs it on your machine.

## Install

The first release is not out yet. Until then, build from source.

With Homebrew, on macOS or Linux:

```sh
brew install luxass/tap/bskills
```

With the install script, which checks the SHA-256 of the download and installs to `~/.local/bin`:

```sh
curl -fsSL https://raw.githubusercontent.com/luxass/bskills/main/install.sh | sh
```

Or take an archive from the [releases](https://github.com/luxass/bskills/releases). There are builds for
macOS on Apple Silicon, and for Linux on x86-64 and arm64 with glibc 2.35 or later. There is none for
Windows or Intel Macs. `gh attestation verify <archive> --repo luxass/bskills` shows that GitHub Actions
built an archive from this repository.

The npm package called `bskills` is another program, and has nothing to do with this one.

## Use

```sh
bskills add vercel-labs/agent-skills    # choose skills and agents, then install
bskills list                            # what is installed
bskills update                          # bring installed skills up to date
bskills remove                          # choose skills to remove
bskills find react                      # search skills.sh
bskills --help                          # every command and flag
```

## What goes to skills.sh

bskills sends no usage events. Upstream does, unless you opt out. To send them, and to count on the
skills.sh leaderboards, run `bskills config set telemetry true -g`.

Two things use skills.sh as in upstream: `bskills find`, and the security audit that `add` shows before
it installs from a public repository. The audit request names the repository and its skills.
`bskills config set audit.enabled false -g`, `DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` turns the audit off.

## Differences from upstream

bskills implements all upstream CLI commands. [PARITY.md](PARITY.md) lists all 96 upstream test files
and explains the intentional differences. Of the 919 test definitions, 885 cover behavior that applies
to the CLI. The other 34 mostly test the JavaScript API or npm packaging.

On every pull request, CI runs 111 scenarios through both programs and compares the files, exit codes
and JSON output. Each night, it installs from the real GitHub.

Not tried: Windows, GitLab, private repositories, and Notion with a real account.

## Build from source

You need Blood 0.0.23, Clang 16 or later, and git:

```sh
blood pkg fetch
blood check
blood test
blood build bskills.main --release -o ./bskills
```

To try an install without a live service, run `node tools/skill-server.mjs` and then
`bskills add http://127.0.0.1:4873`.

To compare the built program with upstream, check out and build upstream at commit `cf40f6e` in a folder
outside this one. The published 1.12.2 is one commit older, so its `config list` differs. Then:

```sh
node tools/compare-upstream.mjs <upstream folder>/bin/cli.mjs ./bskills
```

[AGENTS.md](AGENTS.md) has the layout of the code, its style rules, and how to release.
