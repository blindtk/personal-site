# The register of cyberattacks in Portugal

`/ciberataques-portugal/` and `/en/cyberattacks-portugal/` read
`content/incidents/<year>.json`. The page names real organisations on a
professional's site, so the rules below matter more than completeness: a
missing case is acceptable, a wrong one is not.

## What gets in

- The organisation or an authority confirmed the incident, **or** two
  independent news outlets report it as fact. A rewrite of another outlet's
  story is not independent.
- Out until someone confirms them: ransomware gang claims, data for sale on
  forums, defacement archives (Zone-H) and vendors' victim lists.
- Never: links to leak sites or gang pages, stolen data, personal data of
  victims.

## Fields

| Field | Meaning |
| --- | --- |
| `date`, `dateKind` | Day of the `incident`, or the day it was `disclosed` when the first is not known |
| `type`, `sector` | One value each, from the lists in `static/src/scripts/incidents.js`. `unspecified` when nobody said how the attack was done: don't infer it |
| `status` | `ongoing` (services still down), `investigating`, `resolved` (the organisation says so), `unknown` (the sources do not say) |
| `data` | `exposed` only when the organisation or an authority says personal data was accessed; `not-found` when it says there is no evidence; otherwise `unknown` |
| `confirmedBy` | `entity`, `authority` or `press` (two independent outlets) |
| `summary`, `advice` | PT and EN, own words, up to 320 and 200 characters |
| `sources` | 1 to 4 https links that were read and support the text, official ones first |

`stats` and `events` hold the national context, `lessons` the author's
reading: each one lists the cases it rests on and the guide measures that
answer it.

The build fails on a missing source, `press` with a single source, a text
missing in one language, an unknown category, a date outside the year or
after `reviewed`, a repeated id, or a lesson that points to a
case or measure that does not exist (`registerIssues` and
`static/src/lib/incidents.ts`).

## Updating

1. Open every source of the cases marked `ongoing` or `investigating` and
   update their `status`.
2. Add the new cases under the rules above.
3. Set `reviewed` to the day of the review: the page shows it, and it is the
   only promise made about how current the list is.
4. Run the `verify` skill.

An id is a public link (`#caixa-geral-de-depositos`): don't rename it.

A new year is a new file. `static/src/lib/incidents.ts` imports one year, so
changing it is what turns the page over.
