/**
 * Sentinel Shift: Main Orchestrator.
 */
import { createOmega } from "@future-agi/omega-core";
import { dependencyInvestigator } from "./investigator.ts";
import { logExecution } from "./utils.ts";

async function runSentinelShift() {
  console.log("Sentinel Shift starting...");
  
  const omega = createOmega({ agents: [dependencyInvestigator] });
  const result = await omega.runWorkflow(dependencyInvestigator, "Check dependencies");
  
  await logExecution("INVESTIGATION", result.output);
  console.log("Investigation complete.");
}

runSentinelShift().catch(console.error);
