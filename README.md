# bskills

The [`skills`](https://github.com/vercel-labs/skills) CLI, written in [Blood](https://github.com/anomalyco/blood).
It follows upstream commit `cf40f6e` (v1.12.2 plus the `git.minimumAge` and `git.verifiedOnly` settings): the same lock files, install paths, flags and exit codes. Message
wording can differ.

**Work in progress.** [PARITY.md](PARITY.md) lists every upstream test file and its state.

Blood and its TLS are pre-alpha and unaudited. GitHub tokens pass through that TLS code.

You need Blood 0.0.19, Clang 16 or later, and git:

```sh
blood check
blood test
blood build bskills.main -o ./bskills
```

To compare the built program with upstream, check out and build upstream at that commit in a folder of its
own. The published 1.12.2 is one commit older, so its `config list` differs. Then:

```sh
node tools/compare-upstream.mjs <upstream folder>/bin/cli.mjs ./bskills
```
