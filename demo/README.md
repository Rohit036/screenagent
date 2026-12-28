# Agent demo (Chrome extension)

[Watch the demo video](agent-demo.mp4) · [Poster](agent-demo-poster.jpg)

Recorded from the real Chrome extension's Agent log (`chrome-extension://.../agent.html`) loaded in Chromium via Playwright, against a temporary local backend and notes folder. The desktop app was not used. The video was captured as a sequence of page frames and encoded to MP4.

The demo shows:

1. A synthetic Jazz Night flyer as the screenshot being handled.
2. The extension Agent log with no runs yet.
3. Saving that screenshot through the same `/api/save-screenshot` endpoint used by the extension popup; the backend queues agent triage automatically.
4. The new run first appearing as **running**, then **completed**.
5. The expanded trace: assistant reasoning, every tool call with arguments, tool results, and the final answer.
6. The Actions tab: calendar event and place entries, followed by undoing the calendar event. The audit entry remains as `undone`.

The two [LLM logs](../logs/README.md) are separate real DeepSeek runs showing the full message history sent on each call. The recording used the extension's backend with a temporary notes directory, so the real Screenshot Notes archive was not changed.
