# Review instructions

Failure in this repo means a visitor's data is stored or leaked, the CSP or
another security header gets looser, or a branch's code reaches the
production route. That's always Important.

- The full standard is [`docs/code-review.md`](docs/code-review.md); this
  file is the short version the Claude reviewer reads.
- A claim about behavior needs a file and a line as evidence.
- If a bug is part of a pattern, say so, so every case gets fixed.
- When `dynamic/worker/` changes, check that nothing runs `wrangler deploy`
  without `--dry-run` and that every new input is validated.
- When a test depends on the date or time, check that it pins the clock (a
  real clock once turned CI red).
- Skip lockfiles, generated code, `content/` copy, and anything CI already
  checks.
- Style and naming are a Nit. Report five of those at most.
