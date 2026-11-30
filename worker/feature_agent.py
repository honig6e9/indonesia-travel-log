"""機能追加の依頼を、家の PC の Claude Code で実装し、検査が通れば配信する。

流れ（1 件ずつ）：
1. Supabase の feature_requests から受付中（queued）を 1 件取り、作業中（working）にする。
2. 作業専用の git worktree（ふだんのフォルダとは別）を最新の main にそろえる。
3. Claude Code（claude -p）に依頼を渡して実装させる（使える道具は編集と npm / npx / git の確認だけ）。
4. 型検査・リント・テスト・ビルドを自分で実行し、すべて通ったときだけコミットして main に push する（GitHub Actions が配信する）。
5. 結果（成功・失敗の理由・コミット）を依頼に書き戻す。失敗したときは何も配信せず、作業場所を元に戻す。

秘密の鍵（worker/.env）は作業場所に入らない（.gitignore で除外され、worktree にもコピーしない）。
"""

from __future__ import annotations

import datetime as dt
import os
import shutil
import subprocess
import threading
from pathlib import Path
from typing import Callable

import requests

REPO = Path(os.environ.get("FEATURE_REPO", str(Path(__file__).resolve().parent.parent)))
WORKTREE = Path(os.environ.get("FEATURE_WORKTREE", str(REPO.parent / "itl-feature-agent")))
CLAUDE_TIMEOUT = int(os.environ.get("FEATURE_CLAUDE_TIMEOUT", "1800"))
ALLOWED_TOOLS = "Read,Edit,Write,Glob,Grep,Bash(npm run:*),Bash(npx:*),Bash(git status:*),Bash(git diff:*),Bash(git log:*)"

PROMPT = """あなたは Indonesia Travel Log（React + TypeScript + Vite の PWA）の開発者です。
利用者本人から、次の機能追加の依頼が届きました。リポジトリの既存の作りと書き方に合わせて、最小限の変更で実装してください。

依頼：
<request>
{title}
{body}
</request>

守ること：
- 画面の文言は日本語で、今の画面の言い回しに合わせる。
- 既存のデータを消したり、作り直したりしない。データの形を変えるときは、古いデータも読めるようにする。
- Supabase のマイグレーション（supabase/migrations）や worker/ の .env には触れない。
- 依頼に関係のない変更はしない。git の commit・push はしない（あとで自動で行う）。
- 実装したら npx tsc -b --noEmit、npx eslint src、npx vitest run、npm run build を実行し、失敗があれば直す。
- 足した機能には、できる範囲で src/tests にテストを足す。
- 最後に、何を変えたかを日本語で 3 行以内にまとめて出力する。
"""


def run(cmd: list[str], cwd: Path, timeout: int = 900, stdin: str | None = None) -> subprocess.CompletedProcess:
    exe = shutil.which(cmd[0]) or cmd[0]
    return subprocess.run([exe, *cmd[1:]], cwd=cwd, input=stdin, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)


CHECKS = [
    ["npx", "tsc", "-b", "--noEmit"],
    ["npx", "eslint", "src"],
    ["npx", "vitest", "run"],
    ["npm", "run", "build"],
]


class Agent:
    def __init__(self, url: str, key: str, log: Callable[..., None]):
        self.url = url.rstrip("/")
        self.h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
        self.log = log

    # ---------- 依頼 ----------
    def next_request(self) -> dict | None:
        r = requests.get(f"{self.url}/rest/v1/feature_requests?select=*&status=eq.queued&order=created_at.asc&limit=1", headers=self.h, timeout=30)
        if r.status_code == 404:
            return None  # 表がまだない（マイグレーション 0006 が未実行）
        r.raise_for_status()
        rows = r.json()
        if not rows:
            return None
        row = rows[0]
        # 取り合いを防ぐ：受付中のときだけ作業中にする
        u = requests.patch(
            f"{self.url}/rest/v1/feature_requests?id=eq.{row['id']}&status=eq.queued",
            headers={**self.h, "Prefer": "return=representation"},
            json={"status": "working", "updated_at": dt.datetime.now(dt.timezone.utc).isoformat()},
            timeout=30,
        )
        u.raise_for_status()
        return row if u.json() else None

    def finish(self, rid: str, status: str, result: str, sha: str | None = None) -> None:
        requests.patch(
            f"{self.url}/rest/v1/feature_requests?id=eq.{rid}",
            headers=self.h,
            json={"status": status, "result": result[-4000:], "commit_sha": sha, "updated_at": dt.datetime.now(dt.timezone.utc).isoformat()},
            timeout=30,
        ).raise_for_status()

    # ---------- 作業場所 ----------
    def prepare(self) -> None:
        if not (WORKTREE / ".git").exists():
            r = run(["git", "worktree", "add", "--detach", str(WORKTREE), "origin/main"], REPO)
            if r.returncode != 0:
                raise RuntimeError("作業場所を作れませんでした: " + (r.stderr or r.stdout)[-300:])
        for cmd in (["git", "fetch", "origin", "main"], ["git", "reset", "--hard", "origin/main"], ["git", "clean", "-fd", "-e", "node_modules"]):
            r = run(cmd, WORKTREE)
            if r.returncode != 0:
                raise RuntimeError(" ".join(cmd) + " に失敗: " + (r.stderr or r.stdout)[-300:])
        if not (WORKTREE / "node_modules").exists() or (WORKTREE / "package-lock.json").stat().st_mtime > (WORKTREE / "node_modules").stat().st_mtime:
            r = run(["npm", "ci"], WORKTREE, timeout=1800)
            if r.returncode != 0:
                raise RuntimeError("npm ci に失敗: " + (r.stderr or r.stdout)[-300:])

    def reset(self) -> None:
        run(["git", "reset", "--hard", "origin/main"], WORKTREE)
        run(["git", "clean", "-fd", "-e", "node_modules"], WORKTREE)

    # ---------- 1 件の処理 ----------
    def handle(self, req: dict) -> None:
        rid = req["id"]
        title = req["title"].strip()
        self.log(f"機能追加の依頼を始めます: {title}")
        try:
            self.prepare()
            prompt = PROMPT.format(title=title, body=req["body"].strip())
            r = run(["claude", "-p", "--permission-mode", "acceptEdits", "--allowedTools", ALLOWED_TOOLS, "--output-format", "text"], WORKTREE, timeout=CLAUDE_TIMEOUT, stdin=prompt)
            summary = (r.stdout or "").strip()
            if r.returncode != 0:
                raise RuntimeError("Claude Code が失敗しました（ログインが切れていれば PC で claude → /login）: " + (r.stderr or r.stdout)[-500:])
            diff = run(["git", "status", "--porcelain"], WORKTREE).stdout.strip()
            if not diff:
                self.finish(rid, "failed", "変更がありませんでした。\n" + summary[-1500:])
                return
            # 秘密の鍵やマイグレーションを変えていないか
            if any(p in diff for p in (".env", "supabase/migrations")):
                raise RuntimeError("触れてはいけないファイル（.env・マイグレーション）が変わったため、配信しません")
            for cmd in CHECKS:
                c = run(cmd, WORKTREE, timeout=1200)
                if c.returncode != 0:
                    raise RuntimeError(f"{' '.join(cmd)} が通りませんでした:\n" + (c.stdout + c.stderr)[-1500:])
            run(["git", "add", "-A"], WORKTREE)
            msg = f"機能追加（自動）：{title[:60]}\n\n{summary[-800:]}\n\nCo-Authored-By: Claude <noreply@anthropic.com>"
            c = run(["git", "commit", "-m", msg], WORKTREE)
            if c.returncode != 0:
                raise RuntimeError("コミットに失敗: " + (c.stderr or c.stdout)[-300:])
            sha = run(["git", "rev-parse", "HEAD"], WORKTREE).stdout.strip()
            p = run(["git", "push", "origin", "HEAD:main"], WORKTREE, timeout=300)
            if p.returncode != 0:
                raise RuntimeError("push に失敗（ほかの変更と重なった可能性）: " + (p.stderr or p.stdout)[-300:])
            self.finish(rid, "done", summary[-1500:] or "実装して配信しました", sha)
            self.log(f"機能追加を配信しました: {title}（{sha[:7]}）")
        except Exception as e:
            self.log("機能追加に失敗:", str(e)[:300])
            self.reset()
            try:
                self.finish(rid, "failed", str(e))
            except Exception:
                pass


def agent_loop(agent: Agent, stop: threading.Event, every_sec: int = 60) -> None:
    while not stop.is_set():
        try:
            req = agent.next_request()
            if req:
                agent.handle(req)
                continue
        except Exception as e:
            agent.log("機能追加の確認に失敗:", str(e)[:200])
        stop.wait(every_sec)
