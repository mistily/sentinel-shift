import { jsonObjectSchema, tool } from "@future-agi/omega-core";

export const repairerTools = [
  tool({
    name: "apply_upgrade",
    description: "Apply a dependency upgrade in an isolated worktree.",
    inputSchema: jsonObjectSchema({
      package: { type: "string" },
      version: { type: "string" }
    }, { required: ["package", "version"] }),
    async execute(input, context) {
      const { package: pkg, version } = input;
      try {
        await context.shell(`git worktree add ../${pkg}-${version} HEAD`, {
          description: `Create worktree for ${pkg}@${version}`
        });
        await context.shell(`npm install ${pkg}@${version}`, {
          description: `Upgrade ${pkg} to ${version}`,
          workdir: `../${pkg}-${version}`
        });
        return { status: "success", path: `../${pkg}-${version}` };
      } catch (e) {
        return { status: "failed", error: String(e) };
      }
    }
  })
];
