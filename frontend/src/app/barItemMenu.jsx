// A bar item's own choices as menu rows (docs/dev/settings.md "Bars: order
// and modes"), the same wherever its menu opens: App's right-click on a
// top bar button and Settings' tile menu (settings/BarConfigurator.jsx).
// An item shown that has more than one way to show (the sync pill's
// Synced pages and Every page; Background tasks' and the Inbox's Always
// and their auto) has a radio row per shown mode under Show, in the bar's
// one order; one offering places a radio row per place under While side
// by side. A hidden item has none: showing it is a move of the bar's own.
// Each row stores the layout at once and closes the menu.
import { CheckIcon } from "../shared/ui/Icons";
import { MenuGroup, MenuItem } from "../shared/ui/Menus";
import { t } from "../shared/i18n/i18n.js";

// `value` the bar's preference, `onChange` its setter, `places` false
// where the caller offers the places another way (Settings' side-by-side
// preview, whose zones are the places).
export function barItemRows({ bar, value, id, onChange, close, places = true }) {
  const x = bar.item(id);
  const layout = bar.read(value);
  const mode = layout.modes[id];
  if (!x || mode === "hidden") return [];
  const radio = (key, on, label, tip, next) => (
    <MenuItem key={key} role="menuitemradio" aria-checked={on} title={tip ? t(tip) : undefined}
      trailing={on ? <CheckIcon size={14} className="ctxMenuCheck" /> : null}
      onClick={() => { close?.(); onChange(next); }}>{t(label)}</MenuItem>
  );
  const shown = bar.modesOf(x).filter((m) => m !== "hidden");
  const where = places ? bar.placesOf(x) : null;
  return [
    shown.length > 1 ? (
      <MenuGroup key="modes" label={t("Show")}>
        {shown.map((m) => radio(m, mode === m, bar.modeLabel(x, m), bar.modeTip(x, m), bar.setMode(layout, id, m)))}
      </MenuGroup>
    ) : null,
    where ? (
      <MenuGroup key="places" label={t("While side by side")}>
        {where.map((p) => radio(p, layout.places[id] === p, bar.placeLabel(p), bar.placeTip(p), bar.setPlace(layout, id, p)))}
      </MenuGroup>
    ) : null,
  ].filter(Boolean);
}
