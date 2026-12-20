import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink, appendFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const WINDOW_MS = 60_000;
const terminal = new Set(['completed', 'failed', 'blocked', 'needs_review']);
const positive = (n, name) => {
  if (!Number.isSafeInteger(n) || n <= 0) throw new RangeError(name);
  return n;
};
const hash = (s) => createHash('sha256').update(s).digest('hex');

// Deliberately conservative approximation, not a provider tokenizer.
export function estimateInputTokens(text, framingTokens = 12_000) {
  if (!Number.isSafeInteger(framingTokens) || framingTokens < 0) throw new RangeError('framingTokens');
  return Buffer.byteLength(String(text), 'utf8') + framingTokens;
}

// Returns bounded excerpts and hashes. Full originals must remain in local artifacts.
// Not a secret-redaction function: supply only reviewed non-sensitive evidence.
export function compactEvidence(items, maxBytes = 8192) {
  positive(maxBytes, 'maxBytes');
  const seen = new Set();
  const output = [];
  let duplicates = 0;
  let originalBytes = 0;
  let omitted = 0;
  for (const item of items) {
    const bytes = Buffer.from(String(item));
    originalBytes += bytes.length;
    const digest = hash(bytes);
    if (seen.has(digest)) { duplicates++; continue; }
    seen.add(digest);
    // Keep a short preview; strip partial UTF-8 suffix via decoding.
    const preview = bytes.subarray(0, 2048).toString('utf8');
    const entry = { sha256: digest, bytes: bytes.length, preview, truncated: bytes.length > 2048 };
    if (Buffer.byteLength(JSON.stringify([...output, entry])) <= maxBytes) output.push(entry);
    else omitted++;
  }
  return { entries: output, duplicates, omitted, originalBytes,
    compactedBytes: Buffer.byteLength(JSON.stringify(output)) };
}

export class RateLimitError extends Error {
  constructor(retryAfterMs = WINDOW_MS) {
    super('Provider rate limit'); this.name = 'RateLimitError';
    this.retryAfterMs = positive(retryAfterMs, 'retryAfterMs');
  }
}

async function saveAtomic(path, state) {
  const temp = path + '.' + randomUUID() + '.tmp';
  const handle = await open(temp, 'wx', 0o600);
  try {
    try { await handle.writeFile(JSON.stringify(state, null, 2)); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

/**
 * One queue owner per state file, one provider quota scope per queue.
 * Handler contract: one model request, no hidden retries; return {inputTokens}
 * if the provider reports real usage. Deterministic work needs no reservation.
 * Never pass raw prompts, keys, or model output to persisted job metadata.
 */
export class QuotaScheduler {
  static async open({ stateFile, providerScope, tokensPerMinute = 250_000,
    headroom = 0.8, requestsPerMinute = 5, maxTotalInputTokens = 1_000_000, maxModelCalls = 30,
    maxAttempts = 3, maxRetryDelayMs = 900_000, now = Date.now, recover = false }) {
    if (typeof providerScope !== 'string' || !providerScope.trim()) throw new TypeError('providerScope required');
    if (!(headroom > 0 && headroom <= 1)) throw new RangeError('headroom');
    const policy = { providerScope, tokensPerMinute: positive(tokensPerMinute, 'tokensPerMinute'),
      headroom, requestsPerMinute: positive(requestsPerMinute, 'requestsPerMinute'), maxTotalInputTokens: positive(maxTotalInputTokens, 'maxTotalInputTokens'),
      maxModelCalls: positive(maxModelCalls, 'maxModelCalls'), maxAttempts: positive(maxAttempts, 'maxAttempts'),
      maxRetryDelayMs: positive(maxRetryDelayMs, 'maxRetryDelayMs') };
    const path = resolve(stateFile);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const lockPath = path + '.lock';
    const lock = await open(lockPath, 'wx', 0o600).catch(error => {
      if (error.code === 'EEXIST') throw new Error('Queue locked: stop the previous owner and follow the documented recovery procedure.');
      throw error;
    });
    try {
      await lock.writeFile(JSON.stringify({ pid: process.pid, openedAt: now() }));
      let state;
      try { state = JSON.parse(await readFile(path, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        state = { version: 1, policy, jobs: [], reservations: [], cooldownUntil: 0,
          metrics: { modelCalls: 0, accountedInputTokens: 0, measuredCalls: 0,
            deterministicCalls: 0, rateLimits: 0, recovered: 0, uncertain: 0 } };
      }
      if (state.version !== 1 || JSON.stringify(state.policy) !== JSON.stringify(policy))
        throw new Error('State version or quota policy mismatch; reuse original policy or deliberately start a new queue.');
      const scheduler = new QuotaScheduler();
      Object.assign(scheduler, { path, lockPath, lock, state, policy, now, busy: false, closed: false });
      for (const job of state.jobs.filter(j => j.status === 'running')) {
        if (!recover) throw new Error('Interrupted job detected. Reopen with recover:true after confirming old worker is stopped.');
        // Completed effects may have occurred before the checkpoint. Replay only explicitly read-only jobs.
        job.status = job.replaySafe && job.attempts < policy.maxAttempts ? 'queued' : 'needs_review';
        job.nextAt = now();
        state.metrics.recovered++;
        if (job.status === 'needs_review') state.metrics.uncertain++;
      }
      await scheduler.persist();
      return scheduler;
    } catch (error) {
      await lock.close();
      await unlink(lockPath);
      throw error;
    }
  }

  async persist() { await saveAtomic(this.path, this.state); }
  async event(type, job, extra = {}) {
    // Whitelist only scheduler metadata; never persist provider error bodies or prompts.
    await appendFile(this.path + '.jsonl', JSON.stringify({
      timestamp: new Date(this.now()).toISOString(), event: type, jobId: job?.id,
      kind: job?.kind, attempt: job?.attempts, ...extra
    }) + '\n', { mode: 0o600 });
  }

  async enqueue({ id, kind, estimatedInputTokens = 0, replaySafe = false }) {
    if (this.closed || this.busy) throw new Error('Queue unavailable');
    if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]{1,160}$/.test(id)) throw new TypeError('Invalid job ID');
    if (!['model', 'deterministic'].includes(kind)) throw new TypeError('Invalid job kind');
    if (kind === 'model') positive(estimatedInputTokens, 'estimatedInputTokens');
    else if (estimatedInputTokens !== 0) throw new TypeError('Deterministic job must reserve zero tokens');
    const existing = this.state.jobs.find(j => j.id === id);
    if (existing) {
      if (existing.kind !== kind || existing.estimatedInputTokens !== estimatedInputTokens || existing.replaySafe !== !!replaySafe)
        throw new Error('Job ID collision: use a new versioned ID for changed work');
      return existing.status;
    }
    const job = { id, kind, estimatedInputTokens, replaySafe: !!replaySafe, attempts: 0, status: 'queued', nextAt: this.now() };
    this.state.jobs.push(job);
    await this.persist();
    return job.status;
  }

  decision(job, now) {
    if (job.nextAt > now) return { waitUntil: job.nextAt };
    if (job.kind === 'deterministic') return { eligible: true };
    const { metrics, reservations, cooldownUntil } = this.state;
    const estimate = job.estimatedInputTokens;
    const capacity = Math.floor(this.policy.tokensPerMinute * this.policy.headroom);
    if (estimate > capacity) return { blocked: 'request_exceeds_window' };
    if (metrics.modelCalls >= this.policy.maxModelCalls ||
      metrics.accountedInputTokens + estimate > this.policy.maxTotalInputTokens) return { blocked: 'run_budget_exhausted' };
    if (cooldownUntil > now) return { waitUntil: cooldownUntil };
    const active = reservations.filter(r => r.at > now - WINDOW_MS).sort((a,b) => a.at-b.at);
    let used = active.reduce((sum,r) => sum+r.tokens, 0);
    if (active.length < this.policy.requestsPerMinute && used + estimate <= capacity) return { eligible: true };
    for (const [i, r] of active.entries()) {
      used -= r.tokens;
      if (active.length - i - 1 < this.policy.requestsPerMinute && used + estimate <= capacity) return { waitUntil: r.at + WINDOW_MS };
    }
    throw new Error('Invalid quota state');
  }

  async runNext(handler) {
    if (this.closed || this.busy) throw new Error('Queue unavailable');
    this.busy = true;
    try {
      const now = this.now();
      this.state.reservations = this.state.reservations.filter(r => r.at > now - WINDOW_MS);
      let wakeAt = Infinity;
      let selected;
      // Do not let a throttled AI job block ready deterministic work.
      for (const job of this.state.jobs.filter(j => j.status === 'queued')) {
        const d = this.decision(job, now);
        if (d.blocked) {
          job.status = 'blocked'; job.reason = d.blocked;
          await this.persist(); await this.event('blocked', job, { reason: d.blocked });
        } else if (d.eligible && !selected) selected = job;
        else if (d.waitUntil !== undefined) wakeAt = Math.min(wakeAt, d.waitUntil);
      }
      if (!selected) return { status: Number.isFinite(wakeAt) ? 'waiting' : 'idle', ...(Number.isFinite(wakeAt) ? { wakeAt } : {}) };
      const job = selected;
      job.status = 'running'; job.attempts++;
      const metrics = this.state.metrics;
      let reservation;
      if (job.kind === 'model') {
        reservation = { at: now, tokens: job.estimatedInputTokens };
        this.state.reservations.push(reservation);
        metrics.modelCalls++; metrics.accountedInputTokens += reservation.tokens;
      } else metrics.deterministicCalls++;
      await this.persist();
      await this.event('started', job, { reservedTokens: reservation?.tokens ?? 0 });
      let result;
      let failure;
      try { result = await handler(Object.freeze({ ...job })); }
      catch (error) { failure = error ?? new Error('Unknown failure'); }
      if (reservation) reservation.at = this.now(); // conservative: keep charge for a minute after completion
      if (!failure) {
        if (reservation && Number.isSafeInteger(result?.inputTokens) && result.inputTokens >= 0) {
          // Never refund a pessimistic reservation; account overruns immediately.
          const accounted = Math.max(reservation.tokens, result.inputTokens);
          metrics.accountedInputTokens += accounted - reservation.tokens;
          reservation.tokens = accounted;
          metrics.measuredCalls++;
          job.reportedInputTokens = result.inputTokens;
        }
        job.status = 'completed';
      } else if (reservation && failure instanceof RateLimitError) {
        metrics.rateLimits++;
        const delay = Math.max(failure.retryAfterMs, WINDOW_MS * 2 ** (job.attempts - 1));
        this.state.cooldownUntil = Math.max(this.state.cooldownUntil, this.now() + delay);
        if (job.replaySafe && job.attempts < this.policy.maxAttempts && delay <= this.policy.maxRetryDelayMs) {
          job.status = 'queued'; job.nextAt = this.state.cooldownUntil;
        } else { job.status = job.replaySafe ? 'blocked' : 'needs_review'; job.reason = 'rate_limit_retry_budget'; }
      } else {
        job.status = job.replaySafe ? 'failed' : 'needs_review';
        job.reason = 'handler_failed';
      }
      await this.persist();
      await this.event(job.status === 'queued' ? 'deferred' : job.status, job, { nextAt: job.nextAt, reason: job.reason });
      return { status: job.status, jobId: job.id, nextAt: job.nextAt };
    } finally { this.busy = false; }
  }

  report() {
    return { providerScope: this.policy.providerScope, ...this.state.metrics,
      jobs: this.state.jobs.reduce((counts, j) => ({ ...counts, [j.status]: (counts[j.status] ?? 0) + 1 }), {}),
      finished: this.state.jobs.every(j => terminal.has(j.status)) };
  }

  async close() {
    if (this.busy) throw new Error('A job is running');
    if (this.closed) return;
    this.closed = true;
    await this.lock.close();
    await unlink(this.lockPath);
  }
}
