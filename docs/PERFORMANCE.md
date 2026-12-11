# Synchronization performance

The Phase 3.5.2 baseline was measured before production changes. It showed repeated reads of the current Git commit, metadata and owned blobs on follow-up submissions. The existing repository picker already made zero requests on a warm selection change. We kept its display cache and left each synchronization's authorization checks fresh.

The worker keeps a small memory cache scoped by GitHub account, repository, object type, and full Git object ID. It holds commit-to-tree mappings, complete trees that match their Git hash, validated problem metadata, and SHA-256 proofs of file contents. After a confirmed write, locally generated proofs can be reused if a fresh snapshot names the same Git blob. Source bytes, root README text, tokens, branch refs, permissions, and protection status stay out of the cache. The worker clears the cache when authentication changes or access is rejected. A new branch tip or edited file selects different object IDs. Ownership checks still compare the current tree and metadata, including for a duplicate.

The cache expires entries five minutes after insertion and evicts least-recently-used entries at 128 objects or 512 KiB of serialized keys and payloads. An individual entry can use up to 64 KiB. Large or unverifiable tree responses use the current request path, and worker shutdown discards cached state. All durable queue writes and the reference recovery journal stay in place. Reconnection resets authentication failures for the original account in one queue read and at most one write. An empty queue skips the session and destination reads.

## Mocked measurements

One warm-up and 31 measured runs per scenario. Local time is the median elapsed time in Node with immediate mocked GitHub responses. The simulated network column separately applies 100 ms per request, with zero artificial network delay in the timing runs. Storage counts are mock `get`, `set`, and `remove` operations in `chrome.storage.local` and `chrome.storage.session`. GitHub API counts include fresh authorization, repository, and branch checks.

| Scenario | Requests (read/write) before → after | Local storage ops | Session ops | Median local ms | Simulated network ms | Cache hits/misses | Commits |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First submission | 11 (8/3) → 11 (8/3) | 20 → 19 | 9 → 8 | 2.68 → 2.90 | 1100 → 1100 | 0/2 | 1 |
| New accepted solution | 16 (13/3) → 12 (9/3) | 20 → 19 | 9 → 8 | 1.57 → 1.74 | 1600 → 1200 | 4/3 | 1 |
| Failure after accepted | 16 (13/3) → 12 (9/3) | 20 → 19 | 9 → 8 | 1.46 → 1.63 | 1600 → 1200 | 4/3 | 1 |
| Duplicate submission | 11 (11/0) → 7 (7/0) | 15 → 14 | 6 → 5 | 1.08 → 0.77 | 1100 → 700 | 4/3 | 0 |
| Additional language | 16 (13/3) → 12 (9/3) | 20 → 19 | 9 → 8 | 1.45 → 1.25 | 1600 → 1200 | 4/3 | 1 |
| README index update | 17 (14/3) → 13 (10/3) | 22 → 21 | 9 → 8 | 1.92 → 1.76 | 1700 → 1300 | 4/3 | 1 |
| Three queued submissions | 43 (34/9) → 35 (26/9) | 50 → 49 | 21 → 20 | 4.28 → 4.22 | 4300 → 3500 | 8/8 | 3 |
| Repository selection change | 0 (0/0) → 0 (0/0) | 4 → 4 | 2 → 1 | 0.12 → 0.08 | 0 → 0 | 0/0 | 0 |

All eight final-file fingerprints and commit counts matched. The first submission has no reusable objects. Local hashing adds a small cost in some scenarios. The benefited scenarios save four reads each, or eight for the three-entry queue. We left out request prefetching, additional repository display caching, and caching root README text. The existing checks and the memory bounds work without them.

Run the development benchmark from the checkout with Node.js 24 or later. The harness replaces `fetch` and uses synthetic data in memory.

```bash
benchmark_baseline=$(mktemp -d /tmp/leet2git-baseline.XXXXXX)
git archive 1d6b5b9 | tar -x -C "$benchmark_baseline"
node dev/benchmark-sync.mjs "$benchmark_baseline" 31
node dev/benchmark-sync.mjs . 31
```

The benchmark emits counts, timings, and fingerprints of synthetic files. Live elapsed time depends on GitHub, the network, worker restarts, and the repository. The project's 5–10 second target is a goal for typical synchronization.

## Local statistics performance

IndexedDB keeps submission identities, problem progress, totals, and activity buckets behind ordered primary keys. A new observation uses six point reads and six puts in one read-write transaction. An exact duplicate uses one point read. Opening the view reads the account's summary and visits at most seven daily and four weekly buckets. A strict durability transaction commits the observation and all counter changes together. [IndexedDB transactions](https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction)

A bounded `chrome.storage.local` buffer saves the minimum submission metadata while synchronization runs. GitHub work can proceed while that save is pending. Counter updates run separately, and the buffer removes an observation only after the IndexedDB transaction completes. Recovery replays the same identity safely if the worker stops between those two writes. Statistics add zero GitHub and LeetCode requests. [Extension service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)

The benchmark records synthetic observations one transaction at a time after one warm-up. It measures counter updates and a separate summary read. It excludes fixture generation, buffer staging, popup rendering, and synchronization. The mock uses Node.js 24.22.3 with in-memory transactions and structured cloning. The browser run uses actual IndexedDB in headless Chrome 158.0.8127.36 with a fresh local profile.

| Submissions | Mock total (ms) | Mock median (ms) | Chrome total (ms) | Chrome median (ms) | Chrome 95th percentile (ms) | Chrome summary (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 7.47 | 0.030 | 44.8 | 0.4 | 0.8 | 1.1 |
| 1,000 | 28.05 | 0.025 | 494.3 | 0.4 | 0.8 | 1.7 |
| 10,000 | 271.79 | 0.024 | 4,519.7 | 0.4 | 0.7 | 1.3 |

From the checkout, run the Node mock and open the benchmark page in a disposable Chrome profile to measure native IndexedDB. The page prints results after recording all three batch sizes.

```bash
node dev/benchmark-statistics.mjs
statistics_profile=$(mktemp -d /tmp/leet2git-statistics.XXXXXX)
google-chrome --user-data-dir="$statistics_profile" --allow-file-access-from-files "file://$PWD/dev/benchmark-statistics.html"
```
