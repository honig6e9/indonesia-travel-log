"""クラウド（Supabase Storage）の空きを見張り、少なくなったら古いファイルを家の PC に退避してからクラウドから消す。

- 使用量が上限の 90%（空き 10% 未満）を超えたら、古いものから PC に保存し、75% を下回るまでクラウドから消す。
- PC に保存できて、大きさが一致したものだけを消す。消す前に必ず PC に残す。
- 退避した一覧（パス・大きさ・SHA-256・作成日時・退避日時）を PC と、クラウドの <持ち主>/_meta/archive-manifest.txt に
  テキストで残す。一覧にある同じファイル（パスと大きさが同じ）は二度ダウンロードしない。
- 状態は heartbeat でアプリに知らせる（空きが少ないとアプリにメッセージが出る）。

上限は環境変数 STORAGE_QUOTA_MB（既定 1024＝Supabase の無料枠 1 GB）。
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import threading
from pathlib import Path
from typing import Callable

import requests

QUOTA_MB = float(os.environ.get("STORAGE_QUOTA_MB", "1024"))
HIGH = float(os.environ.get("STORAGE_HIGH", "0.90"))  # これを超えたら退避を始める（空き 10% 未満）
TARGET = float(os.environ.get("STORAGE_TARGET", "0.75"))  # ここまで下げる
META_DIR = "_meta"
MANIFEST_NAME = "archive-manifest.txt"

status: dict = {}
_lock = threading.Lock()


class Keeper:
    def __init__(self, url: str, key: str, bucket: str, archive_dir: Path, log: Callable[..., None]):
        self.url = url.rstrip("/")
        self.h = {"apikey": key, "Authorization": f"Bearer {key}"}
        self.bucket = bucket
        self.dir = archive_dir
        self.log = log
        self.manifest_path = archive_dir / "manifest.jsonl"

    # ---------- Storage API ----------
    def _list(self, prefix: str) -> list[dict]:
        out, offset = [], 0
        while True:
            r = requests.post(
                f"{self.url}/storage/v1/object/list/{self.bucket}",
                headers=self.h,
                json={"prefix": prefix, "limit": 1000, "offset": offset, "sortBy": {"column": "name", "order": "asc"}},
                timeout=60,
            )
            r.raise_for_status()
            page = r.json()
            out += page
            if len(page) < 1000:
                return out
            offset += 1000

    def list_all(self, prefix: str = "") -> list[dict]:
        """バケットのファイルをすべて（フォルダは中へたどる）"""
        files = []
        for e in self._list(prefix):
            path = f"{prefix}{e['name']}"
            if e.get("id") is None:  # フォルダ
                if e["name"] != META_DIR:
                    files += self.list_all(path + "/")
            else:
                meta = e.get("metadata") or {}
                files.append({"path": path, "size": int(meta.get("size") or 0), "created_at": e.get("created_at") or ""})
        return files

    def download(self, path: str) -> bytes:
        r = requests.get(f"{self.url}/storage/v1/object/{self.bucket}/{path}", headers=self.h, timeout=300)
        r.raise_for_status()
        return r.content

    def delete(self, paths: list[str]) -> None:
        for i in range(0, len(paths), 100):
            r = requests.delete(f"{self.url}/storage/v1/object/{self.bucket}", headers=self.h, json={"prefixes": paths[i : i + 100]}, timeout=120)
            r.raise_for_status()

    def upload_text(self, path: str, text: str) -> None:
        r = requests.post(
            f"{self.url}/storage/v1/object/{self.bucket}/{path}",
            headers={**self.h, "Content-Type": "text/plain; charset=utf-8", "x-upsert": "true"},
            data=text.encode("utf-8"),
            timeout=60,
        )
        r.raise_for_status()

    # ---------- 一覧（manifest） ----------
    def load_manifest(self) -> dict[str, dict]:
        m: dict[str, dict] = {}
        if self.manifest_path.exists():
            for line in self.manifest_path.read_text(encoding="utf-8").splitlines():
                try:
                    rec = json.loads(line)
                    m[rec["path"]] = rec
                except Exception:
                    continue
        return m

    def append_manifest(self, rec: dict) -> None:
        self.manifest_path.parent.mkdir(parents=True, exist_ok=True)
        with self.manifest_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    def publish_manifests(self, manifest: dict[str, dict]) -> None:
        """持ち主ごとに、退避した一覧をクラウドにテキストで置く（アプリや別の PC が重複を避けるため）"""
        by_owner: dict[str, list[dict]] = {}
        for rec in manifest.values():
            by_owner.setdefault(rec["path"].split("/", 1)[0], []).append(rec)
        for owner, recs in by_owner.items():
            lines = ["path\tsize\tsha256\tcreated_at\tarchived_at"] + [
                f"{r['path']}\t{r['size']}\t{r['sha256']}\t{r.get('created_at', '')}\t{r['archived_at']}" for r in sorted(recs, key=lambda r: r["path"])
            ]
            try:
                self.upload_text(f"{owner}/{META_DIR}/{MANIFEST_NAME}", "\n".join(lines) + "\n")
            except Exception as e:
                self.log("退避の一覧をクラウドに置けませんでした:", str(e)[:200])

    # ---------- 1 回の見回り ----------
    def run_once(self) -> dict:
        quota = QUOTA_MB * 1024 * 1024
        files = self.list_all()
        used = sum(f["size"] for f in files)
        st = {"used_mb": round(used / 1048576, 1), "quota_mb": QUOTA_MB, "used_pct": round(used / quota * 100, 1), "archived": 0, "archived_mb": 0.0, "checked_at": dt.datetime.now(dt.timezone.utc).isoformat()}
        if used < quota * HIGH:
            return st
        manifest = self.load_manifest()
        goal = quota * TARGET
        to_delete: list[str] = []
        freed = 0
        for f in sorted(files, key=lambda f: f["created_at"]):  # 古いものから
            if used - freed <= goal:
                break
            rec = manifest.get(f["path"])
            if not (rec and rec["size"] == f["size"]):
                # PC に保存して、大きさを確かめてから一覧に載せる
                data = self.download(f["path"])
                if len(data) != f["size"]:
                    self.log("大きさが合わないので消しません:", f["path"])
                    continue
                dest = self.dir / f["path"]
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(data)
                if dest.stat().st_size != f["size"]:
                    continue
                rec = {"path": f["path"], "size": f["size"], "sha256": hashlib.sha256(data).hexdigest(), "created_at": f["created_at"], "archived_at": dt.datetime.now(dt.timezone.utc).isoformat()}
                self.append_manifest(rec)
                manifest[f["path"]] = rec
            to_delete.append(f["path"])
            freed += f["size"]
        if to_delete:
            self.publish_manifests(manifest)  # 消す前に一覧をクラウドにも残す
            self.delete(to_delete)
            self.log(f"クラウドの空きが少ないので {len(to_delete)} 件（{freed / 1048576:.1f} MB）を PC に退避して消しました")
        st.update(archived=len(to_delete), archived_mb=round(freed / 1048576, 1), used_mb=round((used - freed) / 1048576, 1), used_pct=round((used - freed) / quota * 100, 1), before_pct=round(used / quota * 100, 1))
        return st


def keeper_loop(keeper: Keeper, stop: threading.Event, every_sec: int = 1800) -> None:
    while not stop.is_set():
        try:
            st = keeper.run_once()
            with _lock:
                status.clear()
                status.update(st)
        except Exception as e:
            keeper.log("クラウドの容量の確認に失敗:", str(e)[:200])
        stop.wait(every_sec)
