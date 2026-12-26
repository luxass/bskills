# bskills

The [`skills`](https://github.com/vercel-labs/skills) CLI, written in [Blood](https://github.com/anomalyco/blood).
It follows upstream commit `cf40f6e` (v1.12.2 plus the `git.minimumAge` and `git.verifiedOnly` settings): the same lock files, install paths, flags and exit codes. Message
wording can differ.

Every upstream command works. Of upstream's 912 test cases, 878 are ported. The other 34 do not apply, mostly
because they test the JavaScript API or npm packaging. [PARITY.md](PARITY.md) lists every file and the reasons.

Not run yet: anything on macOS or Windows, and the live services skills.sh and Notion.

To try an install without a live service, run `node tools/skill-server.mjs` and then
`bskills add http://127.0.0.1:4873`.

Blood and its TLS are pre-alpha and unaudited. GitHub tokens pass through that TLS code.

You need Blood 0.0.23, Clang 16 or later, and git:

```sh
blood pkg fetch
blood check
blood test
blood build bskills.main -o ./bskills
```

To compare the built program with upstream, check out and build upstream at that commit in a folder of its
own. The published 1.12.2 is one commit older, so its `config list` differs. Then:

```sh
node tools/compare-upstream.mjs <upstream folder>/bin/cli.mjs ./bskills
```
