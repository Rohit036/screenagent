# Screenshot naming baseline

- Model: `deepseek-flash` (configurations: thinking off / thinking on, default effort)
- Tasks: 30 synthetic screenshots (see `benchmarks/tasks/tasks.json`)
- Generated: 2026-12-18T21:03:54.028908+00:00
- Pricing basis: offpeak ({'cache_hit': 0.003, 'cache_miss': 0.15, 'output': 0.6})
- Success: schema-valid final reply AND top filename contains an accepted keyword as a hyphen-delimited token.
- Schema-valid = parsed JSON passing the Pydantic schema + filename/tag/description checks; retries are included in cost and latency.

| Configuration | Success | Schema-valid (1st) | Schema-valid (final) | Retries | TTFT p50 | Total p50 | Cost / 100 |
|---|---|---|---|---|---|---|---|
| deepseek-flash, thinking off | 30/30 (100%) | 30/30 (100%) | 30/30 (100%) | 0/30 | 0.77 s | 1.07 s | $0.0097 |
| deepseek-flash, thinking on | 30/30 (100%) | 30/30 (100%) | 30/30 (100%) | 0/30 | 0.99 s | 1.32 s | $0.0165 |

## Per-task failures

None.

