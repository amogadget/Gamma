// Settings → AI → Local agents (docs/dev/settings.md "AI",
// docs/dev/local_agents.md "Who turns it on"): the agents on the account's
// computers, a pane the rail offers only where it has a section to show
// (chat/agents.js showsLocalAgents). This computer, on the desktop app's
// own server (GET /api/local-agents, chat/useLocalAgents.js): each agent it found, its
// version, whether it is signed in, whether it is on and, nested under its
// switch, what it may run and the people its owner lets use it (co-authors:
// decision 13 of docs/research/agents-as-participants-plan.md), one row
// per person with a chip per workspace; then the directories it offers
// them, each named by its name. In the desktop app the controls ask the shell
// (vault/useVault.js askShell: `set-agent`, `set-agent-runs`, `agent-dirs`,
// `agent-person`), which asks its own question and acts with its word; the
// page then reads the listing again until it changed. In any other window
// what cannot change there is said as a tag, not a control, under one
// notice saying what can: the owner may turn an agent off, or take a
// person off it, with the account's session. In the desktop app any agent
// on may be turned off, another account's too (the shell's word lets it), and the
// other servers using these agents follow (AnsweredServers), which no other
// window shows. On another
// server, the account's computers shown to it and their agents as each last
// announced them (GET /api/computers), read-only, one row per computer,
// and those of another account's computers that serve it, with who lends them.
// The rows' words are settings/localAgentRows.js's, pure.
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { IS_DESKTOP } from "../shared/lib/connector.js";
import { askShellWatching } from "../vault/useVault.js";
import { readComputers } from "../vault/vaultState.js";
import { agentPeople, computerAgents, localAgent, showsLocalAgents } from "../chat/agents.js";
import { readLocalAgents, useLocalAgents } from "../chat/useLocalAgents.js";
import { useSettingsRead } from "./settingsReads.js";
import { ADD_SERVER, linkRow } from "./answeredServers.js";
import { dirLabel, farComputerRow, offeredByPlace, peopleRows } from "./localAgentRows.js";
import { Empty, FormNotice, Row, Section, Segmented, Toggle } from "./SettingsKit";
import { NameInput } from "./SettingsPaneKit";
import { ActionMenu } from "../shared/ui/Menus";
import { BotIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon, MonitorIcon, MoreIcon, PencilIcon, PlusIcon, ServerIcon, ShieldIcon,
  Trash2Icon, UserIcon, UserPlusIcon, UsersIcon, XIcon } from "../shared/ui/Icons";
import { T, t, tn } from "../shared/i18n/i18n.js";

const JSON_HEADERS = { "Content-Type": "application/json" };

// An agent's line under its name: its version and how it stands, a
// problem in the amber every agent's problem is said in (.agentProblem).
function agentHint(agent) {
  const version = agent.version ? t("Version {version}", { version: agent.version }) : "";
  const state = agent.ready === true ? t("Signed in") : agent.ready == null ? t("Checking…")
    : agent.problem ? <span className="agentProblem">{agent.problem}</span> : "";
  return version && state ? <>{version} · {state}</> : version || state;
}

// What an agent may run, as the segment names it: within its sandbox
// alone, or asking first for anything more (a command, a file outside).
const RUNS = [["never", T("Sandbox only")], ["ask", T("Ask first")]];

// A setting that cannot change in this window, said as it stands.
const Fixed = ({ children }) => <span className="uiTag">{children}</span>;

// `signedIn` whether a signed-in account reads the pane (a guest has no
// agents).
export function SettingsAgents({ signedIn, setStatus }) {
  const { listing, error } = useLocalAgents(signedIn, { withError: true });
  const computers = useSettingsRead(signedIn ? "/computers" : null);
  React.useEffect(() => { if (signedIn) readLocalAgents({ fresh: true }); }, [signedIn]);
  const here = listing?.here === true;
  const listingRef = React.useRef(listing);
  listingRef.current = listing;

  // After an ask of the shell: what it changes (the listing, unless `read`
  // and `current` name another read) read again until it changed.
  const watching = React.useRef(null);
  React.useEffect(() => () => watching.current?.stop(), []);
  function ask(type, fields, { read = readLocalAgents, current = () => listingRef.current } = {}) {
    watching.current?.stop();
    watching.current = askShellWatching(type, fields, read, current);
  }

  // A change the page makes itself, then the listing read again; `failed`
  // words a refusal.
  async function change(path, init, failed) {
    try {
      await apiJson(`${API}${path}`, { headers: JSON_HEADERS, ...init });
    } catch (err) {
      setStatus?.(failed(err.message || String(err)));
    }
    readLocalAgents();
  }

  const far = readComputers(computers.data);
  // The sections the rail goes by (SettingsDialog.jsx): "Loading…" until
  // one is known to show or both reads are in.
  const shown = showsLocalAgents(listing ?? (error ? null : undefined), computers.data ?? (computers.error ? null : undefined));
  return (
    <>
      {signedIn && shown === null ? <Empty icon={BotIcon} loading>{t("Loading…")}</Empty> : null}
      {error && !listing ? (
        <FormNotice>
          {t("Could not read the agents on this computer: {message}", { message: error })}{" "}
          <button type="button" className="uiBtn sm" onClick={() => readLocalAgents({ fresh: true })}>{t("Try again")}</button>
        </FormNotice>
      ) : null}
      {here ? <ThisComputer listing={listing} desktop={IS_DESKTOP} ask={ask} change={change} /> : null}
      {here && IS_DESKTOP ? <AnsweredServers ask={ask} /> : null}
      <FarComputers computers={far.filter((c) => !c.lent_by)} title={here ? t("Your other computers") : t("Your computers")} />
      <FarComputers computers={far.filter((c) => c.lent_by)} title={t("Lent to you")} />
    </>
  );
}

// The people an agent of the account's serves beside it (`agent.people`),
// one row per person with a chip per workspace, whose × takes them off
// there (the session's DELETE, in any window, for the agent's owner); in
// the desktop app a menu of whom else it may let use it (GET
// /api/local-agents/people, `places`), under a heading per workspace,
// each asking the shell (`agent-person`), whose question carries the
// consent.
function AgentPeople({ agent, places, placesRead, desktop, ask, change }) {
  const { named, offered } = agentPeople(agent.people, places);
  const people = peopleRows(named);
  // Why Add a person… is off, said where its consequence goes: the
  // workspaces still read, or no one left to add.
  const addHint = offered.length ? t("Co-authors ask it from synced files; you can read the chat")
    : !placesRead ? t("Reading the workspaces you share…")
    : places.some((p) => p.people?.length) ? t("Everyone who edits a workspace you share may use it already")
    : t("No one to add: nobody else edits a workspace you share");
  const remove = (p) => change(`/local-agents/${agent.name}/people?${new URLSearchParams({
    server: p.server, workspace_id: p.workspace_id, account: p.account })}`, { method: "DELETE" },
  (message) => t("Couldn't take {person} off {agent}: {message}", { person: p.username, agent: agent.label, message }));
  if (!people.length && !desktop) return null;
  return (
    <>
      {people.map((person) => (
        <Row key={person.key} icon={UserIcon} label={person.username}
          hint={tn("May use {agent} in one workspace", "May use {agent} in {n} workspaces", person.places.length, { agent: agent.label })}>
          <span className="setRowControls">
            {person.places.map((p) => {
              const stop = t("Stop letting {person} use {agent} in {workspace}", { person: p.username, agent: agent.label, workspace: p.where });
              return (
                <span key={p.key} className="categoryTag">
                  {p.where}
                  <button type="button" className="uiClose uiCloseSm categoryTagRemove" title={stop} aria-label={stop} onClick={() => remove(p)}>
                    <XIcon size={14} />
                  </button>
                </span>
              );
            })}
          </span>
        </Row>
      ))}
      {desktop ? (
        <Row icon={UsersIcon} label={t("Who else may use {agent}", { agent: agent.label })} hint={addHint}
          title={t("They ask it with @ or Send to on your synced folders' files, in a conversation you can read; what it asks to run is allowed once at most.")}>
          <ActionMenu label={t("Add a person…")} icon={UserPlusIcon} disabled={!offered.length}
            items={offeredByPlace(offered).flatMap((group) => [{ heading: group.where }, ...group.offers.map((o) => ({
              label: o.person.username,
              onClick: () => ask("agent-person", { agent: agent.name, place: o.place.workspace_id, person: o.person.id }),
            }))])} />
        </Row>
      ) : null}
    </>
  );
}

// One agent of this computer: its switch, or where this window cannot
// change it, how it stands as a tag; once it is on and the account's, its
// own rows nested under it (what it may run, its people).
function ThisAgent({ agent, desktop, ask, change, places, placesRead }) {
  const mine = agent.enabled && agent.owner && !agent.lentBy;
  const others = agent.enabled && !mine;
  const hint = agent.lentBy ? t("{owner} lets you use it in this workspace", { owner: agent.lentBy })
    : others ? t("Turned on by another account on this computer") : agentHint(agent);
  // In any other window the owner's switch turns it off, with the session.
  const switchable = desktop || mine;
  return (
    <>
      {switchable ? (
        <Toggle icon={BotIcon} label={agent.label} hint={hint} checked={agent.enabled}
          disabled={desktop && !agent.enabled && agent.ready === false}
          onChange={(on) => (desktop ? ask("set-agent", { agent: agent.name, enabled: on })
            : change(`/local-agents/${agent.name}`, { method: "PATCH", body: JSON.stringify({ enabled: false }) },
              (message) => t("Couldn't turn {agent} off: {message}", { agent: agent.label, message })))} />
      ) : (
        <Row icon={BotIcon} label={agent.label} hint={hint}>
          <Fixed>{agent.enabled ? t("On") : t("Off")}</Fixed>
        </Row>
      )}
      {mine ? (
        <div className="setSubRows">
          <Row icon={ShieldIcon} label={t("What {agent} may run", { agent: agent.label })}
            hint={agent.runs === "ask" ? t("Asks before a command or a file change outside its directory")
              : t("Works in its directory, nothing outside its sandbox")}
            title={agent.runs === "ask" ? t("It asks you before it runs a command or changes a file outside its directory.")
              : t("It works in its directory and runs nothing outside its sandbox.")}>
            {desktop ? (
              <Segmented value={agent.runs} options={RUNS}
                onChange={(runs) => ask("set-agent-runs", { agent: agent.name, ask: runs === "ask" })} />
            ) : <Fixed>{t(RUNS.find(([value]) => value === agent.runs)[1])}</Fixed>}
          </Row>
          <AgentPeople agent={agent} places={places} placesRead={placesRead} desktop={desktop} ask={ask} change={change} />
        </div>
      ) : null}
    </>
  );
}

// This computer's agents and the directories it offers them, `desktop`
// whether this window is the desktop app's (its controls ask the shell).
// Elsewhere one notice says what this window can change.
function ThisComputer({ listing, desktop, ask, change }) {
  const name = listing.computer || t("this computer");
  const agents = (listing.agents || []).map(localAgent);
  const owned = agents.some((a) => a.enabled && a.owner && !a.lentBy);
  const placesRead = useSettingsRead(desktop && owned ? "/local-agents/people" : null);
  const places = placesRead.data?.places || [];
  const dirs = listing.dirs || [];
  const putDirs = (next) => change("/local-agents/dirs", {
    method: "PUT", body: JSON.stringify(next.map((d) => ({ id: d.id, path: d.path, name: d.name || "" }))),
  }, (message) => t("Couldn't change the directories: {message}", { message }));
  return <>
    <Section title={listing.computer ? t("This computer: {computer}", { computer: listing.computer }) : t("This computer")}
      chip={{ short: t("This computer") }} guide="settings.localAgents">
      {desktop ? null : (
        <FormNotice tone="info">
          {t("Here you can turn off an agent you turned on, or take a person off it. Change the rest in Gamma on {computer}.", { computer: name })}
        </FormNotice>
      )}
      {agents.map((agent) => (
        <ThisAgent key={agent.name} agent={agent} desktop={desktop} ask={ask} change={change} places={places}
          placesRead={!!(placesRead.data || placesRead.error)} />
      ))}
    </Section>
    {/* Where an agent works from a chat whose page is in no synced folder:
        offered in the desktop app, listed read-only elsewhere. */}
    {desktop || dirs.length ? (
      <Section title={t("Directories")} action={desktop ? (
        <button type="button" className="uiBtn sm" title={t("Where an agent can work from a chat whose page is in no synced folder.")}
          onClick={() => ask("agent-dirs", { dir: "new" })}><FolderPlusIcon size={14} />{t("Offer a directory…")}</button>
      ) : null}>
        {!dirs.length ? <Empty icon={FolderIcon}>{t("None yet. A chat whose page is in no synced folder can work in a directory offered here.")}</Empty> : null}
        {dirs.map((dir) => (
          <DirectoryRow key={dir.id} dir={dir} desktop={desktop} onMove={() => ask("agent-dirs", { dir: dir.id })}
            onRename={(next) => putDirs(dirs.map((d) => (d.id === dir.id ? { ...d, name: next } : d)))}
            onRemove={() => putDirs(dirs.filter((d) => d.id !== dir.id))} />
        ))}
      </Section>
    ) : null}
  </>;
}

// A directory offered to the agents, named by its name (its folder's
// where it has none), its path under it; in the desktop app a ⋯ menu:
// Rename (the name typed in place, Enter or leaving the field keeps it,
// Escape does not), Move… (the shell asks for another path) and Stop
// offering. Renaming and removing need no shell's word (PUT
// /api/local-agents/dirs, by an account with an agent on here).
function DirectoryRow({ dir, desktop, onMove, onRename, onRemove }) {
  const label = dirLabel(dir);
  const [renaming, setRenaming] = React.useState(false);
  const controls = React.useRef(null);
  if (!desktop) return <Row icon={FolderIcon} label={label} hint={dir.path} />;
  // The field gone after Enter or Escape: the focus back on the ⋯ menu.
  const done = () => {
    setRenaming(false);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) controls.current?.querySelector("button")?.focus();
    });
  };
  return (
    <Row icon={FolderIcon} label={label} hint={dir.path}>
      <span className="setRowControls" ref={controls}>
        {renaming ? (
          <NameInput className="aiKeyInput" value={label} aria-label={t("Name of the directory")} autoFocus
            onFocus={(event) => event.target.select()} onCommit={onRename} onDone={done} />
        ) : (
          <ActionMenu label={t("Actions for {name}", { name: label })} icon={MoreIcon} iconOnly items={[
            { icon: PencilIcon, label: t("Rename"), onClick: () => setRenaming(true) },
            { icon: FolderOpenIcon, label: t("Move…"), onClick: onMove },
            { icon: Trash2Icon, label: t("Stop offering this directory"), danger: true, onClick: onRemove },
          ]} />
        )}
      </span>
    </Row>
  );
}

// The other servers using these agents (step 4.1 of
// docs/research/agents-as-participants-plan.md), the desktop app's alone:
// its links to other servers (GET /api/computer-links, one per server,
// workspace there and account), each with its address, the account there
// and how its channel stands, Remove, a new token for one that server
// refused, and nested under it whether that server may answer what the
// agents here ask (decision 7), off to begin with; Add a server… on the
// section's rule. Every control asks the shell (`add-server`,
// `remove-server`, `link-asks`: answeredServers.js linkRow), which asks
// its own question and acts with its word; the section then reads the
// links again until they changed.
function AnsweredServers({ ask }) {
  const links = useSettingsRead("/computer-links");
  const linksRef = React.useRef(links.data);
  linksRef.current = links.data;
  const askLinks = ([type, fields]) => ask(type, fields, { read: links.reload, current: () => linksRef.current });
  const rows = links.data?.links || [];
  return (
    <Section title={t("Other servers using these agents")} action={(
      <button type="button" className="uiBtn sm" onClick={() => askLinks(ADD_SERVER)}
        title={t("Its chats can then send work to the agents you turned on here, for your account there. No synced folder is needed.")}>
        <PlusIcon size={14} />{t("Add a server…")}
      </button>
    )}>
      {links.error && !links.data ? (
        <FormNotice>
          {t("Could not read the servers this computer answers: {message}", { message: links.error })}{" "}
          <button type="button" className="uiBtn sm" onClick={() => links.reload()}>{t("Try again")}</button>
        </FormNotice>
      ) : null}
      {!links.data && !links.error ? <Empty icon={ServerIcon} loading>{t("Loading…")}</Empty> : null}
      {links.data && !rows.length ? <Empty icon={ServerIcon}>{t("No other server sends work to the agents here yet.")}</Empty> : null}
      {rows.map((link) => {
        const row = linkRow(link);
        return (
          <React.Fragment key={link.id}>
            <Row icon={ServerIcon} label={row.label} hint={row.hint}>
              <span className="setRowControls">
                {row.reconnect ? (
                  <button type="button" className="uiBtn sm" onClick={() => askLinks(row.reconnect)}>{t("Reconnect…")}</button>
                ) : null}
                <button type="button" className="uiBtn sm iconSq danger" title={t("Stop answering {server}", { server: row.server })}
                  aria-label={t("Stop answering {server}", { server: row.server })} onClick={() => askLinks(row.remove)}>
                  <Trash2Icon size={16} />
                </button>
              </span>
            </Row>
            <div className="setSubRows">
              <Toggle icon={ShieldIcon} label={row.asks.label} aria-label={row.asks.name} hint={row.asks.hint} title={row.asks.title}
                checked={row.asks.on} onChange={(on) => askLinks(row.asks.set(on))} />
            </div>
          </React.Fragment>
        );
      })}
    </Section>
  );
}

// The account's other computers (or another account's that lend this one
// their agent), as each last announced itself to this server: one row per
// computer, its state with a dot and its agents as tags, under one notice
// (nothing of them changes here).
function FarComputers({ computers, title }) {
  if (!computers.length) return null;
  const lent = computers.some((computer) => computer.lent_by);
  return (
    <Section title={title}>
      {lent ? null : <FormNotice tone="info">{t("Change an agent in Gamma on its computer.")}</FormNotice>}
      {computers.map((computer) => {
        const row = farComputerRow(computer, computerAgents(computer));
        return (
          <Row key={row.key} icon={MonitorIcon} label={row.label} title={row.title || undefined}
            hint={<>{row.lead ? `${row.lead} · ` : null}<span className={`metaCell ${row.online ? "ok" : "muted"}`}><i className="setDot" />{row.state}</span>
              {row.tail ? ` · ${row.tail}` : null}</>}>
            {row.tags.length ? (
              <span className="setRowControls">
                {row.tags.map((tag) => <span key={tag.key} className={`uiTag${tag.tone ? ` ${tag.tone}` : ""}`} title={tag.title || undefined}>{tag.text}</span>)}
              </span>
            ) : null}
          </Row>
        );
      })}
    </Section>
  );
}
