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
      // Logic for model request via scheduler would go here if needed.
      const [outdated, audit] = await Promise.all([runNpmOutdated(), runNpmAudit()]);
      return { outdated, audit };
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
