# Test evidence

Each pull request in the series, the checks run on it, and what they showed. "Pre-existing" names a
failure that is also on `main` and is not caused by the change.

## HRMS catalogue, tools and trackers

| Check | Result |
|---|---|
| `src/lib/hrms/hrms.test.ts` | 33 tests pass. Every worked figure in the books: 21m 20s and 3m 20s; 80 minutes with no missed deadline; 385 minutes, 4 slots, 3 outstanding; 50 + 55 = 105 person-minutes; capacity 8, 2 uncovered, 60 minutes, 6 with one absent, 4 in pairs; 12 + 21 + 3 + 4 = 40 hours; seniority 2.85; quartiles 450 / 500 / 550, compa-ratio 1.05, 380 needs review; INR 960.00 exactly; second T7 award refused, INR 1,410.00; review on the fourth failure only inside an approved window; funnel 50%, 75%, 6%, split 40 / 30 / 18 / 3 / 3 / 6; cohorts -20 points; waits mean 4, median 2. |
| `src/lib/hrms/workbench.test.ts` | 15 tests pass. The same figures typed into each tool's form, and typing mistakes returned as sentences. |
| Type check | No new errors against the recorded baseline. |
| Unit tests (whole suite) | 295 files, 6,325 tests pass. |
| Shim suites | 80 of 81 pass; `vod.test.ts` fails on `main` too (pre-existing). |
| Wiring | Clean: every link and form action resolves, every page is reachable. |
| Mail checks | Clean. |
| Build | Complete. |
| Orphan gate | Passes: every new module is used by a page. |
