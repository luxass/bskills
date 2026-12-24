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

To compare the built program with upstream, install `skills@1.12.2` in a folder of its own, then:

```sh
node tools/compare-upstream.mjs <folder>/node_modules/skills/bin/cli.mjs ./bskills
```
