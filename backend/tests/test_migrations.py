"""gamma/migrations.py — the versioned upgrade of the data directory: each
step from a hand-built users.db of schema version 24's shape (stamped with
the version the step starts from) up, reruns that change nothing, the
snapshot taken first, a failed step explained with it, and the refusal of a
directory below MIN_UPGRADABLE or newer than this Gamma. Runs in its own temp
data directory (the ``data_dir`` fixture) so the suite's shared one is never
touched."""

import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

import gamma.app as app_mod
from gamma import backups, config, migrations
from gamma.db import (SCHEMA_VERSION, USERS_SCHEMA, SchemaOutdated, connect_users_db, page_now, register_functions,
                      share_token_workspace)

OLD = "2024-01-01T00:00:00.000000Z"


def v24_users_db(version: int = 24) -> None:
    """users.db as schema version 24 shaped it (the frozen statements steps
    1-24 create their tables from), stamped ``version``: where a test of an
    older step starts."""
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        for stmt in migrations._V24_USERS_SCHEMA:
            conn.execute(stmt)
        conn.execute(f"PRAGMA user_version = {version}")
        conn.commit()


def release_of(m, version: int) -> None:
    """Make the runner the release whose newest step is ``version``: its
    global and its workspace step lists end there."""
    m.setattr(migrations, "STEPS", [step for step in migrations.STEPS if step[0] <= version])
    m.setattr(migrations, "WORKSPACE_STEPS", [step for step in migrations.WORKSPACE_STEPS if step[0] <= version])


def ids_by_name() -> dict:
    with connect_users_db() as conn:
        return dict(conn.execute("SELECT username, id FROM users").fetchall())


def test_v20_removes_the_legacy_guest_account(data_dir):
    # the shared guest account goes with its rows and its workspace directory;
    # a password-less is_guest row made by create-user becomes a normal account
    v24_users_db()
    ws = "legacyGuestWs"
    (data_dir / "workspaces" / ws / "uploads").mkdir(parents=True)
    (data_dir / "workspaces" / ws / "pages.db").write_bytes(b"")
    (data_dir / "backups" / "workspaces" / ws).mkdir(parents=True)
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.executemany("INSERT INTO users (username, password_hash, is_guest, default_workspace, created_at) "
                         "VALUES (?, '', 1, ?, ?)", [("guest", ws, OLD), ("mig20_nopw", "", OLD)])
        conn.execute("INSERT INTO workspaces (id, name, created_by, created_at) VALUES (?, 'guest', 'guest', ?)", (ws, OLD))
        conn.execute("INSERT INTO workspace_members (workspace_id, username, role, added_at) VALUES (?, 'guest', 'owner', ?)",
                     (ws, OLD))
        conn.execute("INSERT INTO sessions (token, username, guest_date, created_at) VALUES ('tok-g', 'guest', '2020-01-01', ?)",
                     (OLD,))
        conn.execute("INSERT INTO user_prefs VALUES ('guest', ?, 'open-tabs', '[]', ?)", (ws, OLD))
        conn.execute("INSERT INTO shares (token, workspace_id, page_id, created_at) VALUES ('sh-g', ?, 'p', ?)", (ws, OLD))
        conn.execute("PRAGMA user_version = 19")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["guest_accounts", "folder_shares", "upload_orphans", "page_trash", "jobs", "account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT username, is_guest FROM users").fetchall() == [("mig20_nopw", 0)]
        for table in ("sessions", "workspaces", "workspace_members", "user_prefs", "shares"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table
    assert not (data_dir / "workspaces" / ws).exists() and not (data_dir / "backups" / "workspaces" / ws).exists()
    # re-runnable
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        migrations._v20_guest_accounts(conn)
    assert migrations.ensure_current()["applied"] == []


def test_v21_gives_shares_a_folder_target(data_dir):
    # shares gain folder (a share names a page OR a folder); the page unique
    # index becomes partial and a folder twin joins it, so one page share and
    # one folder share per workspace each stay unique while '' repeats freely
    v24_users_db()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP TABLE shares")
        conn.execute("CREATE TABLE shares (token TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, page_id TEXT NOT NULL, "
                     "created_by TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL DEFAULT 'anyone', "
                     "role TEXT NOT NULL DEFAULT 'view', allowed_users TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)")
        conn.execute("CREATE UNIQUE INDEX idx_shares_page ON shares(workspace_id, page_id)")
        conn.execute("INSERT INTO shares (token, workspace_id, page_id, created_at) VALUES ('sh21', 'ws21', 'p1', ?)", (OLD,))
        conn.execute("PRAGMA user_version = 20")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["folder_shares", "upload_orphans", "page_trash", "jobs", "account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT page_id, folder FROM shares WHERE token = 'ws21.sh21'").fetchone() == ("p1", "")
        conn.execute("INSERT INTO shares (token, workspace_id, page_id, folder, created_at) VALUES ('f1', 'ws21', '', 'a/b', ?)", (OLD,))
        conn.execute("INSERT INTO shares (token, workspace_id, page_id, folder, created_at) VALUES ('f2', 'ws21', '', 'c', ?)", (OLD,))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("INSERT INTO shares (token, workspace_id, page_id, folder, created_at) VALUES ('f3', 'ws21', '', 'a/b', ?)", (OLD,))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("INSERT INTO shares (token, workspace_id, page_id, folder, created_at) VALUES ('p2', 'ws21', 'p1', '', ?)", (OLD,))
    assert migrations.ensure_current()["applied"] == []


def test_v23_writes_the_reserved_trash_row(data_dir):
    v24_users_db()
    ws_dir = config.WORKSPACES_DIR / "wsTrash23"
    ws_dir.mkdir(parents=True)
    with closing(sqlite3.connect(str(ws_dir / "pages.db"))) as conn:
        for stmt in migrations._V25_PAGES_SCHEMA:
            conn.execute(stmt)
        conn.execute("INSERT INTO unified_blocks VALUES ('root', NULL, 'a0', '', '{}', 'x', 'x')")
        conn.commit()
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 22")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["page_trash", "jobs", "account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with closing(sqlite3.connect(str(ws_dir / "pages.db"))) as conn:
        assert conn.execute("SELECT parent_id, position FROM unified_blocks WHERE id = 'trash'").fetchone() == (None, "a1")
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 22")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["page_trash", "jobs", "account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with closing(sqlite3.connect(str(ws_dir / "pages.db"))) as conn:
        assert conn.execute("SELECT COUNT(*) FROM unified_blocks WHERE id = 'trash'").fetchone()[0] == 1


def test_v35_adds_folder_links_and_is_repeatable(data_dir):
    """users.db gains the folders-on-disk links (gamma/folder_links.py),
    the remote source's columns included, in step 35's frozen shape; a
    rerun leaves the table as it is."""
    v24_users_db(34)
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        assert not conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'folder_links'").fetchone()
    assert migrations.ensure_current()["applied"] == ["folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT * FROM folder_links").fetchall() == []
        assert migrations._columns(conn, "folder_links")[-9:] == ["remote_url", "token", "token_id", "kind", "page_id", "push", "state", "pull", "library"]
        conn.execute("INSERT INTO folder_links (id, workspace_id, folder_id, path, created_by, created_at) "
                     "VALUES ('l1', 'ws1', 'root', 'Papers', 'u1', '2026-01-01T00:00:00Z')")
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 34")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable over an existing table
    with connect_users_db() as conn:
        assert conn.execute("SELECT id, path, remote_url, token, token_id FROM folder_links").fetchall() == [("l1", "Papers", "", "", "")]


def test_v36_reshapes_the_folder_links_release_0_2_16_made(data_dir):
    """Release 0.2.16 created ``folder_links`` with a foreign key on
    ``workspace_id`` and without the remote source's columns, then added
    the columns as its own step 36. Step 36 here gives such a table step
    35's shape, rows kept, so a link may name another server's workspace;
    and a directory that release stamped 36 is current, not "newer"."""
    v24_users_db(35)
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("""CREATE TABLE folder_links (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL REFERENCES workspaces(id),
                folder_id TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE COLLATE NOCASE,
                notes INTEGER NOT NULL DEFAULT 1,
                created_by TEXT NOT NULL,
                created_at TEXT NOT NULL,
                cursor TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT '{}'
            )""")
        conn.execute("INSERT INTO folder_links (id, workspace_id, folder_id, path, created_by, created_at) "
                     "VALUES ('l1', 'ws1', 'root', 'Papers', 'u1', '2026-01-01T00:00:00Z')")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        ddl = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'folder_links'").fetchone()[0]
        assert "REFERENCES" not in ddl
        assert migrations._columns(conn, "folder_links")[-9:] == ["remote_url", "token", "token_id", "kind", "page_id", "push", "state", "pull", "library"]
        assert conn.execute("SELECT id, path, remote_url FROM folder_links").fetchall() == [("l1", "Papers", "")]
        conn.execute("INSERT INTO folder_links (id, workspace_id, folder_id, path, created_by, created_at, remote_url) "
                     "VALUES ('l2', 'wsOfAnotherServer', 'root', 'Shared', 'u1', '2026-01-02T00:00:00Z', 'https://nas')")
    assert migrations.data_version() == SCHEMA_VERSION == 74
    assert migrations.ensure_current()["applied"] == []  # 0.2.16's own step 36 left it here: current
    with connect_users_db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM folder_links").fetchone() == (2,)


def test_v50_adds_pull_on_for_a_folder_off_for_a_file(data_dir):
    """``folder_links`` gains ``pull``: a folder link goes on being pulled, a
    file link, which Gamma never writes, is not. A rerun changes nothing, a
    new database has the column in the same place, and no workspace is
    touched, so the workspace format stays where it was."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE folder_links DROP COLUMN library")
        conn.execute("ALTER TABLE folder_links DROP COLUMN pull")
        conn.executemany("INSERT INTO folder_links (id, workspace_id, folder_id, path, created_by, created_at, kind, push) "
                         "VALUES (?, 'ws1', 'root', ?, 'u1', '2026-01-01T00:00:00Z', ?, ?)",
                         [("l1", "Papers", "folder", 1), ("l2", "paper.pdf", "file", 1)])
        conn.execute("PRAGMA user_version = 49")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    assert 50 not in [v for v, _, _ in migrations.WORKSPACE_STEPS]
    with connect_users_db() as conn:
        assert conn.execute("SELECT id, kind, push, pull FROM folder_links ORDER BY id").fetchall() == [
            ("l1", "folder", 1, 1), ("l2", "file", 1, 0)]
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 49")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM folder_links").fetchone() == (2,)
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(folder_links)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS folder_links" in st][0])
    assert upgraded == migrations._columns(fresh, "folder_links")
    assert migrations.data_version() == SCHEMA_VERSION == 74


def test_v51_gives_every_token_its_own_workspace_alone(data_dir):
    """``integration_tokens`` gains ``workspaces``, ``''`` on every token so
    far: each goes on reading its own workspace only. A rerun changes
    nothing and a new database has the column in the same place."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN deletes")  # step 70's
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN comments")  # step 61's
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN asks")  # step 57's
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN edits")  # step 56's
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN workspaces")
        conn.execute("INSERT INTO integration_tokens VALUES ('t1', 'hash', 'u1', 'ws1', 'Codex', ?, 9999999999, 'read')",
                     (page_now(),))
        conn.execute("PRAGMA user_version = 50")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT id, workspace_id, workspaces FROM integration_tokens").fetchall() == [("t1", "ws1", "")]
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 50")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(integration_tokens)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS integration_tokens" in st][0])
    assert upgraded == migrations._columns(fresh, "integration_tokens")
    assert migrations.data_version() == SCHEMA_VERSION == 74


def test_v46_adds_the_file_links_and_push_columns(data_dir):
    """``folder_links`` gains ``kind``, ``page_id``, ``push`` and ``state``
    (files followed into a page, PDFs sent back from a kept folder): a link
    made before reads as a folder link that sends nothing back, its row
    kept; a rerun changes nothing, and no workspace is touched."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP TABLE folder_links")
        conn.execute(migrations._V35_FOLDER_LINKS)
        conn.execute("INSERT INTO folder_links (id, workspace_id, folder_id, path, created_by, created_at) "
                     "VALUES ('l1', 'ws1', 'root', 'Papers', 'u1', '2026-01-01T00:00:00Z')")
        conn.execute("PRAGMA user_version = 45")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["parent_page", "deleted_with", "page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    assert 46 not in [v for v, _, _ in migrations.WORKSPACE_STEPS]
    with connect_users_db() as conn:
        assert migrations._columns(conn, "folder_links")[-6:] == ["kind", "page_id", "push", "state", "pull", "library"]
        assert conn.execute("SELECT id, kind, page_id, push, state FROM folder_links").fetchall() == [
            ("l1", "folder", "", 0, "{}")]
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 45")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM folder_links").fetchone() == (1,)
        fresh = [r[1] for r in conn.execute("PRAGMA table_info(folder_links)")]
    assert fresh == migrations._columns(sqlite3.connect(":memory:").execute(
        [st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS folder_links" in st][0]).connection, "folder_links")
    assert migrations.data_version() == SCHEMA_VERSION == 74


def test_v39_moves_the_done_reminders_into_their_table(data_dir):
    """The account-wide ``reminders-done`` pref ({key: when}) becomes a
    row per key in ``reminders_done``, its workspace not yet known; the
    pref rows stay, and a rerun keeps what is there."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP TABLE reminders_done")
        conn.executemany("INSERT INTO user_prefs VALUES (?, '', ?, ?, ?)", [
            ("u-a", "reminders-done", '{"b1/2026-10-10/09:00": "2026-10-11T08:00:00.000Z", "b2/2026-10-12/": "2026-10-12T09:00:00.000Z"}', OLD),
            ("u-b", "reminders-done", "not json", OLD), ("u-b", "profile", "{}", OLD)])
        conn.execute("PRAGMA user_version = 38")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert sorted(conn.execute("SELECT * FROM reminders_done")) == [
            ("u-a", "b1/2026-10-10/09:00", "", "2026-10-11T08:00:00.000Z"),
            ("u-a", "b2/2026-10-12/", "", "2026-10-12T09:00:00.000Z")]
        assert conn.execute("SELECT COUNT(*) FROM user_prefs WHERE key = 'reminders-done'").fetchone() == (2,)
        conn.execute("UPDATE reminders_done SET workspace_id = 'ws1' WHERE key = 'b1/2026-10-10/09:00'")
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 38")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert sorted(conn.execute("SELECT key, workspace_id FROM reminders_done")) == [
            ("b1/2026-10-10/09:00", "ws1"), ("b2/2026-10-12/", "")]


def test_v40_adds_the_inbox_and_the_invitation_time(data_dir):
    """users.db gains ``inbox_items`` with its three indexes, and
    ``share_users`` gains ``added_at`` ('' on the invitations already
    there), in step 40's frozen shape; a rerun changes nothing, and no
    workspace is touched (the comments table comes from the pages.db
    schema statements)."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP TABLE inbox_items")
        conn.execute("ALTER TABLE share_users RENAME TO share_users_v40")
        conn.execute("CREATE TABLE share_users (token TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL, "
                     "PRIMARY KEY (token, user_id))")
        conn.execute("DROP TABLE share_users_v40")
        conn.execute("INSERT INTO share_users VALUES ('ws1.secret', 'u-a', 'edit')")
        conn.execute("PRAGMA user_version = 39")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    assert result["workspace_steps"] == ["ink_v2", "picture_kind", "parent_page", "deleted_with", "page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    assert 40 not in [v for v, _, _ in migrations.WORKSPACE_STEPS]  # a global step only: it does not move workspace_format()
    with connect_users_db() as conn:
        assert conn.execute("SELECT token, user_id, role, added_at FROM share_users").fetchall() == [
            ("ws1.secret", "u-a", "edit", "")]
        assert migrations._columns(conn, "inbox_items") == [
            "id", "user_id", "kind", "actor", "workspace_id", "page_id", "block_id", "thread_id", "comment_id",
            "share_token", "snippet", "at", "read_at", "archived_at", "agent", "agent_id", "agent_owner"]  # 54's, 66's
        indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index' "
                                              "AND tbl_name = 'inbox_items'")}
        assert {"idx_inbox_user", "idx_inbox_unread", "idx_inbox_comment"} <= indexes
        conn.execute("INSERT INTO inbox_items (id, user_id, kind, actor, workspace_id, at) "
                     "VALUES ('i1', 'u-a', 'shared', 'u-b', 'ws1', ?)", (OLD,))
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 39")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert conn.execute("SELECT id FROM inbox_items").fetchall() == [("i1",)]
        assert migrations._columns(conn, "share_users") == ["token", "user_id", "role", "added_at"]


def test_v24_adds_jobs_and_is_repeatable(data_dir):
    v24_users_db()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP TABLE jobs")
        conn.execute("PRAGMA user_version = 23")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["jobs", "account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT * FROM jobs").fetchall() == []
        indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'jobs'")}
        assert {"idx_jobs_owner", "idx_jobs_workspace"} <= indexes
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 23")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["jobs", "account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable over an existing table


WS25 = "wsAccounts25"
TASK_A, TASK_GHOST = "a" * 32, "b" * 32


def build_v24_accounts():
    """A version-24 data directory that names its accounts (alice, bob, the
    guest guest-x) by username everywhere: every users.db table, a
    workspace's op log, tombstone and trashed page, the backup task files.
    ``ghost`` is a name no account has."""
    from gamma.publisher_sessions import cipher

    v24_users_db()
    sealed = cipher().encrypt(json.dumps({"user": "alice", "host": "www.nature.com", "cookies": []}).encode())
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.executemany("INSERT INTO users (username, password_hash, is_guest, default_workspace, created_at) "
                         "VALUES (?, 'x', ?, ?, ?)", [("alice", 0, WS25, OLD), ("bob", 0, "", OLD), ("guest-x", 1, "", OLD)])
        conn.executemany("INSERT INTO sessions (token, username, created_at) VALUES (?, ?, ?)",
                         [("tok-a", "alice", page_now()), ("tok-ghost", "ghost", OLD)])
        conn.execute("INSERT INTO identities (provider, subject, username, created_at, last_login_at) "
                     "VALUES ('gamma-cloud', 'sub-a', 'alice', ?, ?)", (OLD, OLD))
        conn.execute("INSERT INTO integration_tokens VALUES ('t1', 'hash', 'bob', ?, 'Codex', ?, 9999999999, 'read')",
                     (WS25, OLD))
        conn.executemany("INSERT INTO publisher_sessions VALUES (?, 'www.nature.com', ?, 9999999999, ?)",
                         [("alice", sealed.decode("ascii"), OLD), ("bob", "not a token", OLD)])
        conn.execute("INSERT INTO workspaces (id, name, created_by, created_at, kind) VALUES (?, 'Lab', 'alice', ?, "
                     "'shared')", (WS25, OLD))
        conn.executemany("INSERT INTO workspace_members (workspace_id, username, role, added_by, added_at) "
                         "VALUES (?, ?, ?, ?, ?)", [(WS25, "alice", "owner", "alice", OLD),
                                                    (WS25, "bob", "editor", "ghost", OLD)])
        conn.execute("INSERT INTO pending_memberships VALUES (?, 'sub-c', 'carol', 'viewer', 'alice', ?)", (WS25, OLD))
        conn.execute("INSERT INTO shares (token, workspace_id, page_id, created_by, audience, role, allowed_users, "
                     "created_at) VALUES ('sh', ?, 'p1', 'alice', 'list', 'view', 'bob:edit, ghost:view,alice', ?)",
                     (WS25, OLD))
        conn.executemany("INSERT INTO user_prefs VALUES (?, '', 'profile', '{}', ?)", [("alice", OLD), ("ghost", OLD)])
        conn.execute("INSERT INTO ai_usage (username, at, kind) VALUES ('bob', ?, 'chat')", (OLD,))
        conn.execute("INSERT INTO mirrors (workspace_id, remote_url, remote_ws, token, owner, created_at) "
                     "VALUES (?, 'https://nas', 'r', 't', 'alice', ?)", (WS25, OLD))
        conn.executemany("INSERT INTO jobs (id, owner, kind, state, created_at) VALUES (?, ?, 'export', 'done', ?)",
                         [("j1", "alice", OLD), ("j2", "ghost", OLD), ("j3", "", OLD)])
        conn.executemany("INSERT INTO mcp_oauth VALUES (?, ?, '{}', 9999999999)",
                         [("code", "k1"), ("consent", "k2"), ("cloud_login", "k3"), ("client", "k4")])
        conn.commit()
    (config.WORKSPACES_DIR / WS25).mkdir(parents=True)
    pages_db = config.WORKSPACES_DIR / WS25 / "pages.db"
    _legacy_pages_db(pages_db, [("p1", "root", "Shared page", {})])
    with closing(sqlite3.connect(str(pages_db))) as conn:
        for stmt in migrations._V25_PAGES_SCHEMA:
            conn.execute(stmt)
        conn.execute("INSERT INTO unified_blocks VALUES ('trash', NULL, 'a1', '', '{}', ?, ?)", (OLD, OLD))
        conn.execute("INSERT INTO unified_blocks VALUES ('gone', 'trash', 'a0', 'Gone', ?, ?, ?)",
                     (json.dumps({"deleted_at": OLD, "deleted_by": "alice"}), OLD, OLD))
        conn.executemany("INSERT INTO page_ops (page_id, seq, actor, at, ops) VALUES ('p1', ?, ?, ?, '[]')",
                         [(1, "alice", OLD), (2, "link:Visitor", OLD), (3, "mirror", OLD), (4, "ghost", OLD),
                          (5, "", OLD)])
        conn.execute("INSERT INTO deleted_pages VALUES ('gone', ?, 'bob')", (OLD,))
        conn.commit()
    tasks = config.BACKUPS_DIR / "tasks"
    tasks.mkdir(parents=True)
    for task_id, owner in ((TASK_A, "alice"), (TASK_GHOST, "ghost")):
        (tasks / f"{task_id}.json").write_text(json.dumps({"id": task_id, "owner": owner, "name": "Nightly"}))


def account_state() -> dict:
    """Everything step 25 rewrites, read back as names (``ids_by_name``
    maps them) — the users.db rows, the workspace's op log, tombstone (a
    deleted row of the change log once step 27 ran) and trashed page, the
    backup task owners."""
    with connect_users_db() as conn:
        rows = {
            table: sorted(conn.execute(f"SELECT {cols} FROM {table}").fetchall())
            for table, cols in (
                ("sessions", "token, user_id"), ("identities", "subject, user_id"),
                ("integration_tokens", "id, user_id"), ("publisher_sessions", "host, user_id"),
                ("workspaces", "id, created_by"), ("workspace_members", "user_id, role, added_by"),
                ("pending_memberships", "username, invited_by"), ("shares", "token, created_by"),
                ("share_users", "token, user_id, role"), ("user_prefs", "user_id, key"), ("ai_usage", "user_id, kind"),
                ("mirrors", "workspace_id, owner"), ("jobs", "id, owner"), ("mcp_oauth", "kind, key_hash"))}
    with closing(sqlite3.connect(str(config.WORKSPACES_DIR / WS25 / "pages.db"))) as conn:
        rows["page_ops"] = conn.execute("SELECT seq, actor FROM page_ops ORDER BY seq").fetchall()
        rows["deleted"] = conn.execute("SELECT page_id, actor FROM page_changes WHERE kind = 'deleted'").fetchall()
        rows["deleted_by"] = json.loads(conn.execute(
            "SELECT properties FROM unified_blocks WHERE id = 'gone'").fetchone()[0])["deleted_by"]
    rows["tasks"] = sorted(json.loads((config.BACKUPS_DIR / "tasks" / f"{t}.json").read_text())["owner"]
                           for t in (TASK_A, TASK_GHOST))
    return rows


def test_v25_keys_accounts_by_id(data_dir):
    # every column that named an account holds its id; a name no account
    # has is dropped with its row (a session, a pref, a job), or becomes ''
    # where the row stays; allowed_users becomes share_users rows
    from gamma.publisher_sessions import cipher

    build_v24_accounts()
    assert migrations.ensure_current()["applied"] == ["account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    ids = ids_by_name()
    alice, bob = ids["alice"], ids["bob"]
    assert len(set(ids.values())) == 3 and all(len(i) == 12 for i in ids.values())
    assert account_state() == {
        "sessions": [("tok-a", alice)],
        "identities": [("sub-a", alice)],
        "integration_tokens": [("t1", bob)],
        "publisher_sessions": [("www.nature.com", alice)],  # bob's no longer opened: dropped
        "workspaces": [(WS25, alice)],
        "workspace_members": sorted([(alice, "owner", alice), (bob, "editor", "")]),
        "pending_memberships": [("carol", alice)],  # the cloud username invited stays a name
        "shares": [(f"{WS25}.sh", alice)],  # step 32 puts the workspace in front of the token
        "share_users": sorted([(f"{WS25}.sh", bob, "edit"), (f"{WS25}.sh", alice, "view")]),
        "user_prefs": [(alice, "profile")],
        "ai_usage": [(bob, "chat")],
        "mirrors": [(WS25, alice)],
        "jobs": sorted([("j1", alice), ("j3", "")]),
        "mcp_oauth": [("client", "k4")],
        "page_ops": [(1, alice), (2, "link:Visitor"), (3, "mirror"), (4, ""), (5, "")],
        "deleted": [("gone", bob)],  # the tombstone's actor, carried into the change log (step 27)
        "deleted_by": alice,
        "tasks": sorted(["", alice]),
    }
    with connect_users_db() as conn:
        assert "allowed_users" not in {r[1] for r in conn.execute("PRAGMA table_info(shares)")}
        assert conn.execute("SELECT username FROM users WHERE id = ?", (alice,)).fetchone() == ("alice",)
        indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
        assert {"identities_account", "idx_wm_user", "ai_usage_user_at", "idx_shares_page", "idx_shares_folder"} <= indexes
        sealed = conn.execute("SELECT encrypted FROM publisher_sessions").fetchone()[0]
    assert json.loads(cipher().decrypt(sealed.encode("ascii")))["user"] == alice  # re-sealed under the id
    # the code reads the new shape
    from gamma import auth, workspaces
    assert auth.session_lookup("tok-a")[:2] == (alice, "alice")
    assert workspaces.role_of(WS25, bob) == "editor"
    assert auth.share_access(auth.share_lookup(f"{WS25}.sh"), bob, False) == ("edit", "")

    assert migrations.ensure_current()["applied"] == []
    before = account_state()
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 24")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable: nothing changes again
    assert account_state() == before and ids_by_name() == ids


def test_v25_resumes_after_a_crash(data_dir, monkeypatch):
    # users.db changes as one transaction: a failure inside it leaves the
    # old shape whole; one after it (the workspace pass) leaves the ids, and
    # the rerun finishes the files with the same ids
    build_v24_accounts()
    real_reseal, real_each = migrations._v25_reseal_publisher_sessions, migrations._each_pages_db

    def fail(*_args):
        raise RuntimeError("disk full")

    monkeypatch.setattr(migrations, "_v25_reseal_publisher_sessions", fail)
    with pytest.raises(migrations.MigrationError, match="account_ids"):
        migrations.ensure_current()
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        assert "id" not in {r[1] for r in conn.execute("PRAGMA table_info(users)")}
        assert "allowed_users" in {r[1] for r in conn.execute("PRAGMA table_info(shares)")}
    monkeypatch.setattr(migrations, "_v25_reseal_publisher_sessions", real_reseal)
    monkeypatch.setattr(migrations, "_each_pages_db", fail)
    with pytest.raises(migrations.MigrationError, match="account_ids"):
        migrations.ensure_current()
    assert migrations.data_version() == 24
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        ids = dict(conn.execute("SELECT username, id FROM users").fetchall())
    monkeypatch.setattr(migrations, "_each_pages_db", real_each)
    assert migrations.ensure_current()["applied"] == ["account_ids", "block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    assert ids_by_name() == ids
    state = account_state()
    assert state["page_ops"][0] == (1, ids["alice"]) and state["tasks"] == sorted(["", ids["alice"]])


WS26 = "wsBlocks26"


def test_v26_gives_blocks_their_hot_fields(data_dir):
    # page_id filled in by the parent walk (a page's own id on it and below
    # it, kept in Recently deleted, '' on the reserved rows and on a row whose
    # parent is gone); kind and doc_id generated; the three indexes. Run
    # again, nothing changes. The global steps never rewrite a page's
    # properties, so the paper's flat doc_id makes no doc_id yet: step 52,
    # a workspace step, gives it its doc (test_v52_*).
    from conftest import page_id_drift

    v24_users_db()
    migrations.ensure_current()
    (config.WORKSPACES_DIR / WS26).mkdir(parents=True)
    pages_db = config.WORKSPACES_DIR / WS26 / "pages.db"
    _legacy_pages_db(pages_db, [
        ("trash", None, "", {}),
        ("pdf", "root", "A paper", {"doc_id": "d" * 24, "folder": "lab"}),
        ("hl", "pdf", "a quote", {"highlight_id": "h1", "pdf_position": {"pageNumber": 1}}),
        ("deep", "hl", "a reply", {}),
        ("ink", "pdf", "", {"ink_url": "/api/uploads/x.ink"}),
        ("box", "pdf", "boxed", {"text_box": {"x": 1}}),
        ("sheet", "pdf", "", {"sheet": {"size": "a4"}}),
        ("link", "pdf", "a link", {"highlight_id": "h2", "link_url": "", "link_page_id": "pdf"}),
        ("gone", "trash", "Trashed", {"deleted_at": OLD, "deleted_by": ""}),
        ("goneKid", "gone", "kept", {}),
        ("orphan", "nowhere", "lost", {}),
    ])
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 25")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]

    def blocks():
        with closing(sqlite3.connect(str(pages_db))) as conn:
            assert not page_id_drift(conn)
            indexes = {r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'unified_blocks'")}
            assert {"idx_ub_parent", "idx_ub_page", "idx_ub_kind", "idx_ub_doc"} <= indexes
            return {r[0]: r[1:] for r in conn.execute("SELECT id, page_id, kind, doc_id FROM unified_blocks")}

    before = blocks()
    from gamma.normalize import tree_block_id
    assert before == {
        "root": ("", None, None), "trash": ("", None, None),
        "pdf": ("pdf", "page", None), "hl": ("pdf", "highlight", None), "deep": ("pdf", "note", None),
        "ink": ("pdf", "ink", None), "box": ("pdf", "text_box", None), "sheet": ("pdf", "sheet", None),
        "link": ("pdf", "link", None), "gone": ("gone", "page", None), "goneKid": ("gone", "note", None),
        "orphan": ("", "note", None),
        # (step 29: the folder trees, the "lab" label of the paper a folder block)
        "folders": ("", None, None), "labels": ("", None, None),
        tree_block_id("folders", ("lab",)): ("folders", "folder", None),
    }
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 25")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["block_columns", "page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    assert blocks() == before
    with closing(sqlite3.connect(str(pages_db))) as conn:
        cols = [r[1] for r in conn.execute("PRAGMA table_xinfo(unified_blocks)")]
    assert cols == ["id", "parent_id", "position", "content", "properties", "created_at", "updated_at",
                    "page_id", "kind", "doc_id", "parent_page", "deleted_with", "work_folder",
                    "first_folder"]  # the shape a fresh workspace gets (db.PAGES_SCHEMA)


WS27 = "wsChanges27"
NEW = "2025-06-01T00:00:00.000000Z"


def test_v27_folds_tombstones_into_the_change_log(data_dir):
    # one row per page, seqs in the order the pages were last written (live
    # in the library, deleted in Recently deleted with its tombstone's time
    # and actor), then the tombstones of pages that are gone in the order
    # they went; deleted_pages is dropped; a mirror's cursors start over.
    # Run again, nothing changes.
    from gamma.normalize import block_columns
    from gamma.routers.sync import changes

    v24_users_db()
    migrations.ensure_current()
    (config.WORKSPACES_DIR / WS27).mkdir(parents=True)
    pages_db = config.WORKSPACES_DIR / WS27 / "pages.db"
    _legacy_pages_db(pages_db, [
        ("trash", None, "", {}),
        ("newer", "root", "Edited last", {}),
        ("older", "root", "Edited first", {}),
        ("note", "older", "a note", {}),
        ("binned", "trash", "In the trash", {"deleted_at": OLD, "deleted_by": "by-props"}),
    ])
    with closing(sqlite3.connect(str(pages_db))) as conn:  # the version-26 file
        for stmt in migrations._V25_PAGES_SCHEMA:
            conn.execute(stmt)
        block_columns(conn)
        conn.execute("UPDATE unified_blocks SET updated_at = ? WHERE id = 'newer'", (NEW,))
        conn.executemany("INSERT INTO deleted_pages VALUES (?, ?, ?)", [
            ("binned", NEW, "trasher"), ("goneLate", NEW, "late"), ("goneEarly", OLD, "early"),
            ("older", OLD, "stale")])  # a tombstone left on a live page: the page wins
        conn.commit()
    with connect_users_db() as conn:
        conn.execute("INSERT INTO workspaces (id, name, kind, created_by, created_at) VALUES (?, 'w', 'personal', '', ?)",
                     (WS27, OLD))
        conn.execute("INSERT INTO mirrors (workspace_id, remote_url, remote_ws, token, owner, remote_cursor, "
                     "local_cursor, created_at) VALUES (?, 'https://nas', 'r', 't', '', ?, ?, ?)",
                     (WS27, f"{OLD}|older", OLD, OLD))
        conn.execute("PRAGMA user_version = 26")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]

    def log():
        with closing(sqlite3.connect(str(pages_db))) as conn:
            assert not conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'deleted_pages'").fetchone()
            return conn.execute("SELECT seq, page_id, kind, at, actor FROM page_changes ORDER BY seq").fetchall()

    before = log()
    assert before[:5] == [
        (1, "binned", "deleted", NEW, "trasher"), (2, "older", "live", OLD, ""),
        (3, "newer", "live", NEW, ""), (4, "goneEarly", "deleted", OLD, "early"),
        (5, "goneLate", "deleted", NEW, "late"),
    ]
    assert [row[:3] for row in before[5:]] == [(6, "folders", "live"), (7, "labels", "live")]  # step 29
    with connect_users_db() as conn:
        assert conn.execute("SELECT remote_cursor, local_cursor FROM mirrors WHERE workspace_id = ?",
                            (WS27,)).fetchone() == ("", "")
    with closing(sqlite3.connect(str(pages_db))) as conn:  # the feed reads it
        feed = changes(conn, "", 100)
    assert [p["id"] for p in feed["pages"]] == ["older", "newer", "folders", "labels"] and feed["cursor"] == "7"
    assert [d["id"] for d in feed["deleted"]] == ["binned", "goneEarly", "goneLate"]
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 26")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["page_changes", "chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    assert log() == before


WS28 = "wsChats28"


def test_v28_moves_the_chats_and_builds_the_notes_index(data_dir):
    # The chats leave data.db for pages.db (block_id becomes bucket; a row
    # without a title gets ''), the notes index is built in pages.db from the
    # blocks (every block inside a page, a page's own row not; a page in
    # Recently deleted keeps its rows), and data.db keeps only what it can
    # rebuild. A step cut short between its two commits (the chats copied,
    # still in data.db) and a second run change nothing more.
    from conftest import notes_index_drift
    from gamma.normalize import block_columns, page_changes

    v24_users_db()
    migrations.ensure_current()
    (config.WORKSPACES_DIR / WS28).mkdir(parents=True)
    pages_db, data_db = (config.WORKSPACES_DIR / WS28 / name for name in ("pages.db", "data.db"))
    _legacy_pages_db(pages_db, [
        ("trash", None, "", {}),
        ("page", "root", "Wombat page", {}),
        ("note", "page", "a wombat at dusk", {}),
        ("hl", "page", "wombat highlight", {"highlight_id": "h1"}),
        ("binned", "trash", "Wombat bin", {"deleted_at": OLD, "deleted_by": ""}),
        ("binnedKid", "binned", "a binned wombat", {}),
    ])
    with closing(sqlite3.connect(str(pages_db))) as conn:  # the version-27 file
        for stmt in migrations._V25_PAGES_SCHEMA:
            conn.execute(stmt)
        block_columns(conn)
        page_changes(conn)
    with closing(sqlite3.connect(str(data_db))) as conn:  # data.db as step 27 left it
        conn.execute("CREATE TABLE chats (block_id TEXT PRIMARY KEY, messages TEXT NOT NULL, "
                     "updated_at TEXT NOT NULL, title TEXT NOT NULL DEFAULT '')")
        conn.execute("CREATE TABLE chat_history (id TEXT PRIMARY KEY, bucket TEXT NOT NULL, title TEXT NOT NULL "
                     "DEFAULT '', messages TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)")
        conn.executemany("INSERT INTO chats VALUES (?, ?, ?, ?)", [
            ("page", '[{"role": "user", "text": "hi"}]', OLD, "Named"), ("home:lab/x", "[]", OLD, "")])
        conn.execute("INSERT INTO chat_history VALUES ('h1', 'page', 'Earlier', '[]', ?, ?)", (OLD, OLD))
        conn.execute("CREATE VIRTUAL TABLE block_fts USING fts5(block_id UNINDEXED, page_id UNINDEXED, content)")
        conn.execute("INSERT INTO block_fts VALUES ('note', 'page', 'a stale wombat')")
        conn.execute("CREATE TABLE block_fts_meta (page_id TEXT PRIMARY KEY, updated_at TEXT NOT NULL, "
                     "ver INTEGER NOT NULL DEFAULT 0)")
        conn.execute("CREATE TABLE block_fts_rows (page_id TEXT NOT NULL, fts_rowid INTEGER NOT NULL, "
                     "PRIMARY KEY (page_id, fts_rowid)) WITHOUT ROWID")
        conn.execute("CREATE TABLE page_snaps (page_id TEXT PRIMARY KEY, img TEXT NOT NULL, at TEXT NOT NULL)")
        conn.execute("INSERT INTO page_snaps VALUES ('page', 'data:', ?)", (OLD,))
        conn.commit()

    def stamp(version):
        with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
            conn.execute(f"PRAGMA user_version = {version}")
            conn.commit()

    def state():
        with closing(sqlite3.connect(str(pages_db))) as conn:
            register_functions(conn)
            assert not notes_index_drift(conn)
            hits = conn.execute("SELECT block_id, page_id, content FROM block_fts WHERE block_fts MATCH 'wombat' "
                                "ORDER BY block_id").fetchall()
            chats = conn.execute("SELECT bucket, messages, updated_at, title FROM chats ORDER BY bucket").fetchall()
            history = conn.execute("SELECT id, bucket, title FROM chat_history").fetchall()
        with closing(sqlite3.connect(str(data_db))) as conn:
            tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        return hits, chats, history, tables

    stamp(27)
    assert migrations.ensure_current()["applied"] == ["chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    before = state()
    hits, chats, history, tables = before
    assert hits == [("binnedKid", "binned", "a binned wombat"), ("hl", "page", "wombat highlight"),
                    ("note", "page", "a wombat at dusk")]  # no page row, the stale data.db text gone
    from gamma.normalize import tree_block_id
    lab_x = tree_block_id("folders", ("lab", "x"))  # (step 29: a folder chat's bucket is its folder's id)
    assert chats == sorted([(lab_x, "[]", OLD, ""), ("page", '[{"role": "user", "text": "hi"}]', OLD, "Named")])
    assert history == [("h1", "page", "Earlier")]
    assert tables == {"page_snaps"}

    # Cut short after the copy: the chats are in both files.
    with closing(sqlite3.connect(str(data_db))) as conn:
        conn.execute("CREATE TABLE chats (block_id TEXT PRIMARY KEY, messages TEXT NOT NULL, updated_at TEXT NOT NULL)")
        conn.execute("INSERT INTO chats VALUES ('page', '[]', ?)", (NEW,))
        conn.commit()
    stamp(27)
    assert migrations.ensure_current()["applied"] == ["chats_and_notes_index", "folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    assert state() == before


WS29 = "wsFolders29"
# unified_blocks' kind as steps 26-28 defined it, frozen: no folder / label cases
_V28_KIND = """kind TEXT GENERATED ALWAYS AS (CASE
            WHEN parent_id IS NULL THEN NULL
            WHEN parent_id IN ('root', 'trash') THEN 'page'
            WHEN json_type(properties, '$.ink_url') IS NOT NULL THEN 'ink'
            WHEN json_type(properties, '$.text_box') = 'object' THEN 'text_box'
            WHEN json_type(properties, '$.sheet') = 'object' THEN 'sheet'
            WHEN json_extract(properties, '$.link_url') != ''
                OR json_extract(properties, '$.link_page_id') != '' THEN 'link'
            WHEN json_extract(properties, '$.highlight_id') != '' THEN 'highlight'
            ELSE 'note' END) VIRTUAL"""


def _v28_pages_db(path: Path, blocks, kind=_V28_KIND):
    """A pages.db as step 28 left it: the block table with the hot fields
    of its time (``kind``, ``_V28_KIND`` unless a later step's), the change
    log, the chats, the notes index."""
    from gamma.db import CHATS_SCHEMA
    from gamma.normalize import block_fts, page_changes

    _legacy_pages_db(path, blocks)
    with closing(sqlite3.connect(str(path))) as conn:
        register_functions(conn)
        for stmt in migrations._V25_PAGES_SCHEMA:
            conn.execute(stmt)
        conn.execute("ALTER TABLE unified_blocks ADD COLUMN page_id TEXT NOT NULL DEFAULT ''")
        conn.execute(f"ALTER TABLE unified_blocks ADD COLUMN {kind}")
        conn.execute("ALTER TABLE unified_blocks ADD COLUMN doc_id TEXT GENERATED ALWAYS AS "
                     "(json_extract(properties, '$.doc_id')) VIRTUAL")
        conn.execute("UPDATE unified_blocks SET page_id = CASE WHEN parent_id IN ('root', 'trash') THEN id "
                     "WHEN parent_id IS NULL THEN '' ELSE parent_id END")
        for stmt in ("CREATE INDEX idx_ub_page ON unified_blocks(page_id)",
                     "CREATE INDEX idx_ub_kind ON unified_blocks(kind)",
                     "CREATE INDEX idx_ub_doc ON unified_blocks(doc_id) WHERE doc_id IS NOT NULL"):
            conn.execute(stmt)
        page_changes(conn)
        for stmt in CHATS_SCHEMA:
            conn.execute(stmt)
        conn.commit()
        block_fts(conn)


def test_v29_makes_folders_and_labels_blocks(data_dir):
    # Folder blocks for every path in use (the pages' labels, the folder chats'
    # buckets — an empty folder's chat makes its folder), nested by segment,
    # siblings by name; label blocks for every label name; each page filed by
    # id and not stamped; the chats moved to their folder's id; the kind
    # column gains the folder / label cases; the two trees get their change-log
    # row. In users.db a folder share names its folder's id (one whose folder
    # is gone goes), and the pinned-folders prefs become pins on the folder
    # blocks — the newest of every member's — and go. Run again, nothing changes.
    from conftest import notes_index_drift, page_id_drift
    from gamma.normalize import tree_block_id

    v24_users_db()
    migrations.ensure_current()
    (config.WORKSPACES_DIR / WS29).mkdir(parents=True)
    pages_db = config.WORKSPACES_DIR / WS29 / "pages.db"
    _v28_pages_db(pages_db, [
        ("trash", None, "", {}),
        ("p1", "root", "Filed twice", {"folder": "Physics/QEC, Math ", "category": "read, todo", "doi": "x"}),
        ("p1note", "p1", "a qubit note", {}),
        ("p2", "root", "Filed once", {"folder": "Physics", "category": "todo"}),
        ("p3", "trash", "Binned", {"folder": "Old/Archive", "deleted_at": OLD, "deleted_by": ""}),
        ("p4", "root", "Unfiled", {"folder": "", "category": ""}),
    ])
    with closing(sqlite3.connect(str(pages_db))) as conn:
        conn.executemany("INSERT INTO chats (bucket, messages, updated_at, title) VALUES (?, ?, ?, ?)", [
            ("home:Physics/QEC", '[{"role": "user", "text": "qec"}]', OLD, "QEC chat"),
            ("home:Empty/Chat", '[{"role": "user", "text": "empty"}]', OLD, ""),
            ("home", '[{"role": "user", "text": "root"}]', OLD, ""),
            ("home:", '[{"role": "user", "text": "stray"}]', OLD, "Stray")])
        conn.execute("INSERT INTO chat_history VALUES ('hh1', 'home:Physics', 'Old one', '[]', ?, ?)", (OLD, OLD))
        conn.commit()
        seqs = dict(conn.execute("SELECT page_id, seq FROM page_changes").fetchall())
    with connect_users_db() as conn:
        for name in ("alice29", "bob29"):
            conn.execute("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)",
                         (f"id-{name}", name, OLD))
        conn.execute("INSERT INTO workspaces (id, name, kind, created_by, created_at) VALUES (?, 'w', 'personal', '', ?)",
                     (WS29, OLD))
        conn.executemany("INSERT INTO shares (token, workspace_id, page_id, folder, created_by, created_at) "
                         "VALUES (?, ?, ?, ?, '', ?)", [("shQ", WS29, "", "Physics/QEC", OLD),
                                                        ("shGone", WS29, "", "Gone/Path", OLD),
                                                        ("shTwin", WS29, "", "physics/qec", OLD),  # resolves to shQ's folder
                                                        ("shPage", WS29, "p2", "", OLD)])
        conn.executemany("INSERT INTO share_users (token, user_id, role) VALUES (?, 'id-bob29', 'view')",
                         [("shGone",), ("shTwin",)])
        conn.executemany("INSERT INTO user_prefs VALUES (?, ?, 'pinned-folders', ?, ?)", [
            ("id-alice29", WS29, json.dumps([{"path": "Physics", "at": "2025-01-01T00:00:00.000Z"},
                                              {"path": "Nowhere", "at": "2025-01-02T00:00:00.000Z"}]), OLD),
            ("id-bob29", WS29, json.dumps([{"path": "Physics", "at": "2025-06-01T00:00:00.000Z"},
                                            {"path": "Old/Archive", "at": "2025-02-01T00:00:00.000Z"}]), OLD)])
        conn.execute("INSERT INTO user_prefs VALUES ('id-bob29', ?, 'open-tabs', '[]', ?)", (WS29, OLD))
        conn.execute("PRAGMA user_version = 28")
        conn.commit()

    def folder(*names):
        return tree_block_id("folders", names)

    def label(name):
        return tree_block_id("labels", (name,))

    assert migrations.ensure_current()["applied"] == ["folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]

    def state():
        with closing(sqlite3.connect(str(pages_db))) as conn:
            register_functions(conn)
            assert not page_id_drift(conn) and not notes_index_drift(conn)
            blocks = {r[0]: r[1:] for r in conn.execute(
                "SELECT id, parent_id, content, kind, properties, updated_at FROM unified_blocks")}
            chats = sorted(conn.execute("SELECT bucket, title FROM chats").fetchall())
            history = sorted(conn.execute("SELECT bucket, title FROM chat_history").fetchall())
            changes = dict(conn.execute("SELECT page_id, seq FROM page_changes").fetchall())
            order = [r[0] for r in conn.execute(
                "SELECT content FROM unified_blocks WHERE parent_id = 'folders' ORDER BY position")]
        with connect_users_db() as conn:
            shares = sorted(conn.execute("SELECT token, folder FROM shares WHERE workspace_id = ?", (WS29,)).fetchall())
            invited = conn.execute("SELECT token FROM share_users").fetchall()
            prefs = sorted(conn.execute("SELECT user_id, key FROM user_prefs WHERE workspace_id = ?", (WS29,)).fetchall())
        return blocks, chats, history, changes, order, shares, invited, prefs

    before = state()
    blocks, chats, history, changes, order, shares, invited, prefs = before
    assert blocks["folders"][:3] == (None, "", None) and blocks["labels"][:3] == (None, "", None)
    assert order == ["Empty", "Math", "Old", "Physics"]  # siblings by name
    assert {k: v[:3] for k, v in blocks.items() if v[2] in ("folder", "label")} == {
        folder("Physics"): ("folders", "Physics", "folder"), folder("Physics", "QEC"): (folder("Physics"), "QEC", "folder"),
        folder("Math"): ("folders", "Math", "folder"), folder("Old"): ("folders", "Old", "folder"),
        folder("Old", "Archive"): (folder("Old"), "Archive", "folder"),
        folder("Empty"): ("folders", "Empty", "folder"), folder("Empty", "Chat"): (folder("Empty"), "Chat", "folder"),
        label("read"): ("labels", "read", "label"), label("todo"): ("labels", "todo", "label")}
    props = {pid: json.loads(blocks[pid][3]) for pid in ("p1", "p2", "p3", "p4")}
    assert props["p1"] == {"folders": [folder("Physics", "QEC"), folder("Math")],
                           "labels": [label("read"), label("todo")], "doi": "x"}
    assert props["p2"] == {"folders": [folder("Physics")], "labels": [label("todo")]}
    assert props["p3"] == {"folders": [folder("Old", "Archive")], "deleted_at": OLD, "deleted_by": ""}
    assert props["p4"] == {}
    assert all(blocks[pid][4] == OLD for pid in props)  # refiling is no edit: nothing stamped
    assert {pid: changes[pid] for pid in seqs} == seqs and {"folders", "labels"} <= changes.keys()
    assert json.loads(blocks[folder("Physics")][3]) == {"pinned": "2025-06-01T00:00:00.000Z"}  # the newest pin
    assert json.loads(blocks[folder("Old", "Archive")][3]) == {"pinned": "2025-02-01T00:00:00.000Z"}
    assert chats == sorted([(folder("Physics", "QEC"), "QEC chat"), (folder("Empty", "Chat"), ""), ("home", "")])
    assert history == sorted([(folder("Physics"), "Old one"), ("home", "Stray")])  # "home" was taken: filed
    # one share per folder: the twin went (step 32 puts the workspace in front of the tokens)
    assert shares == sorted([(f"{WS29}.shQ", folder("Physics", "QEC")), (f"{WS29}.shPage", "")])
    assert invited == []
    assert prefs == [("id-bob29", "open-tabs")]

    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 28")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["folder_blocks", "highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    assert state() == before


WS30 = "wsHighlights30"
# unified_blocks' kind as step 29 defined it, frozen: a highlight by its highlight_id
_V29_KIND = """kind TEXT GENERATED ALWAYS AS (CASE
            WHEN parent_id IS NULL THEN NULL
            WHEN parent_id IN ('root', 'trash') THEN 'page'
            WHEN page_id = 'folders' THEN 'folder'
            WHEN page_id = 'labels' THEN 'label'
            WHEN json_type(properties, '$.ink_url') IS NOT NULL THEN 'ink'
            WHEN json_type(properties, '$.text_box') = 'object' THEN 'text_box'
            WHEN json_type(properties, '$.sheet') = 'object' THEN 'sheet'
            WHEN json_extract(properties, '$.link_url') != ''
                OR json_extract(properties, '$.link_page_id') != '' THEN 'link'
            WHEN json_extract(properties, '$.highlight_id') != '' THEN 'highlight'
            ELSE 'note' END) VIRTUAL"""


def _scaled(x1, y1, x2, y2, w=600, h=800, page=None, **extra):
    """A rect as positions before step 30 kept it: its own render size and page."""
    return {"x1": x1, "y1": y1, "x2": x2, "y2": y2, "width": w, "height": h,
            **({"pageNumber": page} if page else {}), **extra}


def _v29_highlights_db(path: Path, doc: str):
    """A pages.db as step 29 left it, with highlights, links, ink, a text
    box and attachments in the shapes before step 30."""
    from gamma.normalize import folder_blocks

    sized = _scaled(1, 1, 2, 2, w=100, h=100)
    _v28_pages_db(path, [
        ("trash", None, "", {}),
        ("pdf", "root", "A paper", {"doc_id": doc, "source_url": f"/api/uploads/{doc}.pdf"}),
        ("ext", "root", "Proxied", {"doc_id": "e" * 24, "source_url": "https://x.test/p.pdf"}),
        ("copy", "root", "A copy", {"source_url": f"/api/uploads/{doc}.pdf"}),
        ("pdf2", "root", "Cited", {"doc_id": "f" * 24}),
        ("hl", "pdf", "a quote", {"highlight_id": "hl", "quote": "q", "pdf_page": 2, "pdf_position": {
            "pageNumber": 2, "boundingRect": _scaled(10, 20, 110, 60, page=2),
            "rects": [_scaled(10, 20, 110, 40, page=2), _scaled(20, 80, 120, 120, w=1200, h=1600, page=2)]}}),
        ("hl2", "pdf", "a copy's", {"highlight_id": "copied-id", "quote": "", "pdf_page": 1, "pdf_position": {
            "boundingRect": _scaled(5, 5, 50, 50, w=612, h=792, page=1, area=True), "rects": []}}),
        ("tgt", "pdf2", "the cited passage", {"highlight_id": "t-hl", "pdf_page": 4, "pdf_position": {
            "boundingRect": {"x1": 1, "y1": 1, "x2": 2, "y2": 2}, "rects": [sized]}}),
        ("link", "pdf", "", {"highlight_id": "lk", "link_url": "", "link_page_id": "pdf2", "link_highlight_id": "t-hl",
                             "pdf_page": 1, "pdf_position": {"pageNumber": 1, "boundingRect": sized, "rects": [sized]}}),
        ("deadlink", "pdf", "", {"highlight_id": "dl", "link_url": "https://x.test", "link_page_id": "",
                                 "link_highlight_id": "", "pdf_position": {"pageNumber": 1, "boundingRect": sized,
                                                                           "rects": [sized]}}),
        ("attached", "pdf", "imported", {"highlight_id": "att", "quote": "imported", "pdf_page": 3,
                                         "pdf_position": None, "linked_highlight_id": "copied-id"}),
        ("unlinked", "pdf", "", {"highlight_id": "un", "pdf_page": 3, "linked_highlight_id": "nowhere"}),
        ("ink", "pdf", "", {"ink_url": "/api/uploads/a.ink", "ink_strokes": 1, "pdf_page": 1, "pdf_position": {
            "pageNumber": 1, "boundingRect": _scaled(3, 4, 30, 40, w=612, h=792, page=1),
            "rects": [_scaled(3, 4, 30, 40, w=612, h=792, page=1)]}}),
        ("box", "pdf", "typed", {"text_box": {"x": 1}, "pdf_page": 1}),
        ("paged", "pdf", "a note once on a page", {"pdf_page": 5}),
        ("pageless", "pdf", "", {"highlight_id": "q", "quote": "x"}),
    ], kind=_V29_KIND)
    with closing(sqlite3.connect(str(path))) as conn:
        register_functions(conn)
        folder_blocks(conn)  # the reserved trees step 29 wrote


def assert_highlight_shape(props: dict, doc: str, *, documents: bool = False) -> None:
    """What step 30 makes of ``_v29_highlights_db``'s blocks (``{id:
    properties}``): its pages as the global step leaves them, or with
    ``documents`` as step 52 then makes them (a restore runs every workspace
    step on the copy), and its highlights."""
    if documents:
        pdf = {"format": "pdf", "name": "", "ext": ".pdf"}
        assert props["pdf"] == {"doc": {**pdf, "hash": doc, "at": "store"}}
        assert props["ext"] == {"doc": {**pdf, "hash": "e" * 24, "at": "url", "url": "https://x.test/p.pdf"}}
        assert props["copy"] == {"doc": {**pdf, "hash": doc, "at": "store", "copy": True}}
    else:
        assert props["pdf"] == {"doc_id": doc}
        assert props["ext"] == {"doc_id": "e" * 24, "source_url": "https://x.test/p.pdf"}
        assert props["copy"] == {"source_url": f"/api/uploads/{doc}.pdf"}  # no doc_id: not derivable
    assert_highlights_shaped(props)


def assert_highlights_shaped(props: dict) -> None:
    """What step 30 makes of ``_v29_highlights_db``'s highlights, links, ink and notes."""
    assert props["hl"] == {"quote": "q", "pdf_position": {
        "pageNumber": 2, "width": 600, "height": 800, "boundingRect": {"x1": 10, "y1": 20, "x2": 110, "y2": 60},
        "rects": [{"x1": 10, "y1": 20, "x2": 110, "y2": 40}, {"x1": 10.0, "y1": 40.0, "x2": 60.0, "y2": 60.0}]}}
    assert props["hl2"] == {"quote": "", "pdf_position": {
        "pageNumber": 1, "width": 612, "height": 792, "boundingRect": {"x1": 5, "y1": 5, "x2": 50, "y2": 50},
        "rects": [{"x1": 5, "y1": 5, "x2": 50, "y2": 50}], "area": True}}
    bare = {"x1": 1, "y1": 1, "x2": 2, "y2": 2}
    assert props["tgt"] == {"pdf_position": {"pageNumber": 4, "width": 100, "height": 100,
                                             "boundingRect": bare, "rects": [bare]}}
    assert props["link"] == {"link_url": "", "link_page_id": "pdf2", "link_block_id": "tgt", "pdf_position": {
        "pageNumber": 1, "width": 100, "height": 100, "boundingRect": bare, "rects": [bare]}}
    assert props["deadlink"] == {"link_url": "https://x.test", "link_page_id": "", "pdf_position": {
        "pageNumber": 1, "width": 100, "height": 100, "boundingRect": bare, "rects": [bare]}}
    assert props["attached"] == {"quote": "imported", "pdf_position": {"pageNumber": 3},
                                 "linked_highlight_id": "hl2"}
    assert props["unlinked"] == {"pdf_position": {"pageNumber": 3}}
    assert props["ink"] == {"ink_url": "/api/uploads/a.ink", "ink_strokes": 1, "pdf_position": {
        "pageNumber": 1, "width": 612, "height": 792, "boundingRect": {"x1": 3, "y1": 4, "x2": 30, "y2": 40},
        "rects": [{"x1": 3, "y1": 4, "x2": 30, "y2": 40}]}}
    assert props["box"] == {"text_box": {"x": 1}, "pdf_page": 1}  # a box's only page
    assert props["paged"] == {} and props["pageless"] == {"quote": "x"}


def test_v30_gives_highlights_their_shape(data_dir):
    # The block id is the highlight's: highlight_id goes, a link region's
    # link_highlight_id becomes link_block_id (that highlight's block on the
    # page it links to; one that names none goes), an attached note's
    # linked_highlight_id names the block. pdf_position keeps the page and
    # its size once (a rect measured at another size scaled into it, the
    # page from pdf_page when the position named none, area: true at the
    # top); pdf_page goes but on a text box; a highlight with no position
    # but a page keeps its page as one, one with neither is a note. The
    # stored copy's source_url goes. The kind column's highlight case reads
    # pdf_position. Nothing is stamped or touched, users.db is untouched,
    # and a second run changes nothing.
    from conftest import notes_index_drift, page_changes_drift, page_id_drift

    doc = "d" * 24
    v24_users_db()
    migrations.ensure_current()
    (config.WORKSPACES_DIR / WS30).mkdir(parents=True)
    pages_db = config.WORKSPACES_DIR / WS30 / "pages.db"
    _v29_highlights_db(pages_db, doc)
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 29")
        conn.commit()
        users_before = list(conn.iterdump())

    assert migrations.ensure_current()["applied"] == ["highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]

    def state():
        with closing(sqlite3.connect(str(pages_db))) as conn:
            register_functions(conn)
            assert not page_id_drift(conn) and not notes_index_drift(conn) and not page_changes_drift(conn)
            blocks = {r[0]: (json.loads(r[1]), r[2], r[3]) for r in conn.execute(
                "SELECT id, properties, kind, updated_at FROM unified_blocks")}
            changes = conn.execute("SELECT page_id, seq, at FROM page_changes ORDER BY seq").fetchall()
        return blocks, changes

    before = state()
    blocks, _changes = before
    assert_highlight_shape({bid: b[0] for bid, b in blocks.items()}, doc)
    assert {bid: blocks[bid][1] for bid in ("hl", "hl2", "tgt", "link", "deadlink", "attached", "unlinked", "ink",
                                            "box", "paged", "pageless")} == {
        "hl": "highlight", "hl2": "highlight", "tgt": "highlight", "link": "link", "deadlink": "link",
        "attached": "highlight", "unlinked": "highlight", "ink": "ink", "box": "text_box", "paged": "note",
        "pageless": "note"}
    assert all(updated == OLD for bid, (_p, _k, updated) in blocks.items()
               if bid not in ("folders", "labels"))  # a shape is no edit: nothing stamped
    with closing(sqlite3.connect(str(pages_db))) as conn:
        table_sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'unified_blocks'").fetchone()[0]
        assert "$.pdf_position') = 'object'" in table_sql and "highlight_id" not in table_sql
        assert conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'idx_ub_kind'").fetchone()
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        assert list(conn.iterdump()) == users_before  # nothing but its version

    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 29")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["highlight_shape", "session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    assert state() == before


def _legacy_pages_db(path: Path, blocks):
    with closing(sqlite3.connect(str(path))) as conn:
        conn.execute("""CREATE TABLE unified_blocks (id TEXT PRIMARY KEY, parent_id TEXT, position TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '', properties TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""")
        conn.execute("INSERT INTO unified_blocks VALUES ('root', NULL, 'a0', '', '{}', ?, ?)", (OLD, OLD))
        for bid, parent, content, props in blocks:
            conn.execute("INSERT INTO unified_blocks VALUES (?, ?, 'a0', ?, ?, ?, ?)",
                         (bid, parent, content, json.dumps(props), OLD, OLD))
        conn.commit()


def test_fresh_directory_needs_no_migration(data_dir):
    assert migrations.status()["fresh"] is True
    assert migrations.ensure_current()["applied"] == []
    connect_users_db().close()  # created at the current version
    assert migrations.data_version() == SCHEMA_VERSION
    assert migrations.ensure_current()["applied"] == []


def test_a_directory_below_the_floor_is_refused_with_guidance(data_dir):
    """A data directory older than MIN_UPGRADABLE is refused untouched, and
    the refusal says what to run: the release UPGRADE_VIA names, which
    carries the steps this build no longer has."""
    v24_users_db(version=migrations.MIN_UPGRADABLE - 1)
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        before = list(conn.iterdump())
    with pytest.raises(migrations.TooOldDataError) as caught:
        migrations.ensure_current()
    assert caught.value.version == migrations.MIN_UPGRADABLE - 1
    guide = migrations.guidance(caught.value)
    assert guide["title"].startswith("This Gamma needs an earlier release")
    assert "Nothing has been changed" in guide["status"] and guide["fallback"]["steps"] == []
    assert any(migrations.UPGRADE_VIA["image"] in step and "docker compose" in step for step in guide["steps"])
    assert any("Desktop app" in step for step in guide["steps"])
    assert guide["data_dir"] == str(config.DATA_DIR)
    with pytest.raises(SchemaOutdated):  # nothing but the runner may open it, and the runner refused
        connect_users_db()
    assert migrations.status()["version"] == migrations.MIN_UPGRADABLE - 1
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        assert list(conn.iterdump()) == before
    # The server comes up as one page saying the same, at every address and
    # as JSON under /api, instead of exiting into a restart loop.
    from fastapi.testclient import TestClient
    with TestClient(app_mod.create_app()) as client:
        page = client.get("/some/page?x=1")
        assert page.status_code == 503 and "text/html" in page.headers["content-type"]
        assert guide["title"] in page.text and migrations.UPGRADE_VIA["image"] in page.text
        api = client.get("/api/session")
        assert api.status_code == 503 and api.json()["error"] == "data_directory_not_upgradable"
        assert api.json()["steps"] == guide["steps"]
        assert client.post("/api/blocks", json={}).status_code == 503
        assert client.get("/api/health").status_code == 503
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        assert list(conn.iterdump()) == before


def test_newer_data_directory_is_refused(data_dir):
    build_v24_accounts()
    migrations.ensure_current()
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION + 1}")
        conn.commit()
    with pytest.raises(migrations.NewerDataError) as caught:
        migrations.ensure_current()
    guide = migrations.guidance(caught.value)
    assert guide["kind"] == "newer" and guide["title"] == "Gamma needs an update to open your library"
    assert guide["status"].startswith("Your library is safe")
    # the way forward is to update this Gamma, as it was installed; staying on this
    # release is a folded-away technical line
    assert guide["steps"] == [migrations.UPDATE_STEPS["checkout"]]  # a checkout run by hand (no stamped version)
    assert any("--restore" in line for line in guide["details"])
    # ...and the app serves that instead of its routes (gamma/standby.py, tests/test_standby.py)
    from fastapi.testclient import TestClient
    with TestClient(app_mod.create_app()) as client:
        assert client.get("/api/health").json()["details"] == guide["details"]


def test_a_failed_step_is_explained_with_its_snapshot(data_dir, monkeypatch):
    build_v24_accounts()

    def broken(conn):
        raise RuntimeError("disk full (simulated)")

    monkeypatch.setattr(migrations, "STEPS", [(v, n, broken if v == 26 else fn) for v, n, fn in migrations.STEPS])
    with pytest.raises(migrations.MigrationError, match="disk full") as caught:
        migrations.ensure_current()
    assert caught.value.step == "26 (block_columns)" and caught.value.version == 25
    guide = migrations.guidance(caught.value)
    assert guide["title"] == "The upgrade paused before it finished"
    assert "schema version 25" in guide["summary"] and "resumes" in guide["summary"]
    assert guide["snapshot"] == caught.value.snapshot and Path(guide["snapshot"]).is_dir()
    assert any(Path(guide["snapshot"]).name in step for step in guide["fallback"]["steps"])


def test_backups_are_pruned_only_on_request(data_dir, monkeypatch):
    v24_users_db()
    monkeypatch.setattr(backups, "KEEP_BACKUPS", 2)
    backups.create("a")
    backups.create("b")   # a second one within the same second gets the next stamp
    backups.create("c")
    names = [b["name"] for b in backups.list_backups()]
    assert len(names) == 3  # hand-made backups are never pruned by themselves...
    assert backups.prune_backups() == [] and backups.prune_backups(keep=0) == []  # ...nor on request
    auto = [backups.create(f"v{n}", auto=True)["name"] for n in (1, 2, 3)]  # the runner's are
    assert backups.prune_backups() == auto[:1]
    assert backups.prune_backups(keep=0) == auto[1:] and [b["name"] for b in backups.list_backups()] == names


def test_backup_with_uploads_zip_and_restore(data_dir):
    build_v24_accounts()
    uploads = data_dir / "workspaces" / WS25 / "uploads"
    uploads.mkdir()
    for name in ("docA.pdf", "docB.pdf"):
        (uploads / name).write_bytes(b"%PDF-1.4 " + name.encode())
    migrations.ensure_current()
    pdf = uploads / "docA.pdf"
    b = backups.create("full", uploads=True)
    assert b["uploads"] is True and b["upload_files"] == 2 and b["size_bytes"] > 0
    assert (Path(b["path"]) / "workspaces" / WS25 / "uploads" / "docA.pdf").read_bytes() == pdf.read_bytes()
    assert backups.backup_path("../../etc") is None and backups.info("nope") is None
    # the zip holds every file at its relative path
    import io
    import zipfile
    z = zipfile.ZipFile(io.BytesIO(b"".join(backups.stream_zip(b["name"]))))
    assert z.read(f"workspaces/{WS25}/uploads/docA.pdf") == pdf.read_bytes() and z.testzip() is None
    assert "manifest.json" in z.namelist() and f"workspaces/{WS25}/uploads/docA.pdf" in z.namelist()
    # damage the live data, restore, and it is back
    pdf.unlink()
    pages_db = data_dir / "workspaces" / WS25 / "pages.db"
    with closing(sqlite3.connect(str(pages_db))) as conn:
        register_functions(conn)  # the notes index's triggers call textnorm
        conn.execute("DELETE FROM unified_blocks WHERE id = 'p1'")
        conn.commit()
    r = backups.restore(b["name"])
    assert r["files"] >= 3 and pdf.is_file()
    with closing(sqlite3.connect(str(pages_db))) as conn:
        assert conn.execute("SELECT 1 FROM unified_blocks WHERE id = 'p1'").fetchone()
    assert backups.delete(b["name"]) is True and backups.delete(b["name"]) is False


def test_v31_drops_the_dead_session_column(data_dir, monkeypatch):
    # sessions loses guest_date, which the guest login wrote and nothing read;
    # the rows stay, so no one is signed out. Step 25 builds the table as its
    # own time shaped it (_V25_USERS_SCHEMA), guest_date included, so a
    # directory stopped at version 30 still has the column and step 31 is what
    # takes it away. A second run changes nothing.
    v24_users_db()
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("INSERT INTO users (username, password_hash, created_at) VALUES ('alice31', 'x', ?)", (OLD,))
        conn.execute("INSERT INTO sessions (token, username, guest_date, created_at, via) VALUES (?, ?, ?, ?, ?)",
                     ("tok-31", "alice31", "2026-01-01", OLD, "cloud"))
        conn.commit()
    with monkeypatch.context() as m:
        release_of(m, 30)
        assert migrations.ensure_current()["applied"][-1] == "highlight_shape"
    assert migrations.data_version() == 30
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        assert [r[1] for r in conn.execute("PRAGMA table_info(sessions)")] == ["token", "user_id", "guest_date", "created_at", "via"]
        (alice,) = conn.execute("SELECT id FROM users WHERE username = 'alice31'").fetchone()
    assert migrations.ensure_current()["applied"] == ["session_columns", "share_token_workspace", "page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        assert [r[1] for r in conn.execute("PRAGMA table_info(sessions)")] == ["token", "user_id", "created_at", "via"]
        assert conn.execute("SELECT user_id, created_at, via FROM sessions WHERE token = 'tok-31'").fetchone() == (alice, OLD, "cloud")
    assert migrations.ensure_current()["applied"] == []


def test_v32_puts_the_workspace_in_front_of_share_tokens(data_dir, monkeypatch):
    # a share token becomes <workspace id>.<secret>, so a router can place
    # share traffic by its prefix: every bare token in shares gains its
    # workspace in front and the invitations keyed by it follow, together; a
    # token with a dot is left as it is, and a second run changes nothing.
    # The bare tokens, what links sent out before carry, name no share now.
    v24_users_db()
    with monkeypatch.context() as m:
        release_of(m, 31)
        assert migrations.ensure_current()["applied"][-1] == "session_columns"
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.executemany("INSERT INTO shares (token, workspace_id, page_id, folder, created_by, created_at) "
                         "VALUES (?, ?, ?, ?, 'u-a', ?)",
                         [("pageTok32", "ws32", "p1", "", OLD), ("folderTok32", "ws32", "", "f1", OLD),
                          ("otherTok32", "ws32b", "p1", "", OLD), ("ws32b.minted32", "ws32b", "p2", "", OLD)])
        conn.executemany("INSERT INTO share_users (token, user_id, role) VALUES (?, ?, ?)",
                         [("pageTok32", "u-b", "edit"), ("pageTok32", "u-c", "view"), ("folderTok32", "u-b", "view"),
                          ("ws32b.minted32", "u-b", "view")])
        conn.commit()
    expected_shares = [("ws32.folderTok32", "ws32"), ("ws32.pageTok32", "ws32"),
                       ("ws32b.minted32", "ws32b"), ("ws32b.otherTok32", "ws32b")]
    expected_users = [("ws32.folderTok32", "u-b", "view"), ("ws32.pageTok32", "u-b", "edit"),
                      ("ws32.pageTok32", "u-c", "view"), ("ws32b.minted32", "u-b", "view")]

    def state():
        with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
            return (conn.execute("SELECT token, workspace_id FROM shares ORDER BY token").fetchall(),
                    conn.execute("SELECT token, user_id, role FROM share_users ORDER BY token, user_id").fetchall())

    with monkeypatch.context() as m:
        release_of(m, 32)
        assert migrations.ensure_current()["applied"] == ["share_token_workspace"]
    assert state() == (expected_shares, expected_users)
    assert all(share_token_workspace(token) == ws for token, ws in expected_shares)
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        migrations._v32_share_token_workspace(conn)  # re-runnable
    assert state() == (expected_shares, expected_users)
    assert "share_token_workspace" not in migrations.ensure_current()["applied"]


WS33 = "wsOplog33"


def test_v33_gives_the_op_log_its_batch_columns(data_dir, monkeypatch):
    # page_ops gains batch_id and cursor, '' on the rows logged before (no
    # retry of them is answered from the log), and the partial unique index
    # on page, client and batch id: the table a fresh workspace gets. A file
    # without an op log is left to the schema statements, and a second run
    # changes nothing. A restored backup of the old shape goes through the
    # same (ws_backup._normalize_copies).
    from gamma import ws_backup
    from gamma.db import PAGES_SCHEMA

    v24_users_db()
    with monkeypatch.context() as m:
        release_of(m, 32)
        assert migrations.ensure_current()["applied"][-1] == "share_token_workspace"
    old_log = next(s for s in migrations._V25_PAGES_SCHEMA if s.startswith("CREATE TABLE IF NOT EXISTS page_ops ("))
    pages_db = config.WORKSPACES_DIR / WS33 / "pages.db"
    restored = data_dir / "restored" / "pages.db"
    for path in (pages_db, restored):
        path.parent.mkdir(parents=True)
        _legacy_pages_db(path, [("p1", "root", "Page", {})])
        with closing(sqlite3.connect(str(path))) as conn:
            conn.execute(old_log)
            conn.executemany("INSERT INTO page_ops (page_id, seq, actor, client, at, ops) VALUES ('p1', ?, 'u-a', ?, ?, '[]')",
                             [(1, "tab", OLD), (2, "", OLD)])
            conn.commit()
    no_log = config.WORKSPACES_DIR / "wsNoLog33" / "pages.db"
    no_log.parent.mkdir()
    _legacy_pages_db(no_log, [])

    assert migrations.ensure_current()["applied"] == ["page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]

    def shape(conn):
        return ([tuple(r[1:]) for r in conn.execute("PRAGMA table_info(page_ops)")],
                conn.execute("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'page_ops'").fetchall())

    def state():
        with closing(sqlite3.connect(str(pages_db))) as conn:
            return shape(conn), conn.execute("SELECT * FROM page_ops ORDER BY seq").fetchall()

    with closing(sqlite3.connect(":memory:")) as fresh:
        for stmt in PAGES_SCHEMA:
            if "page_ops" in stmt:
                fresh.execute(stmt)
        expected = shape(fresh)
    before = state()
    assert before == (expected, [("p1", 1, "u-a", "tab", OLD, "[]", "", ""), ("p1", 2, "u-a", "", OLD, "[]", "", "")])
    with closing(sqlite3.connect(str(no_log))) as conn:
        assert not conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'page_ops'").fetchone()
    with closing(sqlite3.connect(str(pages_db))) as conn:  # a batch id once per page and client
        named = "INSERT INTO page_ops (page_id, seq, client, at, ops, batch_id) VALUES ('p1', ?, ?, ?, '[]', 'b1')"
        conn.execute(named, (3, "tab", OLD))
        conn.execute(named, (4, "other tab", OLD))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(named, (5, "tab", OLD))
        conn.rollback()

    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 32")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["page_ops_batch_id", "folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    assert state() == before

    ws_backup._normalize_copies(restored.parent)  # a backup taken before the step
    with closing(sqlite3.connect(str(restored))) as conn:
        assert shape(conn) == expected
        assert conn.execute("SELECT seq, batch_id, cursor FROM page_ops ORDER BY seq").fetchall() == [
            (1, "", ""), (2, "", "")]


WS34 = "wsPrefs34"


def test_v34_moves_the_workspace_prefs_into_the_workspace(data_dir, monkeypatch):
    # The prefs that name a workspace's pages (every key but the account-wide
    # ones) move into its pages.db, workspace_prefs, when it is first opened
    # after the upgrade, which itself changes only users.db's stamp; users.db
    # keeps its rows. The account-wide keys are the step's own list, frozen
    # with reminders-done in it. A second run keeps a row written since and
    # takes back one older than users.db's; a backup's copy gets the table
    # empty.
    from gamma import db, seed, ws_backup

    monkeypatch.setattr(migrations, "_snapshot", ())
    connect_users_db().close()
    seed.create_workspace_files(WS34)
    pages_db = config.WORKSPACES_DIR / WS34 / "pages.db"
    with closing(sqlite3.connect(str(pages_db))) as conn:  # the workspace as the steps up to 33 left it
        conn.execute("DROP TABLE workspace_prefs")
        conn.execute("PRAGMA user_version = 0")
    rows = [("u-a", WS34, "open-tabs", '["t1"]', OLD), ("u-a", WS34, "read-pos", '{"d": 3}', OLD),
            ("u-b", WS34, "recent-views", '["r"]', OLD), ("u-a", WS34, "ai-provider", '"legacy"', OLD),
            ("u-a", WS34, "reminders-done", "{}", OLD),
            ("u-a", "", "open-tabs", '["no workspace"]', OLD), ("u-a", "", "profile", "{}", OLD),
            ("u-a", "wsElse34", "open-tabs", '["else"]', OLD)]
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.executemany("INSERT INTO user_prefs VALUES (?, ?, ?, ?, ?)", rows)
        conn.execute("PRAGMA user_version = 33")
        conn.commit()

    result = migrations.ensure_current()
    assert result["applied"] == ["folder_links", "folder_links_remote", "reminders_done", "comments_inbox", "cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    assert result["workspace_steps"] == ["workspace_prefs", "highlight_colors", "recording_kind", "ink_v2", "picture_kind", "parent_page", "deleted_with", "page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    assert migrations.data_version() == SCHEMA_VERSION == 74
    assert migrations.is_behind(WS34)
    with closing(sqlite3.connect(str(pages_db))) as conn:  # the upgrade left the workspace as it was
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 0
        assert not conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'workspace_prefs'").fetchone()
    with db.connect_pages_db(WS34) as conn:  # the first open runs the step
        moved = sorted(conn.execute("SELECT user_id, key, value, updated_at FROM workspace_prefs"))
    assert moved == [("u-a", "open-tabs", '["t1"]', OLD), ("u-a", "read-pos", '{"d": 3}', OLD),
                     ("u-b", "recent-views", '["r"]', OLD)]
    assert not migrations.is_behind(WS34) and db.get_pref("u-a", "open-tabs", WS34) == (["t1"], OLD)
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:  # users.db keeps its rows (step 71 drops ai-provider)
        assert sorted(conn.execute("SELECT * FROM user_prefs")) == sorted(r for r in rows if r[2] != "ai-provider")

    later = db.set_pref("u-a", "open-tabs", ["t2"], WS34)
    with db.connect_pages_db(WS34) as conn:
        conn.execute("UPDATE workspace_prefs SET value = '[\"stale\"]', updated_at = '2020-01-01T00:00:00.000000Z' "
                     "WHERE user_id = 'u-b'")
    with closing(sqlite3.connect(str(pages_db))) as conn:
        migrations._v34_workspace_prefs(WS34, conn, None)  # re-runnable
        conn.commit()
        assert sorted(conn.execute("SELECT user_id, key, value, updated_at FROM workspace_prefs")) == [
            ("u-a", "open-tabs", '["t2"]', later), ("u-a", "read-pos", '{"d": 3}', OLD),
            ("u-b", "recent-views", '["r"]', OLD)]

    # the workspace's files from before the step are in the upgrade's
    # snapshot; restored as a backup, that copy gets the table, empty
    copy = Path(result["backup"]) / "workspaces" / WS34 / "pages.db"
    with closing(sqlite3.connect(str(copy))) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 0
        assert not conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'workspace_prefs'").fetchone()
    restored = data_dir / "restored34"
    restored.mkdir()
    (restored / "pages.db").write_bytes(copy.read_bytes())
    ws_backup._normalize_copies(restored)
    with closing(sqlite3.connect(str(restored / "pages.db"))) as conn:
        assert conn.execute("SELECT COUNT(*) FROM workspace_prefs").fetchone()[0] == 0
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION


WS41 = "wsInk41"
_V1_INK = {"format": "gamma-ink", "version": 1,
           "space": {"kind": "pdf-page", "page": 1, "width": 612, "height": 792},
           "strokes": [{"id": "a", "tool": "pen", "color": "#1f1f1f", "size": 1.6, "opacity": 1, "pen": True,
                        "ch": "xyp", "pts": [12040, 30512, 620, 18, -3, 700]},
                       {"id": "h", "tool": "highlighter", "color": "#ffe066", "size": 14, "opacity": 0.6,
                        "pen": True, "ch": "xyp", "pts": [5000, 5000, 1000, 2000, 0, 1000]}]}


def _ink_workspace(tmp: Path, files: dict, blocks: list) -> Path:
    """A pages.db beside an ``uploads`` dir, as a workspace or a backup's
    copy is laid out: ``files`` {name: bytes} stored, ``blocks`` [(id,
    props)] rows."""
    from gamma.db import PAGES_SCHEMA
    (tmp / "uploads").mkdir(parents=True)
    for name, data in files.items():
        (tmp / "uploads" / name).write_bytes(data)
    with closing(sqlite3.connect(str(tmp / "pages.db"))) as conn:
        register_functions(conn)
        for stmt in PAGES_SCHEMA:
            conn.execute(stmt)
        conn.executemany("INSERT INTO unified_blocks (id, parent_id, position, content, properties, created_at, updated_at) "
                         "VALUES (?, 'pg41', 'a0', '', ?, 't0', 't0')", [(bid, json.dumps(props)) for bid, props in blocks])
        conn.commit()
    return tmp


def test_v41_moves_every_stroke_file_to_version_2(data_dir):
    # Every block's version 1 stroke file is converted (gamma/ink.py
    # upgrade_v1), written as a new upload named by its bytes' hash, and the
    # block points at it; version 2 files, unreadable ones and other
    # properties are left alone; a rerun changes nothing; a backup's copy
    # goes through the same step on restore.
    from gamma import ink as inkmod
    from gamma.storage import content_digest

    old = json.dumps(_V1_INK, sort_keys=True, separators=(",", ":")).encode()
    old_name = f"{content_digest(old)}.ink"
    new = inkmod.dumps(inkmod.upgrade_v1(json.loads(old)))
    new_name = f"{content_digest(new)}.ink"
    v2 = inkmod.dumps({**_V1_INK, "version": 2, "strokes": _V1_INK["strokes"][1:]})
    v2_name = f"{content_digest(v2)}.ink"
    bad_name = "f" * 24 + ".ink"
    position = {"pageNumber": 1, "width": 612, "height": 792, "boundingRect": {"x1": 1, "y1": 2, "x2": 3, "y2": 4},
                "rects": [{"x1": 1, "y1": 2, "x2": 3, "y2": 4}]}
    blocks = [
        ("g1", {"ink_url": f"/api/uploads/{old_name}", "ink_strokes": 2, "pdf_position": position, "color": "#ff0000ff"}),
        ("g2", {"ink_url": f"/api/uploads/{old_name}", "ink_strokes": 2}),   # the same file twice: one new upload
        ("g3", {"ink_url": f"/api/uploads/{v2_name}", "ink_strokes": 1}),
        ("g4", {"ink_url": f"/api/uploads/{bad_name}", "ink_strokes": 1}),
        ("g5", {"ink_url": "/api/uploads/" + "0" * 24 + ".ink"}),          # a file that is gone
        ("g6", {"ink_url": ""}),                                            # between the first stroke and its upload
        ("n1", {"quote": "no ink"}),
    ]
    ws_dir = _ink_workspace(data_dir / "ws41", {old_name: old, v2_name: v2, bad_name: b"{not ink"}, blocks)
    with closing(sqlite3.connect(str(ws_dir / "pages.db"))) as conn:
        migrations._v41_ink_v2(WS41, conn, None)
        conn.commit()
        got = {bid: json.loads(raw) for bid, raw in conn.execute("SELECT id, properties FROM unified_blocks")}
    assert got["g1"] == {**blocks[0][1], "ink_url": f"/api/uploads/{new_name}"}, "the url alone moves"
    assert got["g2"]["ink_url"] == f"/api/uploads/{new_name}"
    assert got["g3"] == blocks[2][1] and got["g4"] == blocks[3][1] and got["g5"] == blocks[4][1]
    assert got["g6"] == blocks[5][1] and got["n1"] == blocks[6][1]
    assert (ws_dir / "uploads" / new_name).read_bytes() == new
    assert (ws_dir / "uploads" / old_name).read_bytes() == old, "the old file stays for the orphan cleanup"
    assert sorted(p.name for p in (ws_dir / "uploads").iterdir() if p.is_file()) == sorted([old_name, new_name, v2_name, bad_name])
    converted = inkmod.parse_ink(new)
    assert [s.ch for s in converted.strokes] == ["xypw", "xyp"] and converted.strokes[0].pts[3] == 1120
    # re-runnable: every block names a version 2 file now
    with closing(sqlite3.connect(str(ws_dir / "pages.db"))) as conn:
        before = sorted(conn.execute("SELECT id, properties FROM unified_blocks"))
        migrations._v41_ink_v2(WS41, conn, None)
        assert sorted(conn.execute("SELECT id, properties FROM unified_blocks")) == before
    assert (41, "ink_v2", migrations._v41_ink_v2) in migrations.WORKSPACE_STEPS
    assert migrations.workspace_format() >= 41

    # a copy without the table (an old backup): nothing to do
    migrations._v41_ink_v2("", sqlite3.connect(":memory:"), None)

    # a backup made before the upgrade comes back converted: the step runs
    # on the unpacked copy, whose uploads lie beside its pages.db
    from gamma import ws_backup
    copy = _ink_workspace(data_dir / "restore41", {old_name: old}, blocks[:1])
    with closing(sqlite3.connect(str(copy / "pages.db"))) as conn:
        conn.execute("PRAGMA user_version = 40")
        conn.commit()
    ws_backup._normalize_copies(copy)
    with closing(sqlite3.connect(str(copy / "pages.db"))) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        props = json.loads(conn.execute("SELECT properties FROM unified_blocks WHERE id = 'g1'").fetchone()[0])
    assert props["ink_url"] == f"/api/uploads/{new_name}" and (copy / "uploads" / new_name).read_bytes() == new


def test_a_workspace_with_version_1_files_serves_version_2_after_its_first_open(data_dir):
    """End to end through the app: a workspace from before release T holds
    a group whose file is version 1 (stored through the storage layer; the
    upload route refuses that version now). Its first request opens the
    workspace, step 41 runs, and the block names a new version 2 file with
    the baked width while the old file stays for the orphan cleanup; a
    second open leaves everything as it is."""
    from conftest import login, make_page, make_user
    from gamma import db, storage
    from gamma import ink as inkmod

    ws = make_user("mg_ink41", "pw")
    c = login("mg_ink41", "pw")
    old = json.dumps(_V1_INK, sort_keys=True, separators=(",", ":")).encode()
    old_name, _ = storage.store_file(ws, old, ".ink")
    old_url = f"/api/uploads/{old_name}"
    page = make_page(c, "Written before the upgrade")
    r = c.post("/api/blocks", json={"parent_id": page["id"], "content": "",
                                    "properties": {"ink_url": old_url, "ink_strokes": 2}})
    assert r.status_code == 200, r.text
    bid = r.json()["id"]
    uploads = config.WORKSPACES_DIR / ws / "uploads"
    files_before = sorted(p.name for p in uploads.iterdir() if p.is_file())
    assert files_before == [old_name]
    # the workspace as a copy from before release T: stamped 40
    db.close_workspace_connections(ws)
    with closing(sqlite3.connect(str(config.WORKSPACES_DIR / ws / "pages.db"))) as conn:
        conn.execute("PRAGMA user_version = 40")
        conn.commit()

    # the first request opens the workspace: step 41 ran before it was served
    block = c.get(f"/api/blocks/{bid}").json()
    new_url = block["properties"]["ink_url"]
    assert new_url != old_url and new_url.startswith("/api/uploads/") and new_url.endswith(".ink")
    assert block["properties"]["ink_strokes"] == 2
    served = c.get(new_url)
    assert served.status_code == 200
    converted = inkmod.parse_ink(served.content)
    assert converted.version == 2
    assert [s.ch for s in converted.strokes] == ["xypw", "xyp"], "the pen stroke gained the baked width"
    assert converted.strokes[0].pts[3] == 1120, "w = 1 + (0.62 - 0.5)"
    assert new_url.rsplit("/", 1)[1] == f"{storage.content_digest(served.content)}.ink", "named by its bytes"
    assert c.get(old_url).status_code == 200, "the old file stays for the orphan cleanup"
    with closing(sqlite3.connect(str(config.WORKSPACES_DIR / ws / "pages.db"))) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 74  # the newest workspace step's own version
    files_after = sorted(p.name for p in uploads.iterdir() if p.is_file())
    assert files_after == sorted([old_name, new_url.rsplit("/", 1)[1]])

    # a second open changes nothing
    db.close_workspace_connections(ws)
    assert c.get(f"/api/blocks/{bid}").json()["properties"] == block["properties"]
    assert sorted(p.name for p in uploads.iterdir() if p.is_file()) == files_after
    assert c.get(new_url).content == served.content


def test_a_data_directory_at_40_gets_only_the_ink_upgrade(data_dir, monkeypatch):
    """A data directory release 40 left (comments and the Inbox): users.db
    at 40 with its Inbox, a workspace from before it at 38 and one it
    created, stamped 40, each holding a version 1 stroke file. The upgrade
    runs the global parts of steps 42, 43, 45, 46, 49, 50, 51, 53, 54, 56 and
    57 alone (step 40 not again; its tables, which the schema statements made
    already, stay as they are) and stamps users.db 60, copying users.db alone;
    each workspace runs steps 41, 44, 47, 48, 52, 53, 54, 55, 58, 59 and 60 on
    its first open, names the version 2 file and gets the ``kind`` column's
    picture and position cases, the ``parent_page``, ``deleted_with``,
    ``work_folder`` and ``first_folder`` columns (derived columns: no row
    changes), the comments' agent and anchor columns, the Sends' ``via`` and
    the computer chats' ``bucket`` and ``dir``."""
    from gamma import db
    from gamma import ink as inkmod
    from gamma.storage import content_digest

    monkeypatch.setattr(migrations, "_snapshot", ())
    connect_users_db().close()
    old = json.dumps(_V1_INK, sort_keys=True, separators=(",", ":")).encode()
    old_name = f"{content_digest(old)}.ink"
    new_name = f"{content_digest(inkmod.dumps(inkmod.upgrade_v1(json.loads(old))))}.ink"
    stamps = {"wsInk41at38": 38, "wsInk41at40": 40}
    for ws, stamp in stamps.items():
        _ink_workspace(config.WORKSPACES_DIR / ws, {old_name: old},
                       [("g1", {"ink_url": f"/api/uploads/{old_name}", "ink_strokes": 2})])
        with closing(sqlite3.connect(str(config.WORKSPACES_DIR / ws / "pages.db"))) as conn:
            conn.execute(f"PRAGMA user_version = {stamp}")
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:  # users.db as release 40 left it
        conn.execute("INSERT INTO share_users VALUES ('ws1.secret', 'u-a', 'edit', ?)", (OLD,))
        conn.execute("INSERT INTO inbox_items (id, user_id, kind, actor, workspace_id, at) "
                     "VALUES ('i1', 'u-a', 'shared', 'u-b', 'ws1', ?)", (OLD,))
        conn.execute("PRAGMA user_version = 40")
        conn.commit()
        shape = users_db_shape(conn)

    result = migrations.ensure_current()
    assert result["applied"] == ["cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["ink_v2", "picture_kind", "parent_page", "deleted_with", "page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    assert migrations.data_version() == SCHEMA_VERSION == 74
    assert backups.info(Path(result["backup"]).name)["files"] == ["users.db"]
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:  # only its stamp moved
        assert users_db_shape(conn) == shape
        assert conn.execute("SELECT * FROM share_users").fetchall() == [("ws1.secret", "u-a", "edit", OLD)]
        assert conn.execute("SELECT id FROM inbox_items").fetchall() == [("i1",)]
    assert sorted(migrations.workspaces_behind()) == sorted(stamps)
    for ws, stamp in stamps.items():
        assert [name for _, name, _ in migrations.workspace_steps_after(stamp)] == ["ink_v2", "picture_kind", "parent_page", "deleted_with", "page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
        with db.connect_pages_db(ws) as conn:  # the first open runs steps 41, 44, 47 and 48
            props = json.loads(conn.execute("SELECT properties FROM unified_blocks WHERE id = 'g1'").fetchone()[0])
        db.close_workspace_connections(ws)
        assert props == {"ink_url": f"/api/uploads/{new_name}", "ink_strokes": 2}
        assert (config.WORKSPACES_DIR / ws / "uploads" / new_name).is_file()
        with closing(sqlite3.connect(str(config.WORKSPACES_DIR / ws / "pages.db"))) as conn:
            assert conn.execute("PRAGMA user_version").fetchone()[0] == 74
    assert migrations.ensure_current()["applied"] == [] and not migrations.workspaces_behind()


def test_v42_adds_the_cloud_invitations_and_the_requests_to_join(data_dir):
    """users.db gains ``pending_share_users`` with its subject index and
    ``join_requests``, in step 42's frozen shape; a rerun keeps their rows,
    and no workspace is touched (a global step only: it does not move
    ``workspace_format()``)."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP TABLE pending_share_users")
        conn.execute("DROP TABLE join_requests")
        conn.execute("PRAGMA user_version = 41")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["picture_kind", "parent_page", "deleted_with", "page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    assert 42 not in [v for v, _, _ in migrations.WORKSPACE_STEPS]
    with connect_users_db() as conn:
        assert migrations._columns(conn, "pending_share_users") == [
            "token", "subject", "username", "role", "invited_by", "created_at"]
        assert migrations._columns(conn, "join_requests") == [
            "subject", "username", "email", "share_token", "status", "decided_by", "created_at", "updated_at"]
        assert conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'index' "
                            "AND name = 'idx_pending_share_subject'").fetchone()
        conn.execute("INSERT INTO pending_share_users VALUES ('ws1.s', 'sub-1', 'ann', 'edit', 'u-a', ?)", (OLD,))
        conn.execute("INSERT INTO join_requests (subject, username, created_at, updated_at) "
                     "VALUES ('sub-2', 'bea', ?, ?)", (OLD, OLD))
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 41")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["cloud_invitations", "email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert conn.execute("SELECT subject, role FROM pending_share_users").fetchall() == [("sub-1", "edit")]
        assert conn.execute("SELECT subject, status FROM join_requests").fetchall() == [("sub-2", "pending")]
    assert migrations.data_version() == SCHEMA_VERSION == 74


def test_v43_adds_the_email_invitations(data_dir):
    """users.db gains ``email_invites`` with its unique target and link
    indexes, in step 43's frozen shape; a rerun keeps its rows, and no
    workspace is touched (a global step only: it does not move
    ``workspace_format()``)."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP TABLE email_invites")
        conn.execute("PRAGMA user_version = 42")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["picture_kind", "parent_page", "deleted_with", "page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    assert 43 not in [v for v, _, _ in migrations.WORKSPACE_STEPS]
    with connect_users_db() as conn:
        assert migrations._columns(conn, "email_invites") == [
            "id", "link_id", "email", "email_norm", "kind", "workspace_id", "share_token", "role", "invited_by",
            "server_url", "created_at", "mailed_at", "expires_at"]
        indexes = dict(conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'index' "
                                    "AND tbl_name = 'email_invites' AND sql IS NOT NULL").fetchall())
        assert sorted(indexes) == ["idx_email_invites_link", "idx_email_invites_target"]
        assert indexes["idx_email_invites_target"].startswith("CREATE UNIQUE INDEX")
        assert indexes["idx_email_invites_link"].startswith("CREATE UNIQUE INDEX")
        insert = ("INSERT INTO email_invites (id, link_id, email, email_norm, kind, created_at, expires_at) "
                  "VALUES (?, ?, ?, ?, 'server', ?, ?)")
        conn.execute(insert, ("inv-1", "link-1", "Ann@Example.org", "ann@example.org", OLD, OLD))
        with pytest.raises(sqlite3.IntegrityError):  # one per target and address
            conn.execute(insert, ("inv-2", "link-2", "ann@example.org", "ann@example.org", OLD, OLD))
        with pytest.raises(sqlite3.IntegrityError):  # a link names one invitation
            conn.execute(insert, ("inv-3", "link-1", "bo@example.org", "bo@example.org", OLD, OLD))
        with pytest.raises(sqlite3.IntegrityError):  # and every invitation has one
            conn.execute("INSERT INTO email_invites (id, email, email_norm, kind, created_at, expires_at) "
                         "VALUES ('inv-4', 'cy@example.org', 'cy@example.org', 'server', ?, ?)", (OLD, OLD))
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 42")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["email_invites", "zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert conn.execute("SELECT id, email, server_url FROM email_invites").fetchall() == [
            ("inv-1", "Ann@Example.org", "")]
    assert migrations.data_version() == SCHEMA_VERSION == 74


def test_v44_rebuilds_the_kind_column_with_its_picture_case():
    """A pages.db from before step 44: ``kind`` without its picture case,
    so a picture on a PDF page reads as a highlight. The step adds the
    column again (normalize.block_columns) with its index and the generated
    column after it, and the picture reads as one; a rerun changes nothing,
    and a copy without the table is passed by."""
    from gamma.db import BLOCK_HOT_INDEXES, PAGES_SCHEMA
    old = next(s for s in PAGES_SCHEMA if s.startswith("CREATE TABLE IF NOT EXISTS unified_blocks"))
    line = "WHEN json_type(properties, '$.picture') = 'object' THEN 'picture'"
    assert line in old
    conn = sqlite3.connect(":memory:")
    conn.execute(old.replace(line, ""))
    for stmt in BLOCK_HOT_INDEXES:
        conn.execute(stmt)
    picture = {"picture": {"url": "/api/uploads/3f2a9c.png", "x": 10, "y": 20, "w": 144, "h": 96},
               "pdf_position": {"pageNumber": 1}}
    conn.execute("INSERT INTO unified_blocks (id, parent_id, position, properties, created_at, updated_at, page_id) "
                 "VALUES ('p', 'root', 'a0', ?, 't', 't', 'p'), "
                 "('i', 'p', 'a0', ?, 't', 't', 'p'), ('n', 'p', 'a1', '{}', 't', 't', 'p')",
                 (json.dumps({"doc": {"format": "pdf", "name": "", "hash": "d1", "ext": ".pdf", "at": "store"}}),
                  json.dumps(picture)))
    conn.commit()
    assert conn.execute("SELECT kind FROM unified_blocks WHERE id = 'i'").fetchone() == ("highlight",)
    migrations._v44_picture_kind("ws", conn, None)
    assert conn.execute("SELECT id, kind, doc_id FROM unified_blocks ORDER BY id").fetchall() == [
        ("i", "picture", None), ("n", "note", None), ("p", "page", "d1")]
    assert conn.execute("SELECT id FROM unified_blocks WHERE kind = 'picture'").fetchall() == [("i",)]
    indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
    assert {"idx_ub_kind", "idx_ub_doc"} <= indexes
    ddl = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'unified_blocks'").fetchone()[0]
    assert line in ddl
    migrations._v44_picture_kind("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute("SELECT sql FROM sqlite_master WHERE name = 'unified_blocks'").fetchone()[0] == ddl
    migrations._v44_picture_kind("", sqlite3.connect(":memory:"), None)  # a copy without the table
    assert (44, "picture_kind", migrations._v44_picture_kind) in migrations.WORKSPACE_STEPS
    assert 44 not in [v for v, _, _ in migrations.STEPS]  # a workspace step only
    assert migrations.workspace_format() >= 44


@pytest.mark.parametrize("stamp", [43, 0])
def test_a_restored_backup_keeps_a_picture_on_its_page(data_dir, stamp):
    """A copy from before step 44 gets the picture case of ``kind`` on the
    way (ws_backup._normalize_copies). One stamped at the base or above
    keeps its blocks as they are; one stamped below it, as a scoped Gamma
    export is, goes through the step-30 shape, which drops ``pdf_page``
    from every block but a text box and a picture, whose only page it
    is."""
    from gamma import ws_backup
    from gamma.db import BLOCK_HOT_INDEXES, PAGES_SCHEMA

    copy = data_dir / f"restored{stamp}"
    copy.mkdir()
    old = next(s for s in PAGES_SCHEMA if s.startswith("CREATE TABLE IF NOT EXISTS unified_blocks"))
    line = "WHEN json_type(properties, '$.picture') = 'object' THEN 'picture'"
    pic = {"url": "/api/uploads/3f2a9c.png", "x": 10, "y": 20, "w": 144, "h": 96}
    with closing(sqlite3.connect(str(copy / "pages.db"))) as conn:  # a copy as release 43 made it
        conn.execute(old.replace(line, ""))
        for stmt in BLOCK_HOT_INDEXES:
            conn.execute(stmt)
        conn.executemany(
            "INSERT INTO unified_blocks (id, parent_id, position, properties, created_at, updated_at, page_id) "
            "VALUES (?, ?, ?, ?, 't', 't', ?)",
            [("pg", "root", "a0", "{}", "pg"), ("i", "pg", "a0", json.dumps({"picture": pic, "pdf_page": 2}), "pg"),
             ("b", "pg", "a1", json.dumps({"text_box": {"x": 1}, "pdf_page": 2}), "pg"),
             ("n", "pg", "a2", json.dumps({"pdf_page": 2}), "pg")])
        conn.execute(f"PRAGMA user_version = {stamp}")
        conn.commit()
    ws_backup._normalize_copies(copy)
    with closing(sqlite3.connect(str(copy / "pages.db"))) as conn:
        got = {r[0]: (json.loads(r[1]), r[2]) for r in conn.execute("SELECT id, properties, kind FROM unified_blocks "
                                                                     "WHERE id IN ('i', 'b', 'n')")}
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    assert got == {"i": ({"picture": pic, "pdf_page": 2}, "picture"),
                   "b": ({"text_box": {"x": 1}, "pdf_page": 2}, "text_box"),
                   "n": ({"pdf_page": 2} if stamp else {}, "note")}


# The generated doc_id before step 52: a page's flat doc_id.
DOC_ID_51 = "doc_id TEXT GENERATED ALWAYS AS (json_extract(properties, '$.doc_id')) VIRTUAL"
DOCUMENTS = json.loads((Path(__file__).resolve().parents[2] / "tests" / "shared" / "document.json")
                       .read_text(encoding="utf-8"))
HOT = ["page_id", "kind", "doc_id", "parent_page", "deleted_with", "work_folder", "first_folder"]


def _at_51(conn) -> None:
    """``conn``'s unified_blocks with the generated doc_id of before step 52
    (``block_columns`` over the old definition, as release 51 left it)."""
    from unittest import mock

    from gamma import db
    from gamma.normalize import block_columns

    with mock.patch.dict(db.BLOCK_HOT_COLUMNS, {"doc_id": DOC_ID_51}):
        block_columns(conn)


def _pages_51(conn) -> None:
    """A pages.db table as release 51 made it, in ``conn``, holding every
    legacy case of tests/shared/document.json three times: a page of the
    library (``r<i>``), one in Recently deleted (``t<i>``) and a block
    inside the page ``host`` (``n<i>``)."""
    from gamma.db import BLOCK_HOT_COLUMNS, BLOCK_HOT_INDEXES, PAGES_SCHEMA

    table = next(s for s in PAGES_SCHEMA if s.startswith("CREATE TABLE IF NOT EXISTS unified_blocks"))
    assert BLOCK_HOT_COLUMNS["doc_id"] in table
    conn.execute(table.replace(BLOCK_HOT_COLUMNS["doc_id"], DOC_ID_51))
    for stmt in BLOCK_HOT_INDEXES:
        conn.execute(stmt)
    rows = [("root", None, "", "{}", ""), ("trash", None, "", "{}", ""), ("host", "root", "Host", "{}", "host")]
    for i, case in enumerate(DOCUMENTS["legacy"]):
        props = json.dumps(case["properties"])
        rows += [(f"r{i}", "root", case["note"], props, f"r{i}"), (f"t{i}", "trash", case["note"], props, f"t{i}"),
                 (f"n{i}", "host", case["note"], props, "host")]
    conn.executemany("INSERT INTO unified_blocks (id, parent_id, position, content, properties, created_at, "
                     "updated_at, page_id) VALUES (?, ?, 'a0', ?, ?, 't0', 't0', ?)", rows)
    conn.commit()


def _own_hash(props: dict):
    doc = props.get("doc")
    return (doc["hash"] or None) if isinstance(doc, dict) and not doc.get("copy") else None


def test_v52_rewrites_every_shape():
    """Step 52 on a pages.db at 51's shape: every row that kept its
    document in the flat keys (pages of the library and of Recently
    deleted, and blocks inside a page alike) holds the doc
    tests/shared/document.json's legacy cases give, every other row is as
    it was; the generated doc_id is the hash the row owns (none for a copy,
    an address alone or no document), its index and the columns after it
    come back in a fresh table's order; nothing is stamped (updated_at) and
    no rowid moves. A rerun changes nothing, and a copy without the table
    is passed by."""
    conn = sqlite3.connect(":memory:")
    _pages_51(conn)
    before = {r[0]: r[1:] for r in conn.execute("SELECT id, rowid, updated_at, doc_id FROM unified_blocks")}
    assert before["r0"][2] == "d1"  # the old column: the flat doc_id
    migrations._v52_page_documents("ws", conn, None)
    got = {r[0]: (json.loads(r[1]), r[2], r[3], r[4]) for r in conn.execute(
        "SELECT id, properties, rowid, updated_at, doc_id FROM unified_blocks")}
    for i, case in enumerate(DOCUMENTS["legacy"]):
        for bid in (f"r{i}", f"t{i}", f"n{i}"):
            props, rowid, updated, doc_id = got[bid]
            assert props == case["migrated"], (bid, case["note"])
            assert (rowid, updated) == before[bid][:2], bid
            assert doc_id == _own_hash(case["migrated"]), (bid, case["note"])
    for bid in ("root", "trash", "host"):
        assert got[bid][0] == {} and got[bid][3] is None
    copies = [i for i, c in enumerate(DOCUMENTS["legacy"]) if (c["migrated"].get("doc") or {}).get("copy")]
    assert copies and all(got[f"r{i}"][3] is None for i in copies)
    cols = [r[1] for r in conn.execute("PRAGMA table_xinfo(unified_blocks)")]
    assert cols[-7:] == HOT
    indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
    assert {"idx_ub_doc", "idx_ub_parent_page", "idx_ub_deleted_with", "idx_ub_kind", "idx_ub_page"} <= indexes
    from gamma.db import BLOCK_HOT_COLUMNS
    ddl = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'unified_blocks'").fetchone()[0]
    assert BLOCK_HOT_COLUMNS["doc_id"] in ddl and DOC_ID_51 not in ddl
    dump = list(conn.iterdump())
    migrations._v52_page_documents("ws", conn, None)  # re-runnable: nothing to do
    assert list(conn.iterdump()) == dump
    migrations._v52_page_documents("", sqlite3.connect(":memory:"), None)  # a copy without the table


def test_v52_rewrites_the_mirror_bases():
    """A mirror's stored base (sync_pages) is the page's tree of the last
    round: step 52 gives its page entry and its nested entries their doc as
    it does the rows, so the first round after both sides upgraded sends
    nothing for the shape. A push in flight (``~pending``) is resent as it
    was stored, and nothing is stamped (``synced_at``)."""
    from gamma.db import PAGES_SCHEMA

    conn = sqlite3.connect(":memory:")
    _pages_51(conn)
    conn.execute(next(s for s in PAGES_SCHEMA if s.startswith("CREATE TABLE IF NOT EXISTS sync_pages")))
    pending = {"batches": [{"id": "b1", "ops": [{"op": "set", "id": "pg", "props": {"doc_id": "d1"}}]}], "at": "t"}
    base = {"pg": {"parent": "root", "position": "a0", "content": "A paper",
                   "props": {"doc_id": "d1", "original_filename": "paper.pdf", "auto_title": "paper.pdf"}},
            "nb": {"parent": "pg", "position": "a0", "content": "", "props": {"source_url": "/api/uploads/k1.pdf"}},
            "hl": {"parent": "pg", "position": "a1", "content": "q", "props": {"pdf_position": {"doc_id": "d1"}}},
            "~pending": pending}
    other = {"pg2": {"parent": "root", "position": "a1", "content": "Notes", "props": {"pinned": True}}}
    conn.executemany("INSERT INTO sync_pages (page_id, remote_seq, base, synced_at) VALUES (?, 3, ?, 'then')",
                     [("pg", json.dumps(base)), ("pg2", json.dumps(other))])
    conn.commit()
    migrations._v52_page_documents("ws", conn, None)
    rows = {r[0]: (json.loads(r[1]), r[2], r[3]) for r in conn.execute(
        "SELECT page_id, base, remote_seq, synced_at FROM sync_pages")}
    pdf = {"format": "pdf", "name": "", "ext": ".pdf"}
    assert rows["pg"] == ({
        "pg": {**base["pg"], "props": {"auto_title": "paper.pdf",
                                       "doc": {**pdf, "name": "paper.pdf", "hash": "d1", "at": "store"}}},
        "nb": {**base["nb"], "props": {"doc": {**pdf, "hash": "k1", "at": "store", "copy": True}}},
        "hl": base["hl"], "~pending": pending}, 3, "then")
    assert rows["pg2"] == (other, 3, "then")
    stored = conn.execute("SELECT base FROM sync_pages WHERE page_id = 'pg'").fetchone()[0]
    migrations._v52_page_documents("ws", conn, None)
    assert conn.execute("SELECT base FROM sync_pages WHERE page_id = 'pg'").fetchone()[0] == stored


def test_v52_copies_agree(tmp_path):
    """Two copies of one pages.db (a mirror and its remote, a backup and
    its library) upgraded apart end byte-equal: the step reads the rows
    alone."""
    paths = [tmp_path / "a.db", tmp_path / "b.db"]
    with closing(sqlite3.connect(str(paths[0]))) as conn:
        _pages_51(conn)
    paths[1].write_bytes(paths[0].read_bytes())
    for path in paths:
        with closing(sqlite3.connect(str(path))) as conn:
            migrations._v52_page_documents("", conn, None)
            conn.commit()
    dumps = []
    for path in paths:
        with closing(sqlite3.connect(str(path))) as conn:
            dumps.append(list(conn.iterdump()))
    assert dumps[0] == dumps[1] and any('"doc"' in line for line in dumps[0])


def test_v52_moves_the_workspace_format():
    """Step 52 rewrites stored properties, so it is no derived step: two
    servers on either side of it pause their mirror and publishing
    (sync_engine.FormatMismatch) until both have run it."""
    assert (52, "page_documents", migrations._v52_page_documents) in migrations.WORKSPACE_STEPS
    assert 52 not in [v for v, _, _ in migrations.STEPS]  # a workspace step only
    assert 52 not in migrations.DERIVED_STEPS | migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72  # steps 55 and 72 moved it again


def test_v53_turns_the_switch_on_for_the_vaults_that_become_work_folders(data_dir):
    """``folder_links`` gains ``library``: on for a folder vault of this
    server that pushes everything and keeps a folder (it becomes a work
    folder at its first round, its pages kept in the library), off for every
    other link. A rerun changes nothing, a new database has the column in
    the same place, and the step's workspace part derives columns alone, so
    it leaves the workspace format where it finds it."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE folder_links DROP COLUMN library")
        conn.executemany("INSERT INTO folder_links (id, workspace_id, folder_id, path, created_by, created_at, kind, "
                         "push, remote_url) VALUES (?, 'ws1', ?, ?, 'u1', '2026-01-01T00:00:00Z', ?, ?, ?)",
                         [("work", "f1", "Paper", "folder", 2, ""), ("whole", "root", "Library", "folder", 2, ""),
                          ("remote", "f2", "Remote", "folder", 2, "https://nas"), ("pdfs", "f3", "Pdfs", "folder", 1, ""),
                          ("kept", "f4", "Kept", "folder", 0, ""), ("file", "", "paper.pdf", "file", 1, "")])
        conn.execute("PRAGMA user_version = 52")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    with connect_users_db() as conn:
        assert dict(conn.execute("SELECT id, library FROM folder_links")) == {
            "work": 1, "whole": 0, "remote": 0, "pdfs": 0, "kept": 0, "file": 0}
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 52")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM folder_links WHERE library = 1").fetchone() == (1,)
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(folder_links)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS folder_links" in st][0])
    assert upgraded == migrations._columns(fresh, "folder_links")
    assert migrations.data_version() == SCHEMA_VERSION == 74
    assert (53, "work_folders", migrations._v53_folder_links_library) in migrations.STEPS
    assert (53, "work_folders", migrations._v53_work_folders) in migrations.WORKSPACE_STEPS
    assert 53 in migrations.DERIVED_STEPS and migrations.workspace_format() == 72


def test_v53_gives_blocks_the_work_folder_columns():
    """Step 53 on a pages.db at 52's shape: ``work_folder`` and
    ``first_folder`` added after the others, read from the properties a page
    already has, with ``idx_ub_listing``, ``idx_ub_dir`` and
    ``idx_ub_work_folder``; nothing stamped or touched. A rerun changes
    nothing, and a copy without the table is passed by."""
    from gamma.db import BLOCK_HOT_COLUMNS, BLOCK_HOT_INDEXES, PAGES_SCHEMA

    new = ("work_folder", "first_folder")
    table = next(s for s in PAGES_SCHEMA if s.startswith("CREATE TABLE IF NOT EXISTS unified_blocks"))
    conn = sqlite3.connect(":memory:")
    old = table
    for name in new:
        old = old.replace(",\n        " + BLOCK_HOT_COLUMNS[name], "")
    assert old != table
    conn.execute(old)
    for stmt in BLOCK_HOT_INDEXES:
        if not any(name in stmt for name in new):
            conn.execute(stmt)
    rows = [("file", json.dumps({"work_folder": "W1", "file_name": "main.pdf", "folders": ["D1", "L1"]})),
            ("page", json.dumps({"folders": ["L1"]})), ("none", json.dumps({"work_folder": ""}))]
    conn.executemany("INSERT INTO unified_blocks (id, parent_id, position, properties, created_at, updated_at, page_id) "
                     "VALUES (?, 'root', 'a0', ?, 't0', 't0', ?)", [(i, p, i) for i, p in rows])
    conn.commit()
    migrations._v53_work_folders("ws", conn, None)
    assert [r[1] for r in conn.execute("PRAGMA table_xinfo(unified_blocks)")][-7:] == [
        "page_id", "kind", "doc_id", "parent_page", "deleted_with", "work_folder", "first_folder"]
    assert conn.execute("SELECT id, work_folder, first_folder, updated_at FROM unified_blocks ORDER BY id").fetchall() == [
        ("file", "W1", "D1", "t0"), ("none", None, None, "t0"), ("page", None, "L1", "t0")]
    indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
    assert {"idx_ub_listing", "idx_ub_dir", "idx_ub_work_folder", "idx_ub_doc", "idx_ub_deleted_with"} <= indexes
    ddl = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'unified_blocks'").fetchone()[0]
    fresh = sqlite3.connect(":memory:")
    fresh.execute(table)
    assert [r[1] for r in conn.execute("PRAGMA table_xinfo(unified_blocks)")] == \
        [r[1] for r in fresh.execute("PRAGMA table_xinfo(unified_blocks)")]
    migrations._v53_work_folders("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute("SELECT sql FROM sqlite_master WHERE name = 'unified_blocks'").fetchone()[0] == ddl
    migrations._v53_work_folders("", sqlite3.connect(":memory:"), None)  # a copy without the table


def test_v54_gives_inbox_items_their_agent(data_dir):
    """``inbox_items`` gains ``agent``, ``''`` on every item so far (a
    person's). A rerun changes nothing, a new database has the column in
    the same place, and the step's workspace part changes comments alone,
    so it leaves the workspace format where it finds it (``LOCAL_STEPS``)."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        for column in ("agent_owner", "agent_id", "agent"):   # step 66's, then 54's
            conn.execute(f"ALTER TABLE inbox_items DROP COLUMN {column}")
        conn.execute("INSERT INTO inbox_items (id, user_id, kind, actor, workspace_id, at) "
                     "VALUES ('i1', 'u1', 'reply', 'u2', 'ws1', ?)", (OLD,))
        conn.execute("PRAGMA user_version = 53")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT id, agent FROM inbox_items").fetchall() == [("i1", "")]
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 53")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(inbox_items)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS inbox_items" in st][0])
    assert upgraded == migrations._columns(fresh, "inbox_items") and upgraded[-3:] == ["agent", "agent_id", "agent_owner"]
    assert migrations.data_version() == SCHEMA_VERSION == 74
    assert (54, "feedback", migrations._v54_inbox_agent) in migrations.STEPS
    assert (54, "feedback", migrations._v54_comment_agents) in migrations.WORKSPACE_STEPS
    assert 54 in migrations.LOCAL_STEPS and 54 not in migrations.DERIVED_STEPS
    assert migrations.workspace_format() == 72


def test_v54_leaves_the_workspace_format_through_local_steps(monkeypatch):
    """Step 54 changes only comments, which no copy keeps in step: left out
    of ``workspace_format`` by ``LOCAL_STEPS``, without which it would
    move. Seen from the release that carried it (step 55 moved the format
    again)."""
    release_of(monkeypatch, 54)
    assert migrations.workspace_format() == 52
    monkeypatch.setattr(migrations, "LOCAL_STEPS", set())
    assert migrations.workspace_format() == 54


KIND_55 = ("WHEN json_type(properties, '$.pdf_position') = 'object'\n"
           "                OR json_type(properties, '$.image_position') = 'object'\n"
           "                OR json_type(properties, '$.text_position') = 'object' THEN 'highlight'")
KIND_54 = "WHEN json_type(properties, '$.pdf_position') = 'object' THEN 'highlight'"


def kind_before_55(table_sql: str) -> str:
    """The unified_blocks statement as release 54 wrote it: ``kind``'s
    highlight case reading ``pdf_position`` alone."""
    assert KIND_55 in table_sql
    return table_sql.replace(KIND_55, KIND_54)


def test_v55_rebuilds_the_kind_column_with_its_position_cases():
    """A pages.db from before step 55: ``kind`` reads a region of a picture
    (``image_position``) and a text range (``text_position``) as notes. The
    step adds the column again (normalize.block_columns) with the five
    generated columns after it and their seven indexes, and both read as
    highlights; a rerun changes nothing, a copy without the table is passed
    by, and the step moves the workspace format (no derived step: an older
    copy misreads the rows and refuses a listed document)."""
    from gamma.db import BLOCK_HOT_INDEXES, PAGES_SCHEMA
    table = next(s for s in PAGES_SCHEMA if s.startswith("CREATE TABLE IF NOT EXISTS unified_blocks"))
    conn = sqlite3.connect(":memory:")
    conn.execute(kind_before_55(table))
    for stmt in BLOCK_HOT_INDEXES:
        conn.execute(stmt)
    region = {"image_position": {"width": 1200, "height": 800, "boundingRect": {"x1": 10, "y1": 20, "x2": 300, "y2": 200},
                                 "rects": [{"x1": 10, "y1": 20, "x2": 300, "y2": 200}], "hash": "i1"}}
    conn.execute("INSERT INTO unified_blocks (id, parent_id, position, properties, created_at, updated_at, page_id) "
                 "VALUES ('p', 'root', 'a0', ?, 't', 't', 'p'), ('r', 'p', 'a0', ?, 't', 't', 'p'), "
                 "('t', 'p', 'a1', ?, 't', 't', 'p'), ('h', 'p', 'a2', ?, 't', 't', 'p'), ('n', 'p', 'a3', '{}', 't', 't', 'p')",
                 (json.dumps({"doc": {"format": "image", "name": "fig.png", "hash": "i1", "ext": ".png", "at": "store"},
                              "folders": ["f1"], "work_folder": "W1"}),
                  json.dumps(region), json.dumps({"text_position": {"from": 1, "to": 3}}),
                  json.dumps({"pdf_position": {"pageNumber": 1}})))
    conn.commit()
    assert [r[0] for r in conn.execute("SELECT kind FROM unified_blocks WHERE id IN ('r', 't') ORDER BY id")] == ["note", "note"]
    migrations._v55_positions("ws", conn, None)
    assert conn.execute("SELECT id, kind, doc_id, work_folder, first_folder FROM unified_blocks ORDER BY id").fetchall() == [
        ("h", "highlight", None, None, None), ("n", "note", None, None, None), ("p", "page", "i1", "W1", "f1"),
        ("r", "highlight", None, None, None), ("t", "highlight", None, None, None)]
    assert [r[0] for r in conn.execute("SELECT id FROM unified_blocks WHERE kind = 'highlight' ORDER BY id")] == ["h", "r", "t"]
    assert [r[1] for r in conn.execute("PRAGMA table_xinfo(unified_blocks)")][-7:] == [
        "page_id", "kind", "doc_id", "parent_page", "deleted_with", "work_folder", "first_folder"]
    indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
    assert {"idx_ub_kind", "idx_ub_doc", "idx_ub_parent_page", "idx_ub_deleted_with", "idx_ub_listing", "idx_ub_dir",
            "idx_ub_work_folder"} <= indexes
    ddl = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'unified_blocks'").fetchone()[0]
    assert KIND_55 in ddl
    migrations._v55_positions("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute("SELECT sql FROM sqlite_master WHERE name = 'unified_blocks'").fetchone()[0] == ddl
    migrations._v55_positions("", sqlite3.connect(":memory:"), None)  # a copy without the table
    assert (55, "positions", migrations._v55_positions) in migrations.WORKSPACE_STEPS
    assert 55 not in [v for v, _, _ in migrations.STEPS]  # a workspace step only
    assert 55 not in migrations.DERIVED_STEPS | migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


def test_v56_lets_no_token_edit_yet(data_dir):
    """``integration_tokens`` gains ``edits``, ``''`` on every token so far:
    each goes on editing nothing; then ``asks`` (step 57), 1 on each: one
    given Edit asks before each change. Global steps only, so the workspace
    format stays; a rerun changes nothing and a new database has the
    columns in the same place."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN deletes")  # step 70's
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN comments")  # step 61's
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN asks")  # step 57's
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN edits")
        conn.execute("INSERT INTO integration_tokens VALUES ('t1', 'hash', 'u1', 'ws1', 'Codex', ?, 9999999999, "
                     "'read', '[\"ws1\", \"ws2\"]')", (page_now(),))
        conn.execute("PRAGMA user_version = 55")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT id, workspaces, edits FROM integration_tokens").fetchall() == [
            ("t1", '["ws1", "ws2"]', "")]
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 55")
        conn.commit()
    assert migrations.ensure_current()["applied"] == [  # re-runnable
        "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(integration_tokens)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS integration_tokens" in st][0])
    assert upgraded == migrations._columns(fresh, "integration_tokens")
    with connect_users_db() as conn:
        assert conn.execute("SELECT asks FROM integration_tokens").fetchall() == [(1,)]  # step 57: it asks
    assert not {56, 57} & {v for v, _, _ in migrations.WORKSPACE_STEPS}
    assert migrations.data_version() == SCHEMA_VERSION == 74 and migrations.workspace_format() == 72


def test_v61_makes_a_feedback_token_a_read_token_that_comments(data_dir):
    """``integration_tokens`` gains ``comments`` (the Comment level), ``''``
    on every token so far, and the scope ``feedback`` goes: such a token
    becomes a ``read`` token commenting in every workspace it reads (its
    one, its list, or every one), its edits kept. A global step only; a
    rerun changes nothing and a new database has the column in the same
    place."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN deletes")  # step 70's
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN comments")
        rows = [("one", "feedback", ""), ("several", "feedback", '["ws1", "ws2"]'), ("every", "feedback", "*"),
                ("reader", "read", '["ws1", "ws2"]'), ("mirror", "write", "")]
        conn.executemany("INSERT INTO integration_tokens (id, token_hash, user_id, workspace_id, name, created_at, "
                         "expires_at, scope, workspaces, edits) VALUES (?, ?, 'u1', 'ws1', 'Codex', ?, 9999999999, ?, "
                         "?, ?)", [(i, "hash-" + i, page_now(), scope, value, '["ws1"]' if i == "several" else "")
                                   for i, scope, value in rows])
        conn.execute("PRAGMA user_version = 60")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    expected = {"one": ("read", "", '["ws1"]', ""), "several": ("read", '["ws1", "ws2"]', '["ws1", "ws2"]', '["ws1"]'),
                "every": ("read", "*", "*", ""), "reader": ("read", '["ws1", "ws2"]', "", ""),
                "mirror": ("write", "", "", "")}
    with connect_users_db() as conn:
        assert {r[0]: tuple(r[1:]) for r in conn.execute(
            "SELECT id, scope, workspaces, comments, edits FROM integration_tokens")} == expected
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 60")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable: nothing left to change
    with connect_users_db() as conn:
        assert {r[0]: tuple(r[1:]) for r in conn.execute(
            "SELECT id, scope, workspaces, comments, edits FROM integration_tokens")} == expected
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(integration_tokens)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS integration_tokens" in st][0])
    assert upgraded == migrations._columns(fresh, "integration_tokens")
    assert 61 not in {v for v, _, _ in migrations.WORKSPACE_STEPS} and migrations.workspace_format() == 72


def test_v70_lets_no_token_delete_notes_yet(data_dir):
    """``integration_tokens`` gains ``deletes``, 0 on every token so far: a
    connection given Edit before deletes nothing until the person allows
    it. A global step only; a rerun changes nothing and a new database has
    the column in the same place."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE integration_tokens DROP COLUMN deletes")
        conn.execute("INSERT INTO integration_tokens (id, token_hash, user_id, workspace_id, name, created_at, "
                     "expires_at, edits) VALUES ('t1', 'hash', 'u1', 'ws1', 'Codex', ?, 9999999999, '*')", (page_now(),))
        conn.execute("PRAGMA user_version = 69")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT id, edits, deletes FROM integration_tokens").fetchall() == [("t1", "*", 0)]
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 69")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(integration_tokens)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS integration_tokens" in st][0])
    assert upgraded == migrations._columns(fresh, "integration_tokens")
    assert 70 not in {v for v, _, _ in migrations.WORKSPACE_STEPS} and migrations.data_version() == SCHEMA_VERSION == 74


def test_v71_moves_the_active_connection_to_the_chat_pick_and_backfills_billing(data_dir):
    """``ai_usage`` gains ``billing`` and ``cost``; billing is filled only
    where the rows prove it (a ``server:`` id is shared, an own ChatGPT
    sign-in a subscription, the rest unknown) and no cost is guessed. An
    ``ai-provider`` pref becomes ``ai-models.chat`` (the entry's first
    model, ``chat_migrated``) when the entry exists with a model and the
    account has no ``ai-models``; every ``ai-provider`` row goes. A rerun
    changes nothing, and a fresh database has the same columns."""
    connect_users_db().close()
    own = {"providers": [{"id": "Own1Key_", "protocol": "anthropic", "models": "claude-a, claude-b"},
                         {"id": "Gpt1Sign", "protocol": "chatgpt", "models": "gpt-x"},
                         {"id": "Empty__1", "protocol": "openai", "models": ""}]}
    shared = {"providers": [{"id": "server:Lab1____", "protocol": "openai", "models": "lab-m"}]}
    old = "2024-01-01T00:00:00.000000Z"
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE ai_usage DROP COLUMN billing")
        conn.execute("ALTER TABLE ai_usage DROP COLUMN cost")
        conn.execute("INSERT INTO settings (key, value, updated_at) VALUES ('ai_providers', ?, ?)",
                     (json.dumps(shared), old))
        conn.executemany("INSERT INTO user_prefs VALUES (?, '', ?, ?, ?)", [
            ("u1", "ai-settings", json.dumps(own), old), ("u1", "ai-provider", '"Own1Key_"', old),
            ("u2", "ai-provider", '"server:Lab1____"', old),
            ("u3", "ai-settings", json.dumps(own), old), ("u3", "ai-provider", '"Empty__1"', old),
            ("u4", "ai-settings", json.dumps(own), old), ("u4", "ai-provider", '"Own1Key_"', old),
            ("u4", "ai-models", '{"chat": "Gpt1Sign:gpt-x"}', old),
            ("u5", "ai-provider", '"Removed_"', old)])
        conn.executemany("INSERT INTO ai_usage (user_id, at, kind, provider_id, model, input, output) "
                         "VALUES (?, ?, 'chat', ?, 'm', 10, 1)", [
                             ("u1", old, "server:Lab1____"), ("u1", old, "Gpt1Sign"), ("u1", old, "Own1Key_"),
                             ("u2", old, "Gpt1Sign")])
        conn.execute("PRAGMA user_version = 70")
        conn.commit()

    def state():
        with connect_users_db() as conn:
            usage = conn.execute("SELECT user_id, provider_id, billing, cost FROM ai_usage ORDER BY id").fetchall()
            prefs = dict(conn.execute("SELECT user_id, value FROM user_prefs WHERE key = 'ai-models'").fetchall())
            left = conn.execute("SELECT COUNT(*) FROM user_prefs WHERE key = 'ai-provider'").fetchone()[0]
        return usage, {u: json.loads(v) for u, v in prefs.items()}, left

    assert migrations.ensure_current()["applied"] == ["ai_models"]
    usage, prefs, left = state()
    assert usage == [("u1", "server:Lab1____", "shared", None), ("u1", "Gpt1Sign", "subscription", None),
                     ("u1", "Own1Key_", "", None), ("u2", "Gpt1Sign", "", None)]
    assert prefs == {"u1": {"chat": "Own1Key_:claude-a", "metadata": "", "translate": "", "ink": "",
                            "favorites": [], "chat_migrated": True},
                     "u2": {"chat": "server:Lab1____:lab-m", "metadata": "", "translate": "", "ink": "",
                            "favorites": [], "chat_migrated": True},
                     "u4": {"chat": "Gpt1Sign:gpt-x"}}  # u3's entry has no model, u5's is gone
    assert left == 0
    # A rerun (a stale tab wrote ai-provider again, u1 picked since) moves nothing.
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("UPDATE user_prefs SET value = '{\"chat\": \"Gpt1Sign:gpt-x\"}' WHERE user_id = 'u1' "
                     "AND key = 'ai-models'")
        conn.execute("INSERT INTO user_prefs VALUES ('u1', '', 'ai-provider', '\"Own1Key_\"', ?)", (old,))
        conn.execute("PRAGMA user_version = 70")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["ai_models"]
    usage_again, prefs_again, left = state()
    assert usage_again == usage and prefs_again == {**prefs, "u1": {"chat": "Gpt1Sign:gpt-x"}} and left == 0
    with connect_users_db() as conn:
        upgraded = [r[1:3] for r in conn.execute("PRAGMA table_info(ai_usage)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS ai_usage" in st][0])
    assert upgraded == [r[1:3] for r in fresh.execute("PRAGMA table_info(ai_usage)")]
    assert migrations.data_version() == SCHEMA_VERSION == 74


# A cached doi.org entry as Gamma keeps it: the issue is BibTeX's number, the
# month a macro.
_ARTICLE_72 = ("@article{Smith_2020,\n  title = {A paper},\n  author = {Ann Smith},\n  journal = {Physical Review A},\n"
               "  volume = {101},\n  number = {3},\n  pages = {033601},\n  year = {2020},\n  month = mar,\n"
               "  doi = {10.1103/PhysRevA.101.033601}\n}")
_RECORD_72 = {"title": "A paper", "authors": ["Ann Smith"], "year": "2020", "venue": "Physical Review A",
              "volume": "101", "pages": "033601", "doi": "10.1103/PhysRevA.101.033601", "kind": "journalArticle",
              "source": "doi"}
_REPORT_72 = "@techreport{lab7,\n  title = {T},\n  institution = {Lab},\n  number = {TR-7},\n  year = {2020},\n  month = mar\n}"


def _pages_71(conn) -> None:
    """unified_blocks and sync_pages as release 71 had them, in ``conn``,
    with a page of each case step 72 meets."""
    from gamma.db import PAGES_SCHEMA

    for name in ("unified_blocks", "sync_pages"):
        conn.execute(next(s for s in PAGES_SCHEMA if s.startswith(f"CREATE TABLE IF NOT EXISTS {name}")))
    pages = {
        "article": ("root", {"meta": _RECORD_72, "bibtex": _ARTICLE_72}),
        "trashed": ("trash", {"meta": _RECORD_72, "bibtex": _ARTICLE_72}),
        # The record has the online year, the entry the print issue's.
        "online": ("root", {"meta": {**_RECORD_72, "year": "2019"}, "bibtex": _ARTICLE_72}),
        "has_issue": ("root", {"meta": {**_RECORD_72, "issue": "3–4"}, "bibtex": _ARTICLE_72}),
        "has_both": ("root", {"meta": {**_RECORD_72, "issue": "3–4", "date": "2020-02-14"}, "bibtex": _ARTICLE_72}),
        "report": ("root", {"meta": {**_RECORD_72, "kind": "report"}, "bibtex": _REPORT_72}),
        "entry_only": ("root", {"bibtex": _ARTICLE_72}),
    }
    conn.executemany("INSERT INTO unified_blocks (id, parent_id, position, content, properties, created_at, "
                     "updated_at, page_id) VALUES (?, ?, 'a0', 'A paper', ?, 't0', 't0', ?)",
                     [(pid, parent, json.dumps(props), pid) for pid, (parent, props) in pages.items()])
    conn.commit()


def test_v72_gives_a_record_the_issue_and_month_its_cached_entry_holds():
    """A record whose cached entry is an @article gains ``issue`` from its
    number and ``date`` (``YYYY-MM``) from its month, in the library and in
    Recently deleted, where it has none: a month only from an entry of the
    record's year, a held issue or date kept, a report's number (no issue)
    left alone, and an entry without a record left as it is. The entries'
    bytes stay and nothing is stamped (updated_at). A rerun changes
    nothing, and a copy without the table is passed by."""
    conn = sqlite3.connect(":memory:")
    _pages_71(conn)
    migrations._v72_citation_fields("ws", conn, None)
    got = {r[0]: (json.loads(r[1]), r[2]) for r in conn.execute("SELECT id, properties, updated_at FROM unified_blocks")}
    assert got["article"][0]["meta"] == {**_RECORD_72, "issue": "3", "date": "2020-03"}
    assert got["trashed"][0]["meta"] == {**_RECORD_72, "issue": "3", "date": "2020-03"}
    assert got["online"][0]["meta"] == {**_RECORD_72, "year": "2019", "issue": "3"}
    assert got["has_issue"][0]["meta"] == {**_RECORD_72, "issue": "3–4", "date": "2020-03"}
    assert got["has_both"][0]["meta"] == {**_RECORD_72, "issue": "3–4", "date": "2020-02-14"}
    assert got["report"][0]["meta"] == {**_RECORD_72, "kind": "report"}
    assert got["entry_only"][0] == {"bibtex": _ARTICLE_72}
    assert {props["bibtex"] for props, _ in got.values()} == {_ARTICLE_72, _REPORT_72}
    assert {updated for _, updated in got.values()} == {"t0"}
    dump = list(conn.iterdump())
    migrations._v72_citation_fields("ws", conn, None)  # re-runnable: nothing to do
    assert list(conn.iterdump()) == dump
    migrations._v72_citation_fields("", sqlite3.connect(":memory:"), None)  # a copy without the table


def test_v72_gives_the_mirror_bases_the_same_fields():
    """A mirror's stored base (sync_pages) gets the fields its page entries'
    records gain, so the first round after both sides upgraded sends
    nothing for them; a push in flight (``~pending``) is resent as it was,
    and the round's stamps stay."""
    conn = sqlite3.connect(":memory:")
    _pages_71(conn)
    props = {"meta": _RECORD_72, "bibtex": _ARTICLE_72}
    pending = {"batches": [{"id": "b1", "ops": [{"op": "set", "id": "article", "props": props}]}], "at": "t"}
    base = {"article": {"parent": "root", "position": "a0", "content": "A paper", "props": props},
            "note": {"parent": "article", "position": "a0", "content": "x", "props": {}}, "~pending": pending}
    conn.execute("INSERT INTO sync_pages (page_id, remote_seq, base, synced_at) VALUES ('article', 3, ?, 'then')",
                 (json.dumps(base),))
    migrations._v72_citation_fields("ws", conn, None)
    stored, seq, synced = conn.execute("SELECT base, remote_seq, synced_at FROM sync_pages").fetchone()
    promoted = {**props, "meta": {**_RECORD_72, "issue": "3", "date": "2020-03"}}
    assert json.loads(stored) == {**base, "article": {**base["article"], "props": promoted}}
    assert (seq, synced) == (3, "then")
    migrations._v72_citation_fields("ws", conn, None)
    assert conn.execute("SELECT base FROM sync_pages").fetchone()[0] == stored


def test_v72_moves_a_zotero_links_stored_names_to_the_form_compared_now():
    """An item row stored before 72 holds the authors as a sync compared
    them then (the creator's fields joined "First Last", the page's names
    as written) and no split: Zotero's side moves to ``names.given_first``,
    Gamma's to ``names.sent_form``, the item a lost create was sent as too,
    and an open zotero_field row of its page; the row is given the page's
    split as it last synced (``detail.names.g``, from the old Gamma base),
    none of Zotero's. A collection, a resolved row, a row written from 72 on
    and one whose base holds no authors keep their names; a rerun moves
    nothing again."""
    from gamma.db import PAGES_SCHEMA

    conn = sqlite3.connect(":memory:")
    for name in ("zotero_objects", "sync_conflicts"):
        conn.execute(next(s for s in PAGES_SCHEMA if s.startswith(f"CREATE TABLE IF NOT EXISTS {name}")))
    old = ["Carrasco Kind, M.", "Martin Luther, Jr. King", "Ada Lovelace", "Jorge Fernando Pereira Campos", None]
    moved = ["M. Carrasco Kind", "Martin Luther King, Jr.", "Ada Lovelace", "Jorge Fernando Pereira Campos", None]
    base = json.dumps({"type": "journalArticle", "fields": {"authors": old, "year": "2013"}})
    sent = json.dumps({"sent": {"type": "journalArticle", "fields": {"authors": ["Lovelace, Ada"]}}})
    names72 = json.dumps({"names": {"z": [["Lovelace", "Ada"]], "g": [["Lovelace", "Ada"]]}})
    conn.executemany("INSERT INTO zotero_objects (key, kind, page_id, zbase, gbase, detail, state) VALUES "
                     "(?, ?, ?, ?, ?, ?, ?)",
                     [("ITEM", "item", "p", base, base, "{}", "live"),
                      ("COLL", "collection", "", '{"name": "x"}', '{"name": "x"}', "{}", "live"),
                      ("SENT", "item", "q", "{}", "{}", sent, "pending"),
                      ("NEW", "item", "r", base, base, names72, "live")])
    field = json.dumps({"theirs": {"authors": old}, "zbase": {"authors": old}})
    conn.executemany("INSERT INTO sync_conflicts (page_id, block_id, kind, base, at, resolved) VALUES "
                     "(?, ?, 'zotero_field', ?, 't', ?)", [("p", "p", field, 0), ("p", "p", field, 1),
                                                           ("r", "r", field, 0)])
    migrations._v72_zotero_names(conn)
    rows = {k: tuple(json.loads(x) for x in rest) for k, *rest in conn.execute(
        "SELECT key, zbase, gbase, detail FROM zotero_objects")}
    z, g, detail = rows["ITEM"]
    assert z["fields"] == {"authors": moved, "year": "2013"} and g["fields"]["authors"] == moved
    assert detail == {"names": {"g": [["Carrasco Kind", "M."], ["King, Jr.", "Martin Luther"], ["Lovelace", "Ada"],
                                      ["Campos", "Jorge Fernando Pereira"]]}}
    assert rows["SENT"][2] == {"sent": {"type": "journalArticle", "fields": {"authors": ["Ada Lovelace"]}},
                               "names": {}}
    assert rows["COLL"] == ({"name": "x"}, {"name": "x"}, {})
    assert rows["NEW"] == (json.loads(base), json.loads(base), json.loads(names72))
    bases = [json.loads(b) for (b,) in conn.execute("SELECT base FROM sync_conflicts ORDER BY page_id, resolved")]
    assert bases == [{"theirs": {"authors": old}, "zbase": {"authors": moved}}, json.loads(field), json.loads(field)]
    dump = list(conn.iterdump())
    migrations._v72_zotero_names(conn)  # re-runnable: every item row has its names now
    assert list(conn.iterdump()) == dump
    migrations._v72_zotero_names(sqlite3.connect(":memory:"))  # a copy without the tables


def test_v72_caches_the_entry_a_record_without_one_was_cited_by_where_its_key_would_move():
    """A record with no cached entry is keyed as it is exported; one whose
    first author is in join_name's comma form ("Pereira Campos, Jorge
    Fernando", from a Markdown import or the API) keyed by its last word
    until 72, by its surname from then: it gets the entry with the key it
    had, in the library and in a mirror's bases. A pinned key, a record
    with an entry and a name keyed alike either way are left as they are."""
    from gamma import bibtex, bibtex_keys

    conn = sqlite3.connect(":memory:")
    _pages_71(conn)
    comma = {**_RECORD_72, "authors": ["Pereira Campos, Jorge Fernando"], "year": "2021"}
    rows = {"comma": {"meta": comma}, "pinned": {"meta": comma, "cite_key": "mine"},
            "plain": {"meta": {**_RECORD_72, "authors": ["Lovelace, Ada"]}}}
    conn.executemany("INSERT INTO unified_blocks (id, parent_id, position, content, properties, created_at, "
                     "updated_at, page_id) VALUES (?, 'root', 'a0', 'x', ?, 't0', 't0', ?)",
                     [(k, json.dumps(v), k) for k, v in rows.items()])
    base = {"comma": {"parent": "root", "position": "a0", "content": "x", "props": {"meta": comma}}}
    conn.execute("INSERT INTO sync_pages (page_id, remote_seq, base, synced_at) VALUES ('comma', 1, ?, 'then')",
                 (json.dumps(base),))
    migrations._v72_citation_fields("ws", conn, None)
    got = {r[0]: json.loads(r[1]) for r in conn.execute("SELECT id, properties FROM unified_blocks")}
    assert bibtex_keys.default_key(comma) == "campos2021"
    assert got["comma"] == {"meta": comma, "bibtex": bibtex.build_entry(comma, "fernando2021")}
    assert bibtex.page_entry(got["comma"]).startswith("@article{fernando2021,")
    assert got["pinned"] == rows["pinned"] and got["plain"] == rows["plain"]
    stored = json.loads(conn.execute("SELECT base FROM sync_pages").fetchone()[0])
    assert stored["comma"]["props"] == got["comma"]
    dump = list(conn.iterdump())
    migrations._v72_citation_fields("ws", conn, None)
    assert list(conn.iterdump()) == dump


def test_v67_lets_no_server_answer_what_a_computers_agents_ask(data_dir):
    """``computer_links`` gains ``asks`` (0 on every link so far: no server
    answers what this computer's agents ask until the shell's word) and
    ``workspace_name`` (''), ``computers`` gains ``asks`` (0 until the
    computer announces otherwise). A global step only; a rerun changes
    nothing and a new database has the columns in the same place."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE computer_links DROP COLUMN workspace_name")
        conn.execute("ALTER TABLE computer_links DROP COLUMN asks")
        conn.execute("ALTER TABLE computers DROP COLUMN dirs")   # step 68's, after it
        conn.execute("ALTER TABLE computers DROP COLUMN asks")
        conn.execute("INSERT INTO computer_links (id, remote_url, workspace_id, created_by, token, token_id, created_at) "
                     "VALUES ('c1', 'https://nas.lan', 'team', 'u1', 'sealed', 't1', ?)", (page_now(),))
        conn.execute("INSERT INTO computers (token_id, user_id, workspace_id, computer, name, seen_at, created_at) "
                     "VALUES ('t1', 'u1', 'team', 'pc', 'TIM-PC', ?, ?)", (page_now(), page_now()))
        conn.execute("PRAGMA user_version = 66")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 66")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert conn.execute("SELECT id, asks, workspace_name FROM computer_links").fetchall() == [("c1", 0, "")]
        assert conn.execute("SELECT token_id, asks FROM computers").fetchall() == [("t1", 0)]
        upgraded = {t: [r[1] for r in conn.execute(f"PRAGMA table_info({t})")] for t in ("computer_links", "computers")}
    fresh = sqlite3.connect(":memory:")
    for table in upgraded:
        fresh.execute([st for st in USERS_SCHEMA if f"TABLE IF NOT EXISTS {table} (" in st][0])
        assert upgraded[table] == migrations._columns(fresh, table)
    migrations._v67_computer_asks(sqlite3.connect(":memory:"))  # a users.db without the tables
    assert (67, "computer_asks", migrations._v67_computer_asks) in migrations.STEPS
    assert 67 not in {v for v, _, _ in migrations.WORKSPACE_STEPS} and migrations.workspace_format() == 72


def test_v68_names_what_a_computer_offers_and_the_computer_each_far_chat_talks_to(data_dir):
    """Global part: ``computers`` gains ``dirs`` ('[]' until the computer
    announces the directories it offers). Workspace part: ``computer_chats``
    gains ``computer``, a far conversation's taken from its newest run's
    holder, else from its owner's computer that announced a vault of its
    work folder, else none; a local one's ''; ``computer_chat_runs`` gains
    ``token`` (''). Reruns change nothing, a copy without the tables gets
    them from the schema, the upgraded tables read as new ones, and the
    format stays where it was (``LOCAL_STEPS``)."""
    from gamma.db import COMPUTER_CHATS_SCHEMA

    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE computers DROP COLUMN dirs")
        conn.executemany("INSERT INTO computers (token_id, user_id, workspace_id, computer, name, vaults, seen_at, "
                         "created_at) VALUES (?, 'u1', 'ws1', ?, ?, ?, ?, 't')",
                         [("tokA", "pc-a", "PC-A", "[]", "1"), ("tokB", "pc-b", "PC-B", '[{"kind": "folder", '
                          '"folder_id": "W1", "paused": false}]', "2")])
        conn.execute("PRAGMA user_version = 67")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert conn.execute("SELECT token_id, dirs FROM computers ORDER BY token_id").fetchall() == [
            ("tokA", "[]"), ("tokB", "[]")]
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(computers)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS computers (" in st][0])
    assert upgraded == migrations._columns(fresh, "computers")

    pages = sqlite3.connect(":memory:")
    pages.execute("CREATE TABLE computer_chats (id TEXT PRIMARY KEY, bucket TEXT NOT NULL, user_id TEXT NOT NULL, "
                  "agent TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', messages TEXT NOT NULL DEFAULT '[]', "
                  "version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, "
                  "archived_at TEXT, dir TEXT NOT NULL DEFAULT '', thread_id TEXT NOT NULL DEFAULT '', "
                  "owner TEXT NOT NULL DEFAULT '')")
    pages.execute("CREATE TABLE computer_chat_runs (turn_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, "
                  "bucket TEXT NOT NULL, user_id TEXT NOT NULL, agent TEXT NOT NULL DEFAULT '', computer TEXT NOT NULL "
                  "DEFAULT '', holder TEXT NOT NULL DEFAULT '', run TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL "
                  "DEFAULT 0, stop INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'queued', queued_at TEXT "
                  "NOT NULL, started_at TEXT NOT NULL DEFAULT '') WITHOUT ROWID")
    pages.executemany("INSERT INTO computer_chats (id, bucket, user_id, agent, dir, owner, created_at, updated_at) "
                      "VALUES (?, 'p1', 'u1', 'codex', ?, 'u1', 't', 't')",
                      [("held", "W1"), ("queued", "W1"), ("lost", "W9"), ("local", "")])
    pages.executemany("INSERT INTO computer_chat_runs (turn_id, conversation_id, bucket, user_id, holder, "
                      "started_at, queued_at) VALUES (?, ?, 'p1', 'u1', ?, ?, 't')",
                      [("t1", "held", "tokB", "1"), ("t2", "held", "tokA", "2"), ("t3", "queued", "", ""),
                       ("t4", "lost", "", "")])
    migrations._v68_far_chats("ws1", pages, None)
    found = dict(pages.execute("SELECT id, computer FROM computer_chats").fetchall())
    assert found == {"held": "pc-a", "queued": "pc-b", "lost": "", "local": ""}
    assert {r[0] for r in pages.execute("SELECT token FROM computer_chat_runs")} == {""}
    for statement in COMPUTER_CHATS_SCHEMA:   # the schema statements after it: the new shape's
        pages.execute(statement)
    pages.execute("UPDATE computer_chats SET computer = 'pc-z' WHERE id = 'held'")
    migrations._v68_far_chats("ws1", pages, None)   # re-runnable: one named is never read again
    assert pages.execute("SELECT computer FROM computer_chats WHERE id = 'held'").fetchone() == ("pc-z",)
    migrations._v68_far_chats("", sqlite3.connect(":memory:"), None)  # a copy without the tables
    migrations._v69_far_answers("ws1", pages, None)   # the step after it, then the new shape's
    fresh = sqlite3.connect(":memory:")
    for statement in COMPUTER_CHATS_SCHEMA:
        fresh.execute(statement)
    for table in ("computer_chats", "computer_chat_runs"):
        assert migrations._columns(pages, table) == migrations._columns(fresh, table)
    assert (68, "far_chats", migrations._v68_computer_dirs) in migrations.STEPS
    assert (68, "far_chats", migrations._v68_far_chats) in migrations.WORKSPACE_STEPS and 68 in migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


def test_v69_keeps_the_answers_given_here_to_a_far_turn():
    """``computer_chat_runs`` gains ``answers`` ('{}' on every turn so far);
    a rerun changes nothing, a copy without the table gets it from the
    schema, the upgraded table reads as a new one, and the format stays
    where it was (``LOCAL_STEPS``)."""
    from gamma.db import COMPUTER_CHATS_SCHEMA

    pages = sqlite3.connect(":memory:")
    pages.execute("CREATE TABLE computer_chat_runs (turn_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, "
                  "bucket TEXT NOT NULL, user_id TEXT NOT NULL, agent TEXT NOT NULL DEFAULT '', computer TEXT NOT NULL "
                  "DEFAULT '', holder TEXT NOT NULL DEFAULT '', run TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL "
                  "DEFAULT 0, stop INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'queued', queued_at TEXT "
                  "NOT NULL, started_at TEXT NOT NULL DEFAULT '', token TEXT NOT NULL DEFAULT '') WITHOUT ROWID")
    pages.execute("INSERT INTO computer_chat_runs (turn_id, conversation_id, bucket, user_id, state, queued_at) "
                  "VALUES ('t1', 'c1', 'p1', 'u1', 'running', 't')")
    migrations._v69_far_answers("ws1", pages, None)
    assert pages.execute("SELECT answers FROM computer_chat_runs").fetchall() == [("{}",)]
    migrations._v69_far_answers("ws1", pages, None)   # re-runnable
    migrations._v69_far_answers("", sqlite3.connect(":memory:"), None)  # a copy without the table
    fresh = sqlite3.connect(":memory:")
    for statement in COMPUTER_CHATS_SCHEMA:
        fresh.execute(statement)
    assert migrations._columns(pages, "computer_chat_runs") == migrations._columns(fresh, "computer_chat_runs")
    assert (69, "far_answers", migrations._v69_far_answers) in migrations.WORKSPACE_STEPS and 69 in migrations.LOCAL_STEPS
    assert 69 not in {v for v, _, _ in migrations.STEPS} and migrations.workspace_format() == 72
    assert migrations.data_version() == SCHEMA_VERSION == 74


def test_v73_keeps_every_change_made_before_review_came():
    """``agent_changes`` gains ``account``, ``source``, ``kept_at`` and
    ``cleared_at``: every row so far is an MCP connection's, one that stands
    is kept and cleared as of when it was made (no note starts drawing it,
    nor marks it) and an undone one stays undone; a
    rerun changes nothing, a copy without the table gets it from the schema,
    and the format stays where it was (``LOCAL_STEPS``)."""
    pages = sqlite3.connect(":memory:")
    pages.execute("CREATE TABLE agent_changes (id TEXT PRIMARY KEY, token_id TEXT NOT NULL, agent TEXT NOT NULL, "
                  "at TEXT NOT NULL, tool TEXT NOT NULL, kind TEXT NOT NULL, block_id TEXT NOT NULL, page_id TEXT "
                  "NOT NULL, summary TEXT NOT NULL, revert TEXT NOT NULL, undone_at TEXT NOT NULL DEFAULT '') "
                  "WITHOUT ROWID")
    for change_id, undone in (("c1", ""), ("c2", "2026-11-20T10:05:00Z")):
        pages.execute("INSERT INTO agent_changes (id, token_id, agent, at, tool, kind, block_id, page_id, summary, "
                      "revert, undone_at) VALUES (?, 'tok', '{}', '2026-11-20T10:00:00Z', 'edit_block', 'edit', "
                      "'b1', 'p1', 'Edited a note', '{}', ?)", (change_id, undone))
    migrations._v73_agent_changes("ws1", pages, None)
    read = "SELECT id, account, source, kept_at, cleared_at, undone_at FROM agent_changes ORDER BY id"
    rows = pages.execute(read).fetchall()
    stamp = "2026-11-20T10:00:00Z"
    assert rows == [("c1", "", "mcp", stamp, stamp, ""), ("c2", "", "mcp", "", "", "2026-11-20T10:05:00Z")]
    migrations._v73_agent_changes("ws1", pages, None)   # re-runnable
    assert pages.execute(read).fetchall() == rows
    migrations._v73_agent_changes("", sqlite3.connect(":memory:"), None)  # a copy without the table
    assert (73, "agent_changes", migrations._v73_agent_changes) in migrations.WORKSPACE_STEPS
    assert 73 in migrations.LOCAL_STEPS and 73 not in {v for v, _, _ in migrations.STEPS}
    assert migrations.workspace_format() == 72 and migrations.data_version() == SCHEMA_VERSION == 74


def test_v74_keeps_what_waited_for_review_and_drops_the_marks():
    """``agent_changes`` loses ``cleared_at``, and a change that waited for
    review before the step (none was made in Reviewing, which came with it)
    is kept as of when it was made, so no page starts drawing it as a
    suggestion; a kept one and an undone one stay as they were. A rerun
    changes nothing, a copy without the table gets it from the schema, the
    upgraded table reads as a new one with its indexes, and the format stays
    where it was (``LOCAL_STEPS``)."""
    from gamma.db import PAGES_SCHEMA

    pages = sqlite3.connect(":memory:")
    pages.execute("CREATE TABLE agent_changes (id TEXT PRIMARY KEY, token_id TEXT NOT NULL, agent TEXT NOT NULL, "
                  "at TEXT NOT NULL, tool TEXT NOT NULL, kind TEXT NOT NULL, block_id TEXT NOT NULL, page_id TEXT "
                  "NOT NULL, summary TEXT NOT NULL, revert TEXT NOT NULL, undone_at TEXT NOT NULL DEFAULT '', "
                  "account TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', kept_at TEXT NOT NULL "
                  "DEFAULT '', cleared_at TEXT NOT NULL DEFAULT '') WITHOUT ROWID")
    pages.execute("CREATE INDEX idx_agent_changes_token ON agent_changes(token_id, at)")
    pages.execute("CREATE INDEX idx_agent_changes_page ON agent_changes(account, page_id)")
    made, later = "2026-11-26T10:00:00Z", "2026-11-26T10:05:00Z"
    for change_id, kept, cleared, undone in (("c1", later, "", ""), ("c2", later, later, ""), ("c3", "", "", later),
                                              ("c4", "", "", "")):
        pages.execute("INSERT INTO agent_changes (id, token_id, agent, at, tool, kind, block_id, page_id, summary, "
                      "revert, undone_at, account, source, kept_at, cleared_at) VALUES (?, '', '{}', ?, 'edit_block', "
                      "'edit', 'b1', 'p1', 'Edited a note', '{}', ?, 'u1', 'chat', ?, ?)",
                      (change_id, made, undone, kept, cleared))
    migrations._v74_review_mode("ws1", pages, None)
    read = "SELECT id, kept_at, undone_at FROM agent_changes ORDER BY id"
    rows = pages.execute(read).fetchall()
    assert rows == [("c1", later, ""), ("c2", later, ""), ("c3", "", later), ("c4", made, "")]
    migrations._v74_review_mode("ws1", pages, None)   # re-runnable
    assert pages.execute(read).fetchall() == rows
    migrations._v74_review_mode("", sqlite3.connect(":memory:"), None)  # a copy without the table
    fresh = sqlite3.connect(":memory:")
    for statement in PAGES_SCHEMA:
        if "agent_changes" in statement:
            fresh.execute(statement)
            pages.execute(statement)  # as every connection runs them after the steps (db._open_ws_db)
    assert migrations._columns(pages, "agent_changes") == migrations._columns(fresh, "agent_changes")
    indexes = "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'agent_changes' ORDER BY name"
    assert pages.execute(indexes).fetchall() == fresh.execute(indexes).fetchall()
    assert (74, "review_mode", migrations._v74_review_mode) in migrations.WORKSPACE_STEPS
    assert 74 in migrations.LOCAL_STEPS and 74 not in {v for v, _, _ in migrations.STEPS}
    assert migrations.workspace_format() == 72 and migrations.data_version() == SCHEMA_VERSION == 74


def test_v58_says_how_each_send_was_made():
    """``feedback_requests`` gains ``via`` ('' on every Send so far, which no
    agent on this computer takes); a rerun and a copy without the table
    change nothing, and the step leaves the format where it was."""
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE feedback_requests (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, work_folder TEXT NOT NULL, "
                 "scope TEXT NOT NULL, scope_kind TEXT NOT NULL, by TEXT NOT NULL, by_name TEXT NOT NULL DEFAULT '', "
                 "at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'sent', "
                 "state_at TEXT NOT NULL, state_by TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '')")
    conn.execute("INSERT INTO feedback_requests (id, rev, work_folder, scope, scope_kind, by, at, state_at) "
                 "VALUES ('r1', 1, 'w', 'w', 'folder', 'u', 't', 't')")
    migrations._v58_request_via("ws", conn, None)
    assert conn.execute("SELECT via FROM feedback_requests WHERE id = 'r1'").fetchone() == ("",)
    migrations._v58_request_via("ws", conn, None)  # re-runnable: nothing to do
    migrations._v58_request_via("", sqlite3.connect(":memory:"), None)  # a copy without the table
    assert (58, "request_via", migrations._v58_request_via) in migrations.WORKSPACE_STEPS
    assert 58 not in [v for v, _, _ in migrations.STEPS] and 58 in migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


def test_v59_gives_the_computer_chats_a_bucket_and_a_directory():
    """On a pages.db of step 58: ``computer_chats``' ``page_id`` becomes
    ``bucket`` with ``dir`` beside it, the work folder its page is a file of
    ("" for a page that is none any more), its index on ``page_id`` gone and
    the schema's on ``bucket`` made after; ``computer_chat_runs``'
    ``page_id`` becomes ``bucket``. A rerun and a copy without the tables
    change nothing, and the step leaves the format where it was."""
    from gamma.db import COMPUTER_CHATS_SCHEMA

    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE unified_blocks (id TEXT PRIMARY KEY, parent_id TEXT, properties TEXT)")
    conn.executemany("INSERT INTO unified_blocks VALUES (?, 'root', ?)",
                     [("p1", '{"work_folder": "W1"}'), ("p2", "{}"), ("p3", '{"work_folder": 7}')])
    conn.execute("CREATE TABLE computer_chats (id TEXT PRIMARY KEY, page_id TEXT NOT NULL, user_id TEXT NOT NULL, "
                 "agent TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', messages TEXT NOT NULL DEFAULT '[]', "
                 "version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, "
                 "archived_at TEXT)")
    conn.execute("CREATE INDEX idx_computer_chats_page ON computer_chats(page_id, user_id, archived_at)")
    conn.execute("CREATE TABLE computer_chat_runs (turn_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, "
                 "page_id TEXT NOT NULL, user_id TEXT NOT NULL, agent TEXT NOT NULL DEFAULT '', "
                 "computer TEXT NOT NULL DEFAULT '', holder TEXT NOT NULL DEFAULT '', run TEXT NOT NULL DEFAULT '', "
                 "seq INTEGER NOT NULL DEFAULT 0, stop INTEGER NOT NULL DEFAULT 0, "
                 "state TEXT NOT NULL DEFAULT 'queued', queued_at TEXT NOT NULL, started_at TEXT NOT NULL DEFAULT '') "
                 "WITHOUT ROWID")
    conn.executemany("INSERT INTO computer_chats (id, page_id, user_id, agent, created_at, updated_at) "
                     "VALUES (?, ?, 'u', 'codex', 't', 't')", [("c1", "p1"), ("c2", "p2"), ("c3", "p3"), ("c4", "gone")])
    conn.execute("INSERT INTO computer_chat_runs (turn_id, conversation_id, page_id, user_id, queued_at) "
                 "VALUES ('t1', 'c1', 'p1', 'u', 't')")
    migrations._v59_computer_chat_buckets("ws", conn, None)
    assert conn.execute("SELECT id, bucket, dir FROM computer_chats ORDER BY id").fetchall() == [
        ("c1", "p1", "W1"), ("c2", "p2", ""), ("c3", "p3", ""), ("c4", "gone", "")]
    assert conn.execute("SELECT turn_id, bucket FROM computer_chat_runs").fetchall() == [("t1", "p1")]
    assert conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'idx_computer_chats_page'").fetchone() is None
    migrations._v62_computer_chat_threads("ws", conn, None)   # the later steps, then the schema statements
    migrations._v63_computer_chat_owners("ws", conn, None)
    migrations._v68_far_chats("ws", conn, None)
    migrations._v69_far_answers("ws", conn, None)
    for statement in COMPUTER_CHATS_SCHEMA:   # the schema statements after it: the new shape's
        conn.execute(statement)
    assert conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'idx_computer_chats_bucket'").fetchone()
    migrations._v59_computer_chat_buckets("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute("SELECT COUNT(*) FROM computer_chats WHERE dir = 'W1'").fetchone() == (1,)
    migrations._v59_computer_chat_buckets("", sqlite3.connect(":memory:"), None)  # a copy without the tables
    fresh = sqlite3.connect(":memory:")
    for statement in COMPUTER_CHATS_SCHEMA:
        fresh.execute(statement)
    for table in ("computer_chats", "computer_chat_runs"):   # an upgraded file and a new one alike
        assert migrations._columns(conn, table) == migrations._columns(fresh, table)
    assert (59, "computer_chat_buckets", migrations._v59_computer_chat_buckets) in migrations.WORKSPACE_STEPS
    assert 59 not in [v for v, _, _ in migrations.STEPS] and 59 in migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


# The Sends' tables as releases 58 to 64 made them (step 65 drops them).
FEEDBACK_TABLES = [
    "CREATE TABLE feedback_requests (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, work_folder TEXT NOT NULL, "
    "scope TEXT NOT NULL, scope_kind TEXT NOT NULL, by TEXT NOT NULL, by_name TEXT NOT NULL DEFAULT '', "
    "at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'sent', state_at TEXT NOT NULL, "
    "state_by TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', via TEXT NOT NULL DEFAULT '')",
    "CREATE UNIQUE INDEX idx_feedback_requests_rev ON feedback_requests(rev)",
    "CREATE TABLE feedback_request_threads (request_id TEXT NOT NULL, thread_id TEXT NOT NULL, answered_at TEXT, "
    "PRIMARY KEY (request_id, thread_id)) WITHOUT ROWID",
    "CREATE TABLE feedback_request_runs (request_id TEXT PRIMARY KEY, holder TEXT NOT NULL, run TEXT NOT NULL, "
    "agent TEXT NOT NULL, seen_at TEXT NOT NULL, read TEXT NOT NULL DEFAULT '{}', ended TEXT NOT NULL DEFAULT '') "
    "WITHOUT ROWID",
    "CREATE INDEX idx_feedback_runs_holder ON feedback_request_runs(holder, ended)",
]
FEEDBACK = ("feedback_requests", "feedback_request_threads", "feedback_request_runs")


def test_v60_names_a_computer_agents_comments_by_their_computer(data_dir, monkeypatch):
    """On a pages.db of step 59: a comment signed ``local:<name>`` is the
    computer's whose run answered the Send its thread was in, by the newest
    run that read the thread before the comment (``computer:<id>:<name>``,
    the channel token's computer as users.db names it); a Send no computer
    ran is this computer's (``agents.here_id``); a Send swept, or a token
    whose computer is gone, leaves the computer "". A token's comment and a
    person's stay as they are; a rerun and a copy without the table change
    nothing, and the format stays."""
    from gamma import agents, local_agents
    from gamma.db import COMMENTS_SCHEMA

    monkeypatch.setattr(local_agents, "enabled", lambda: True)
    monkeypatch.setattr(agents, "here_id", lambda: "HERE")
    with connect_users_db() as users:
        users.execute("INSERT INTO computers (token_id, user_id, workspace_id, computer, name, seen_at, created_at) "
                      "VALUES ('tok-pc', 'u', 'ws', 'PC-ID', 'TIM-PC', ?, ?)", (OLD, OLD))
    conn = sqlite3.connect(":memory:")
    for statement in COMMENTS_SCHEMA + FEEDBACK_TABLES:
        conn.execute(statement)
    rows = [("far", "t1", "local:codex", "2026-11-02"), ("near", "t2", "local:claude", "2026-11-02"),
            ("swept", "t3", "local:codex", "2026-11-02"), ("lost", "t4", "local:codex", "2026-11-02"),
            ("token", "t1", "tok123", "2026-11-02"), ("person", "t1", "", "2026-11-02")]
    conn.executemany("INSERT INTO comments (id, thread_id, block_id, page_id, author, body, created_at, updated_at, "
                     "agent_id) VALUES (?, ?, 'b', 'p', 'u', 'x', ?, ?, ?)",
                     [(i, t, at, at, agent) for i, t, agent, at in rows])
    conn.executemany("INSERT INTO feedback_requests (id, rev, work_folder, scope, scope_kind, by, at, state_at) "
                     "VALUES (?, ?, 'W', 'W', 'folder', 'u', '2026-11-01', '2026-11-01')",
                     [("r1", 1), ("r2", 2), ("r4", 4)])
    conn.executemany("INSERT INTO feedback_request_threads (request_id, thread_id) VALUES (?, ?)",
                     [("r1", "t1"), ("r2", "t2"), ("r4", "t4")])
    conn.executemany("INSERT INTO feedback_request_runs (request_id, holder, run, agent, seen_at) VALUES (?, ?, ?, ?, ?)",
                     [("r1", "tok-pc", "run1", "codex", "2026-11-01"), ("r4", "tok-gone", "run4", "codex", "2026-11-01")])
    migrations._v60_comment_agent_ids("ws", conn, None)
    assert dict(conn.execute("SELECT id, agent_id FROM comments").fetchall()) == {
        "far": "computer:PC-ID:codex", "near": "computer:HERE:claude", "swept": "computer::codex",
        "lost": "computer::codex", "token": "tok123", "person": ""}
    migrations._v60_comment_agent_ids("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute("SELECT COUNT(*) FROM comments WHERE agent_id LIKE 'computer:%'").fetchone() == (4,)
    migrations._v60_comment_agent_ids("", sqlite3.connect(":memory:"), None)  # a copy without the table
    assert agents.read_all({("u", "computer::codex", ""): "Codex"}, "ws")[("u", "computer::codex", "")] == agents.Agent(
        "computer::codex", "computer", "Codex"), "an unknown computer's agent reads as the agent alone"
    assert (60, "comment_agent_ids", migrations._v60_comment_agent_ids) in migrations.WORKSPACE_STEPS
    assert 60 not in [v for v, _, _ in migrations.STEPS] and 60 in migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


def test_v62_gives_the_computer_chats_a_thread():
    """On a pages.db of step 61: ``computer_chats`` gains ``thread_id``, ""
    on every conversation so far (a chat's), the schema's index on it made
    after. A rerun and a copy without the table change nothing, an upgraded
    table reads as a new one, and the step leaves the format where it
    was."""
    from gamma.db import COMPUTER_CHATS_SCHEMA

    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE computer_chats (id TEXT PRIMARY KEY, bucket TEXT NOT NULL, user_id TEXT NOT NULL, "
                 "agent TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', messages TEXT NOT NULL DEFAULT '[]', "
                 "version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, "
                 "archived_at TEXT, dir TEXT NOT NULL DEFAULT '')")
    conn.execute("INSERT INTO computer_chats (id, bucket, user_id, agent, created_at, updated_at) "
                 "VALUES ('c1', 'p1', 'u', 'codex', 't', 't')")
    migrations._v62_computer_chat_threads("ws", conn, None)
    assert conn.execute("SELECT id, thread_id FROM computer_chats").fetchall() == [("c1", "")]
    for statement in COMPUTER_CHATS_SCHEMA:   # the schema statements after it: the new shape's
        conn.execute(statement)
    assert conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'idx_computer_chats_thread'").fetchone()
    migrations._v62_computer_chat_threads("ws", conn, None)  # re-runnable: nothing to do
    migrations._v62_computer_chat_threads("", sqlite3.connect(":memory:"), None)  # a copy without the table
    fresh = sqlite3.connect(":memory:")
    for statement in COMPUTER_CHATS_SCHEMA:
        fresh.execute(statement)
    # step 63's owner and step 68's computer aside, the table of a new one
    assert migrations._columns(conn, "computer_chats") == [
        column for column in migrations._columns(fresh, "computer_chats") if column not in ("owner", "computer")]
    assert (62, "computer_chat_threads", migrations._v62_computer_chat_threads) in migrations.WORKSPACE_STEPS
    assert 62 not in [v for v, _, _ in migrations.STEPS] and 62 in migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


def test_v63_gives_each_computer_chat_its_owner():
    """On a pages.db of step 62: ``computer_chats`` gains ``owner``, each
    conversation so far its own account's. A rerun and a copy without the
    table change nothing, an upgraded table reads as a new one, and the step
    leaves the format where it was."""
    from gamma.db import COMPUTER_CHATS_SCHEMA

    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE computer_chats (id TEXT PRIMARY KEY, bucket TEXT NOT NULL, user_id TEXT NOT NULL, "
                 "agent TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', messages TEXT NOT NULL DEFAULT '[]', "
                 "version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, "
                 "archived_at TEXT, dir TEXT NOT NULL DEFAULT '', thread_id TEXT NOT NULL DEFAULT '')")
    conn.executemany("INSERT INTO computer_chats (id, bucket, user_id, agent, created_at, updated_at) "
                     "VALUES (?, 'p1', ?, 'codex', 't', 't')", [("c1", "u"), ("c2", "v")])
    migrations._v63_computer_chat_owners("ws", conn, None)
    assert conn.execute("SELECT id, user_id, owner FROM computer_chats ORDER BY id").fetchall() == [
        ("c1", "u", "u"), ("c2", "v", "v")]
    for statement in COMPUTER_CHATS_SCHEMA:   # the schema statements after it: the new shape's
        conn.execute(statement)
    conn.execute("UPDATE computer_chats SET owner = 'w' WHERE id = 'c2'")
    migrations._v63_computer_chat_owners("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute("SELECT owner FROM computer_chats WHERE id = 'c2'").fetchone() == ("w",)
    migrations._v63_computer_chat_owners("", sqlite3.connect(":memory:"), None)  # a copy without the table
    fresh = sqlite3.connect(":memory:")
    for statement in COMPUTER_CHATS_SCHEMA:
        fresh.execute(statement)
    # step 68's computer aside, the table of a new one
    assert migrations._columns(conn, "computer_chats") == [
        column for column in migrations._columns(fresh, "computer_chats") if column != "computer"]
    assert (63, "computer_chat_owners", migrations._v63_computer_chat_owners) in migrations.WORKSPACE_STEPS
    assert 63 not in [v for v, _, _ in migrations.STEPS] and 63 in migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


def test_v64_gives_each_comment_its_agents_owner():
    """On a pages.db of step 63: ``comments`` gains ``agent_owner``, '' on
    each comment so far. A rerun and a copy without the table change
    nothing, an upgraded table reads as a new one, and the step leaves the
    format where it was."""
    from gamma.db import COMMENTS_SCHEMA

    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE comments (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, block_id TEXT NOT NULL, "
                 "page_id TEXT NOT NULL, author TEXT NOT NULL, author_name TEXT NOT NULL DEFAULT '', "
                 "body TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, resolved_at TEXT, "
                 "resolved_by TEXT, deleted_at TEXT, orphaned_at TEXT, agent TEXT NOT NULL DEFAULT '', "
                 "agent_id TEXT NOT NULL DEFAULT '', resolved_agent TEXT NOT NULL DEFAULT '', anchor TEXT)")
    conn.execute("INSERT INTO comments (id, thread_id, block_id, page_id, author, body, created_at, updated_at, "
                 "agent, agent_id) VALUES ('c1', 'c1', 'b1', 'p1', 'u', 'hi', 't', 't', 'Codex', 'computer:x:codex')")
    migrations._v64_comment_agent_owners("ws", conn, None)
    assert conn.execute("SELECT id, agent_owner FROM comments").fetchall() == [("c1", "")]
    conn.execute("UPDATE comments SET agent_owner = 'alice'")
    migrations._v64_comment_agent_owners("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute("SELECT agent_owner FROM comments").fetchone() == ("alice",)
    migrations._v64_comment_agent_owners("", sqlite3.connect(":memory:"), None)  # a copy without the table
    migrations._v66_resolved_agents("ws", conn, None)   # the later step, then the schema statements: the new shape's
    for statement in COMMENTS_SCHEMA:
        conn.execute(statement)
    fresh = sqlite3.connect(":memory:")
    for statement in COMMENTS_SCHEMA:
        fresh.execute(statement)
    assert migrations._columns(conn, "comments") == migrations._columns(fresh, "comments")
    assert (64, "comment_agent_owners", migrations._v64_comment_agent_owners) in migrations.WORKSPACE_STEPS
    assert 64 not in [v for v, _, _ in migrations.STEPS] and 64 in migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


def test_v65_drops_the_sends_tables():
    """On a pages.db of step 64: ``feedback_requests``,
    ``feedback_request_threads`` and ``feedback_request_runs`` go, their
    indexes and rows with them, nothing else. A rerun and a copy that never
    had them change nothing, and the step leaves the format where it was."""
    from gamma.db import COMMENTS_SCHEMA

    conn = sqlite3.connect(":memory:")
    for statement in COMMENTS_SCHEMA + FEEDBACK_TABLES:
        conn.execute(statement)
    conn.execute("INSERT INTO feedback_requests (id, rev, work_folder, scope, scope_kind, by, at, state_at) "
                 "VALUES ('r1', 1, 'W', 'W', 'folder', 'u', 't', 't')")
    conn.execute("INSERT INTO feedback_request_threads (request_id, thread_id) VALUES ('r1', 't1')")
    migrations._v65_drop_requests("ws", conn, None)
    names = {r[0] for r in conn.execute("SELECT name FROM sqlite_master")}
    assert not {name for name in names if "feedback" in name} and "comments" in names
    migrations._v65_drop_requests("ws", conn, None)  # re-runnable: nothing to do
    migrations._v65_drop_requests("", sqlite3.connect(":memory:"), None)  # a copy without the tables
    assert (65, "drop_requests", migrations._v65_drop_requests) in migrations.WORKSPACE_STEPS
    assert 65 not in [v for v, _, _ in migrations.STEPS] and 65 in migrations.LOCAL_STEPS
    assert migrations.workspace_format() == 72


def test_a_backup_made_before_step_65_restores_without_the_sends(data_dir):
    """A backup's pages.db of step 64 holding Sends: the restore's copy runs
    the step (ws_backup._normalize_copies), so it restores with its other
    rows and without the Sends' tables."""
    from gamma import ws_backup
    from gamma.db import PAGES_SCHEMA

    copy = data_dir / "restored64"
    copy.mkdir()
    with closing(sqlite3.connect(str(copy / "pages.db"))) as conn:   # a copy as release 64 made it
        register_functions(conn)
        for statement in PAGES_SCHEMA + FEEDBACK_TABLES:
            conn.execute(statement)
        conn.execute("INSERT INTO unified_blocks (id, parent_id, position, properties, created_at, updated_at, page_id) "
                     "VALUES ('pg', 'root', 'a0', '{}', 't', 't', 'pg')")
        conn.execute("INSERT INTO feedback_requests (id, rev, work_folder, scope, scope_kind, by, at, state_at) "
                     "VALUES ('r1', 1, 'W', 'W', 'folder', 'u', 't', 't')")
        conn.execute("PRAGMA user_version = 64")
        conn.commit()
    ws_backup._normalize_copies(copy)
    with closing(sqlite3.connect(str(copy / "pages.db"))) as conn:
        names = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        assert not set(FEEDBACK) & names
        assert conn.execute("SELECT id FROM unified_blocks").fetchall() == [("pg",)]
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION


def test_v66_names_the_inbox_agents_by_their_ids(data_dir, monkeypatch):
    """``inbox_items`` gains ``agent_id`` and ``agent_owner``, and an item's
    English label becomes its agent's name where users.db knows the agent:
    Gamma AI, a connection of the actor's by its display name, a computer
    the actor's channel announced, this computer (where agents run here).
    An unknown label stays as words; a rerun changes nothing, and the
    upgraded table reads as a new one."""
    from gamma import agents, local_agents
    from gamma.computers import channel

    monkeypatch.setattr(local_agents, "enabled", lambda: True)
    monkeypatch.setattr(channel, "computer_name", lambda: "TIM-PC")
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("ALTER TABLE inbox_items DROP COLUMN agent_id")
        conn.execute("ALTER TABLE inbox_items DROP COLUMN agent_owner")
        conn.execute("INSERT INTO settings (key, value, updated_at) VALUES ('cloud_device_id', 'dev1', 't')")
        conn.execute("INSERT INTO integration_tokens (id, token_hash, user_id, workspace_id, name, created_at, "
                     "expires_at, scope, workspaces) VALUES ('tok1', 'h', 'u1', 'ws1', 'Claude Code (OAuth)', 't', "
                     "9999999999, 'read', '')")
        conn.execute("INSERT INTO computers (token_id, user_id, workspace_id, computer, name, seen_at, created_at) "
                     "VALUES ('ct', 'u1', 'ws1', 'lab-id', 'LAB-PC', 't', 't')")
        labels = {"i1": "Gamma AI", "i2": "Claude Code", "i3": "Codex on LAB-PC", "i4": "Codex on TIM-PC",
                  "i5": "Codex on GONE", "i6": ""}
        conn.executemany("INSERT INTO inbox_items (id, user_id, kind, actor, workspace_id, at, agent) "
                         "VALUES (?, 'u2', 'reply', 'u1', 'ws1', 't', ?)", list(labels.items()))
        conn.execute("PRAGMA user_version = 65")
        conn.commit()
    assert "agent_ids" in migrations.ensure_current()["applied"]
    expected = {"i1": ("Gamma AI", "gamma"), "i2": ("Claude Code", "tok1"),
                "i3": ("Codex", "computer:lab-id:codex"), "i4": ("Codex", f"computer:{agents.here_id('dev1')}:codex"),
                "i5": ("Codex on GONE", ""), "i6": ("", "")}

    def stored():
        with connect_users_db() as conn:
            return {r[0]: (r[1], r[2]) for r in conn.execute("SELECT id, agent, agent_id FROM inbox_items")}
    assert stored() == expected
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 65")
        conn.commit()
    migrations.ensure_current()   # re-runnable: nothing left to change
    assert stored() == expected
    with connect_users_db() as conn:
        upgraded = [r[1] for r in conn.execute("PRAGMA table_info(inbox_items)")]
    fresh = sqlite3.connect(":memory:")
    fresh.execute([st for st in USERS_SCHEMA if "TABLE IF NOT EXISTS inbox_items" in st][0])
    assert upgraded == migrations._columns(fresh, "inbox_items")
    assert (66, "agent_ids", migrations._v66_inbox_agents) in migrations.STEPS


def test_v66_reads_a_users_db_of_before_its_computers_table(monkeypatch):
    """A users.db of schema 54-57 has the Inbox's ``agent`` but no
    ``computers`` (schema 58): a computer's label is this computer's where
    its name says so, another stays as words, and the step does not fail."""
    from gamma import agents, local_agents
    from gamma.computers import channel

    monkeypatch.setattr(local_agents, "enabled", lambda: True)
    monkeypatch.setattr(channel, "computer_name", lambda: "TIM-PC")
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)")
    conn.execute("CREATE TABLE inbox_items (id TEXT PRIMARY KEY, user_id TEXT, kind TEXT, actor TEXT, "
                 "workspace_id TEXT, at TEXT, agent TEXT NOT NULL DEFAULT '')")
    conn.execute("INSERT INTO settings (key, value, updated_at) VALUES ('cloud_device_id', 'dev1', 't')")
    conn.executemany("INSERT INTO inbox_items (id, user_id, kind, actor, workspace_id, at, agent) "
                     "VALUES (?, 'u2', 'reply', 'u1', 'ws1', 't', ?)",
                     [("i1", "Codex on TIM-PC"), ("i2", "Codex on LAB-PC"), ("i3", "Claude Code")])
    migrations._v66_inbox_agents(conn)
    assert {r[0]: (r[1], r[2]) for r in conn.execute("SELECT id, agent, agent_id FROM inbox_items")} == {
        "i1": ("Codex", f"computer:{agents.here_id('dev1')}:codex"), "i2": ("Codex on LAB-PC", ""),
        "i3": ("Claude Code", "")}


def test_v66_names_a_resolving_agent_by_its_id():
    """``comments`` gains ``resolved_agent_id`` and ``resolved_agent_owner``,
    and a root's label becomes the resolving agent's name and id: Gamma
    AI's by its name, another's from the newest comment its resolver's
    account wrote in the thread through an agent the label names. A label
    no comment names stays as words; a reopened thread, a rerun and a copy
    without the table change nothing, and the step leaves the format where
    it was."""
    from gamma.db import COMMENTS_SCHEMA

    conn = sqlite3.connect(":memory:")
    old = COMMENTS_SCHEMA[0]
    for name in ("resolved_agent_id", "resolved_agent_owner"):
        old = old.replace(f",\n        {name} TEXT NOT NULL DEFAULT ''", "")
    conn.execute(old)
    rows = [("t1", "t1", "u", "", "", "", "u", "Codex on TIM-PC", "t1"),
            ("r1", "t1", "u", "Codex", "computer:pc:codex", "alice", None, "", "t2"),
            ("t2", "t2", "u", "", "", "", "u", "Gamma AI", "t1"),
            ("t3", "t3", "u", "", "", "", "u", "Codex on GONE", "t1"),
            ("t4", "t4", "u", "Claude Code", "tok1", "", None, "", "t1")]
    conn.executemany("INSERT INTO comments (id, thread_id, block_id, page_id, author, body, created_at, updated_at, "
                     "agent, agent_id, agent_owner, resolved_by, resolved_agent) VALUES (?, ?, 'b', 'p', ?, 'x', ?, ?, "
                     "?, ?, ?, ?, ?)", [(i, t, a, at, at, ag, aid, ow, by, lab) for i, t, a, ag, aid, ow, by, lab, at in rows])
    migrations._v66_resolved_agents("ws", conn, None)
    expected = [("t1", "Codex", "computer:pc:codex", "alice"), ("t2", "Gamma AI", "gamma", ""),
                ("t3", "Codex on GONE", "", ""), ("t4", "", "", "")]
    query = ("SELECT id, resolved_agent, resolved_agent_id, resolved_agent_owner FROM comments WHERE id = thread_id "
             "ORDER BY id")
    assert conn.execute(query).fetchall() == expected
    migrations._v66_resolved_agents("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute(query).fetchall() == expected
    migrations._v66_resolved_agents("", sqlite3.connect(":memory:"), None)  # a copy without the table
    fresh = sqlite3.connect(":memory:")
    fresh.execute(COMMENTS_SCHEMA[0])
    assert migrations._columns(conn, "comments") == migrations._columns(fresh, "comments")
    assert (66, "agent_ids", migrations._v66_resolved_agents) in migrations.WORKSPACE_STEPS
    assert 66 in migrations.LOCAL_STEPS and migrations.workspace_format() == 72


def _comments_53(conn) -> None:
    """``comments`` as release 53 made it, in ``conn``, holding a thread."""
    from gamma.db import COMMENTS_SCHEMA

    table = COMMENTS_SCHEMA[0]
    old = table.replace(",\n        agent_owner TEXT NOT NULL DEFAULT ''", "")   # step 64's
    for name in ("resolved_agent_id", "resolved_agent_owner"):   # step 66's
        old = old.replace(f",\n        {name} TEXT NOT NULL DEFAULT ''", "")
    for name, definition in migrations._V54_COMMENT_COLUMNS:
        old = old.replace(f",\n        {name} {definition}", "")
    assert old != table and "agent" not in old and "anchor" not in old
    conn.execute(old)
    conn.execute("INSERT INTO comments (id, thread_id, block_id, page_id, author, author_name, body, created_at, "
                 "updated_at) VALUES ('c1', 'c1', 'b1', 'p1', 'u1', 'tim', 'a thought', ?, ?)", (OLD, OLD))


def test_v54_gives_comments_their_agent_and_anchor_columns():
    """Step 54 on a pages.db at 53's shape: ``agent``, ``agent_id``,
    ``resolved_agent`` and ``anchor`` added after the others, in that
    order, a comment from before holding ``''`` and no anchor (its place is
    read from its block); a rerun changes nothing, and a copy without the
    table is passed by."""
    from gamma.db import COMMENTS_SCHEMA

    conn = sqlite3.connect(":memory:")
    _comments_53(conn)
    migrations._v54_comment_agents("ws", conn, None)
    fresh = sqlite3.connect(":memory:")
    fresh.execute(COMMENTS_SCHEMA[0])
    assert migrations._columns(conn, "comments") + ["agent_owner", "resolved_agent_id", "resolved_agent_owner"] == (
        migrations._columns(fresh, "comments"))  # 64's and 66's
    assert migrations._columns(conn, "comments")[-4:] == ["agent", "agent_id", "resolved_agent", "anchor"]
    assert conn.execute("SELECT agent, agent_id, resolved_agent, anchor FROM comments").fetchall() == [("", "", "", None)]
    ddl = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'comments'").fetchone()[0]
    migrations._v54_comment_agents("ws", conn, None)  # re-runnable: nothing to do
    assert conn.execute("SELECT sql FROM sqlite_master WHERE name = 'comments'").fetchone()[0] == ddl
    migrations._v54_comment_agents("", sqlite3.connect(":memory:"), None)  # a copy without the table


def test_a_copy_at_53_merged_at_54_carries_its_threads():
    """A Gamma export (or a backup) made at 53 and merged here: the copy
    goes through step 54 before its comments are read
    (``ws_backup._normalize_copies``), so its threads come along."""
    import io
    import tempfile
    import zipfile

    from conftest import login, make_page, make_user

    make_user("mg_giver54", "pw")
    giver = login("mg_giver54", "pw")
    make_user("mg_taker54", "pw")
    taker = login("mg_taker54", "pw")
    page = make_page(giver, "Exported at 53")
    root = giver.post(f"/api/pages/{page['id']}/comments", json={"block_id": page["id"], "body": "kept"}).json()
    r = giver.get(f"/api/pages/{page['id']}/export", params={"mode": "gamma"})
    assert r.status_code == 200, r.text
    source = zipfile.ZipFile(io.BytesIO(r.content))
    with tempfile.TemporaryDirectory() as td:
        path = Path(td) / "pages.db"
        path.write_bytes(source.read("pages.db"))
        with closing(sqlite3.connect(str(path))) as conn:
            for name, _ in reversed(migrations._V54_COMMENT_COLUMNS):
                conn.execute(f"ALTER TABLE comments DROP COLUMN {name}")
            conn.execute("PRAGMA user_version = 53")
            conn.commit()
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as copy:
            for info in source.infolist():
                copy.writestr(info, path.read_bytes() if info.filename == "pages.db" else source.read(info))
    imp = taker.post("/api/import-data", params={"mode": "merge"},
                     files={"file": ("g.zip", out.getvalue(), "application/zip")})
    assert imp.status_code == 200, imp.text
    assert imp.json()["comments_added"] == 1
    [thread] = taker.get(f"/api/pages/{page['id']}/comments").json()["threads"]
    assert [c["body"] for c in thread["comments"]] == ["kept"] and thread["comments"][0]["agent"] == ""
    assert thread["id"] == root["thread"]["id"]


def test_v52_lazy(data_dir):
    """A workspace at stamp 51 is upgraded on its first open, its files
    from before copied into the upgrade's snapshot first: the page reads
    its document as doc, the column holds its hash, and the copy in the
    snapshot keeps the flat keys."""
    from conftest import login, make_page, make_user
    from gamma import backups, db
    from gamma.documents.model import page_document

    ws = make_user("mg_doc52", "pw")
    c = login("mg_doc52", "pw")
    page = make_page(c, "paper.pdf")
    db.close_workspace_connections(ws)
    pages_db = config.WORKSPACES_DIR / ws / "pages.db"
    with closing(sqlite3.connect(str(pages_db))) as conn:
        register_functions(conn)
        _at_51(conn)
        conn.execute("UPDATE unified_blocks SET properties = ? WHERE id = ?",
                     (json.dumps({"doc_id": "d1", "original_filename": "paper.pdf", "auto_title": "paper.pdf"}),
                      page["id"]))
        conn.execute("PRAGMA user_version = 51")
        conn.commit()
    with closing(sqlite3.connect(str(config.USERS_DB))) as conn:
        conn.execute("PRAGMA user_version = 51")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]

    block = c.get(f"/api/blocks/{page['id']}").json()
    assert block["properties"] == {"auto_title": "paper.pdf", "doc": {
        "format": "pdf", "name": "paper.pdf", "hash": "d1", "ext": ".pdf", "at": "store"}}
    assert page_document(block["properties"])["file"] == "d1.pdf"
    db.close_workspace_connections(ws)
    with closing(sqlite3.connect(str(pages_db))) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 74
        assert conn.execute("SELECT doc_id FROM unified_blocks WHERE id = ?", (page["id"],)).fetchone() == ("d1",)
    snap = backups.info(Path(result["backup"]).name)
    assert f"workspaces/{ws}/pages.db" in snap["files"]
    with closing(sqlite3.connect(str(Path(snap["path"]) / "workspaces" / ws / "pages.db"))) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 51
        props = json.loads(conn.execute("SELECT properties FROM unified_blocks WHERE id = ?",
                                        (page["id"],)).fetchone()[0])
    assert props["doc_id"] == "d1" and "doc" not in props


def test_each_version_is_one_step_and_the_newest_is_the_schema_version():
    """A version names one step (migrations.md rule 2): its global part
    (STEPS) and its workspace part (WORKSPACE_STEPS) share its name, each
    list runs in order with every version once, and the newest step is
    SCHEMA_VERSION."""
    names = {}
    for steps in (migrations.STEPS, migrations.WORKSPACE_STEPS):
        versions = [v for v, _, _ in steps]
        assert versions == sorted(set(versions)), versions
        for v, name, _ in steps:
            assert names.setdefault(v, name) == name, f"step {v} is both {names[v]} and {name}"
    assert max(names) == migrations._newest_step() == SCHEMA_VERSION


def test_v45_adds_the_zotero_links(data_dir):
    """users.db gains ``zotero_links`` and its unique (owner, library)
    index in step 45's frozen shape; a rerun keeps its rows, and no
    workspace is touched (a global step only: it does not move
    ``workspace_format()``)."""
    connect_users_db().close()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP TABLE zotero_links")
        conn.execute("PRAGMA user_version = 44")
        conn.commit()
    result = migrations.ensure_current()
    assert result["applied"] == ["zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"] and result["workspace_steps"] == ["parent_page", "deleted_with", "page_documents", "work_folders", "feedback", "positions", "request_via", "computer_chat_buckets", "comment_agent_ids", "computer_chat_threads", "computer_chat_owners", "comment_agent_owners", "drop_requests", "agent_ids", "far_chats", "far_answers", "citations", "agent_changes", "review_mode"]
    assert 45 not in [v for v, _, _ in migrations.WORKSPACE_STEPS]
    with connect_users_db() as conn:
        assert migrations._columns(conn, "zotero_links") == [
            "workspace_id", "owner", "library", "library_name", "mode", "download", "upload", "auto_tags",
            "send_unrecorded", "poll_s", "on_change", "status", "created_at"]
        conn.execute("INSERT INTO zotero_links (workspace_id, owner, library, created_at) VALUES (?, ?, ?, ?)",
                     ("ws-linked", "acct-1", "users/123", OLD))
        row = conn.execute("SELECT mode, download, upload, auto_tags, send_unrecorded, poll_s, on_change, status "
                           "FROM zotero_links").fetchone()
        assert row == ("two-way", "all", 1, 0, 0, 5, 1, "{}")
        with pytest.raises(sqlite3.IntegrityError):  # one link per workspace
            conn.execute("INSERT INTO zotero_links (workspace_id, owner, library, created_at) VALUES (?, ?, ?, ?)",
                         ("ws-linked", "acct-2", "groups/9", OLD))
        with pytest.raises(sqlite3.IntegrityError):  # an owner links a library once
            conn.execute("INSERT INTO zotero_links (workspace_id, owner, library, created_at) VALUES (?, ?, ?, ?)",
                         ("ws-again", "acct-1", "users/123", OLD))
        conn.execute("INSERT INTO zotero_links (workspace_id, owner, library, created_at) VALUES (?, ?, ?, ?)",
                     ("ws-other", "acct-2", "users/123", OLD))  # another account's link of it is its own
        conn.execute("DELETE FROM zotero_links WHERE workspace_id = 'ws-other'")
        conn.commit()
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("PRAGMA user_version = 44")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]  # re-runnable
    with connect_users_db() as conn:
        assert conn.execute("SELECT workspace_id, library FROM zotero_links").fetchall() == [
            ("ws-linked", "users/123")]
    assert migrations.data_version() == SCHEMA_VERSION == 74


def test_v45_keeps_the_oldest_of_one_owners_links_of_a_library_an_earlier_shape_let_in(data_dir):
    """A users.db that ran step 45 before it made the (owner, library)
    index may hold two links of one library by one owner (two requests at
    once): run again, the step keeps the oldest of them, then makes the
    index; every other link stays."""
    connect_users_db().close()
    links = [("ws-second", "acct-1", "users/123", "2026-02-01T00:00:00.000000Z"),
             ("ws-first", "acct-1", "users/123", "2026-01-01T00:00:00.000000Z"),
             ("ws-tie-b", "acct-1", "groups/9", "2026-03-01T00:00:00.000000Z"),
             ("ws-tie-a", "acct-1", "groups/9", "2026-03-01T00:00:00.000000Z"),
             ("ws-theirs", "acct-2", "users/123", "2026-04-01T00:00:00.000000Z")]
    with closing(sqlite3.connect(str(data_dir / "users.db"))) as conn:
        conn.execute("DROP INDEX idx_zotero_links_owner_library")
        conn.executemany("INSERT INTO zotero_links (workspace_id, owner, library, created_at) VALUES (?, ?, ?, ?)",
                         links)
        conn.execute("PRAGMA user_version = 44")
        conn.commit()
    assert migrations.ensure_current()["applied"] == ["zotero_links", "folder_links_push", "content_reports", "folder_links_pull", "integration_workspaces", "work_folders", "feedback", "integration_edits", "integration_asks", "integration_comments", "agent_ids", "computer_asks", "far_chats", "integration_deletes", "ai_models"]
    with connect_users_db() as conn:
        assert sorted(conn.execute("SELECT workspace_id FROM zotero_links").fetchall()) == [
            ("ws-first",), ("ws-theirs",), ("ws-tie-b",)]  # a tie: the one written first
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("INSERT INTO zotero_links (workspace_id, owner, library, created_at) VALUES (?, ?, ?, ?)",
                         ("ws-third", "acct-1", "users/123", OLD))


def users_db_shape(conn) -> dict:
    """Every table of a users.db with its columns (name, type, not null,
    default, primary key) and the indexes on it, as PRAGMA reports them."""
    tables = sorted(r[0] for r in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"))
    return {table: {
        "columns": [tuple(r[1:]) for r in conn.execute(f"PRAGMA table_info({table})")],
        "indexes": sorted((r[0], tuple(c[2] for c in conn.execute(f"PRAGMA index_info({r[0]})")))
                          for r in conn.execute(f"PRAGMA index_list({table})") if r[3] == "c"),
    } for table in tables}


def test_an_upgraded_users_db_has_a_fresh_installs_shape(data_dir):
    # the frozen statements the steps build from end where db.USERS_SCHEMA
    # is: a users.db brought up from version 24, rows and all, has the same
    # tables, columns (names, types, constraints, order) and indexes as one a
    # fresh install creates
    build_v24_accounts()
    assert migrations.ensure_current()["applied"][0] == "account_ids"
    with closing(sqlite3.connect(":memory:")) as fresh:
        for stmt in USERS_SCHEMA:
            fresh.execute(stmt)
        expected = users_db_shape(fresh)
    with connect_users_db() as conn:
        assert users_db_shape(conn) == expected
