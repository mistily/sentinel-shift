/**
 * Dependency Repairer: Team of agents to apply and verify repairs.
 */
import { agent, tool } from "@future-agi/omega-sdk";
import { defineTeam } from "@future-agi/omega-core";
import { QuotaScheduler } from "./quota-scheduler.mjs";
import { execAsync } from "./utils.ts";

const repairTools = [
  tool({
    name: "compare_audits",
    description: "Compare before and after npm audit reports.",
    inputSchema: { type: "object", properties: { before: { type: "string" }, after: { type: "string" } }, required: ["before", "after"] },
    execute: async ({ before, after }) => {
      const b = JSON.parse(before);
      const a = JSON.parse(after);
      return { improved: a.vulnerabilitiesCount < b.vulnerabilitiesCount };
    },
  }),
  tool({
    name: "prepare_worktree",
    description: "Create an isolated git worktree for safe experiments.",
    inputSchema: { type: "object", properties: { branch: { type: "string" } }, required: ["branch"] },
    execute: async ({ branch }) => {
      const worktree = `runs/worktree-${Date.now()}`;
      await execAsync(`git worktree add ${worktree} ${branch}`);
      return { worktree };
    },
  }),
  tool({
    name: "safe_exec",
    description: "Execute a command safely in a target directory.",
    inputSchema: { type: "object", properties: { cmd: { type: "string" }, dir: { type: "string" } }, required: ["cmd", "dir"] },
    execute: async ({ cmd, dir }) => {
      return await execAsync(cmd, { cwd: dir });
    },
  }),
  tool({
    name: "generate_morning_report",
    description: "Generates a morning report from runs.",
    inputSchema: { type: "object", properties: {}, required: [] },
    execute: async () => {
      // Logic for reading runs folder and summarizing
      return { report: "Morning report generated." };
    },
  }),
];

const applier = agent({
  id: "applier",
  name: "Dependency Applier",
  instructions: "Use prepare_worktree to isolate work, then apply_upgrade to apply changes.",
  tools: [repairTools[0], repairTools[1]],
});

const verifier = agent({
  id: "verifier",
  name: "Repair Verifier",
  instructions: "Use verify_repair to check changes. Signal for rollback if verification fails.",
  tools: [repairTools[2]],
});

export const repairAgents = [applier, verifier];

export const dependencyRepairTeam = defineTeam({
  name: "Dependency Repair Team",
  agents: repairAgents,
  handoff: "previous",
});
