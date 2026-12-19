# Sentinel Shift
Autonomous, crash-resilient npm dependency maintenance system.

## Configuration
Copy `.env.example` to `.env` and configure your provider (e.g., `GOOGLE_API_KEY`).

## Running
```bash
node src/index.ts
```

## Quota-aware scheduling (review)

See [setup, offline tests and integration guide](docs/quota-scheduler.md). Run `node --test tests/quota-scheduler.test.mjs` and `node scripts/quota-demo.mjs` without API credentials. The demo is simulated, not the six-hour hackathon run.
