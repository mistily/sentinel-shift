import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QuotaScheduler, RateLimitError, compactEvidence } from '../src/quota-scheduler.mjs';

// Offline, simulated provider and clock: no external calls or competition run evidence.
const directory = await mkdtemp(join(tmpdir(), 'sentinel-quota-demo-'));
let clock = Date.now();
const opts = { stateFile: join(directory, 'state.json'), providerScope: 'SIMULATED',
  tokensPerMinute: 250_000, now: () => clock };
let scheduler = await QuotaScheduler.open(opts);
try {
  await scheduler.enqueue({ id: 'simulate-model', kind: 'model', estimatedInputTokens: 32_000, replaySafe: true });
  await scheduler.enqueue({ id: 'local-evidence', kind: 'deterministic', replaySafe: true });
  const handler = async job => {
    if (job.kind === 'model' && job.attempts === 1) throw new RateLimitError(60_000);
    if (job.kind === 'model') return { inputTokens: 28_000 };
    console.log('Offline evidence compression:', compactEvidence(['npm audit result', 'npm audit result', 'npm outdated result']));
  };
  console.log(await scheduler.runNext(handler)); // rate limited
  console.log(await scheduler.runNext(handler)); // deterministic work still runs
  console.log(await scheduler.runNext(handler)); // cooldown
  await scheduler.close();
  clock += 60_000;
  scheduler = await QuotaScheduler.open(opts);
  console.log(await scheduler.runNext(handler)); // only pending model job resumes
  console.log('SIMULATED report:', scheduler.report());
} finally {
  await scheduler.close();
  await rm(directory, { recursive: true, force: true });
}
