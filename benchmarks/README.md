# Screenshot naming benchmark

This directory holds the frozen synthetic task set and the evaluation runner for the
screenshot-naming pipeline.

## Task set

- **30 screenshots**, all synthetic (generated with Pillow, no personal or copied web
  content). They cover dashboards, code/diff pages, documents, forms, email/lists,
  cards (pricing, photos, music, weather, quiz), chat, a calendar, a kanban board, and
  error pages.
- Each task in `tasks/tasks.json` has an `id`, `image`, `category`, and a list of
  accepted `keywords`.
- Images are frozen before evaluation. Regenerate the set deterministically with:

  ```bash
  venv/bin/python benchmarks/generate_tasks.py
  ```

## Success rule

A call succeeds only when both are true:

1. The final completed reply passes the schema validation (the same validator used by
   the app: description 10-600 characters, 3-5 unique tags, exactly 3 distinct usable
   filenames, no generic-only names, no extra keys).
2. The top-ranked filename contains at least one accepted keyword for that task as a
   **hyphen-delimited token** (case-insensitive). This is strict keyword matching, not a
   human quality rating.

If the first reply fails validation, the pipeline retries once with the validation error.
The retry is included in schema-validity, latency, and cost. `Schema-valid (final)` is
100% only if every task eventually produced a valid reply after at most one retry.

## Configurations

Both configurations use `deepseek-flash` (the vision-capable model):

- **thinking off** — thinking disabled, temperature 0.1, max 400 output tokens.
- **thinking on** — thinking enabled with default reasoning effort, max 2048 output
  tokens. Prompt/response content is the same; only the thinking setting differs.

The app uses thinking off. The two configurations are the "two models" comparison agreed
for this task; DeepSeek's other listed model (`deepseek-v4-pro`) does not accept images.

## Metrics

- **Success** — schema-valid final reply and strict keyword hit.
- **Schema-valid (1st)** — passed validation on the first completed reply.
- **Schema-valid (final)** — passed at some point after zero or one retry.
- **Retries** — tasks that needed the validation retry.
- **TTFT p50** — time from request start to the first streamed description delta.
- **Total p50** — full call time including validation and any retry.
- **Cost / 100** — provider token cost per 100 captures, including all attempts, image
  tokens, cache-hit/miss input tokens, and reasoning tokens (reasoning is part of
  completion usage).

Pricing uses `deepseek-flash` list prices on 2026-12-17, USD per 1M tokens:

| Basis | Input cache hit | Input cache miss | Output |
|---|---|---|---|
| off-peak | $0.003 | $0.15 | $0.60 |
| peak | $0.006 | $0.30 | $1.20 |

Peak is 01:00-04:00 and 06:00-10:00 UTC on weekdays (holidays ignored). The runner picks
the basis at run time and records it in the report.

## Run it

```bash
venv/bin/python benchmarks/run_benchmark.py
```

Useful options:

```bash
venv/bin/python benchmarks/run_benchmark.py --limit 5 --output-dir /tmp/bench
```

The runner makes 2 calls per task (plus retries), sequentially, so latency is not
distorted by concurrency. It writes a timestamped JSON/CSV/Markdown report and
`results/latest.md`. The latest summary table is also in the project README.

Latest run (30 tasks, off-peak pricing): both configurations reached 30/30 success;
thinking off had 100% first-pass schema validity, 0 retries, and a lower cost; thinking
on had 2 validation retries and 30/30 final schema validity.

## Limitations

- Synthetic layout set, single run per configuration, and no human rating — success is a
  keyword-based proxy for filename quality.
- Costs and latency depend on network, time of day, and provider pricing; they are a
  point-in-time baseline.
- The keyword rule is deliberately mechanical; it does not score whether a filename is
  aesthetically good or whether a description contains invented details.
