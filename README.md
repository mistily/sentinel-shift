# Sentinel Shift

**Overnight npm dependency maintenance for the WeMakeDevs Night Shift hackathon**

Sentinel Shift tests a Lodash update in a separate Git worktree. It checks whether the security findings improve, repeats the same six tests against a clean install, and leaves a patch for a developer to review. The original checkout stays on its current branch.

[Six-hour run report](RUN-REPORT.md) · [Timestamped events](docs/events.jsonl) · [SonarQube Cloud](https://sonarcloud.io/dashboard?id=mistily_sentinel-shift&branch=main) · [Runner](scripts/night-watch.mjs)

## What happened on December 22, 2026?

The recorded watch ran from 04:10:26 to 10:15:48 UTC. All 13 verification rounds reported the same result. Lodash dropped out of the npm audit findings, Axios remained flagged, and all six fixture tests passed each time.

| Measure | Recorded result |
|---|---|
| Elapsed time, including scheduled waits | 6 h 05 min 22 s |
| Vulnerable packages | 2 before, 1 after |
| Lodash | 4.17.20 → 4.18.1 |
| Axios | 0.27.2 unchanged, separate migration review needed |
| Test executions | 84 across one baseline and 13 candidate rounds |
| Decision | **REVIEW** · no automatic commit, push or merge |

The [recorded revision](https://github.com/mistily/sentinel-shift/tree/c8009a5d69d3d4d8626670a6fad42385fe3582d8) used Omega with a deterministic local provider. Live model inference was disabled. The run log contains no restart. Use the separate interruption demo below to exercise recovery.

## Run it locally

Use Node.js 22.21 or newer with bundled npm, Git, registry access, and write access to the parent of the checkout. The fixture intentionally pins vulnerable dependencies. Run it only in a trusted development environment. A Git worktree separates files but does not sandbox test code.

From the repository root, install both dependency trees and check the project.

```sh
npm ci --ignore-scripts
npm --prefix sentinel-test ci --ignore-scripts
npm run typecheck
npm test
```

The root test command runs the quota scheduler suite and the fixture regression suite. The night runner is a separate command. No API key is required for the default demo or night mode.

### Interrupt and resume a demo

Start with a clean committed `sentinel-test/` folder. Choose the interruption demo or a normal demo for the first run.

```sh
npm run demo -- --pause
```

When the log prints `demo-pause`, press **Ctrl+C** within ten minutes. Restart from the same commit.

```sh
npm run demo -- --resume
```

Look for a `resume` event at phase `ready`, followed by `update_lodash`. The completed baseline should appear once in the log. The demo ends after one candidate check. For a single uninterrupted trial, run `npm run demo` instead.

### Start the overnight watch

```sh
npm run night
```

Leave the machine awake and online. Verification starts immediately after the update. Each subsequent round starts 30 minutes after the last completes. Allow more than six hours. Each round reinstalls the locked candidate, runs regression tests, checks npm advisories and verifies the change set.

If the worker has stopped, run `npm run resume` from the same checkout and commit. Do not start a second worker while the first is running. To repeat a completed demo or watch, first archive its evidence directory under a different name. The runner keeps trial worktrees for inspection. Use `git worktree list` to locate them.

## How the team works

Tirion assisted development. Omega runs each role through a registered tool. The Node.js runner coordinates the roles and saves progress between operations.

| Role | Responsibility |
|---|---|
| Investigator | Creates a detached worktree and records baseline tests and npm audit findings. |
| Repairer | Updates Lodash within the fixture's allowed range. Rejects unrelated lockfile changes. |
| Verifier | Compares audit results, checks the installed versions and runs all six tests. |
| Optional reviewer | Requests a short Gemini advisory after verification. It cannot approve or apply changes. |

The runner writes checkpoints to disk. A stopped verification can be repeated. If worktree creation or the upgrade was interrupted, the runner stops for inspection because the side effects may already have occurred. Review the checkout before starting a new trial.

### Optional Gemini advisory

Set `GEMINI_API_KEY` in the process environment and start with `npm run demo -- --gemini` or `npm run night -- --gemini`. Preserve the same flag when resuming. This runner does not load `.env` automatically. The legacy `GOOGLE_API_KEY` example does not enable this option.

The advisory sends a compact result to Google and may incur charges. Never commit credentials. The [quota scheduler](docs/quota-scheduler.md) is a separate component and does not govern this optional call.

## Read the evidence

Look beside the repository for `sentinel-demo-evidence/` or `sentinel-night-evidence/`.

| File | Purpose |
|---|---|
| `events.jsonl` | Timestamped operations, Omega run and trace IDs, waits and checkpoints |
| `state.json` | Recovery state and candidate lockfile. Keep private and unmodified. |
| `before.json`, `check-*.json` | Baseline and candidate audit reports |
| `before.tap`, `check-*.tap` | Individual test results |
| `candidate.patch` | Proposed lockfile change for human review |
| `summary.json`, `morning.md` | Final decision and morning handoff |

The published log redacts the local worktree path. Registry versions and advisories can change. A future run may produce different results or stop if the baseline finding disappears. This prototype targets the included Lodash fixture. Its checks do not establish full application compatibility or resolve the remaining Axios risk.

## License

[Apache License 2.0](LICENSE)
