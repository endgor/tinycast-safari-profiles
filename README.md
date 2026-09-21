# Safari Profiles

A Raycast extension — running in [Tinycast](https://tinycast.dev) — that lists your Safari profiles
and either jumps to a profile's existing window or opens a new one.

## How it works

Safari's AppleScript dictionary has no profile support at all, and the profile data on disk sits
behind TCC. So this goes through Accessibility instead:

| Step | Mechanism |
| --- | --- |
| List profiles | The submenu of **File → New Window** (`New <Profile> Window`) |
| Profile name from the menu title | Safari's own localized `"New %@ Window"` from `Safari.framework/…/Localizable.strings` |
| Decide whether a profile is open | Safari prefixes the window title: `<Profile> — <Page title>` |
| Open a new window | Click the submenu item |
| Focus an existing window | `perform action "AXRaise"` on the window with the matching title prefix |

The menu is addressed by index (`menu bar item 3` is always File) and the profile name comes from
Safari's own localization string, so it works regardless of system language. The format differs
structurally per locale — `Nytt %@-fönster`, `Neues Fenster „%@“` — so it is read rather than
guessed. If the format cannot be read, the name is derived from the difference between the parent
item (`New Window`) and the child item (`New Work Window`).

## Commands

| Command | Mode | What it does |
| --- | --- | --- |
| **Search Safari Profiles** | `view` | List every profile with its open/closed state |
| **Open Safari Profile** | `no-view` | Takes a profile name as an argument |
| **Sync Safari Profile Commands** | `no-view` | Regenerates one command per profile |
| One per profile | `no-view` | Generated, named after the profile |

The generated commands show up in root search under their own profile name, so the profile name
alone is enough to find them. Because they are real commands they can also carry their own hotkey
and alias — something list items in the `view` command cannot.

### Performance

Walking every item in the File menu costs one Apple Event round trip per item, about 2.2s. So no
profile command walks the menu at all:

- The sync writes `assets/profiles.json` with each profile's menu item name and index.
- A profile command reads that file (~1 ms) and makes **one** osascript call that either raises an
  existing window or clicks the menu item directly — roughly 250 ms end to end.
- Discovery is only paid on a cache miss, such as a new or renamed profile, and only once.

`Search Safari Profiles` also addresses the submenu directly through `menu item 1` instead of
looping, keeping the old walk as a fallback: 2.2s → ~190 ms.

### How the generation works

The manifest is read at install time, not at run time, so a profile can only reach root search by
existing as a real command. `open-profile.js` is therefore a template copied to `profile-<slug>.js`
once per profile. Every copy is byte-identical and works out which profile it is through
`environment.commandName`, so there is no generated source code to keep in sync.

[`src/sync-core.ts`](src/sync-core.ts) does the work, driven from two callers:

- **Sync Safari Profile Commands** — patches the installed extension in place, no terminal needed.
  It rewrites `assets/profiles.json` too.
- [`scripts/sync-profiles.mjs`](scripts/sync-profiles.mjs) — a post-build step that patches
  `build/`, so a fresh install already ships with its profile commands.

## Requirements

- macOS with Safari 17+ and at least two profiles created in Safari's settings.
- **Accessibility** for Tinycast (System Settings → Privacy & Security → Accessibility).
- **Automation** for System Events and Safari — macOS asks the first time a command runs.

No Full Disk Access needed.

## Build and install

```
npm install
npm run build     # ray build plus the post-build sync
```

Then point Tinycast at `build/`: **Settings → Extensions → Install → Add from folder**.

When you add or remove a Safari profile, running **Sync Safari Profile Commands** from the palette
is enough. The terminal is only needed if the code itself changed.

### Updating without losing favorites

**Do not uninstall first.** Run **Add from folder** on `build/` again, straight over the installed
version. `ExtensionCatalog.install` swaps the directory in place without going through
`uninstall()`, and only `uninstall()` fires `onDidUninstall` — the hook that tears down favorites,
aliases and hotkeys. The keys are `extension:safari-profiles/profile-<slug>`, so everything survives
as long as the extension and command names stay put.

Renaming a Safari profile changes its slug, which makes it a different command. A favorite on the
old name cannot be carried over.

A GitHub registry does not help here: the installer runs `node_modules/.bin/ray build` directly and
so skips `npm run build`, meaning the post-build sync never runs and the package ships with neither
the profile commands nor `assets/profiles.json`.

## Notes

- `npm run lint` complains about `author` because Raycast validates it against store usernames.
  Irrelevant for a local install.
- Private windows carry no profile prefix in their title and are never treated as profile windows.
- With only one profile Safari builds no submenu, so the list comes up empty.
- `ensureSafariRunning` waits for the File menu to have items rather than for the menu bar to
  exist — a freshly launched Safari otherwise answers before its menus are built.
- `assets/command-icon.png` is derived from the macOS Safari application icon.

## License

MIT
