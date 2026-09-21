import { environment, showHUD } from "@raycast/api";
import { dirname } from "path";
import { AccessibilityError, ensureSafariRunning, listProfiles } from "./safari";
import { syncProfileCommands } from "./sync-core";

export default async function Command(): Promise<void> {
  try {
    await ensureSafariRunning();
    const profiles = await listProfiles();
    if (profiles.length === 0) {
      await showHUD("No Safari profiles found — nothing to sync");
      return;
    }

    // environment.assetsPath is <installed extension>/assets.
    const { synced, removed } = syncProfileCommands(
      dirname(environment.assetsPath),
      profiles.map(({ name, menuItemName, parentIndex }) => ({ slug: "", name, menuItemName, parentIndex })),
    );

    const tail = removed.length > 0 ? ` (removed ${removed.length})` : "";
    await showHUD(`Synced ${synced.length} profile commands: ${synced.join(", ")}${tail}`);
  } catch (caught) {
    if (caught instanceof AccessibilityError) {
      await showHUD("Accessibility access required to reach Safari's profile menu");
    } else {
      await showHUD(`Sync failed: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  }
}
