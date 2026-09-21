#!/usr/bin/env node
// Post-build step: give the built extension one command per Safari profile,
// using the same code path the in-app "Sync Profile Commands" command uses.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "build");

if (!existsSync(join(target, "package.json"))) {
  console.error("build/ not found — run `npm run build` first.");
  process.exit(1);
}

const { ensureSafariRunning, listProfiles } = await import(join(root, "src/safari.ts"));
const { syncProfileCommands } = await import(join(root, "src/sync-core.ts"));

await ensureSafariRunning();
const profiles = await listProfiles();

if (profiles.length === 0) {
  console.error("No Safari profiles found. Built extension left unchanged.");
  process.exit(1);
}

const { synced } = syncProfileCommands(
  target,
  profiles.map(({ name, menuItemName, parentIndex }) => ({ slug: "", name, menuItemName, parentIndex })),
);
console.log(`synced ${synced.length} profile commands: ${synced.join(", ")}`);
