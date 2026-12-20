import { agent, tool } from "@future-agi/omega-sdk";
import { runNpmOutdated, runNpmAudit } from "./utils.ts";

const dependencyStatus = tool({
  name: "get_dependency_status",
  description: "Get outdated and vulnerable npm dependencies.",
  inputSchema: {
    type: "object",
    properties: {},
    additionalProperties: false
  },

  execute: async () => {
    const [outdated, audit] = await Promise.all([
      runNpmOutdated(),
      runNpmAudit()
    ]);

    return {
      outdated,
      audit,
      timestamp: new Date().toISOString()
    };
  }
});

export const dependencyInvestigator = agent({
  id: "investigator",
  name: "Dependency Investigator",
  instructions: `
    Inspect npm dependencies using get_dependency_status.
    Prioritize security vulnerabilities.
    Recommend compatible upgrades.
    Produce a structured upgrade plan.
    Never modify files.
  `,
  tools: [dependencyStatus]
});