# LLM logs

These are two real DeepSeek triage runs from the Chrome-extension backend's agent loop:

- [`agent-run-event.md`](agent-run-event.md) — event flyer; two tool calls (`create_calendar_event`, `save_place`) across two LLM calls.
- [`agent-run-place.md`](agent-run-place.md) — place card; one tool call (`save_place`) across two LLM calls.

Each log records every LLM call's full message context (the screenshot is redacted), the model's response/tool calls, tool results returned to the model, the final answer, and action IDs. They were generated with `backend.agent.stream_agent("triage", ...)` from `backend/agent.py` against a temporary notes folder, so they did not modify the real archive. No API key is present in the logs.

The extension's save path queues the same `triage` agent automatically after each saved screenshot; the demo video shows that automatic run and its trace.
