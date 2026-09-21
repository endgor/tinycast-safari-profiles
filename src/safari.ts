import { execFile } from "child_process";
import { existsSync, readdirSync } from "fs";

const SAFARI_FRAMEWORK_RESOURCES =
  "/System/Volumes/Preboot/Cryptexes/OS/System/Library/PrivateFrameworks/Safari.framework/Versions/A/Resources";

/** Safari's File menu is always the third menu bar item: Apple, Safari, File. */
const FILE_MENU_INDEX = 3;

/** Safari titles profile windows "<Profile> — <Page>" (em dash, U+2014). */
const TITLE_SEPARATOR = " — ";

export class AccessibilityError extends Error {}
export class SafariError extends Error {}

export type Profile = {
  /** Display name, e.g. "Work". */
  name: string;
  /** Raw menu item title, e.g. "New Work Window" — what we click. */
  menuItemName: string;
  /** 1-based index of the parent menu item inside the File menu. */
  parentIndex: number;
  /** Title of an open window belonging to this profile, if any. */
  openWindowTitle?: string;
};

function run(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/osascript", ["-e", script], { timeout: 20_000 }, (error, stdout, stderr) => {
      if (error) {
        const message = `${stderr || ""}${error.message || ""}`;
        if (message.includes("assistive access") || message.includes("-1719")) {
          reject(new AccessibilityError(message.trim()));
        } else {
          reject(new SafariError((stderr || error.message).trim()));
        }
        return;
      }
      resolve(stdout.replace(/\n$/, ""));
    });
  });
}

function plutilJson(path: string): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    execFile("/usr/bin/plutil", ["-convert", "json", "-o", "-", path], { maxBuffer: 32 << 20 }, (error, stdout) => {
      if (error) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        resolve({});
      }
    });
  });
}

function asString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

async function preferredLanguages(): Promise<string[]> {
  const raw = await new Promise<string>((resolve) => {
    execFile("/usr/bin/defaults", ["read", "-g", "AppleLanguages"], (error, stdout) => {
      resolve(error ? "" : stdout);
    });
  });
  return [...raw.matchAll(/"?([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*)"?\s*,?\s*$/gm)].map((m) => m[1]);
}

/**
 * The per-profile menu item title is Safari's own localized "New %@ Window",
 * which differs structurally per language ("Nytt %@-fönster", "Neues Fenster „%@“").
 */
async function profileTitleFormat(): Promise<string | undefined> {
  const available = new Set(
    existsSync(SAFARI_FRAMEWORK_RESOURCES)
      ? readdirSync(SAFARI_FRAMEWORK_RESOURCES).filter((n) => n.endsWith(".lproj"))
      : [],
  );

  const candidates: string[] = [];
  for (const language of [...(await preferredLanguages()), "en"]) {
    const exact = `${language.replace(/-/g, "_")}.lproj`;
    const base = `${language.split(/[-_]/)[0]}.lproj`;
    for (const name of [exact, base]) {
      if (available.has(name) && !candidates.includes(name)) candidates.push(name);
    }
  }

  for (const lproj of candidates) {
    const strings = await plutilJson(`${SAFARI_FRAMEWORK_RESOURCES}/${lproj}/Localizable.strings`);
    const format = strings["New %@ Window"];
    if (typeof format === "string" && format.includes("%@")) return format;
  }
  return undefined;
}

function formatToPattern(format: string): RegExp {
  const [before, after] = format.split("%@");
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escape(before)}(.+)${escape(after)}$`);
}

/**
 * Fallback when the localized format cannot be read: the profile name is whatever
 * the child title ("New Work Window") adds to its parent ("New Window").
 */
function nameByDiff(parentTitle: string, childTitle: string): string | undefined {
  let head = 0;
  while (head < parentTitle.length && head < childTitle.length && parentTitle[head] === childTitle[head]) head++;
  let tail = 0;
  while (
    tail < parentTitle.length - head &&
    tail < childTitle.length - head &&
    parentTitle[parentTitle.length - 1 - tail] === childTitle[childTitle.length - 1 - tail]
  ) {
    tail++;
  }
  const middle = childTitle.slice(head, childTitle.length - tail).replace(/^[\s\-–—_"'„“«»()[\]]+|[\s\-–—_"'„“«»()[\]]+$/g, "");
  return middle.length > 0 ? middle : undefined;
}

export async function ensureSafariRunning(): Promise<void> {
  // A freshly launched Safari has a menu bar before its menus are populated,
  // so wait for the File menu itself rather than for the bar.
  const result = await run(`
tell application "Safari" to launch
tell application "System Events"
  repeat 60 times
    try
      if (count of menu items of menu 1 of menu bar item ${FILE_MENU_INDEX} of menu bar 1 of process "Safari") > 0 then return "ok"
    end try
    delay 0.25
  end repeat
end tell
return "timeout"`);
  if (result !== "ok") throw new SafariError("Safari did not finish launching.");
}

async function readFileMenuSubmenus(): Promise<Map<number, { parentTitle: string; children: string[] }>> {
  // Walking every File menu item costs an Apple Event round trip each (~2s).
  // "New Window" is item 1 in every Safari build, so try that submenu directly first.
  const direct = await run(`
set acc to {}
tell application "System Events" to tell process "Safari"
  set parent to menu item 1 of menu 1 of menu bar item ${FILE_MENU_INDEX} of menu bar 1
  set pName to name of parent
  if pName is missing value then set pName to ""
  set acc to acc & {"#1" & tab & pName}
  set subNames to name of every menu item of menu 1 of parent
  repeat with k from 1 to (count of subNames)
    set s to item k of subNames
    if s is not missing value then set acc to acc & {">" & s}
  end repeat
end tell
set AppleScript's text item delimiters to linefeed
return acc as text`).catch(() => "");

  if (direct.includes("\n")) return parseSubmenus(direct);

  const full = await run(`
set acc to {}
tell application "System Events" to tell process "Safari"
  set fm to menu 1 of menu bar item ${FILE_MENU_INDEX} of menu bar 1
  repeat with i from 1 to (count of menu items of fm)
    set mi to menu item i of fm
    if (count of menus of mi) > 0 then
      set pName to name of mi
      if pName is missing value then set pName to ""
      set acc to acc & {"#" & i & tab & pName}
      set subNames to name of every menu item of menu 1 of mi
      repeat with k from 1 to (count of subNames)
        set s to item k of subNames
        if s is not missing value then set acc to acc & {">" & s}
      end repeat
    end if
  end repeat
end tell
set AppleScript's text item delimiters to linefeed
return acc as text`);
  return parseSubmenus(full);
}

function parseSubmenus(raw: string): Map<number, { parentTitle: string; children: string[] }> {
  const groups = new Map<number, { parentTitle: string; children: string[] }>();
  let current: { parentTitle: string; children: string[] } | undefined;
  for (const line of raw.split("\n")) {
    const header = line.match(/^#(\d+)\t(.*)$/);
    if (header) {
      current = { parentTitle: header[2], children: [] };
      groups.set(Number(header[1]), current);
    } else if (line.startsWith(">") && current) {
      current.children.push(line.slice(1));
    }
  }
  return groups;
}

export async function listProfiles(): Promise<Profile[]> {
  const [groups, format, openTitles] = await Promise.all([
    readFileMenuSubmenus(),
    profileTitleFormat(),
    listWindowTitles(),
  ]);

  const pattern = format ? formatToPattern(format) : undefined;
  let best: Profile[] = [];

  for (const [parentIndex, group] of groups) {
    const candidates: Profile[] = [];
    for (const child of group.children) {
      const name = pattern?.exec(child)?.[1] ?? nameByDiff(group.parentTitle, child);
      if (name) candidates.push({ name, menuItemName: child, parentIndex });
    }
    // The real profile submenu is the one where every entry parses as "New <name> Window".
    if (candidates.length === group.children.length && candidates.length > best.length) {
      best = candidates;
    }
  }

  const openByProfile = new Map<string, string>();
  for (const title of openTitles) {
    const index = title.indexOf(TITLE_SEPARATOR);
    if (index > 0) {
      const profile = title.slice(0, index);
      if (!openByProfile.has(profile)) openByProfile.set(profile, title);
    }
  }

  return best.map((profile) => ({ ...profile, openWindowTitle: openByProfile.get(profile.name) }));
}

async function listWindowTitles(): Promise<string[]> {
  const raw = await run(`
set acc to {}
tell application "System Events" to tell process "Safari"
  repeat with w in (every window)
    set t to title of w
    if t is not missing value then set acc to acc & {t}
  end repeat
end tell
set AppleScript's text item delimiters to linefeed
return acc as text`);
  return raw.split("\n").filter((line) => line.length > 0);
}

export async function focusProfileWindow(profile: Profile): Promise<void> {
  const prefix = asString(profile.name + TITLE_SEPARATOR);
  await run(`
tell application "System Events" to tell process "Safari"
  set hit to missing value
  repeat with w in (every window)
    set t to title of w
    if t is not missing value and t starts with ${prefix} then
      set hit to w
      exit repeat
    end if
  end repeat
  if hit is missing value then error "NO_WINDOW" number 1000
  perform action "AXRaise" of hit
end tell
tell application "Safari" to activate`);
}

export async function openProfileWindow(profile: Profile): Promise<void> {
  await run(`
tell application "Safari" to activate
${clickProfileItem(profile)}`);
}

/** Addresses the submenu item directly — no menu walk, so this is one Apple Event, not thirty. */
function clickProfileItem(profile: Profile): string {
  return `tell application "System Events" to tell process "Safari"
  repeat 60 times
    try
      click menu item ${asString(profile.menuItemName)} of menu 1 of menu item ${profile.parentIndex} of menu 1 of menu bar item ${FILE_MENU_INDEX} of menu bar 1
      return "opened"
    on error
      delay 0.25
    end try
  end repeat
end tell
error "MENU_UNAVAILABLE" number 1001`;
}

/**
 * Focus the profile's window if it has one, otherwise open a new one — in a single
 * osascript call, with no profile discovery. This is the hot path for the per-profile commands.
 */
export async function activateProfile(profile: Profile): Promise<"focused" | "opened"> {
  const prefix = asString(profile.name + TITLE_SEPARATOR);
  const result = await run(`
tell application "Safari" to launch
set hit to missing value
tell application "System Events"
  tell process "Safari"
    try
      repeat with w in (every window)
        set t to title of w
        if t is not missing value and t starts with ${prefix} then
          set hit to w
          exit repeat
        end if
      end repeat
    end try
  end tell
end tell
if hit is not missing value then
  tell application "System Events" to perform action "AXRaise" of hit
  tell application "Safari" to activate
  return "focused"
end if
tell application "Safari" to activate
${clickProfileItem(profile)}`);
  return result === "focused" ? "focused" : "opened";
}
