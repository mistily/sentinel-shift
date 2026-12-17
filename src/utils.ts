/**
 * Sentinel Shift: Utilities for shell operations.
 */
import { exec } from "node:child_process";
import { promisify } from "node:util";

export const execAsync = promisify(exec);

export async function runNpmOutdated() {
  try {
    const { stdout } = await execAsync("npm outdated --json");
    return JSON.parse(stdout);
  } catch (error: any) {
    // npm outdated exits with 1 if there are updates
    if (error.stdout) return JSON.parse(error.stdout);
    throw error;
  }
}

export async function runNpmAudit() {
  try {
    const { stdout } = await execAsync("npm audit --json");
    return JSON.parse(stdout);
  } catch (error: any) {
    // npm audit exits with 1 if vulnerabilities are found
    if (error.stdout) return JSON.parse(error.stdout);
    throw error;
  }
}
