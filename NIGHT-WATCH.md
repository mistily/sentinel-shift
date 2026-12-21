# Sentinel Shift rehearsal and watch

Extract into the nightshift repository root on sentinel-integration (tested against the layout of 0f563fd7). Keep the existing src/repairer.ts and src/gemini-request.mjs. Use Node 22.21 or newer with bundled npm, Git, and installed Omega packages. Run only on this trusted fixture. A worktree isolates tracked edits but tests execute package code with your account permissions.

## Rehearse first

From the repository root in PowerShell, check that git status --short -- sentinel-test prints nothing. Run node scripts/night-watch.mjs demo --pause and wait for demo-pause. Press Ctrl+C within ten minutes. Then run node scripts/night-watch.mjs demo --resume. Verify that resume starts at ready, skips baseline and finishes with REVIEW. If left alone the pause ends after ten minutes.

## Night

Use node scripts/night-watch.mjs night for a separate, local-policy watch. Keep Windows awake, online and plugged in. The first verification runs immediately following the update. Each of the next 12 starts 30 minutes after the preceding verification completes. Allow more than six hours. Each performs a clean install, six regression tests, registry audit and lockfile validation. No commit, merge or PR. This is a fixed Lodash trial against sentinel-test. Axios stays unchanged.

Omega runs the Investigator, Repairer and Verifier with a deterministic tool-selection provider. Checkpoints are saved by the runner. No model inference by default. Optional --gemini adds one final Gemini advisory using GEMINI_API_KEY and the existing adapter. It sends a compact result to Google, consumes quota and may incur costs. It has no merge authority. No provider fallback or quota scheduler is used here. On interruption this optional call is not replayed.

## Evidence and recovery

Look beside the repo in sentinel-demo-evidence or sentinel-night-evidence. Keep events.jsonl, summary.json, morning.md, candidate.patch, before.json and numbered JSON and TAP files. Redact local paths or private data before publishing. Do not edit state.json. Never count simulated or shortened runs as overnight evidence.

After a stopped process run the same command with --resume, preserving mode and any --gemini setting. Never launch competing resumes. Keep HEAD unchanged. A completed check is skipped. A partial read-only check can repeat. Stop for inspection if creation or update was interrupted. Check git worktree list and the trial diff. Do not remove a live lock or discard your own changes. To start over, archive the evidence folder under a unique name after the worker stops. Each fresh run creates another checkout. Keep previous evidence separate.

The app exits on a failed check. It requires manual restart after a crash. It does not configure Windows sleep or startup settings. The demo and night runs must be validated on the actual installed Omega runtime.
