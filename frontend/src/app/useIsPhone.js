// Whether the window takes the compact layout ("phone" in the code), which
// App draws as `.phoneUI` (docs/dev/ipad.md "Layout by orientation").
import { useEffect, useState } from "react";
import { isTextField } from "../shared/lib/hotkeys.js";

// Below 700px the desktop dock system is unusable, so the workspace switches
// to a single full-width panel with a bottom tab bar. The second clause keeps
// a rotated (landscape) phone in it — the width crosses 700px but a touch
// device that short is still a phone, and flipping to the desktop docks
// mid-rotation is jarring. The third gives a tablet held upright the same
// shell: two docks squeezed into 820px leave ~200px columns, while a
// full-width reader with full-screen Notes and Chat fits; turning it to
// landscape brings the docks back.
// ui-allow-start pointer-kind: the layout follows the screen (ui-design.md, Device questions)
const PHONE_MQ = "(max-width: 700px), (pointer: coarse) and (max-height: 500px), "
  + "(pointer: coarse) and (orientation: portrait) and (max-width: 1024px)";
// ui-allow-end
// A browser that declares itself mobile gets the phone layout regardless of
// the viewport numbers. "Request desktop site" flips this flag along with the
// UA, so it stays the escape hatch back to the desktop docks. Android tablets
// ("Android" without "Mobile") and iPads (desktop-class UA) are not phones:
// they get the compact layout only while upright, from PHONE_MQ.
const UA_MOBILE = navigator.userAgentData?.mobile
  ?? /iPhone|iPod|Android.+Mobile|Mobile.+Android/i.test(navigator.userAgent);

// The layout follows the window, but not an on-screen keyboard that takes
// room from it: the Android app's frame ends above a docked keyboard
// (docs/dev/android.md "The shell"), and a browser that resizes its content
// for one does the same. Upright, a tablet is then wider than tall; in
// landscape, shorter than a phone. Swapping the layout would unmount the
// field being typed into, and its keyboard would go with it. So a window
// that loses height at the same width while a field has the focus keeps
// the layout until its height comes back or its width changes (a turn, a
// resized window), even once the field has let the focus go.
export function useIsPhone() {
  const [mqPhone, setMqPhone] = useState(() => window.matchMedia(PHONE_MQ).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_MQ);
    let decided = { width: window.innerWidth, height: window.innerHeight };
    let keyboard = false;
    const apply = () => {
      const { innerWidth: width, innerHeight: height } = window;
      keyboard = width === decided.width && height < decided.height
        && (keyboard || isTextField(document.activeElement));
      if (keyboard) return;
      decided = { width, height };
      setMqPhone(mq.matches);
    };
    mq.addEventListener("change", apply);
    window.addEventListener("resize", apply);
    return () => {
      mq.removeEventListener("change", apply);
      window.removeEventListener("resize", apply);
    };
  }, []);
  return UA_MOBILE || mqPhone;
}
