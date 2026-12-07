"""Skills on the chat's computer side (gamma/skills.py; routers/local_agents.py
``/chat/turns``, gamma/local_agents/chats.py ``begin`` and ``skills_of``,
home.py's claims, prompt.py ``build_chat``, runner.py ``_ChatTurn``;
docs/dev/skills.md, docs/dev/local_agents.md "The prompts"): a message
that runs skills of the account's keeps ``[{id, name, args}]`` on the
person's message, each name as typed, its text whole with their mentions,
and titles the conversation by its text; its turn's prompt carries each
one's instructions in a section of its own before the message, in the order
of the mentions, ``$ARGUMENTS`` replaced and their fences broken; a skill
run with no arguments is a message; a skill the account no longer has is
refused (400, kind "skill"), and one deleted before the turn starts fails it
rather than run without it; an older tab's one ``skill`` is read with its
mention put back; a fresh session's earlier messages show the mentions; a
message with a skill never steers. Against the stand-in Codex
(tests/fake_agents/) on the sample paper as a work folder of this computer
(test_local_agents_runner's fixtures). The far side (the claim's
instructions, a computer that does not announce skills) is
test_computer_chats.py's and test_remote_chat.py's."""

import json
from types import SimpleNamespace

import pytest

from conftest import account_of, login, make_user
from fake_agents import requests_in
from gamma import skills, workspaces
from gamma.local_agents import chats, home, runner
from gamma.routers import local_agents as routes
from test_local_agents_runner import _folder, disk  # noqa: F401: the disk fixture

OWNER = "lsk_owner"
BODY = "Tighten $ARGUMENTS, keeping every claim.\n\n```latex\n\\section{Method}\n```\n\nNever touch \\$ARGUMENTS."


@pytest.fixture(scope="module")
def lab(client):
    make_user(OWNER, f"pw-{OWNER}")
    owner = login(OWNER, f"pw-{OWNER}")
    ws = workspaces.create("Agents skills", account_of(OWNER), kind="shared")["id"]
    owner.headers["X-Gamma-Workspace"] = ws
    return SimpleNamespace(ws=ws, owner=owner, user=account_of(OWNER))


@pytest.fixture
def skill(lab):
    """The account's skill /tighten, whose body takes its arguments, and
    /check-refs, whose body does not; gone after the test."""
    made = {name: skills.create(lab.user, skills.clean_fields(name, f"The {name} skill.", "", body, True))
            for name, body in (("tighten", BODY), ("check-refs", "Check that every reference resolves."))}
    yield made
    skills.update(lab.user, lambda value: value["skills"].clear())


def _say(who, bucket, text="", status=202, **body) -> dict:
    r = who.post("/api/local-agents/chat/turns", json={"bucket": bucket, "text": text, **body})
    assert r.status_code == status, r.text
    return r.json()


def _ran(made: dict, args: str = "", name: str = "") -> dict:
    return {"id": made["id"], "name": name or made["name"], "args": args}


def _messages(lab, bucket) -> list[dict]:
    r = lab.owner.get("/api/local-agents/chat", params={"bucket": bucket})
    assert r.status_code == 200, r.text
    return r.json()["conversation"]["messages"]


def _prompts(disk) -> list[str]:
    return [m["params"]["input"][0]["text"] for m in requests_in(disk.log) if m.get("method") == "turn/start"]


def _section(prompt: str, name: str) -> str:
    """The prompt's section of the skill ``name``, up to the message."""
    assert prompt.index(f"## The skill /{name}\n") < prompt.index("## The message\n")
    return prompt.split(f"## The skill /{name}\n", 1)[1].split("## The message\n", 1)[0]


def _message(prompt: str) -> str:
    return json.loads(prompt.split("```json\n", 1)[1].split("\n```", 1)[0])["message"]


def test_a_skill_turn_keeps_the_skill_and_its_prompt_carries_the_instructions(lab, disk, skill):
    f = _folder(lab, disk)
    tighten, refs = skill["tighten"], skill["check-refs"]
    # the name the chat read may be older: it is kept as typed, the text's mention, and the id finds the skill
    ran = _ran(tighten, "the methods section", "old-name")
    made = _say(lab.owner, f.page, "/old-name the methods section", skills=[ran])
    person = made["conversation"]["messages"][0]
    assert (person["text"], person["skills"]) == ("/old-name the methods section", [ran])
    assert made["conversation"]["title"] == "/old-name the methods section"
    assert runner.wait_idle(60)
    assert _messages(lab, f.page)[1]["state"] == "done"
    [prompt] = _prompts(disk)
    section = _section(prompt, "tighten")
    assert OWNER in section.split("```markdown\n", 1)[0]                  # whose request the instructions are
    assert "Tighten the methods section, keeping every claim." in section   # $ARGUMENTS is the arguments
    assert "Never touch $ARGUMENTS." in section                              # \$ARGUMENTS is the word
    assert "``\u200b`latex" in section and section.count("```") == 2        # its own fence cannot close the block
    assert _message(prompt) == "/old-name the methods section"

    # no arguments is a message too; a body that names none reads them in the message alone
    _say(lab.owner, f.page, "/check-refs", skills=[_ran(refs)])
    assert runner.wait_idle(60)
    _say(lab.owner, f.page, "Mind the appendix. /check-refs", skills=[_ran(refs)])
    assert runner.wait_idle(60)
    # several: a section each, in the order of the mentions
    _say(lab.owner, f.page, "/check-refs then /tighten the intro",
         skills=[_ran(refs, "then the intro"), _ran(tighten, "the intro")])
    assert runner.wait_idle(60)
    first, second, both = _prompts(disk)[1:]
    assert "Check that every reference resolves.\n```" in _section(first, "check-refs") and _message(first) == "/check-refs"
    assert "Mind the appendix." not in _section(second, "check-refs")
    assert _message(second) == "Mind the appendix. /check-refs"
    assert both.index("## The skill /check-refs\n") < both.index("## The skill /tighten\n")
    assert "Tighten the intro, keeping every claim." in _section(both, "tighten")
    assert [m["state"] for m in _messages(lab, f.page) if m["role"] == "agent"] == ["done"] * 4


def test_a_skill_the_account_no_longer_has_is_refused_and_one_deleted_before_the_start_fails(
        lab, disk, skill, monkeypatch):
    f = _folder(lab, disk)
    r = lab.owner.post("/api/local-agents/chat/turns",
                       json={"bucket": f.page, "text": "/gone-one x", "skills": [{"id": "noSuchSkill", "name": "gone-one"}]})
    assert (r.status_code, r.json()["kind"]) == (400, "skill") and "/gone-one" in r.json()["detail"]
    assert _say(lab.owner, f.page, " ", status=400)["detail"] == "Write a message first."

    queue = runner.queue_chat

    def deleted_meanwhile(*args, **kwargs):
        skills.remove(lab.user, skill["tighten"]["id"], None)
        return queue(*args, **kwargs)

    monkeypatch.setattr(runner, "queue_chat", deleted_meanwhile)
    # a tab from before several sends its one skill, the mention cut off its text: kept as a message now is
    _say(lab.owner, f.page, "the abstract", skill=_ran(skill["tighten"], "the abstract"))
    assert runner.wait_idle(60)
    person, reply = _messages(lab, f.page)[-2:]
    assert (person["text"], person["skills"]) == ("/tighten the abstract", [_ran(skill["tighten"], "the abstract")])
    assert (reply["state"], reply["error"]) == ("failed", chats.SKILL_GONE.format(name="tighten"))
    assert _prompts(disk) == []                                              # the agent never ran


def test_a_message_with_a_skill_never_steers(lab, skill):
    for ran in ({"skills": [_ran(skill["tighten"], "and the title")]}, {"skill": _ran(skill["tighten"], "and the title")}):
        r = lab.owner.post("/api/local-agents/chat/turns/someTurn1/steer",
                           json={"id": "steer1", "text": "/tighten and the title", **ran})
        assert (r.status_code, r.json()["detail"]) == (409, routes.SKILL_STEERS)


def test_the_earlier_messages_show_a_skill_message_as_its_command():
    messages = [{"role": "user", "text": "the methods", "skill": {"id": "a", "name": "tighten", "args": "the methods"}},
                {"role": "agent", "text": "Tightened."},
                {"role": "user", "text": "", "skill": {"id": "b", "name": "check-refs", "args": ""}},
                {"role": "agent", "text": "All resolve."},
                {"role": "user", "text": "And /tighten the title.", "skills": [{"id": "a", "name": "tighten", "args": "the title."}]},
                {"role": "agent", "text": "Done."},
                {"role": "user", "text": "Now the abstract."}]
    assert chats.earlier_of(messages, 6, messages[6]) == [
        {"role": "owner", "text": "/tighten the methods"}, {"role": "agent", "text": "Tightened."},
        {"role": "owner", "text": "/check-refs"}, {"role": "agent", "text": "All resolve."},
        {"role": "owner", "text": "And /tighten the title."}, {"role": "agent", "text": "Done."}]


def test_a_far_claims_skills_are_kept_in_shape():
    assert home._skills({}) == []
    one = {"name": "tighten", "instructions": "Do it."}
    assert home._skills({"skills": [one, {"name": "check-refs", "instructions": "Check."}]}) == [
        one, {"name": "check-refs", "instructions": "Check."}]
    assert home._skills({"skill": one}) == [one], "a server before several sends its one skill"
    assert home._skills({"skills": [one], "skill": {"name": "x", "instructions": None}}) == [one]
    # a name no skill has reads as none in the heading; instructions of another shape fail the turn
    assert home._skills({"skills": [{"name": "../## x", "instructions": "Do it."}]})[0]["name"] == "skill"
    assert home._skills({"skills": [{"name": "tighten", "instructions": 3}]}) == [{"name": "tighten", "instructions": None}]
    assert home._skills({"skills": "x"}) == [{"name": "skill", "instructions": None}]
    long = home._skills({"skills": [{"name": "tighten", "instructions": "x" * (skills.MAX_RENDERED + 10)}]})
    assert len(long[0]["instructions"]) == skills.MAX_RENDERED
