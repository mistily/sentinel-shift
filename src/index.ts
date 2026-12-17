/**
 * Sentinel Shift: Main Orchestrator.
 */
import { createOmega } from "@future-agi/omega-core";
import { dependencyInvestigator } from "./investigator";
import { dependencyRepairTeam } from "./repairer";

const omega = createOmega({
  agents: [dependencyInvestigator],
  // Durable settings would go here in a full Omega integration
});

async function runSentinelShift() {
  console.log("Sentinel Shift starting...");
  
  // 1. Investigation
  const investigationRun = await omega.runWorkflow(dependencyInvestigator, "Check dependencies");
  console.log("Investigation complete:", investigationRun.output);
  
  // 2. Repair (Simplified orchestration for demo)
  const repairRun = await omega.runWorkflow(dependencyRepairTeam, investigationRun.output);
  console.log("Repair complete:", repairRun.output);
}

runSentinelShift().catch(console.error);
