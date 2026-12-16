# Engine benchmark (same script, three engines)

Script: `bench.js`. Sizes were scaled down so an interpreter-only engine finishes in seconds.
All values are milliseconds; lower is better. Hermes is a **DEBUG** build, so treat its numbers as
an upper bound (release builds are typically 2-4x faster).

| workload | Node 24 | QuickJS 0.18 | Hermes 0.12 | QJS/Node | Hermes/Node |
| --- | ---: | ---: | ---: | ---: | ---: |
| json.stringify.1MB | 3.4 | 14.2 | 9.0 | 4.2x | 2.6x |
| json.parse.1MB | 6.6 | 19.2 | 15.0 | 2.9x | 2.3x |
| json.stringify.5MB | 16.1 | 67.7 | 44.0 | 4.2x | 2.7x |
| json.parse.5MB | 25.4 | 98.3 | 80.0 | 3.9x | 3.1x |
| string.build.1MB | 1.6 | 2.1 | 5.0 | 1.3x | 3.1x |
| regex.replace.50x200KB | 75.7 | 617 | 798 | 8.2x | 10.5x |
| loop.1e6 | 1.7 | 13.6 | 15.0 | 8.0x | 8.8x |
| alloc.objects.1e5 | 12.7 | 37.7 | 51.0 | 3.0x | 4.0x |
| map.set.1e5 | 11.3 | 29.8 | 50.0 | 2.6x | 4.4x |
| sort.1e5.strings | 25.0 | 33.8 | 200 | 1.4x | 8.0x |

Raw output: `b-node.txt`, `b-qjs.txt`, `b-hermes.txt`.

Interpretation for [DSH]:

- Session-log JSON round-trips (the harness's dominant CPU cost) are 3-4x slower: 5 MB takes
  ~70-100 ms instead of ~16 ms. Acceptable on a phone that is otherwise waiting on the network.
- Regex and tight loops are 8-10x slower. The harness uses regex heavily for tool-result pruning,
  diffing, and search-result shaping, so those paths should be pushed to native code or
  re-budgeted.
- Hermes' string sort is 8x slower than Node, which matters for the session list and file trees.
