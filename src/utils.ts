/**
 * Sentinel Shift: Utilities for shell operations.
 */
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export const execAsync = promisify(exec);

export async function logExecution(step: string, data: any) {
  const logPath = join("runs", `run-${Date.now()}.jsonl`);
  await writeFile(logPath, JSON.stringify({ step, timestamp: new Date().toISOString(), data }) + "\n", { flag: "a" });
}

export async function runNpmOutdated() {
  try {
    const { stdout } = await execAsync("npm outdated --json");
    return JSON.parse(stdout);
  } catch (error: any) {
    if (error.stdout) return JSON.parse(error.stdout);
    return {};
  }
}

export async function runNpmAudit() {
  try {
    const { stdout } = await execAsync("npm audit --json");
    return JSON.parse(stdout);
  } catch (error: any) {
    if (error.stdout) return JSON.parse(error.stdout);
    return { vulnerabilities: {} };
  }
}
