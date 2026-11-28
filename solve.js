// A fast drop-in for makefun-diff 1.0.0: run(input) returns exactly what the
// reference returns for { old, new } — make.fun's own patch of the two texts —
// but finds the edit script with flat integer arrays instead of one heap
// object per search step.
//
// Where the speed comes from:
// - Every distinct line is interned once to a small integer (its id also
//   carries whether the line ends in "\n", so two lines share an id exactly
//   when the reference would call them equal), and the search then compares
//   integers. That matters because the snake test runs once per search cell,
//   millions of times, and a string compare there costs far more than the
//   one interning pass.
// - Myers's greedy search keeps, per edit distance d and diagonal k, only the
//   furthest old-line count reached, in one small Uint16 array per d, stored
//   as x + 1 with two zero slots padded at each end, so no read ever goes
//   out of bounds and no array needs a fill. No path object is built while
//   searching; the script is recovered afterwards by walking the stored
//   arrays back, applying the same choice the forward search made: the
//   candidate further into the old text, the deletion when both reach one
//   point, and no move past either text's end.
// - The patch is emitted straight from the line pieces the texts split into,
//   so no line string is ever rebuilt with its newline attached.
//
// Nothing is kept from one call to the next: every run starts fresh.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/**
 * Myers's greedy search over the middle slices a and b (Int32Arrays of line
 * ids), after the common prefix and suffix are already trimmed. Returns the
 * edit runs of the middle: [{ kind, count }] with kinds KEEP, DELETE, INSERT,
 * in order, exactly the runs the reference's search produces.
 *
 * The forward pass stores, for each d, an array v holding, per diagonal k,
 * the old lines consumed after the snake that follows the d-th edit, plus
 * one (zero where that diagonal was never reached). A diagonal k at depth d
 * lives at v[k + d + 2]; its two parents at depth d - 1 live at prev[k + d]
 * (the deletion's diagonal k - 1) and prev[k + d + 2] (the insertion's
 * diagonal k + 1), and the two zero slots padded at each end stand in for
 * the diagonals that do not exist. The backtrack replays the same choice
 * from those stored numbers.
 */
function middleRuns(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  const targetK = n - m;
  const use16 = n < 65534 && m < 65534;

  // trace[d] is the v array of depth d.
  const trace = [];
  // Depth 0: the snake from the start, before any edit.
  let v = use16 ? new Uint16Array(5) : new Int32Array(5);
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  v[2] = x + 1;
  trace.push(v);
  let doneD = -1;
  if (x === n && y === m) doneD = 0;

  for (let d = 1; doneD < 0 && d <= n + m; d++) {
    const prev = trace[d - 1];
    v = use16 ? new Uint16Array(2 * d + 5) : new Int32Array(2 * d + 5);
    // pi is the v index of this diagonal k; the deletion's parent sits at
    // pi - 2 and the insertion's at pi in prev.
    for (let k = -d, pi = 2; k <= d; k += 2, pi += 2) {
      const xd = prev[pi - 2];
      const xi = prev[pi];
      // How far into the old text each move reaches, or -2 where it cannot
      // move: a deletion needs an old line left, an insertion a new line.
      const byDel = xd !== 0 && xd <= n ? xd - 1 : -2;
      const byIns = xi !== 0 && xi - k - 2 < m ? xi - 2 : -2;
      if (byDel === -2 && byIns === -2) continue;
      // The deletion when both reach one point.
      let xv = byDel >= byIns ? xd + 1 : xi;
      x = xv - 1;
      y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[pi] = x + 1;
    }
    trace.push(v);
    // Only the target diagonal can have reached both ends.
    if (v[targetK + d + 2] === n + 1) doneD = d;
  }
  if (doneD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the trace back from (doneD, targetK), collecting runs in reverse:
  // per depth, the snake that followed the edit, then the edit itself.
  const rev = [];
  let k = targetK;
  x = n;
  for (let d = doneD; d >= 1; d--) {
    const prev = trace[d - 1];
    const cur = trace[d];
    const xk = cur[k + d + 2] - 1;
    const xd = prev[k + d];
    const xi = prev[k + d + 2];
    const byDel = xd !== 0 && xd <= n ? xd - 1 : -2;
    const byIns = xi !== 0 && xi - k - 2 < m ? xi - 2 : -2;
    let xEdit;
    let kind;
    let prevK;
    if (byDel >= byIns) {
      xEdit = xd;
      kind = DELETE;
      prevK = k - 1;
    } else {
      xEdit = xi - 1;
      kind = INSERT;
      prevK = k + 1;
    }
    if (xk > xEdit) rev.push({ kind: KEEP, count: xk - xEdit });
    rev.push({ kind, count: 1 });
    x = kind === DELETE ? xd - 1 : xi - 1;
    k = prevK;
  }
  const x0 = trace[0][2] - 1;
  if (x0 > 0) rev.push({ kind: KEEP, count: x0 });
  rev.reverse();

  // Consecutive edits of one kind are one run, as the reference merges them.
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }

  // A text's lines: cut after every "\n", the only separator; a last line
  // with no "\n" is a line too. The empty text has no lines; "\n" has one,
  // an empty line. parts[i] is line i without its newline; the line count is
  // parts.length - 1 when the text ends in "\n" (the trailing piece is no
  // line), else parts.length.
  const oldParts = input.old.split('\n');
  const newParts = input.new.split('\n');
  const oldLast = oldParts.length - 1;
  const newLast = newParts.length - 1;
  const n = oldParts[oldLast] === '' ? oldLast : oldLast + 1;
  const m = newParts[newLast] === '' ? newLast : newLast + 1;

  // Intern both texts' lines in one table, so equal lines share an id. The
  // id carries the newline: a line's id is its piece's number times two plus
  // one when the line ends in "\n", so two lines share an id exactly when
  // the reference would call them equal (same code units, newline included).
  const table = new Map();
  let nextId = 0;
  const intern = (part, hasNewline) => {
    let base = table.get(part);
    if (base === undefined) {
      base = nextId++;
      table.set(part, base);
    }
    return base * 2 + hasNewline;
  };
  const a = new Int32Array(n);
  for (let i = 0; i < n - 1; i++) a[i] = intern(oldParts[i], 1);
  if (n > 0) a[n - 1] = intern(oldParts[n - 1], n - 1 < oldLast ? 1 : 0);
  const b = new Int32Array(m);
  for (let j = 0; j < m - 1; j++) b[j] = intern(newParts[j], 1);
  if (m > 0) b[m - 1] = intern(newParts[m - 1], m - 1 < newLast ? 1 : 0);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...middleRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // A line as the patch writes it: its op, the line, a newline, and "%" on a
  // line of its own when it had none.
  const written = (op, parts, i, last) => (i < last ? `${op}${parts[i]}\n` : `${op}${parts[i]}\n%\n`);

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', oldParts, at, oldLast));
      for (let i = 0; i < c.dels; i++) out.push(written('-', oldParts, c.o + i, oldLast));
      for (let i = 0; i < c.ins; i++) out.push(written('+', newParts, c.p + i, newLast));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', oldParts, at, oldLast));
  }
  return out.join('');
}
