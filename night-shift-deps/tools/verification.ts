import { jsonObjectSchema, tool } from "@future-agi/omega-core";

export const verificationTools = [
  tool({
    name: "run_regression_tests",
    description: "Run regression tests for the upgraded package.",
    inputSchema: jsonObjectSchema({ workdir: { type: "string" } }, { required: ["workdir"] }),
    async execute(input, context) {
      try {
        await context.shell("npm test", {
          description: "Run regression tests",
          workdir: input.workdir
        });
        return { status: "passed" };
      } catch (e) {
        return { status: "failed", error: String(e) };
      }
    }
  })
];
