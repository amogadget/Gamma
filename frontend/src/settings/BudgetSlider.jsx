// A text budget read in pages (Settings › Chat › What a message reads): a
// log-scaled slider (settings/charBudget.js), the budget in pages beside it
// in a readout of one width, so every track in a card starts and ends in
// the same column, and the exact characters in the kit's UnitInput, which
// takes any number and commits on blur or Enter, so the clamp never fights
// a half-typed number (grabbing the slider blurs it, committing first).
// The slider says the pages and the characters to a screen reader, and
// both controls are named by `label`. Which preset the budgets match is
// the Text budgets row's to say, so the track has no marks of its own. Its
// own module (and stylesheet), so it ships with the lazy Settings chunk;
// the chat popover's compact one is the kit's CharSlider.
import { t, tn } from "../shared/i18n/i18n.js";
import { UnitInput } from "./SettingsPaneKit";
import { CHARS_MAX, CHARS_MIN, SLIDER_STEPS, charsOf, fromSlider, pageCount, toSlider } from "./charBudget.js";
import "./budgetSlider.css";

export function BudgetSlider({ label, value, onChange }) {
  const pages = tn("≈ {n} page", "≈ {n} pages", pageCount(value));
  return (
    <span className="budgetSlider">
      <input type="range" className="budgetRange" min="0" max={SLIDER_STEPS} step="1" value={toSlider(value)}
        aria-label={label} aria-valuetext={t("{pages}, {chars} characters", { pages, chars: value.toLocaleString() })}
        onChange={(event) => onChange(fromSlider(Number(event.target.value)))} />
      <span className="budgetPages" aria-hidden="true">{pages}</span>
      <span className="budgetChars">
        <UnitInput value={value} unit={t("chars")} min={CHARS_MIN} max={CHARS_MAX} step={1000}
          label={t("{label}, characters", { label })}
          onCommit={(raw) => {
            const next = charsOf(raw);
            if (next != null && next !== value) onChange(next);
          }} />
      </span>
    </span>
  );
}
