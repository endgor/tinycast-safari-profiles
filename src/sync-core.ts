import { copyFileSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";

/** Every generated per-profile command is named `profile-<slug>`. */
export const PROFILE_COMMAND_PREFIX = "profile-";

/** The built command that every generated profile command is a copy of. */
export const TEMPLATE_COMMAND = "open-profile";

export function slugFor(profileName: string): string {
  return (
    PROFILE_COMMAND_PREFIX +
    profileName
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
  );
}

type Manifest = {
  commands: { name: string; title: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/**
 * Written into assets/ — the only subfolder Tinycast copies on install — so a per-profile
 * command can act without re-reading Safari's menus.
 */
export const PROFILE_INDEX_FILE = "assets/profiles.json";

export type ProfileEntry = { slug: string; name: string; menuItemName: string; parentIndex: number };

export type SyncResult = { synced: string[]; removed: string[] };

/**
 * Rewrites an extension directory so each Safari profile has its own command.
 * The manifest is read at install time, not at run time, so a profile can only reach
 * root search by existing as a real command — hence one copy of the template per profile.
 */
export function syncProfileCommands(directory: string, profiles: ProfileEntry[]): SyncResult {
  const wanted = new Map(profiles.map((profile) => [slugFor(profile.name), profile]));
  const manifestPath = join(directory, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;

  const removed: string[] = [];
  for (const file of readdirSync(directory)) {
    const commandName = file.replace(/\.js(\.map)?$/, "");
    if (file !== commandName && commandName.startsWith(PROFILE_COMMAND_PREFIX) && !wanted.has(commandName)) {
      rmSync(join(directory, file));
      if (!file.endsWith(".map")) removed.push(commandName);
    }
  }

  const template = join(directory, `${TEMPLATE_COMMAND}.js`);
  for (const commandName of wanted.keys()) {
    copyFileSync(template, join(directory, `${commandName}.js`));
  }

  manifest.commands = [
    ...manifest.commands.filter((command) => !command.name.startsWith(PROFILE_COMMAND_PREFIX)),
    ...[...wanted].map(([commandName, profile]) => ({
      name: commandName,
      title: profile.name,
      subtitle: "Safari Profile",
      description: `Focus the ${profile.name} Safari window, or open a new one if none is running.`,
      mode: "no-view",
    })),
  ];

  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(
    join(directory, PROFILE_INDEX_FILE),
    `${JSON.stringify([...wanted].map(([slug, profile]) => ({ ...profile, slug })), null, 2)}\n`,
  );
  return { synced: [...wanted.values()].map((profile) => profile.name), removed };
}
