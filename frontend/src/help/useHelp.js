// App's owner of the Help panel (docs/dev/help.md): the store is helpBus,
// which a (?) anywhere writes to; this hook reads for App whether Help is
// open (the lazy mount, the guide's guideAvailable) and how to open it
// (the finish card, the account menu), and keeps the bus told whether App
// lays out as a phone, where Help is a full panel. App re-renders only as
// Help opens and closes, not on its every topic. The panel itself is
// HelpPanel, a lazy surface App mounts once Help first opens.
import { useEffect, useSyncExternalStore } from "react";
import { helpBus } from "./helpBus.js";

const isOpen = () => helpBus.getSnapshot().open;

export function useHelp({ isPhone = false } = {}) {
  const open = useSyncExternalStore(helpBus.subscribe, isOpen);
  useEffect(() => { helpBus.setPhone(isPhone); }, [isPhone]);
  return { isOpen: open, open: helpBus.open };
}
