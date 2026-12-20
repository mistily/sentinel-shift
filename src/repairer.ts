// Preparation and audit comparison only. No package installation or merge.
import { agent, tool } from "@future-agi/omega-sdk";
import { defineTeam } from "@future-agi/omega-core";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
async function git(...args: string[]) {
  const { stdout } = await run("git", args, {
    cwd: root, shell: false, windowsHide: true, timeout: 60000, encoding: "utf8"
  });
  return stdout.trim();
}

export async function prepareWorktree() {
  const top = await git("rev-parse", "--show-toplevel");
  if (await realpath(top) !== await realpath(root)) throw new Error("Unexpected Git root");
  const dirty = await git("status", "--porcelain", "--untracked-files=normal", "--", "sentinel-test");
  if (dirty) throw new Error("Review uncommitted sentinel-test changes before preparing a worktree.");
  const base = await git("rev-parse", "--verify", "HEAD");
  await git("cat-file", "-e", base + ":sentinel-test/package-lock.json");
  const worktree = await mkdtemp(join(dirname(root), "sentinel-trial-"));
  await git("worktree", "add", "--detach", worktree, base);
  return { worktree, base, status: "prepared" };
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected an npm audit object");
  }
  return value as Record<string, unknown>;
}
function audit(raw: unknown) {
  if (typeof raw !== "string") throw new Error("Expected npm audit JSON text");
  const report = object(JSON.parse(raw));
  if (report.error || report.auditReportVersion !== 2) throw new Error("Invalid npm audit v2 report");
  const counts = object(object(report.metadata).vulnerabilities);
  const entries = Object.entries(object(report.vulnerabilities));
  const levels = ["info", "low", "moderate", "high", "critical"];
  const risks = new Map<string, number>();
  for (const [name, entry] of entries) {
    const severity = object(entry).severity;
    const rank = typeof severity === "string" ? levels.indexOf(severity) : -1;
    if (rank < 0 || !name) throw new Error("Invalid vulnerability entry");
    risks.set(name, rank);
  }
  const total = counts.total;
  if (total !== risks.size) throw new Error("Inconsistent audit total");
  const ranks = [...risks.values()];
  levels.forEach((level, i) => {
    if (counts[level] !== ranks.filter(rank => rank === i).length) {
      throw new Error("Inconsistent audit severity counts");
    }
  });
  return { total, risks };
}

export function compareAudits(before: unknown, after: unknown) {
  const b = audit(before);
  const a = audit(after);
  const resolved = [...b.risks.keys()].filter(name => !a.risks.has(name));
  const regressions = [...a.risks.keys()].filter(name =>
    (a.risks.get(name) ?? -1) > (b.risks.get(name) ?? -1));
  return { before: b.total, after: a.total, resolved, regressions,
    improved: a.total < b.total && regressions.length === 0 };
}

const prepare = tool({
  name: "prepare_worktree",
  description: "Prepare a detached checkout of the committed fixture.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  execute: async () => prepareWorktree()
});
const compare = tool({
  name: "compare_audits",
  description: "Compare two complete npm audit v2 JSON reports. No repair approval.",
  inputSchema: { type: "object", additionalProperties: false,
    properties: { before: { type: "string" }, after: { type: "string" } },
    required: ["before", "after"] },
  execute: async ({ before, after }) => compareAudits(before, after)
});
const applier = agent({
  id: "applier", name: "Worktree preparation",
  instructions: "Call prepare_worktree once. Report the path and base commit or the error. No upgrade is performed.",
  tools: [prepare]
});
const verifier = agent({
  id: "verifier", name: "Audit comparison",
  instructions: "Use compare_audits only with two supplied npm audit reports. If absent, report pending evidence. Never invent results or approve repairs.",
  tools: [compare]
});
export const repairAgents = [applier, verifier];
export const dependencyRepairTeam = defineTeam({
  name: "Dependency Repair Team", agents: repairAgents, handoff: "previous"
});
