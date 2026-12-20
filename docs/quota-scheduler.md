# Quota-aware scheduling (review branch)

## Start with the no-cost path

From the repository root in PowerShell, after stopping the previous Tirion session:

```powershell
.\scripts\tirion-low-token.ps1
```

If local execution policy blocks this script, enter these session-only settings directly in your existing PowerShell, then launch Tirion:

```powershell
$env:TIRION_MAX_CONVERSATION_TOKENS_PER_REQUEST = "32000"
$env:TIRION_MAX_OUTPUT_TOKENS = "4096"
$env:TIRION_MAX_PARALLEL_TOOLS = "1"
$env:TIRION_MAX_TOOL_BYTES_READ_PER_TURN = "32768"
$env:TIRION_MAX_SEARCH_ENTRIES_SCANNED_PER_TURN = "2000"
tirion
```

Review /diff before stopping. When resuming a saved session, use /context and /compact after quota recovers. Use a fresh session if compaction fails. Paste docs/tirion-low-token-prompt.txt and specify one task. Settings are inherited by child processes only, do not change provider/authentication, and are not a monetary spending cap. Verify your provider in Tirion and your billing tier in AI Studio. To revert, use a fresh terminal or unset the five environment variables.

Documented settings: https://www.tirioncode.com/reference/reference/environment-variables/
Context: https://www.tirioncode.com/reference/sessions/context-and-compaction/

## Offline verification (Node 22+; no npm dependencies, accounts or keys)

```powershell
node --test tests/quota-scheduler.test.mjs
node scripts/quota-demo.mjs
```

The demo clock and provider are simulated. The tests include a real local worker termination with a deterministic callback. Neither is evidence of a six-hour Omega run.

## Optional read-only live plan

Only if you independently verified your Google project is free tier; this can consume quota and a paid project's key can incur charges. Use an existing local GEMINI_API_KEY or GOOGLE_API_KEY; don't commit or share it.

```powershell
$env:SENTINEL_CONFIRM_FREE_TIER = "yes"
node scripts/quota-plan.mjs --live
```

The script reads only sentinel-test/package.json, requests a read-only planning response from the pinned Gemini API model, and stores the result privately under .sentinel-quota/. It does not install packages, change code, push, or use another model provider. A changed fixture creates a new job ID; the same completed ID does not run twice. The direct provider adapter is a reference integration for the request-level scheduler, not a replacement for Tirion or Omega.

## API for Omega investigator/repair worker integration

Use one queue owner per provider project/model quota scope across both agents; call enqueue and runNext sequentially through that owner. The dispatcher can route model jobs through a single-request provider callback and deterministic jobs through a local operation. For example:

```js
import { QuotaScheduler, estimateInputTokens } from './src/quota-scheduler.mjs';
import { geminiRequest } from './src/gemini-request.mjs';

const queue = await QuotaScheduler.open({
  stateFile: '.sentinel-quota/shared.json',
  providerScope: 'google/project-alias/gemini-3.1-flash-lite'
});
try {
  const prompt = 'Illustrative read-only planning task';
  await queue.enqueue({ id: 'plan:repo:base-sha:v1', kind: 'model',
    estimatedInputTokens: estimateInputTokens(prompt), replaySafe: true });
  const result = await queue.runNext(async job => {
    if (job.id !== 'plan:repo:base-sha:v1') throw new Error('Unrecognized job');
    const answer = await geminiRequest({ prompt, apiKey: process.env.GOOGLE_API_KEY });
    // Persist the reviewed result artifact before returning completion in production.
    return { inputTokens: answer.inputTokens };
  });
  // When result.status is 'waiting', schedule the next tick for result.wakeAt.
  // Route independent deterministic jobs through the same owner.
  console.log(result, queue.report());
} finally {
  await queue.close();
}
```

The current legacy Omega agent/echo workflow is untouched: its real provider registry and agent wiring remain incomplete. This branch implements and tests an adapter and a standalone queue, not a native Omega SDK middleware. The next integration step is to register the queue-owned dispatch in your actual Investigator/Repairer runtime after validating the installed SDK. Do not claim every internal Tirion or Omega model turn is gated until its provider calls use this interface. A headless coding worker may itself send multiple model requests, so treating it as one quota reservation is insufficient. Use the Tirion preset for that separate process and pause other clients if they share the quota.

## Policy and recovery

- Default 250,000 estimated input tokens/minute from the reported error, 80% target utilization (200,000), 5 requests/minute, 30 model requests and 1,000,000 accounted input tokens total per queue state. Adjust to the actual model/project limits before using. Other projects/clients are not monitored; day quotas and billing are independent. Estimates are conservative heuristics, not exact tokenizer or hard cost accounting. Actual reported prompt tokens can exceed reservations: overruns are charged to the queue ledger, never refunded. Separate output limit 1,024 for the optional direct API call.
- On HTTP 429 the adapter honors Retry-After or Google RetryInfo; scheduler uses at least 60 seconds with exponential backoff and stops after bounded attempts or excessively long retry hints. Deterministic work remains eligible. No automatic provider fallback.
- Completed jobs remain persisted. On interruption, only replay-safe jobs may be requeued; an interrupted mutation is marked needs_review. Reconcile Git/worktree effects manually before creating a new job. No claim of exactly-once side effects. Keep state files and logs private; enqueue stable opaque IDs only.
- The queue lock prevents concurrent owners. After a hard kill, inspect the PID in the local state lock and confirm the old process has stopped (and no other worker is starting) before deleting ONLY that exact stale .lock file. Preserve the state JSON, then reopen with recover:true (CLI --recover). Never remove a lock held by a running process. This explicit recovery procedure avoids racing another process; it is not automatic crash supervision.
- State is written using a flushed temporary file and atomic rename on the same filesystem; no full power-loss durability guarantee. Prefer local disk. Logs record events and metadata, not request payloads or credentials. If storage fails, stop and investigate.
- Evidence compaction deduplicates identical text by hash and caps excerpts; it does not redact secrets or guarantee a smaller payload for tiny inputs. Keep original evidence locally and do not treat excerpts as complete verification.
- Metrics include accounted input tokens (reservations plus overruns), measured call count, deferred rate limits, deterministic jobs, recovered jobs and uncertain operations. Accounted tokens are not an invoice and no AI savings are asserted without a baseline.
