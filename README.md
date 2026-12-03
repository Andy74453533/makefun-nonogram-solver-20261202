[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Andy74453533/makefun-nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Andy74453533/makefun-nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver — a fast exact solver for dense random nonograms

A Node 22 program (`main.ts`, stdlib only, no installs) that answers all 10
puzzles of a set in one run, built for the [make.fun nonogram solver
bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202).

## How it works

- **Exact line solving** — every row and column is solved by a forward/backward
  placement DP that finds the cells all consistent block placements agree on.
- **Propagation to a fixed point** — dirty-line tracking, so only lines touched
  by a change are re-solved. Fully-determined lines are verified against
  their clue, so an inconsistent line is caught the moment it appears.
- **Probing** — at the root, every unknown cell is tried both ways; a value
  that contradicts is ruled out and cells both trials agree on are set.
- **Search** — depth-first search that branches over the consistent
  placements of the most-constrained line when that line has few of them,
  falling back to branching on a single cell of the most-constrained line.
- **Deterministic work budget** — the whole set is budgeted by counted work
  (line solves and placement enumerations), never by the clock, so two runs
  on the same input produce byte-identical output. Unused budget rolls
  forward to later puzzles; a puzzle that runs out of budget is still
  answered with its best partial grid.

## Practice-set score

On the kit's practice set it scores **600,000** (solves 6 of 10 puzzles:
the two small, two medium and two 40–50 tiers), against the house baseline
line-guess 1.0.0's 200,000. The four 60–70 puzzles are not solved within
the work budget — random dense grids at that size barely propagate, so
they need a much larger search than the 60-second wall allows. The same
600,000 holds on two extra sets drawn fresh from the kit generator.

## Run it

```sh
node main.ts
# reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt
```

Locally, point it at the kit's practice set instead:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
