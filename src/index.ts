/**
 * Sentinel Shift: Main Orchestrator.
 */
import { createOmega } from "@future-agi/omega-core";
import { QuotaScheduler } from "./quota-scheduler.mjs";
import { dependencyInvestigator } from "./investigator.ts";
import { logExecution } from "./utils.ts";

async function runSentinelShift() {
  console.log("Sentinel Shift starting...");
  
  const scheduler = await QuotaScheduler.open({ stateFile: 'runs/quota.json', providerScope: 'gemini' });
  
  const omega = createOmega({ agents: [dependencyInvestigator] });
  const result = await omega.runWorkflow(dependencyInvestigator, "Check dependencies", { scheduler });
  
  await logExecution("INVESTIGATION", result.output);
  console.log("Investigation complete.");
  await scheduler.close();
}

runSentinelShift().catch(console.error);
