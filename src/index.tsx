import { Action, ActionPanel, Color, Icon, List, LocalStorage, Toast, closeMainWindow, getPreferenceValues, open, showToast } from "@raycast/api";
import { useCallback, useEffect, useState } from "react";
import { AccessibilityError, Profile, activateProfile, ensureSafariRunning, listProfiles, openProfileWindow } from "./safari";

const CACHE_KEY = "profiles";
const ACCESSIBILITY_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";

type Preferences = { closeAfterAction: boolean };

export default function Command() {
  const { closeAfterAction } = getPreferenceValues<Preferences>();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [needsAccessibility, setNeedsAccessibility] = useState(false);
  const [error, setError] = useState<string>();

  const refresh = useCallback(async () => {
    try {
      await ensureSafariRunning();
      const fresh = await listProfiles();
      setProfiles(fresh);
      setNeedsAccessibility(false);
      setError(undefined);
      await LocalStorage.setItem(CACHE_KEY, JSON.stringify(fresh.map(({ openWindowTitle: _drop, ...rest }) => rest)));
    } catch (caught) {
      if (caught instanceof AccessibilityError) {
        setNeedsAccessibility(true);
      } else {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Paint the cached list first so the palette is never empty while AppleScript runs.
    LocalStorage.getItem<string>(CACHE_KEY)
      .then((cached) => {
        if (cached) setProfiles((current) => (current.length > 0 ? current : JSON.parse(cached)));
      })
      .catch(() => undefined)
      .finally(refresh);
  }, [refresh]);

  const perform = useCallback(
    async (profile: Profile, action: "focus" | "open") => {
      try {
        if (closeAfterAction) await closeMainWindow({ clearRootSearch: true });
        if (action === "focus") {
          await activateProfile(profile);
        } else {
          await openProfileWindow(profile);
        }
        if (!closeAfterAction) await refresh();
      } catch (caught) {
        await showToast({
          style: Toast.Style.Failure,
          title: action === "focus" ? `Could not switch to ${profile.name}` : `Could not open ${profile.name}`,
          message: caught instanceof Error ? caught.message : String(caught),
        });
      }
    },
    [closeAfterAction, refresh],
  );

  if (needsAccessibility) {
    return (
      <List>
        <List.EmptyView
          icon={Icon.Lock}
          title="Accessibility access required"
          description="Reading Safari's profile menu needs Accessibility. Grant it, then run the command again."
          actions={
            <ActionPanel>
              <Action title="Open Accessibility Settings" icon={Icon.Gear} onAction={() => open(ACCESSIBILITY_SETTINGS)} />
              <Action title="Try Again" icon={Icon.ArrowClockwise} onAction={refresh} />
            </ActionPanel>
          }
        />
      </List>
    );
  }

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search Safari profiles…">
      <List.EmptyView
        icon={Icon.Window}
        title={error ? "Could not read Safari's profiles" : "No Safari profiles found"}
        description={error ?? "Safari only shows a profile menu once you have created profiles in Safari Settings."}
        actions={
          <ActionPanel>
            <Action title="Refresh" icon={Icon.ArrowClockwise} onAction={refresh} />
          </ActionPanel>
        }
      />
      {profiles.map((profile) => {
        const isOpen = Boolean(profile.openWindowTitle);
        const focus = (
          <Action title={`Switch to ${profile.name} Window`} icon={Icon.Window} onAction={() => perform(profile, "focus")} />
        );
        const openNew = (
          <Action
            title={`New ${profile.name} Window`}
            icon={Icon.PlusTopRightSquare}
            shortcut={{ modifiers: ["cmd"], key: "return" }}
            onAction={() => perform(profile, "open")}
          />
        );
        return (
          <List.Item
            key={profile.menuItemName}
            icon={{ source: Icon.Globe, tintColor: isOpen ? Color.Green : Color.SecondaryText }}
            title={profile.name}
            subtitle={profile.openWindowTitle?.slice(profile.name.length + 3)}
            accessories={isOpen ? [{ tag: { value: "Open", color: Color.Green } }] : []}
            actions={
              <ActionPanel>
                <ActionPanel.Section>
                  {isOpen ? focus : null}
                  {openNew}
                </ActionPanel.Section>
                <ActionPanel.Section>
                  <Action
                    title="Refresh"
                    icon={Icon.ArrowClockwise}
                    shortcut={{ modifiers: ["cmd"], key: "r" }}
                    onAction={refresh}
                  />
                </ActionPanel.Section>
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}
