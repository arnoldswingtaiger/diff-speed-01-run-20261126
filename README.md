# Fast makefun-diff

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/arnoldswingtaiger/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/arnoldswingtaiger/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0: it returns exactly
the same patch for every pair of texts — same edit script, same hunks, same
`%` markers for lines without a trailing newline — while finding that script
with flat integer arrays instead of one heap object per search step. On the
kit's practice set it runs about 5× faster than the reference.

## Files

- `solve.js` — the differ. `run(input)` takes `{ old, new }` and returns
  makefun-diff 1.0.0's patch as one string. Every distinct line is interned
  once to a small integer (the id also carries whether the line ends in
  `\n`), so the search compares integers; Myers's greedy search keeps, per
  edit distance and diagonal, only the furthest old-line count reached, in
  one small Uint16 array per distance, and the script is recovered by
  walking those arrays back with the reference's own tie-break (the
  deletion when both moves reach one point). Nothing is kept from one call
  to the next.
- `main.ts` — the driver the harness runs (`node /bot/main.ts`). It reads
  every case from `/input/cases.json`, answers each with `run`, and writes
  `/output/answers.json`. It turns V8's incremental marking off before
  loading the differ, as the house baseline does.
- `package.json` — marks the tree as ES modules.

## Check it locally

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
```

Then compare `/tmp/out/answers.json` with the kit's
`practice/reference/expected.json`: all four practice cases must match
byte for byte.
