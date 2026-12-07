// What's new, shown by itself: on the first load of a newer Gamma version
// that brought a feature, Help opens on its What's new view, once for the
// account. When it decides is docs/dev/help.md "What's new" (**When**).
import { useEffect, useRef } from "react";
import { helpBus } from "./helpBus.js";
import { whatsNewDecision } from "./whatsNew.js";

// After the guide has settled: the deck or a resumed setup guide first.
const AFTER_SETTLED_MS = 600;

export function useWhatsNew({ guide, version, seen, setSeen, ready, allowed, suggest }) {
  const latest = useRef(null);
  latest.current = { guide, seen, setSeen, suggest };
  const decided = useRef(false);
  const settled = !!guide?.settled;
  useEffect(() => {
    if (decided.current || !allowed || !ready || !settled || !version) return undefined;
    const timer = setTimeout(() => {
      decided.current = true;
      // The topics come with Help's lazy chunk, not the first screen's.
      import("./topics.js").then(({ TOPICS }) => {
        const now = latest.current;
        const { entries, record } = whatsNewDecision(TOPICS, now.seen, version);
        if (entries.length && now.suggest && !now.guide?.offer?.welcome) {
          if (!now.guide?.claimLoad?.()) return;
          helpBus.showNews(now.seen);
        }
        if (record) now.setSeen(record);
      }).catch(() => {});
    }, AFTER_SETTLED_MS);
    return () => clearTimeout(timer);
  }, [allowed, ready, settled, version]);
}
