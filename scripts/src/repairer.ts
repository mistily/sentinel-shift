/**
 * Dependency Repairer: Team of agents to apply and verify repairs.
 */
import { agent, tool } from "@future-agi/omega-sdk";
import { defineTeam } from "@future-agi/omega-core";
import { QuotaScheduler } from "./quota-scheduler.mjs";
import { execAsync } from "./utils.ts";

const repairTools = [
  tool({
    name: "apply_upgrade",
    description: "Apply a dependency upgrade in a new git branch.",
    inputSchema: { type: "object", properties: { pkg: { type: "string" }, version: { type: "string" } }, required: ["pkg", "version"] },
    execute: async ({ pkg, version, scheduler }) => {
      // Validate scheduler
      if (!scheduler || typeof scheduler.enqueue !== 'function' || typeof scheduler.runNext !== 'function') {
         throw new Error("Scheduler not properly provided in context");
      }
      
      const job = { id: `repair-${pkg}-${version}`, kind: 'deterministic', replaySafe: true };
      await scheduler.enqueue(job);
      await scheduler.runNext(async () => {
        await execAsync(`git checkout -b fix/${pkg}-${version}`);
        await execAsync(`npm install ${pkg}@${version}`);
      });
      return { success: true };
    },
  }),
  tool({
    name: "verify_repair",
    description: "Run build and test to verify the repair.",
    inputSchema: {},
    execute: async ({ scheduler }) => {
      try {
        await execAsync("npm run build && npm test");
        return { ok: true };
      } catch {
        return { ok: false };
      }
    },
  }),
];

const applier = agent({
  id: "applier",
  name: "Dependency Applier",
  instructions: "Apply the provided upgrade plan using tools and perform standard git operations.",
  tools: [repairTools[0]],
});

const verifier = agent({
  id: "verifier",
  name: "Repair Verifier",
  instructions: "Verify the repair using build and test tools. If verification fails, signal for rollback.",
  tools: [repairTools[1]],
});

export const repairAgents = [applier, verifier];

export const dependencyRepairTeam = defineTeam({
  name: "Dependency Repair Team",
  agents: repairAgents,
  handoff: "previous",
});
