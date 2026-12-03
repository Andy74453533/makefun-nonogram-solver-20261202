// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Own implementation: exact line solving by forward/backward placement DP,
// dirty-line propagation to a fixed point, probing, and depth-first search
// that branches over the consistent placements of the most-constrained
// line (a whole line at a time, not one cell). The whole set is budgeted
// by counted work (line solves and placement enumerations), never by the
// clock, so two runs on the same input produce byte-identical output.
//
// Usage: node main.ts  (reads $MAKEFUN_INPUT_DIR, default /input; writes
// $MAKEFUN_OUTPUT_DIR, default /output). Node 22, stdlib only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------------------
// Line solving
//
// A line is an array of UNKNOWN/FILLED/EMPTY cells plus a clue (block
// lengths). A placement of the blocks is consistent when every filled cell
// sits inside a block, every empty cell outside one, and blocks are
// separated by at least one empty cell. The solver computes, with two DP
// tables (blocks fitting in a prefix / in a suffix), which cells every
// consistent placement agrees on, and reports a contradiction when no
// placement exists.
//
// Scratch buffers are reused across calls: `fwd`/`bwd` are sized for the
// longest line and the most blocks of the puzzle being solved.
// ---------------------------------------------------------------------------

class LineSolver {
  fwd;
  bwd;
  emptyBefore;
  filledBefore;
  canEmpty;
  fillMark;

  constructor(maxLen, maxBlocks) {
    this.fwd = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.bwd = new Uint8Array((maxBlocks + 1) * (maxLen + 2));
    this.emptyBefore = new Int32Array(maxLen + 1);
    this.filledBefore = new Int32Array(maxLen + 1);
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(maxLen + 1);
  }

  // Solve `line` (length L) against `clue`, writing the forced cells into
  // `out` (same length). Returns false on contradiction, true otherwise.
  // Cells already known keep their value; only UNKNOWN cells can change.
  solve(line, clue, out) {
    const L = line.length;
    const k = clue.length;
    const W1 = L + 1;
    const W2 = L + 2;
    const fwd = this.fwd;
    const bwd = this.bwd;
    const emptyBefore = this.emptyBefore;
    const filledBefore = this.filledBefore;

    for (let i = 0; i < L; i++) {
      emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
      filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
    const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;

    // The scratch tables are reused across calls: zero the region this
    // call uses first, or cells the DP never writes (fwd[j][0], bwd[j][L])
    // would keep stale values from a previous line and corrupt the result.
    fwd.fill(0, 0, (k + 1) * W1);
    bwd.fill(0, 0, (k + 1) * W2);

    // fwd[j][i]: blocks 0..j-1 fit inside [0, i).
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = 0;
        if (fwd[base + i - 1] === 1 && line[i - 1] !== FILLED) ok = 1;
        const s = i - len;
        if (ok === 0 && s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1 ? 1 : 0;
          else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1) ok = 1;
        }
        fwd[base + i] = ok;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;

    // bwd[j][i]: blocks j..k-1 fit inside [i, L).
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W2;
      const next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = 0;
        if (line[i] !== FILLED && bwd[base + i + 1] === 1) ok = 1;
        const e = i + len;
        if (ok === 0 && e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1 ? 1 : 0;
          else if (e < L && line[e] !== FILLED && bwd[next + e + 1] === 1) ok = 1;
        }
        bwd[base + i] = ok;
      }
    }

    // A cell can be empty when some split of the blocks leaves it outside.
    const canEmpty = this.canEmpty;
    for (let c = 0; c < L; c++) {
      let e = 0;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { e = 1; break; }
      }
      canEmpty[c] = e;
    }
    // A cell is covered by a block when some placement of that block spans it.
    const fillMark = this.fillMark;
    for (let i = 0; i <= L; i++) fillMark[i] = 0;
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        let left;
        if (j === 0) left = fwd[s] === 1;
        else left = s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        let right;
        if (j === k - 1) right = bwd[k * W2 + e] === 1;
        else right = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      // A known cell keeps its value: the DP tables only describe the
      // cells around it, so a filled cell could otherwise look "emptyable"
      // and be erased back to unknown.
      if (line[c] !== UNKNOWN) { out[c] = line[c]; continue; }
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Puzzle
// ---------------------------------------------------------------------------

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

class Solver {
  puzzle;
  ls;
  work = 0; // counted work units (line solves + enumeration steps)
  limit = 0;
  over = false;
  rowBuf;
  rowOut;
  colBuf;
  colOut;
  placeBuf; // scratch for placement enumeration
  placeRem; // remaining length per block index

  constructor(puzzle) {
    this.puzzle = puzzle;
    let maxLen = 0;
    let maxBlocks = 0;
    for (const c of puzzle.rows) { if (c.length > maxBlocks) maxBlocks = c.length; }
    for (const c of puzzle.cols) { if (c.length > maxBlocks) maxBlocks = c.length; }
    maxLen = Math.max(puzzle.width, puzzle.height);
    this.ls = new LineSolver(maxLen, maxBlocks);
    this.rowBuf = new Int8Array(puzzle.width);
    this.rowOut = new Int8Array(puzzle.width);
    this.colBuf = new Int8Array(puzzle.height);
    this.colOut = new Int8Array(puzzle.height);
    this.placeBuf = new Int8Array(maxLen);
    this.placeRem = new Int32Array(maxBlocks + 1);
  }

  // Whether a fully-known line's cells match its clue (no allocation).
  // A line with no unknown cells is skipped by the solver, so this is the
  // only check that catches a line whose cells were all set by crossing
  // lines into a combination its own clue forbids.
  lineMatches(cells, clue) {
    let bi = 0;
    let run = 0;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === FILLED) run++;
      else if (run > 0) {
        if (bi >= clue.length || clue[bi] !== run) return false;
        bi++;
        run = 0;
      }
    }
    if (run > 0) {
      if (bi >= clue.length || clue[bi] !== run) return false;
      bi++;
    }
    return bi === clue.length;
  }

  // Propagate to a fixed point on `grid` (changed in place), starting from
  // the dirty lines given. Returns 'solved' | 'stuck' | 'contradiction' |
  // 'over' (work limit hit).
  propagate(grid, dirtyRows, dirtyCols) {
    const { width: W, height: H, rows, cols } = this.puzzle;
    const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
    for (let more = true; more; ) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          this.rowBuf[x] = grid[y * W + x];
          if (this.rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) {
          if (!this.lineMatches(this.rowBuf, rows[y])) return 'contradiction';
          continue;
        }
        if (++this.work > this.limit) { this.over = true; return 'over'; }
        if (!this.ls.solve(this.rowBuf, rows[y], this.rowOut)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * W + x] = this.rowOut[x];
            colDirty[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unknown = 0;
        for (let y = 0; y < H; y++) {
          this.colBuf[y] = grid[y * W + x];
          if (this.colBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) {
          if (!this.lineMatches(this.colBuf, cols[x])) return 'contradiction';
          continue;
        }
        if (++this.work > this.limit) { this.over = true; return 'over'; }
        if (!this.ls.solve(this.colBuf, cols[x], this.colOut)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + x] = this.colOut[y];
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return this.verify(grid) ? 'solved' : 'contradiction';
  }

  verify(grid) {
    const { width: W, height: H, rows, cols } = this.puzzle;
    const clueOf = (cells) => {
      const out = [];
      let run = 0;
      for (const c of cells) {
        if (c === FILLED) run++;
        else if (run > 0) { out.push(run); run = 0; }
      }
      if (run > 0) out.push(run);
      return out;
    };
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    for (let y = 0; y < H; y++) {
      if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
    }
    for (let x = 0; x < W; x++) {
      const col = [];
      for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
      if (!same(clueOf(col), cols[x])) return false;
    }
    return true;
  }

  // Trial: set one cell, propagate a copy. Returns the copy's status.
  trial(grid, cell, value) {
    const g = grid.slice();
    g[cell] = value;
    const { width: W, height: H } = this.puzzle;
    const dr = new Uint8Array(H);
    const dc = new Uint8Array(W);
    dr[(cell / W) | 0] = 1;
    dc[cell % W] = 1;
    const status = this.propagate(g, dr, dc);
    return { grid: g, status };
  }

  // Probing: every unknown cell tried both ways; a value that contradicts
  // is ruled out, and cells both trials agree on are set. Repeats until a
  // full pass moves nothing. Bounded by the work limit; returns the
  // propagation-style status.
  probe(grid) {
    let status = this.propagate(grid);
    if (status !== 'stuck' || this.over) return status;
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (this.over) return 'over';
        const a = this.trial(grid, cell, FILLED);
        if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
        if (this.over) return 'over';
        const b = this.trial(grid, cell, EMPTY);
        if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return 'solved'; }
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        let changed = false;
        if (a.status === 'contradiction') { grid.set(b.grid); changed = true; }
        else if (b.status === 'contradiction') { grid.set(a.grid); changed = true; }
        else {
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
              grid[i] = a.grid[i];
              changed = true;
            }
          }
          if (changed) {
            const r = this.propagate(grid);
            if (r !== 'stuck') return r;
          }
        }
        if (changed) moved = true;
      }
    }
    return 'stuck';
  }

  // Enumerate the consistent placements of one line (cells + clue), up to
  // cap+1 of them. Returns {list, complete}: `complete` is false when the
  // line has more than cap placements and the list is only its first
  // cap+1 (a truncated list must never be branched over as if it were
  // complete), or null when the line is contradictory. Counts one work
  // unit per recursive step, so the enumeration is budgeted like
  // everything else.
  enumeratePlacements(line, clue, cap) {
    const L = line.length;
    const k = clue.length;
    const rem = this.placeRem;
    rem[k] = 0;
    for (let j = k - 1; j >= 0; j--) rem[j] = rem[j + 1] + clue[j] + (j < k - 1 ? 1 : 0);
    const out = [];
    const cur = this.placeBuf;
    for (let i = 0; i < L; i++) cur[i] = EMPTY;
    let bad = false;
    const rec = (j, pos) => {
      if (out.length > cap || bad) return;
      if (++this.work > this.limit) { this.over = true; return; }
      // The cell just before pos is the separator after the previous
      // block (for j > 0): a known filled cell there kills this branch.
      if (j > 0 && line[pos - 1] === FILLED) return;
      if (j === k) {
        for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
        out.push(cur.slice(0, L));
        return;
      }
      const len = clue[j];
      for (let s = pos; s + len <= L - rem[j + 1]; s++) {
        if (out.length > cap || bad || this.over) return;
        // Cells before the block must hold no filled cell (they stay empty).
        let ok = true;
        for (let i = pos; i < s; i++) if (line[i] === FILLED) { ok = false; break; }
        if (!ok) break; // a filled cell before s blocks every later start too
        // Separator: the cell before the block must not be filled; when
        // the block starts right at pos this is the rec-entry check above,
        // otherwise the loop over [pos, s) already ruled it out.
        if (j > 0 && s === pos && line[s - 1] === FILLED) continue;
        for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { ok = false; break; }
        if (!ok) continue;
        for (let i = s; i < s + len; i++) cur[i] = FILLED;
        rec(j + 1, s + len + 1);
        for (let i = s; i < s + len; i++) cur[i] = EMPTY;
      }
    };
    rec(0, 0);
    if (this.over) return null;
    if (out.length === 0) bad = true;
    if (bad) return null;
    return { list: out, complete: out.length <= cap };
  }

  // Pick the line to branch on: the line with the fewest unknown cells,
  // and its consistent placements (capped). Returns {isRow, index,
  // placements} when the line has few enough placements to branch over,
  // or null (caller falls back to a single cell). A line with very many
  // placements is not worth enumerating: branching over it would fan the
  // tree out hundreds of ways.
  branchLine(grid) {
    const { width: W, height: H, rows, cols } = this.puzzle;
    let bestLine = null;
    let bestN = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
      if (n > 0 && n < bestN) { bestN = n; bestLine = { isRow: true, index: y }; }
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
      if (n > 0 && n < bestN) { bestN = n; bestLine = { isRow: false, index: x }; }
    }
    if (!bestLine || this.over) return null;
    const line = bestLine.isRow ? this.rowBuf : this.colBuf;
    const len = bestLine.isRow ? W : H;
    if (bestLine.isRow) for (let x = 0; x < W; x++) line[x] = grid[bestLine.index * W + x];
    else for (let y = 0; y < H; y++) line[y] = grid[y * W + bestLine.index];
    const clue = bestLine.isRow ? rows[bestLine.index] : cols[bestLine.index];
    const found = this.enumeratePlacements(line.subarray(0, len), clue, 24);
    if (found === null) return { contradiction: true };
    if (!found.complete) return null; // too many placements to branch over
    const placements = found.list;
    if (placements.length <= 1) return null; // propagation would have set it
    return { isRow: bestLine.isRow, index: bestLine.index, placements };
  }

  // The unknown cell to branch on: the first unknown cell of the row or
  // column with the fewest unknown cells (rows first on ties).
  branchCell(grid) {
    const { width: W, height: H } = this.puzzle;
    let best = -1;
    let bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      let first = -1;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    return best;
  }

  // Depth-first search: propagate, then branch over the placements of the
  // most-constrained line (falling back to one cell when no line has few
  // placements). `doProbe` also probes at the root before searching.
  // Returns a solved grid, or null when the budget ran out or the tree was
  // exhausted without a solution.
  search(limit, doProbe) {
    this.limit = limit;
    this.work = 0;
    this.over = false;
    const { width: W, height: H } = this.puzzle;
    const start = new Int8Array(W * H);
    let found = null;
    const visit = (grid) => {
      if (this.over || found) return;
      const status = this.propagate(grid);
      if (this.over || status === 'contradiction') return;
      if (status === 'solved') { found = grid; return; }
      const bl = this.branchLine(grid);
      if (this.over) return;
      if (bl && bl.contradiction) return;
      if (bl) {
        for (const p of bl.placements) {
          const g = grid.slice();
          if (bl.isRow) {
            for (let x = 0; x < W; x++) g[bl.index * W + x] = p[x];
          } else {
            for (let y = 0; y < H; y++) g[y * W + bl.index] = p[y];
          }
          visit(g);
          if (this.over || found) return;
        }
        return;
      }
      const cell = this.branchCell(grid);
      if (cell < 0) return;
      for (const v of [FILLED, EMPTY]) {
        const g = grid.slice();
        g[cell] = v;
        visit(g);
        if (this.over || found) return;
      }
    };
    if (doProbe) {
      const status = this.probe(start);
      if (status === 'solved') return start;
      if (status === 'contradiction' || this.over) return null;
    }
    visit(start);
    return found;
  }
}

// ---------------------------------------------------------------------------
// Whole-set driver: one work budget across all instances, split by area.
// Unused budget rolls forward to later puzzles; a puzzle never borrows
// from a later puzzle's share.
// ---------------------------------------------------------------------------

function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

// Total work budget for the whole set. Tuned so the practice set runs in
// well under half the 60 s wall on one CPU.
const TOTAL_WORK = 500000;

const ids = readdirSync(INPUT_DIR).sort();
const puzzles = ids.map((id) => ({
  id,
  puzzle: parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8')),
}));
const totalArea = puzzles.reduce((a, p) => a + p.puzzle.width * p.puzzle.height, 0);

let carried = 0;
for (const { id, puzzle } of puzzles) {
  const share = Math.max(6000, Math.floor((TOTAL_WORK * puzzle.width * puzzle.height) / totalArea));
  const budget = share + carried;
  const solver = new Solver(puzzle);
  const solved = solver.search(budget, true);
  const grid = solved ?? (() => {
    // Best effort: propagate once more within a small slice, then answer
    // the partial grid with unknowns emptied (always a valid format).
    const s2 = new Solver(puzzle);
    s2.limit = 4000;
    const g = new Int8Array(puzzle.width * puzzle.height);
    s2.propagate(g);
    return g;
  })();
  carried = Math.max(0, budget - solver.work);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(puzzle, grid));
}
