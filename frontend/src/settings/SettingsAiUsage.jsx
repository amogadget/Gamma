// Settings → AI → Usage: the account's AI calls as the providers reported
// them (GET /api/ai/usage, gamma/ai_usage.py), for one period that drives
// everything, read through the dialog's store (settingsReads.js usageOf).
// AI calls first, the period and Refresh on its rule, over the tiles: the
// estimated spend of the pay-per-token calls, the tokens and the calls —
// the chart's tabs, the one pressed is what the chart draws — then the
// tokens that went through subscriptions (leading to Plans) and the shared
// connections' tokens with their allowance, then the chart
// (UsageChart.jsx). Then Plans (what is left of each subscription), By task
// (a task pressed narrows By model), By model, and Reset in the Danger
// zone. Before the first call the pane says so instead, with the way to a
// first connection when there is none. Subscriptions and
// shared use are never shown in dollars: nobody pays per token for them.
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { billingKind, billingLabel, cachedPercent, fmtCost, fmtTokens, usageDetail } from "../chat/tokenUsage";
import { UsageChart } from "./UsageChart.jsx";
import { Empty, FormNotice, Row, Section, Segmented } from "./SettingsKit";
import { Caption, PercentMeter, StatText } from "./SettingsPaneKit";
import { usageOf, useSettingsRead } from "./settingsReads.js";
import { useSettingsNav } from "./settingsNav.js";
import { planWindows } from "./planWindows.js";
import { ProviderLogo } from "../ai/ProviderLogo.jsx";
import { ActivityIcon, ArrowUpDownIcon, ChevronDownIcon, ChevronUpIcon, CoinIcon, RefreshIcon, SparklesIcon, Trash2Icon, UsersIcon, XIcon } from "../shared/ui/Icons";
import { T, t, tn } from "../shared/i18n/i18n.js";
import "./usagePane.css";

const USAGE_KIND_LABELS = { chat: t("Chat"), translate: t("Translation"), metadata: t("Metadata"), cite: t("Citations"), ink: t("Handwriting"),
  test: t("Connection tests") };
const kindLabel = (kind) => USAGE_KIND_LABELS[kind] || kind;

// The periods the pane offers (the API's `period`); the chart's bars follow.
const PERIODS = [["week", t("7 days")], ["month", t("30 days")], ["year", t("12 months")], ["all", t("All")]];

// Rows a table shows before its Show all.
const TABLE_CAP = 8;

const tokensOf = (counts) => (counts?.input || 0) + (counts?.output || 0);

// A counts object's estimated cost for a table cell: the known sum, "—"
// when none of its pay-per-token calls had a price, the billing tag for a
// row nobody pays per token for.
function CostCell({ counts, billing }) {
  if (billing && billing !== "api") return <span role="cell"><span className="uiTag">{billingLabel(billing)}</span></span>;
  if (!counts.priced_calls) {
    return <span role="cell" title={counts.unpriced_calls ? t("No public price for this model") : undefined}>—</span>;
  }
  return (
    <span role="cell" title={counts.unpriced_calls ? tn("{n} call without a price is not counted", "{n} calls without a price are not counted", counts.unpriced_calls) : undefined}>
      {fmtCost(counts.cost)}{counts.unpriced_calls ? "+" : ""}
    </span>
  );
}

// The counts columns both tables share: [key, label, how a row sorts by it].
const COUNT_COLUMNS = [
  ["calls", t("Calls"), (r) => r.calls || 0],
  ["input", t("In"), (r) => r.input || 0],
  ["output", t("Out"), (r) => r.output || 0],
  ["cached", t("Cached"), (r) => cachedPercent(r)],
];

// One sortable table of counts (By task, By model), the card of its
// section `title`: its rows in the server's order (most tokens first)
// until a header is clicked, the first TABLE_CAP of them until Show all,
// which stands on the section's rule after `action` (By model's task chip).
// The table runs to the card's edges, its first column on S1 and its last
// ending on E1, each row a data line (usagePane.css). `nameOf(row)` is the
// first cell's content and `sortName(row)` how it sorts, `keyOf(row)` its
// key, `billingOf(row)` the billing kind its cost cell names ("" for a
// mix). `onPress(key)` makes the names buttons (a task narrowing By model),
// `pressed` the key pressed; `totals` the Total row's counts (none: none);
// `empty` the line the card says instead of a table with no rows.
function UsageTable({ title, action = null, empty = "", label, nameLabel, rows, nameOf, sortName, keyOf, billingOf = () => "", onPress, pressed = "", totals }) {
  const [sort, setSort] = React.useState({ key: "", dir: -1 });
  const [all, setAll] = React.useState(false);
  const columns = [["name", nameLabel, sortName], ...COUNT_COLUMNS,
    ["cost", t("Est. cost"), (r) => (billingOf(r) && billingOf(r) !== "api") || !r.priced_calls ? -1 : r.cost || 0]];
  const column = columns.find(([key]) => key === sort.key);
  const sorted = column ? [...rows].sort((a, b) => {
    const x = column[2](a);
    const y = column[2](b);
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
  }) : rows;
  const shown = all ? sorted : sorted.slice(0, TABLE_CAP);
  const by = (key) => setSort((now) => ({ key, dir: now.key === key ? -now.dir : key === "name" ? 1 : -1 }));
  const counts = (r) => <>
    <span role="cell">{r.calls}</span>
    <span role="cell">{fmtTokens(r.input)}</span>
    <span role="cell">{fmtTokens(r.output)}</span>
    <span role="cell">{cachedPercent(r) ? `${cachedPercent(r)}%` : "—"}</span>
  </>;
  const more = sorted.length > TABLE_CAP ? (
    <button type="button" className="uiBtn sm" aria-expanded={all} onClick={() => setAll((open) => !open)}>
      {all ? t("Show fewer") : t("Show all {n}", { n: sorted.length })}
    </button>
  ) : null;
  const table = (
    <div className="aiUsageTable" role="table" aria-label={label}>
      <div className="aiUsageRow aiUsageHeader" role="row">
        {columns.map(([key, name]) => (
          <span key={key} role="columnheader" aria-sort={sort.key === key ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
            <button type="button" className="aiUsageSort" title={t("Sort by {column}", { column: name })} onClick={() => by(key)}>
              {name}
              {sort.key === key ? (sort.dir > 0 ? <ChevronUpIcon size={14} /> : <ChevronDownIcon size={14} />) : null}
            </button>
          </span>
        ))}
      </div>
      {shown.map((r) => {
        const key = keyOf(r);
        const on = !!onPress && pressed === key;
        return (
          <div className={`aiUsageRow${on ? " on" : ""}`} role="row" key={key} title={usageDetail(r)}>
            <span className="aiUsageModel" role="cell">
              {onPress ? (
                <button type="button" className="aiUsagePick" aria-pressed={on}
                  title={on ? t("Show every task in By model") : t("Show only this task in By model")} onClick={() => onPress(key)}>
                  {nameOf(r)}
                </button>
              ) : nameOf(r)}
            </span>
            {counts(r)}
            <CostCell counts={r} billing={billingOf(r)} />
          </div>
        );
      })}
      {totals ? (
        <div className="aiUsageRow aiUsageKind" role="row" title={usageDetail(totals)}>
          <span className="aiUsageModel" role="cell">{t("Total")}</span>
          {counts(totals)}
          <CostCell counts={totals} />
        </div>
      ) : null}
    </div>
  );
  return (
    <Section title={title} action={action && more ? <span className="setControlGroup">{action}{more}</span> : action || more}>
      {!rows.length && empty ? <Caption>{empty}</Caption> : table}
    </Section>
  );
}

// One subscription's plan in Plans: its logo and name, then each window as
// a meter of what is spent, "38% left · resets Fri 3:00 PM" beside its name.
// A media row, as a Models connection card is: the logo in the kit's 32 px
// mark on S1, the rest on S2m.
function PlanRow({ provider, usage }) {
  const type = usage?.plan_type ? `${usage.plan_type.charAt(0).toUpperCase()}${usage.plan_type.slice(1)}` : "";
  return (
    <div className="aiUsagePlan" data-connection={provider.id}>
      <span className="aiUsagePlanLogo aiProvAvatar" aria-hidden="true"><ProviderLogo service={provider.service} size={20} /></span>
      <div className="aiUsagePlanBody">
        <span className="aiUsagePlanName">{provider.label || provider.protocol}{type ? <span className="uiTag">{type}</span> : null}</span>
        {!usage || usage.busy ? <span className="aiUsagePlanNote">{t("Checking the plan…")}</span>
          : !usage.available ? <span className="aiUsagePlanNote warn">{usage.reason || t("The plan does not say what is left")}</span>
            : planWindows(usage).map((window) => (
              <div className="aiUsageWindow" key={window.key}>
                <span className="aiUsageWindowHead"><span>{window.name || t("Plan")}</span><span>{window.text}</span></span>
                <PercentMeter percent={window.used} barOnly />
              </div>
            ))}
      </div>
    </div>
  );
}

// The shared tile's allowance (GET /api/ai/usage's `allowance`, present
// while a shared entry applies): what the account spent on the server's
// shared connections in the rolling 24 hours, against the admin's limit
// when there is one.
function allowanceLine({ used = 0, limit = 0, exhausted = false }) {
  if (!limit) return t("{used} tokens in the last 24 h · no limit", { used: fmtTokens(used) });
  return exhausted ? t("Used up: {used} of {limit} tokens in the last 24 h", { used: fmtTokens(used), limit: fmtTokens(limit) })
    : t("{used} of {limit} tokens in the last 24 h", { used: fmtTokens(used), limit: fmtTokens(limit) });
}

// The pane. `value` is App's AI group (the masked connection list and the
// quota each subscription reported, aiKeyUsage, which App reads as any AI
// pane opens). Guests see their usage too (the shared allowance), without
// Reset.
export function AiUsagePane({ value, confirm, setStatus }) {
  const nav = useSettingsNav();
  const canReset = !!value?.aiKeysInfo?.can_edit;
  const [period, setPeriod] = React.useState("month");
  const [kind, setKind] = React.useState("");
  const [metric, setMetric] = React.useState("tokens");
  const read = useSettingsRead(usageOf(period, kind));
  // Another period or task keeps the last answer on screen until its own is
  // in, so the controls stay where they are.
  const shown = React.useRef(null);
  if (read.data) shown.current = read.data;
  const data = read.data || shown.current;
  const error = read.error;

  // The subscriptions that can say what is left of their plan.
  const plans = (value?.aiKeysInfo?.providers || []).filter((p) => p.billing === "subscription" && p.quota);
  const quota = value?.aiKeyUsage || {};
  const refresh = () => {
    read.reload().catch(() => {});
    for (const p of plans) value.queryAiProviderUsage?.(p);
  };

  function reset() {
    const run = async () => {
      try {
        await apiJson(`${API}/ai/usage`, { method: "DELETE" });
        setStatus?.(t("Token usage reset"));
        read.reload().catch(() => {});
      } catch (err) {
        setStatus?.(t("Couldn't reset token usage: {message}", { message: err.message }));
      }
    };
    if (confirm) {
      confirm({ title: T("Reset token usage"), message: T("Forget every recorded token count of this account? The providers' own dashboards are not affected."), confirmLabel: t("Reset"), danger: true, onConfirm: run });
    } else run();
  }

  if (!data) {
    return error ? (
      <FormNotice>
        {t("Usage unavailable: {error}", { error })}{" "}
        <button type="button" className="uiBtn sm" onClick={refresh}>{t("Try again")}</button>
      </FormNotice>
    ) : <Empty icon={ActivityIcon} loading>{t("Loading…")}</Empty>;
  }

  // Nothing recorded yet, in any period: the pane says so rather than
  // drawing zeros, and keeps what already applies (the allowance, the plans).
  const never = !data.first_at;
  const kinds = Object.entries(data.kinds || {}).sort((a, b) => tokensOf(b[1]) - tokensOf(a[1]));
  // The period's totals over every task (the task filter narrows By model alone).
  const all = data.totals;
  const spent = all?.billing || {};
  const unknown = spent[""]?.calls || 0; // calls recorded before their billing was
  const subscription = spent.subscription;
  const shared = spent.shared;
  const allowance = data.allowance;
  const tab = (key) => ({ pressed: metric === key, onClick: () => setMetric(key), actionLabel: t("Draw it in the chart") });
  const sharedTile = shared?.calls || allowance ? (
    <StatText icon={UsersIcon} label={t("Shared")} data-setting={t("Shared allowance")} tone={allowance?.exhausted ? "error" : ""}
      value={t("{tokens} tokens", { tokens: fmtTokens(tokensOf(shared)) })}
      hint={[tn("{n} call", "{n} calls", shared?.calls || 0), allowance ? allowanceLine(allowance) : ""]}
      title={t("Calls through the connections this server shares. They count against your allowance; you don't pay for them. Your own connections are not counted; add one under Models to keep going once it is used up.")}>
      {allowance?.limit ? <PercentMeter percent={Math.min(100, (allowance.used / allowance.limit) * 100)} barOnly /> : null}
    </StatText>
  ) : null;
  const plansSection = plans.length ? (
    <Section title={t("Plans")}>
      {plans.map((p) => <PlanRow key={p.id} provider={p} usage={quota[p.id]} />)}
    </Section>
  ) : null;

  // Before the first call, in a card as any section's empty state: what
  // will show, and, for an account with no connection yet (none of its own,
  // none shared with it), the way to add one.
  if (never) {
    const unconnected = canReset && !(value?.aiKeysInfo?.providers || []).length && nav?.has("ai");
    return <>
      <Section title={t("AI calls")}>
        <Empty icon={ActivityIcon} action={unconnected ? (
          <button type="button" className="uiBtn sm primary" onClick={() => nav.go("ai", t("Connections"))}>
            {t("Add a connection")}
          </button>
        ) : null}>
          <span>{t("Nothing recorded yet")}</span>
          <span className="settingDesc">{t("Tokens, calls and estimated spend appear after your first AI request.")}</span>
        </Empty>
      </Section>
      {sharedTile ? <div className="setStats aiUsageAllowance">{sharedTile}</div> : null}
      {plansSection}
    </>;
  }

  return (
    <>
      {/* The dialog draws the pane's head. AI calls: the period, which
          drives the whole pane, and Refresh on its rule, over the tiles,
          then the chart; a plain section, the tiles and the chart each
          their own surface. */}
      <Section title={t("AI calls")} plain action={(
        <span className="setControlGroup aiUsageActions">
          <span className="aiUsagePeriod" role="group" aria-label={t("Period")}>
            <Segmented value={period} onChange={setPeriod} options={PERIODS} />
          </span>
          <button className="uiBtn sm iconSq" title={t("Fetch the latest counts")} aria-label={t("Refresh")} onClick={refresh}>
            <RefreshIcon size={14} />
          </button>
        </span>
      )}>
        <div className="setStats">
          <StatText icon={CoinIcon} label={t("Est. API spend")} {...tab("cost")}
            value={all.priced_calls ? fmtCost(all.cost) : "—"}
            hint={[
              all.unpriced_calls ? tn("{n} call without a price", "{n} calls without a price", all.unpriced_calls)
                : all.priced_calls ? t("At public prices") : t("No priced pay-per-token calls"),
              unknown ? tn("{n} earlier call has no price", "{n} earlier calls have no price", unknown) : "",
            ]}
            title={t("What the pay-per-token calls would cost at each model's public price on the day of the call. Your provider's bill is what counts; subscriptions and shared connections are not billed per token.")} />
          <StatText icon={ActivityIcon} label={t("Tokens")} {...tab("tokens")}
            value={fmtTokens(tokensOf(all))}
            hint={[
              t("{input} in · {output} out", { input: fmtTokens(all.input), output: fmtTokens(all.output) }),
              t("{percent}% cached", { percent: cachedPercent(all) }),
            ]}
            title={usageDetail(all)} />
          <StatText icon={ArrowUpDownIcon} label={t("Calls")} {...tab("calls")}
            value={String(all.calls || 0)}
            hint={all.calls ? t("≈ {tokens} tokens a call", { tokens: fmtTokens(Math.round(tokensOf(all) / all.calls)) }) : ""} />
          {subscription?.calls || plans.length ? (
            <StatText icon={SparklesIcon} label={t("Subscriptions")}
              value={t("{tokens} tokens", { tokens: fmtTokens(tokensOf(subscription)) })}
              hint={tn("{n} call", "{n} calls", subscription?.calls || 0)}
              title={t("Calls through a subscription come out of its plan, not paid per token.")}
              onClick={plans.length && nav ? () => nav.go("usage", t("Plans")) : undefined} actionLabel={t("Show the plans")} />
          ) : null}
          {sharedTile}
        </div>
        {error ? <FormNotice>{t("Usage unavailable: {error}", { error })}</FormNotice> : null}
        <UsageChart daily={data.daily} period={period} metric={metric} firstAt={data.first_at} keepDays={data.keep_days} />
      </Section>
      {plansSection}
      {kinds.length || kind ? <>
        <UsageTable title={t("By task")} label={t("Usage by task")} nameLabel={t("Task")} rows={kinds.map(([name, counts]) => ({ ...counts, kind: name }))}
          keyOf={(r) => r.kind} nameOf={(r) => kindLabel(r.kind)} sortName={(r) => kindLabel(r.kind).toLowerCase()}
          onPress={(key) => setKind((now) => (now === key ? "" : key))} pressed={kind} />
        <UsageTable key={kind} title={t("By model")} label={t("Usage by model")} nameLabel={t("Model")} rows={data.models || []}
          empty={t("No calls of this task in this period.")}
          action={kind ? (
            <button type="button" className="uiBtn sm" title={t("Show every task")} aria-label={t("{task} only. Show every task", { task: kindLabel(kind) })}
              onClick={() => setKind("")}>
              {kindLabel(kind)}<XIcon size={14} />
            </button>
          ) : null}
          keyOf={(m) => `${m.provider_id}:${m.model}:${m.billing || ""}`}
          nameOf={(m) => <>{m.model}{m.provider_name ? <em> · {m.provider_name}</em> : null}</>}
          sortName={(m) => `${m.model} ${m.provider_name || ""}`.toLowerCase()} billingOf={(m) => billingKind(m.billing)}
          totals={kind ? data.kinds?.[kind] : null} />
      </> : null}
      {canReset ? (
        <Section title={t("Danger zone")} tone="danger">
          <Row icon={Trash2Icon} label={t("Reset token usage")} hint={t("Forgets every count recorded; providers' dashboards keep theirs")}
            title={t("Forget every token count this server recorded for your account. The last 24 hours on the shared connections stay: the allowance counts them.")}>
            <button type="button" className="uiBtn sm danger" disabled={!data.windows?.all?.calls} onClick={reset}>{t("Reset…")}</button>
          </Row>
        </Section>
      ) : null}
    </>
  );
}
