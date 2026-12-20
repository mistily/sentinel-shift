/**
 * Dependency Investigator: Discover and analyze npm dependencies.
 */
import { agent, tool } from "@future-agi/omega-sdk";
import { QuotaScheduler } from "./quota-scheduler.mjs";
import { runNpmOutdated, runNpmAudit } from "./utils.ts";

const investigatorTools = [
  tool({
    name: "get_dependency_status",
    description: "Get the current outdated and vulnerable dependencies.",
    inputSchema: {},
    execute: async ({ scheduler }) => {
      // Use the scheduler instance passed from omega workflow context.
      // Assuming scheduler is provided in the tools execution context.
      if (!scheduler || typeof scheduler.enqueue !== 'function' || typeof scheduler.runNext !== 'function') {
         throw new Error("Scheduler not properly provided in context");
      }
      
      const job = { id: 'investigator-analysis', kind: 'model', estimatedInputTokens: 5000, replaySafe: true };
      await scheduler.enqueue(job);
      const result = await scheduler.runNext(async () => {
        const [outdated, audit] = await Promise.all([runNpmOutdated(), runNpmAudit()]);
        return { inputTokens: 5000 };
      });
      return { outdated, audit, status: result.status };
    },
  }),
];

export const dependencyInvestigator = agent({
  id: "investigator",
  name: "Dependency Investigator",
  instructions:
    "Analyze the provided dependency status. Identify vulnerabilities, prioritize them, " +
    "and create a structured upgrade plan. Include version upgrade recommendations.",
  tools: investigatorTools,
});
