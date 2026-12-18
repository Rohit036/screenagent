"""Run the frozen synthetic task set against thinking-off and thinking-on configs."""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import math
import re
import statistics
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import backend.config as config  # noqa: E402
from backend.naming import stream_suggestions  # noqa: E402

BENCH = Path(__file__).resolve().parent
TASKS_DIR = BENCH / "tasks"
RESULTS_DIR = BENCH / "results"

# DeepSeek deepseek-flash list prices on 2026-12-17, USD per 1M tokens.
PRICING = {
    "peak": {"cache_hit": 0.006, "cache_miss": 0.30, "output": 1.20},
    "offpeak": {"cache_hit": 0.003, "cache_miss": 0.15, "output": 0.60},
}
CONFIGS = [("thinking_off", False), ("thinking_on", True)]


def is_peak(now: datetime) -> bool:
    return now.weekday() < 5 and (1 <= now.hour < 4 or 6 <= now.hour < 10)


def usage_cost(usage: dict, rates: dict) -> float:
    if not usage:
        return 0.0
    hit = usage.get("prompt_cache_hit_tokens") or 0
    miss = usage.get("prompt_cache_miss_tokens")
    prompt = usage.get("prompt_tokens") or 0
    if miss is None:
        miss = max(0, prompt - hit)
    completion = usage.get("completion_tokens") or 0
    return (
        hit * rates["cache_hit"]
        + miss * rates["cache_miss"]
        + completion * rates["output"]
    ) / 1_000_000


def keyword_hit(filename: str, keywords: list[str]) -> bool:
    top = filename.casefold()
    for keyword in keywords:
        if re.search(rf"(?<![a-z0-9]){re.escape(keyword.casefold())}(?![a-z0-9])", top):
            return True
    return False


def p95(values: list[float]) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)]


def summary(rows: list[dict]) -> dict:
    n = len(rows)
    valid_first = sum(1 for row in rows if row["valid_first"])
    valid_final = sum(1 for row in rows if row["valid_final"])
    successful = sum(1 for row in rows if row["success"])
    retried = sum(1 for row in rows if row["attempts"] > 1)
    ttfts = [row["ttft"] for row in rows if row["ttft"] is not None]
    totals = [row["total"] for row in rows]
    total_cost = sum(row["cost"] for row in rows)
    return {
        "n": n,
        "success": successful,
        "success_rate": successful / n if n else 0.0,
        "valid_first": valid_first,
        "valid_first_rate": valid_first / n if n else 0.0,
        "valid_final": valid_final,
        "valid_final_rate": valid_final / n if n else 0.0,
        "retried": retried,
        "retry_rate": retried / n if n else 0.0,
        "ttft_p50": statistics.median(ttfts) if ttfts else None,
        "ttft_p95": p95(ttfts),
        "total_p50": statistics.median(totals) if totals else None,
        "total_p95": p95(totals),
        "total_cost": total_cost,
        "cost_per_100": total_cost / n * 100 if n else 0.0,
        "prompt_tokens": sum(row["prompt_tokens"] for row in rows),
        "completion_tokens": sum(row["completion_tokens"] for row in rows),
        "reasoning_tokens": sum(row["reasoning_tokens"] for row in rows),
    }


async def run_one(task: dict, config_name: str, thinking: bool, rates: dict) -> dict:
    image_path = TASKS_DIR / task["image"]
    image_bytes = image_path.read_bytes()
    start = time.perf_counter()
    first_delta = None
    result = None
    error = None
    attempts = 0
    usage_totals = {
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "total_tokens": 0,
        "prompt_cache_hit_tokens": 0,
        "prompt_cache_miss_tokens": 0,
        "reasoning_tokens": 0,
    }

    async for event in stream_suggestions(image_bytes, thinking=thinking):
        event_type = event.get("type")
        if event_type == "attempt":
            attempts = max(attempts, int(event.get("attempt", 0)))
        elif event_type == "delta" and first_delta is None:
            first_delta = time.perf_counter() - start
        elif event_type == "usage":
            usage = event.get("usage") or {}
            for key in usage_totals:
                usage_totals[key] += usage.get(key) or 0
        elif event_type == "result":
            result = event
        elif event_type == "error":
            error = event.get("detail", "naming error")

    total = time.perf_counter() - start
    top_filename = result["data"]["filenames"][0] if result else None
    success = bool(result and top_filename and keyword_hit(top_filename, task["keywords"]))
    valid_first = bool(result and result.get("attempt") == 1)
    valid_final = result is not None

    # Sum usage across attempts for billing. Keep the final usage dict shape for cost.
    cost_usage = {
        "prompt_tokens": usage_totals["prompt_tokens"],
        "completion_tokens": usage_totals["completion_tokens"],
        "prompt_cache_hit_tokens": usage_totals["prompt_cache_hit_tokens"],
        "prompt_cache_miss_tokens": usage_totals["prompt_cache_miss_tokens"],
    }
    cost = usage_cost(cost_usage, rates)

    return {
        "task_id": task["id"],
        "category": task["category"],
        "config": config_name,
        "success": success,
        "keyword_hit": success,
        "top_filename": top_filename,
        "keywords": task["keywords"],
        "valid_first": valid_first,
        "valid_final": valid_final,
        "attempts": attempts,
        "error": error,
        "ttft": first_delta,
        "total": total,
        "prompt_tokens": usage_totals["prompt_tokens"],
        "completion_tokens": usage_totals["completion_tokens"],
        "reasoning_tokens": usage_totals["reasoning_tokens"],
        "cost": cost,
    }


def format_table(summaries: dict[str, dict]) -> str:
    lines = [
        "| Configuration | Success | Schema-valid (1st) | Schema-valid (final) | Retries | TTFT p50 | Total p50 | Cost / 100 |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for name, stats in summaries.items():
        label = "thinking on" if name == "thinking_on" else "thinking off"
        lines.append(
            f"| deepseek-flash, {label} | "
            f"{stats['success']}/{stats['n']} ({stats['success_rate']:.0%}) | "
            f"{stats['valid_first']}/{stats['n']} ({stats['valid_first_rate']:.0%}) | "
            f"{stats['valid_final']}/{stats['n']} ({stats['valid_final_rate']:.0%}) | "
            f"{stats['retried']}/{stats['n']} | "
            f"{stats['ttft_p50']:.2f} s | {stats['total_p50']:.2f} s | "
            f"${stats['cost_per_100']:.4f} |"
        )
    return "\n".join(lines)


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=None, help="Run only the first N tasks")
    parser.add_argument("--tasks", type=Path, default=TASKS_DIR / "tasks.json")
    parser.add_argument("--output-dir", type=Path, default=RESULTS_DIR)
    args = parser.parse_args()

    if not config.DEEPSEEK_API_KEY:
        raise SystemExit("DEEPSEEK_API_KEY is not configured")

    manifest = json.loads(args.tasks.read_text())
    tasks = manifest["tasks"]
    if args.limit:
        tasks = tasks[: args.limit]

    now = datetime.now(timezone.utc)
    basis = "peak" if is_peak(now) else "offpeak"
    rates = PRICING[basis]
    print(f"model={config.DEEPSEEK_MODEL} tasks={len(tasks)} pricing={basis}")

    rows: list[dict] = []
    for index, task in enumerate(tasks, 1):
        for config_name, thinking in CONFIGS:
            row = await run_one(task, config_name, thinking, rates)
            rows.append(row)
            ttft_text = "n/a" if row["ttft"] is None else f"{row['ttft']:.2f}s"
            print(
                f"[{index}/{len(tasks)}] {config_name:12} {task['id']} "
                f"ok={row['success']} first={row['valid_first']} "
                f"ttft={ttft_text} total={row['total']:.2f}s cost=${row['cost']:.6f}",
                flush=True,
            )

    summaries = {
        config_name: summary([row for row in rows if row["config"] == config_name])
        for config_name, _ in CONFIGS
    }
    table = format_table(summaries)

    args.output_dir.mkdir(parents=True, exist_ok=True)
    stamp = now.strftime("%Y%m%dT%H%M%SZ")
    metadata = {
        "generated_at": now.isoformat(),
        "model": config.DEEPSEEK_MODEL,
        "task_count": len(tasks),
        "task_file": str(args.tasks),
        "pricing_basis": basis,
        "pricing_rates_per_million_tokens": rates,
        "keywords_rule": "top filename contains an accepted keyword as a hyphen-delimited token",
        "configs": {
            "thinking_off": {"thinking": "disabled"},
            "thinking_on": {"thinking": "enabled", "reasoning_effort": "default"},
        },
    }
    report = {"metadata": metadata, "summary": summaries, "rows": rows}
    (args.output_dir / f"benchmark-{stamp}.json").write_text(json.dumps(report, indent=2) + "\n")

    with (args.output_dir / f"benchmark-{stamp}.csv").open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    failures = [
        row for row in rows
        if not row["success"]
    ]
    md = [
        "# Screenshot naming baseline",
        "",
        f"- Model: `{config.DEEPSEEK_MODEL}` (configurations: thinking off / thinking on, default effort)",
        f"- Tasks: {len(tasks)} synthetic screenshots (see `benchmarks/tasks/tasks.json`)",
        f"- Generated: {now.isoformat()}",
        f"- Pricing basis: {basis} ({rates})",
        "- Success: schema-valid final reply AND top filename contains an accepted keyword as a hyphen-delimited token.",
        "- Schema-valid = parsed JSON passing the Pydantic schema + filename/tag/description checks; retries are included in cost and latency.",
        "",
        table,
        "",
        "## Per-task failures",
        "",
    ]
    if failures:
        for row in failures:
            md.append(
                f"- {row['config']} · {row['task_id']} → `{row['top_filename']}` "
                f"(keywords {row['keywords']}, error {row['error']})"
            )
    else:
        md.append("None.")
    md.append("")
    (args.output_dir / f"benchmark-{stamp}.md").write_text("\n".join(md) + "\n")
    (args.output_dir / "latest.md").write_text("\n".join(md) + "\n")

    print()
    print(table)
    print()
    print(f"wrote {args.output_dir / f'benchmark-{stamp}.md'}")


if __name__ == "__main__":
    asyncio.run(main())
