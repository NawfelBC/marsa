// Placeholder for commands whose implementation belongs to a later milestone (see docs/11-milestones.md).
// Fails loudly so nobody mistakes a placeholder for a passing check.
const [command, milestone] = process.argv.slice(2);
process.stderr.write(`pnpm ${command} is not implemented yet: it arrives in milestone ${milestone}.\n`);
process.exit(2);
