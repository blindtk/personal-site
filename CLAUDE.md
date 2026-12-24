# CLAUDE.md — project conventions

Personal site monorepo. Three areas with rigid responsibilities:

- `content/` — markdown/JSON content. **Never** put code here.
- `static/` — Astro static site. Reads `content/` via loaders (`glob`, JSON import).
- `dynamic/` — backend (Cloudflare Worker in `dynamic/worker/`:
  Cloudflare/firewall panels, CT watch, Web Vitals, HIBP relay, mirror,
  Cloudflare Radar attack globe, the honeypot's aggregated summary).
  The honeypot is a separate project (`honeypot-vps-infra`, ADR 0022). Pure logic in `src/lib/*` tested with
  `node --test` (run before any PR that touches this). New tools only with
  an explicit decision from the repo owner (see `dynamic/PLAN.md`).

One exception, outside the three: `media-src/` holds the source of the
rendered explainer videos (HyperFrames + GSAP). It is an offline tool, never
built or run in CI and never imported by `static/`; only its output (MP4 +
poster) lands in `static/public/video/`, and the captions are content
(`content/video/{pt,en}/`). See `media-src/README.md` and ADR 0026.

## Commands

```bash
cd static
npm run dev       # development
npm run build     # production build (must pass with no errors before any PR)
npm run lint      # ESLint (also in dynamic/worker/); a required CI check
npm test          # node --test, fails below 90% lines / 80% branches coverage
npm run preview   # serve the build locally
```

## Architecture rules

1. **Bilingual by construction.** Every page exists in PT (`/`) and EN (`/en/`).
   Routes in `static/src/pages/` are *thin*: they import a component from
   `src/components/pages/` and pass `lang`; dynamic routes (`[slug]`,
   `[...page]`) also hold their `getStaticPaths`. All other logic lives in
   the shared component — never duplicate it between PT and EN.
2. **UI strings** all go in `static/src/i18n/ui.ts` (PT and EN together,
   same structure). Zero hardcoded strings in components.
3. **New routes** register in `static/src/i18n/routes.ts` (PT/EN pair) —
   this is what feeds the nav and the language selector.
4. **Content per language** follows the pattern `content/<collection>/pt/…` +
   `content/<collection>/en/…` with the **same filename** on both sides
   (this is how the PT/EN selector links the versions).
5. **Personal/configurable data** (name, handle, email, domain, socials)
   only in `static/src/config.ts`.

## Tools in `/ferramentas/`

- Pure logic (no DOM) lives in `static/src/scripts/*.js` so it can be
  tested in Node; components in `src/components/tools/*.astro` only do the
  DOM wiring.
- Most are **100% client-side**: no network calls, no backend dependency.
  The two exceptions (`pwned` — password breach check via k-anonymity;
  `mirror` — what the server sees about you) talk
  to the Worker in `dynamic/worker/` — they live in the same index, but
  with a "requires server" badge (from the tool's `kind` in
  `static/src/lib/tools.ts`), never hidden as if they were client-side. New
  tools that need a server follow the same pattern — decision recorded in
  `dynamic/PLAN.md`.
- When changing logic, validate with known vectors (e.g. RFC 1321 MD5,
  `/24` and `/31` networks) — run with
  `node --input-type=module -e "import(...)"` or similar.

## Style

- Single global CSS in `static/src/styles/global.css` with custom properties
  (`--bg`, `--accent`, …). Use the variables, not literal colors.
- Aesthetic: dark, technical, sober, terminal-green accent (`--accent`) and
  amber (`--accent-2`) for the Lab/warnings. Mobile-first.
- European Portuguese (not Brazilian) in all `content/` editorial copy —
  the site's PT pages, blog posts, and page copy, and in the PT strings of
  `static/src/i18n/ui.ts`. **Everything else in the repository is in
  English**, because it is public: documentation (`docs/`,
  `dynamic/PLAN.md`, `README.md`, this file), code comments, test names,
  error and log messages, workflow and config comments, issue and PR text,
  and file names (route slugs like `/ferramentas/` are site content and
  stay Portuguese).

## Before changing a security boundary

Before changing a header, the CSP, a Worker endpoint, a rate limit, a secret
or a CI permission, read `docs/threat-model.md`: the assets (the free-plan
quota and the site's own security claims are two of them), the likely attacks,
and the residual risks already accepted. If the change makes it wrong, update
it in the same PR.

## Writing tests

- A test must fail on a real bug that nothing else catches (the rest of the
  suite, the `verify-*` workflows against production). If you can't name
  that bug, don't write the test.
- Before writing a guard (`normalizeIp`, `sanitize`, rate limits, caps), list
  how it can fail; each test covers one failure mode. Pin the **exact
  boundary**: the ms a window ends, a string of exactly `maxLen`, the last
  address of a range. Malformed input that must fail closed gets its own
  vector.
- Pure logic takes known vectors (RFCs, real addresses); don't restate the
  implementation. No snapshots of built HTML, no assertions on CSS classes,
  no mocks of this repo's own modules. Mock only at the edge (`fetch`, KV,
  Cache API, the clock).

## Before finishing any change

Use the `verify` skill (`.claude/skills/verify/`). It picks the checks from
the diff (build with no errors and no new warnings, tests, known vectors for
tool logic, Worker dry-run), runs a browser smoke of the built pages, and
ends with a `Verified:` commit trailer. A new page still needs both
languages and its `routes.ts` pair (Architecture rules 1 and 3).

`scripts/check.sh` is the fast set of what CI runs, and it is what "done"
means: in a cloud session a Stop hook (`.claude/hooks/on-stop.sh`) runs it
every time you end a turn and sends you back when it fails, up to three times
in a row. After that it lets you stop with the check still red: that is not
"done", so say what fails. `scripts/check.sh`, the hook,
`.claude/settings.json` and `REVIEW.md` decide what passes, so don't edit
them (deny rules block the first three): if one looks wrong, stop and say so
instead of working around it.

## PR flow

- **A merged PR is closed: never add new commits to it.** New work is
  **always a new PR** — restart the branch from `main`
  (`git checkout -B <branch> origin/main`) and open a new PR. Never stack on
  top of already-merged history.
- Ideally, **keep one PR open** until the feature is confirmed, instead of
  opening several PRs in a row. Check a Worker change from the branch with
  `cd dynamic/worker && npx wrangler deploy --dry-run` (bundles, deploys
  nothing). **Agents never run `npx wrangler deploy` without `--dry-run`:**
  it publishes the branch's code to the production route. Only the repo
  owner deploys by hand, and only on purpose.
