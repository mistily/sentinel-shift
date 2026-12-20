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
  const result = await omega.run("investigator", "Check dependencies");
  
  await logExecution("INVESTIGATION", {
  runId: result.id,
  agentId: result.agentId,
  content: result.content,
  traceId: result.traceId,
  usage: result.usage,
  stopReason: result.stopReason
});
  console.log("Investigation complete.");
  await scheduler.close();
}

runSentinelShift().catch(console.error);
