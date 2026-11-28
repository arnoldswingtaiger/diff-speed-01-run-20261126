// The driver the harness runs: `node /bot/main.ts` (Node 22). It reads every
// case from /input/cases.json, answers each one alone with run() from
// solve.js, and writes the answers in order to /output/answers.json. Outside
// a container, MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR stand in for /input
// and /output.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// Incremental marking off before solve.js loads, so all of its work runs
// under the same setting the house baseline is timed with.
setFlagsFromString('--no-incremental-marking');

const solve = await import(new URL('./solve.js', import.meta.url).href);

const inDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const cases = JSON.parse(readFileSync(join(inDir, 'cases.json'), 'utf8'));
const answers = cases.map((entry) => solve.run(entry.input));
writeFileSync(join(outDir, 'answers.json'), JSON.stringify(answers));
