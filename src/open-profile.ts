import { LaunchProps, environment, showHUD } from "@raycast/api";
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { AccessibilityError, Profile, activateProfile, listProfiles } from "./safari";
import { PROFILE_COMMAND_PREFIX, PROFILE_INDEX_FILE, ProfileEntry, slugFor } from "./sync-core";

/** The sync writes profiles.json so the hot path never has to walk Safari's menus. */
function readIndex(): ProfileEntry[] {
  try {
    return JSON.parse(readFileSync(join(dirname(environment.assetsPath), PROFILE_INDEX_FILE), "utf8"));
  } catch {
    return [];
  }
}

function pick(profiles: { name: string }[], commandName: string, requested?: string) {
  if (commandName.startsWith(PROFILE_COMMAND_PREFIX)) {
    return profiles.find((candidate) => slugFor(candidate.name) === commandName);
  }
  if (!requested) return undefined;
  const needle = requested.toLowerCase();
  return (
    profiles.find((candidate) => candidate.name.toLowerCase() === needle) ??
    profiles.find((candidate) => candidate.name.toLowerCase().startsWith(needle))
  );
}

/**
 * Serves two roles from one bundle: the argument-taking "Open Safari Profile" command,
 * and — copied to `profile-<slug>.js` by the sync — each per-profile command, which
 * identifies itself through `environment.commandName`.
 */
export default async function Command(props: LaunchProps<{ arguments: { profile?: string } }>): Promise<void> {
  const commandName = environment.commandName;
  const requested = props?.arguments?.profile?.trim();

  try {
    const cached = pick(readIndex(), commandName, requested) as Profile | undefined;
    if (cached) {
      await activateProfile(cached);
      return;
    }

    // Cache miss: a renamed or brand new profile. Pay for discovery once and say so.
    const profiles = await listProfiles();
    if (profiles.length === 0) {
      await showHUD("No Safari profiles found");
      return;
    }
    const profile = pick(profiles, commandName, requested) as Profile | undefined;
    if (!profile) {
      const known = profiles.map((candidate) => candidate.name).join(", ");
      await showHUD(requested ? `No Safari profile matches “${requested}” — have: ${known}` : `Pick a profile: ${known}`);
      return;
    }
    await activateProfile(profile);
  } catch (caught) {
    if (caught instanceof AccessibilityError) {
      await showHUD("Accessibility access required to reach Safari's profile menu");
    } else {
      await showHUD(caught instanceof Error ? caught.message : String(caught));
    }
  }
}
