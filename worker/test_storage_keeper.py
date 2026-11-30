"""storage_keeper のテスト（クラウドは偽物に差し替える）。実行：python -m unittest worker/test_storage_keeper.py"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import storage_keeper as sk  # noqa: E402

MB = 1048576


class FakeKeeper(sk.Keeper):
    def __init__(self, files, archive_dir, broken=()):
        super().__init__("http://x", "k", "b", archive_dir, lambda *a: None)
        self.files = {f["path"]: dict(f) for f in files}
        self.broken = set(broken)
        self.deleted, self.uploaded, self.downloads = [], {}, []

    def list_all(self, prefix=""):
        return list(self.files.values())

    def download(self, path):
        self.downloads.append(path)
        size = self.files[path]["size"]
        return b"x" * (size - 1 if path in self.broken else size)

    def delete(self, paths):
        self.deleted += paths
        for p in paths:
            self.files.pop(p, None)

    def upload_text(self, path, text):
        self.uploaded[path] = text


def f(path, mb, at):
    return {"path": path, "size": int(mb * MB), "created_at": at}


class KeeperTest(unittest.TestCase):
    def setUp(self):
        sk.QUOTA_MB = 100
        self.dir = Path(tempfile.mkdtemp())

    def test_below_threshold_does_nothing(self):
        k = FakeKeeper([f("u/t/a.webm", 50, "2026-12-01")], self.dir)
        st = k.run_once()
        self.assertEqual(st["archived"], 0)
        self.assertEqual(k.deleted, [])

    def test_archives_oldest_until_target_and_keeps_copies(self):
        files = [f("u/t/new.webm", 30, "2026-12-03"), f("u/t/old.webm", 40, "2026-12-01"), f("u/t/mid.webm", 25, "2026-12-02")]
        k = FakeKeeper(files, self.dir)
        st = k.run_once()  # 95 MB / 100 MB → 75 MB 以下まで
        self.assertEqual(k.deleted, ["u/t/old.webm"])
        self.assertTrue((self.dir / "u/t/old.webm").exists())
        self.assertEqual((self.dir / "u/t/old.webm").stat().st_size, 40 * MB)
        self.assertEqual(st["archived"], 1)
        self.assertLessEqual(st["used_pct"], 75)
        # 一覧がクラウドにテキストで置かれる
        text = k.uploaded["u/_meta/archive-manifest.txt"]
        self.assertIn("u/t/old.webm\t" + str(40 * MB), text)

    def test_size_mismatch_is_not_deleted(self):
        files = [f("u/t/a.webm", 50, "2026-12-01"), f("u/t/b.webm", 45, "2026-12-02")]
        k = FakeKeeper(files, self.dir, broken={"u/t/a.webm"})
        k.run_once()
        self.assertNotIn("u/t/a.webm", k.deleted)
        self.assertIn("u/t/b.webm", k.deleted)

    def test_already_archived_is_not_downloaded_again(self):
        files = [f("u/t/a.webm", 50, "2026-12-01"), f("u/t/b.webm", 45, "2026-12-02")]
        k = FakeKeeper(files, self.dir)
        k.append_manifest({"path": "u/t/a.webm", "size": 50 * MB, "sha256": "x", "archived_at": "2026-12-01"})
        k.run_once()
        self.assertNotIn("u/t/a.webm", k.downloads)  # 一覧にあるので取り直さない
        self.assertIn("u/t/a.webm", k.deleted)
        lines = (self.dir / "manifest.jsonl").read_text(encoding="utf-8").splitlines()
        self.assertEqual(len([l for l in lines if json.loads(l)["path"] == "u/t/a.webm"]), 1)


if __name__ == "__main__":
    unittest.main()
