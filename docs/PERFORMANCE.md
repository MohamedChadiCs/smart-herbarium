# Performance review

## Method
- Database: PostgreSQL 16 + PostGIS 3.4, default configuration, same machine as the API (shared sandbox, so timings are noisy: runs differed by up to ~1.5x).
- Data: synthetic, loaded by `backend/scripts/perf-load.sql`: **100,000 specimens**, 100,000 collection events with coordinates, 4,440 taxa, 90,000 identifications, 200,000 codes. No images, loans or storage units.
- Harness: `npm run perf` (in `backend`) calls the real HTTP stack through supertest, one warm-up then 15 timed requests per scenario (2-5 for the heaviest).
- Target from the requirements: p95 under 500 ms for list queries.

## Results (final run)
```
scenario                                       status   p50 ms   p95 ms   max ms      KB
list: page 1 (sort accession desc)                200      201      249      249      10
list: page 2000 (deep offset)                     200      429      537      537      10
list: q = exact accession                         200       26       33       33       0
list: q = common name                             200       22       27       27       4
list: q = scientific name                         200       20       25       25      10
list: family filter                               200       60       81       81      10
list: region filter                               200       95      119      119      10
list: unidentified                                200      336      393      393       9
list: sort by scientific name                     200      332      414      414      10
specimen detail                                   200        9       20       20       1
scan: resolve QR                                  200        7        9        9       0
public: resolve QR                                200        4       10       10       0
gis: points, small bbox                           200       23       71       71      69
gis: whole region (auto -> clusters)              200      644      792      792       3
gis: density 0.5 deg                              200      429      578      578      20
gis: regions                                      200      250      270      270       4
gis: coverage                                     200      663      820      820       0
gis: distribution (genus)                         200       35       42       42      49
search: family + year + condition                 200       82      154      154       7
search: taxon (descendants) + region              200       12       16       16       7
search: collector/photo/status mix                200      337      481      481       7
analytics: overview                               200      302      378      378       1
analytics: taxonomy                               200      576      833      833       3
analytics: collections                            200      385      522      522       2
duplicate-check (probe)                           200      360      480      480       0
export CSV (family, ~2.5k rows)                   200      111      141      141       0
report: specimen inventory CSV (100k rows)        200     1051     1051     1051    9414
darwin core validate (public scope, ~4k rows)     200      189      236      236       0
darwin core validate (all, 80k > 50k limit)       422      995      995      995       0
```

## What the review changed
| Finding | Fix | Effect |
|---|---|---|
| Text search ORed fields across joined tables, defeating trigram indexes | One indexed lookup per field, combined with UNION; new trigram index on accession codes | about 550-600 ms to 20-30 ms |
| Map queries joined taxonomy data they did not need and scanned twice | Taxon joins only when returning points or filtering by taxon; bounded probe instead of a full count; spatial index prefilter for bbox and radius queries | small bbox 321 ms to 23 ms |
| Darwin Core export looked up the kingdom with a per-row pattern match | Join through the root of the taxon path | 66 s to under 0.25 s |
| Analytics overview used many per-row correlated subqueries | Aggregated joins | 448 ms to about 300 ms |

## Where the 500 ms target is NOT reliably met
Whole-dataset aggregates at 100,000 specimens: whole-region clustering, coverage, density, taxonomy and collections analytics, deep paging (page 2000), and sorting or filtering by identification state. They take roughly 0.3-0.8 s. They are dashboard-style queries, not per-keystroke ones, but if they matter in practice the next steps are: cache dashboard results for a few minutes, use materialized views refreshed by the worker, or cursor paging for deep lists. Not done: no load testing with concurrent users, no tuning of PostgreSQL settings, no measurement with real photographs or on production hardware.
