// The ⋯ at the end of a bar whose hidden items apply here (docs/dev/
// settings.md "Bars: order and modes"): the viewer strip's and the page
// header's. A press opens its menu (useMenuTrigger, beside the button for
// the strip, `side` "end"): the hidden items' rows, which `rows(close,
// button)` gives (a row that opens a popover anchors it on the button),
// then Customize…, Settings → Toolbars at the bar's section. The button
// going (its items back on the bar) takes its menu along.
import React from "react";
import { MoreIcon, SettingsIcon } from "../shared/ui/Icons";
import { ContextMenu, MenuDivider, MenuItem, useMenuTrigger } from "../shared/ui/Menus";
import { t } from "../shared/i18n/i18n.js";

export function BarMore({ label, rows, onCustomize, side = "below", className = "" }) {
  const { kind, trigger, menu, close } = useMenuTrigger({ side });
  const ref = React.useRef(null);
  return (
    <>
      <button type="button" ref={ref} className={`${className}${kind ? " modeActive" : ""}`} title={label} aria-label={label} {...trigger("more")}>
        <MoreIcon size={16} />
      </button>
      {menu ? (
        <ContextMenu {...menu} aria-label={label}>
          {rows(close, ref.current)}
          <MenuDivider />
          <MenuItem icon={SettingsIcon} onClick={() => { close(); onCustomize(); }}>{t("Customize…")}</MenuItem>
        </ContextMenu>
      ) : null}
    </>
  );
}
