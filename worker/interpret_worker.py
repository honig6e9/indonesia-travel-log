"""家の PC で動かす通訳プログラム。

Supabase の受付（interpret_jobs）を見張り、スマホから届いた音声を
  1. Whisper で文字にして、日本語かインドネシア語かを判別し、
  2. ローカル LLM（Ollama）で速く訳してから、アプリで選んだ順（既定は Codex → Gemini CLI → Claude Code）で訳し直し、
  3. 結果を Supabase に書き戻す。
音声と結果はこの PC にも保存する（AUDIO_DIR）。

設定は worker/.env（.env.example を写して作る。service_role キーはこのファイルにだけ置く）。
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor

import feature_agent
import storage_keeper
import time
import traceback
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent

# ログを UTF-8 で出す（コンソールやファイルへのリダイレクトで文字化けしないように）
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except Exception:
        pass


def load_env(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env(HERE / ".env")

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
WORKER_ID = os.environ.get("WORKER_ID", "home-pc")
AUDIO_DIR = Path(os.environ.get("AUDIO_DIR", str(Path.home() / "IndonesiaTravelLog" / "interpret")))
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "large-v3-turbo")
PROVIDERS = [p.strip() for p in os.environ.get("PROVIDERS", "claude,codex,gemini,ollama").split(",") if p.strip()]
CLAUDE_MODEL = os.environ.get("CLAUDE_MODEL", "haiku")
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "gemma4:26b")
OLLAMA_NUM_CTX = int(os.environ.get("OLLAMA_NUM_CTX", "8192"))
REFINE_WORKERS = int(os.environ.get("REFINE_WORKERS", "2"))
POLL_SECONDS = float(os.environ.get("POLL_SECONDS", "0.8"))
BUCKET = "travel-media"

HEADERS = {"apikey": SERVICE_KEY, "Authorization": f"Bearer {SERVICE_KEY}"}
LANG_NAME = {"ja": "日本語", "id": "インドネシア語"}


def log(*a: object) -> None:
    print(dt.datetime.now().strftime("%H:%M:%S"), *a, flush=True)


# ---------- Supabase ----------


def rest(method: str, path: str, **kw) -> requests.Response:
    h = dict(HEADERS)
    h.update(kw.pop("headers", {}))
    r = requests.request(method, f"{SUPABASE_URL}/rest/v1/{path}", headers=h, timeout=30, **kw)
    r.raise_for_status()
    return r


def heartbeat(status: str = "ok", extra: dict | None = None) -> None:
    body = {
        "id": WORKER_ID,
        "last_seen": dt.datetime.now(dt.timezone.utc).isoformat(),
        "status": status,
        "info": {"whisper": WHISPER_MODEL, "providers": PROVIDERS, "storage": dict(storage_keeper.status), **(extra or {})},
    }
    rest("POST", "interpret_worker", json=body, headers={"Prefer": "resolution=merge-duplicates,return=minimal"})


_owners: set[str] = set()


def sync_audio_once() -> int:
    """スマホが文字で訳したあとに送った録音を、この PC にも保存する（訳には使わない）"""
    got = 0
    for owner in list(_owners):
        r = requests.post(
            f"{SUPABASE_URL}/storage/v1/object/list/{BUCKET}",
            headers=HEADERS,
            json={"prefix": f"{owner}/interpret/", "limit": 1000, "sortBy": {"column": "created_at", "order": "desc"}},
            timeout=30,
        )
        r.raise_for_status()
        for obj in r.json():
            name = obj.get("name") or ""
            if "." not in name:
                continue
            day = (obj.get("created_at") or dt.datetime.now(dt.timezone.utc).isoformat())[:10]
            dest = AUDIO_DIR / day / name
            if dest.exists():
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(download_audio(f"{owner}/interpret/{name}"))
            got += 1
    return got


def audio_sync_loop(stop: threading.Event) -> None:
    while not stop.is_set():
        stop.wait(120)
        try:
            n = sync_audio_once()
            if n:
                log(f"スマホの録音を {n} 件保存しました")
        except Exception as e:
            log("録音の取り寄せに失敗:", str(e)[:200])


def heartbeat_loop(stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            heartbeat()
        except Exception as e:  # 通信断でも止めない
            log("heartbeat failed:", e)
        stop.wait(20)


def claim(job: dict) -> dict | None:
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    r = rest(
        "PATCH",
        f"interpret_jobs?id=eq.{job['id']}&status=eq.{job['status']}",
        json={"status": "processing", "claimed_at": now, "attempts": int(job.get("attempts") or 0) + 1},
        headers={"Prefer": "return=representation"},
    )
    rows = r.json()
    return rows[0] if rows else None


def finish(job_id: str, fields: dict) -> None:
    fields = {**fields, "processed_at": dt.datetime.now(dt.timezone.utc).isoformat()}
    rest("PATCH", f"interpret_jobs?id=eq.{job_id}", json=fields, headers={"Prefer": "return=minimal"})


def update(job_id: str, fields: dict) -> None:
    rest("PATCH", f"interpret_jobs?id=eq.{job_id}", json=fields, headers={"Prefer": "return=minimal"})


def download_audio(path: str) -> bytes:
    r = requests.get(f"{SUPABASE_URL}/storage/v1/object/{BUCKET}/{path}", headers=HEADERS, timeout=120)
    r.raise_for_status()
    return r.content


# ---------- 音声認識 ----------

_whisper = None


def whisper_model():
    global _whisper
    if _whisper is None:
        import whisper  # openai-whisper

        log(f"Whisper {WHISPER_MODEL} を読み込み中…")
        _whisper = whisper.load_model(WHISPER_MODEL)
        log("Whisper の準備ができました")
    return _whisper


def transcribe(audio_file: Path, mode: str, hint_text: str | None = None) -> tuple[str, str]:
    """録音から言語を判定して文字にする。

    使う言語は日本語とインドネシア語だけ。国旗のボタン（mode）で選んだ言語を使う。
    mode が auto（以前の版・文字入力）のときだけ、話した言語で決める。
    日本語ははっきり判定できる（0.99 前後）が、日本人の発音のインドネシア語の短い言葉は
    アイスランド語などと判定されることがあるので、「日本語らしさ」だけで決める。
    スマホで聞き取った文（hint_text）があり、言語が合っていれば、それをそのまま使う（速い）。
    """
    import whisper

    model = whisper_model()
    hint_lang = "ja" if mode == "ja-id" else "id" if mode == "id-ja" else None
    audio = whisper.pad_or_trim(whisper.load_audio(str(audio_file)))
    mel = whisper.log_mel_spectrogram(audio, n_mels=model.dims.n_mels).to(model.device)
    _, probs = model.detect_language(mel)
    pj = probs.get("ja", 0)
    top = max(probs, key=probs.get)
    if hint_lang:
        # 国旗のボタンで言語を選んでいるので、それを信じる（日本人の発音のインドネシア語は
        # Whisper が日本語と判定しやすい。例：「Nama saya Akira」を ja 0.84 と判定した）。
        # ボタンと反対の言語だと強く判定されたときだけ、両方で文字にして確からしい方を選ぶ
        def run(cand: str) -> tuple[float, str]:
            r = model.transcribe(str(audio_file), language=cand, fp16=True, condition_on_previous_text=False)
            segs = r.get("segments") or []
            return sum(sg["avg_logprob"] for sg in segs) / max(1, len(segs)), (r.get("text") or "").strip()

        other = "id" if hint_lang == "ja" else "ja"
        strongly_other = pj >= 0.97 if hint_lang == "id" else pj <= 0.03
        if hint_text and not strongly_other:
            log(f"言語はボタンのとおり {hint_lang}（ja={pj:.2f}）。スマホの聞き取りを使います")
            return hint_lang, hint_text.strip()
        lp, text = run(hint_lang)
        if strongly_other:
            lp2, text2 = run(other)
            log(f"ボタンは {hint_lang} だが ja={pj:.2f}。比べる {hint_lang}={lp:.2f} {other}={lp2:.2f}")
            if lp2 > lp + 0.3:
                return other, text2
        else:
            log(f"言語はボタンのとおり {hint_lang}（ja={pj:.2f}）")
        return hint_lang, text
    if pj >= 0.6:
        lang = "ja"
    elif pj <= 0.15:
        lang = "id"
    elif hint_text and hint_lang:
        lang = hint_lang  # どちらとも言えないときは、スマホの聞き取りを信じる
    else:
        tries = {}
        for cand in ("ja", "id"):
            r = model.transcribe(str(audio_file), language=cand, fp16=True, condition_on_previous_text=False)
            segs = r.get("segments") or []
            lp = sum(sg["avg_logprob"] for sg in segs) / max(1, len(segs))
            tries[cand] = (lp, (r.get("text") or "").strip())
        lang = "ja" if tries["ja"][0] >= tries["id"][0] else "id"
        log(f"言語判定 ja={pj:.2f}（両方で比較 ja={tries['ja'][0]:.2f} id={tries['id'][0]:.2f}）→ {lang}")
        return lang, tries[lang][1]
    log(f"言語判定 ja={pj:.2f} 最有力={top} → {lang}（ボタン {hint_lang or '自動'}）")
    if hint_text and hint_lang == lang:
        return lang, hint_text.strip()
    if hint_text:
        log(f"スマホの聞き取り（{hint_lang}）と話した言語（{lang}）が違うので、文字にし直します")
    result = model.transcribe(str(audio_file), language=lang, fp16=True, condition_on_previous_text=False)
    text = (result.get("text") or "").strip()
    if lang == "id" and JA_RE.search(text):
        lang = "ja"
    return lang, text


JA_RE = re.compile(r"[぀-ヿ㐀-鿿]")


def text_lang(text: str, mode: str) -> str:
    # 文字に日本語が含まれていれば日本語（「尼→日」で日本語が入力された場合も）
    if JA_RE.search(text):
        return "ja"
    if mode == "ja-id":
        return "ja"
    return "id"


# ---------- 翻訳 ----------

SCHEMA = {
    "type": "object",
    "properties": {"translation": {"type": "string"}, "reading": {"type": "string"}},
    "required": ["translation", "reading"],
    "additionalProperties": False,
}


def build_prompt(src_lang: str, text: str) -> str:
    if src_lang == "ja":
        task = (
            "次の日本語を、ジャカルタで話される自然なインドネシア語（丁寧すぎない、旅行者が店員や運転手に話す口調）に訳してください。"
            "reading には、そのインドネシア語の読み方をカタカナで書いてください。"
        )
    else:
        task = "次のインドネシア語を、自然な日本語に訳してください。reading は空文字にしてください。"
    return (
        "あなたは日本人旅行者のための通訳です。"
        + task
        + "原文にないことは足さず、人名や地名はそのまま残してください。"
        + ORDER_RULES
        + '出力は JSON だけにしてください：{"translation": "...", "reading": "..."}\n\n原文: '
        + text
    )


# 注文モード：訳はスマホの画面をそのまま相手に見せるので、注文・買い物は品ごとに 1 行で書かせる（改行は \n）
ORDER_RULES = (
    "訳文はスマートフォンの画面をそのまま相手に見せて使います。次の決まりに従ってください。"
    "自然で簡潔な言い方にする。"
    "飲食店での注文や買い物では、商品ごとに改行し、1 行に「商品名: 数量」の形で商品名と数量を分けて書く。"
    "数量は算用数字（1, 2, 3）で書く。"
    "持ち帰り、入れないでほしい具材、別添えなどの要望は、商品の一覧のあとに空行を 1 つ入れて、要望ごとに改行して書く。"
    "ふつうの会話では、意味のまとまりごとに改行する。"
    "translation には訳文だけを入れ、説明や注記は書かない。"
    "reading も訳文と同じ位置で改行する。"
)


def parse_json(out: str) -> dict:
    m = re.search(r"\{.*\}", out, re.S)
    if not m:
        raise ValueError("JSON が見つかりません: " + out[:200])
    d = json.loads(m.group(0))
    if not isinstance(d, dict) or not str(d.get("translation", "")).strip():
        raise ValueError("訳文が空です")
    return {"translation": str(d["translation"]).strip(), "reading": str(d.get("reading") or "").strip()}


WORKDIR = Path(tempfile.gettempdir()) / "itl-interpret-work"
WORKDIR.mkdir(parents=True, exist_ok=True)


def run_cli(cmd: list[str], stdin: str, timeout: int) -> str:
    exe = shutil.which(cmd[0])
    if not exe:
        raise FileNotFoundError(f"{cmd[0]} が見つかりません")
    p = subprocess.run(
        [exe, *cmd[1:]],
        input=stdin,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        cwd=WORKDIR,
    )
    if p.returncode != 0:
        raise RuntimeError(f"{cmd[0]} が失敗しました: {(p.stderr or p.stdout).strip()[:300]}")
    return p.stdout


def via_claude(prompt: str) -> dict:
    out = run_cli(
        ["claude", "-p", "--model", CLAUDE_MODEL, "--output-format", "json", "--tools", "", "--no-session-persistence"],
        prompt,
        60,
    )
    data = json.loads(out)
    if data.get("is_error"):
        raise RuntimeError("Claude Code: " + str(data.get("result"))[:300])
    return parse_json(str(data.get("result", "")))


def via_codex(prompt: str) -> dict:
    # 2 件を同時に訳すことがあるので、ファイル名は呼び出しごとに分ける
    tag = f"{os.getpid()}-{threading.get_ident()}-{time.time_ns()}"
    schema_file = WORKDIR / f"schema-{tag}.json"
    schema_file.write_text(json.dumps(SCHEMA), encoding="utf-8")
    out_file = WORKDIR / f"codex-{tag}.txt"
    try:
        run_cli(
            [
                "codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
                "--output-schema", str(schema_file), "-o", str(out_file), "-",
            ],
            prompt,
            90,
        )
        return parse_json(out_file.read_text(encoding="utf-8"))
    finally:
        out_file.unlink(missing_ok=True)
        schema_file.unlink(missing_ok=True)


def via_gemini(prompt: str) -> dict:
    out = run_cli(["gemini", "-p", "標準入力の指示に従い、JSON だけを出力してください。"], prompt, 60)
    return parse_json(out)


def via_ollama(prompt: str) -> dict:
    r = requests.post(
        f"{OLLAMA_URL}/api/chat",
        json={
            "model": OLLAMA_MODEL,
            "stream": False,
            "think": False,
            "format": SCHEMA,
            # 使っていない間も外さない（読み込み直しで最初の 1 回が遅くならないように）。
            # num_ctx は WhatsApp 取り込みと同じ値にする（違うと、交互に使うたびに読み込み直しになる）
            "keep_alive": "24h",
            "options": {"temperature": 0.2, "num_ctx": OLLAMA_NUM_CTX},
            "messages": [{"role": "user", "content": prompt}],
        },
        timeout=180,
    )
    r.raise_for_status()
    return parse_json(r.json()["message"]["content"])


TRANSLATORS = {"claude": via_claude, "codex": via_codex, "gemini": via_gemini, "ollama": via_ollama}

# 差し替えの順番（優先順位）。アプリの設定「通訳の AI の順番」で変えられる（Claude は既定で最下位）。
# アプリは <持ち主>/_meta/interpret-providers-<時刻>.json に置くので、いちばん新しいものを使う。
# PROVIDERS（.env）は、使う AI を選ぶだけに使う
DEFAULT_ORDER = ["codex", "gemini", "claude"]
ORDER_PREFIX = "interpret-providers-"
ORDER_CACHE_SECONDS = 30
_order_cache: dict[str, tuple[float, list[str]]] = {}


def provider_order(owner: str | None) -> list[str]:
    """持ち主が選んだ順番（読めなければ前回の順番か既定の順番）"""
    if not owner:
        return DEFAULT_ORDER
    cached = _order_cache.get(owner)
    if cached and cached[0] > time.time():
        return cached[1]
    order = cached[1] if cached else DEFAULT_ORDER
    try:
        r = requests.post(
            f"{SUPABASE_URL}/storage/v1/object/list/{BUCKET}",
            headers=HEADERS,
            json={"prefix": f"{owner}/{storage_keeper.META_DIR}", "search": ORDER_PREFIX, "limit": 1, "sortBy": {"column": "name", "order": "desc"}},
            timeout=10,
        )
        r.raise_for_status()
        files = [f for f in r.json() if (f.get("name") or "").startswith(ORDER_PREFIX)]
        if files:
            data = json.loads(download_audio(f"{owner}/{storage_keeper.META_DIR}/{files[0]['name']}").decode("utf-8"))
            got = [p for p in data.get("order") or [] if isinstance(p, str)]
            order = got + [p for p in DEFAULT_ORDER if p not in got]
    except Exception as e:
        log("AI の順番を読めませんでした（前回の順番を使います）:", str(e)[:200])
    _order_cache[owner] = (time.time() + ORDER_CACHE_SECONDS, order)
    return order


def refine_providers(order: list[str]) -> list[str]:
    """差し替えに使う AI（ローカル LLM 以外）を、順番どおりに。順番にない AI は後ろに回す"""
    upper = [p for p in PROVIDERS if p != "ollama"]
    return [p for p in order if p in upper] + [p for p in upper if p not in order]


# 失敗した翻訳先は 10 分間飛ばす（ログイン切れなどで毎回待たされないように）
_skip_until: dict[str, float] = {}
SKIP_SECONDS = 600


def translate(src_lang: str, text: str, providers: list[str] | None = None) -> tuple[dict, str, list[str]]:
    prompt = build_prompt(src_lang, text)
    errors: list[str] = []
    for name in providers if providers is not None else PROVIDERS:
        fn = TRANSLATORS.get(name)
        if not fn:
            continue
        if _skip_until.get(name, 0) > time.time():
            errors.append(f"{name}: しばらく飛ばしています（直前に失敗）")
            continue
        t0 = time.time()
        try:
            res = fn(prompt)
            _skip_until.pop(name, None)
            log(f"翻訳 {name} {time.time() - t0:.1f}s")
            return res, name, errors
        except Exception as e:
            msg = f"{name}: {e}"
            log("翻訳失敗", msg[:300])
            errors.append(msg[:300])
            _skip_until[name] = time.time() + SKIP_SECONDS
    raise RuntimeError("すべての翻訳に失敗しました / " + " | ".join(errors))


# ---------- 1 件の処理 ----------


def process(job: dict) -> None:
    jid = job["id"]
    if job.get("owner_id"):
        _owners.add(job["owner_id"])
    mode = job.get("mode") or "auto"
    day = (job.get("created_at") or dt.datetime.now(dt.timezone.utc).isoformat())[:10]
    out_dir = AUDIO_DIR / day
    out_dir.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    if job.get("audio_path"):
        ext = job["audio_path"].rsplit(".", 1)[-1]
        audio_file = out_dir / f"{jid}.{ext}"
        if not audio_file.exists():
            audio_file.write_bytes(download_audio(job["audio_path"]))
        src_lang, text = transcribe(audio_file, mode, (job.get("input_text") or "").strip() or None)
        log(f"文字起こし {time.time() - t0:.1f}s [{src_lang}] {text}")
    else:
        text = (job.get("input_text") or "").strip()
        src_lang = text_lang(text, mode)
    if not text:
        finish(jid, {"status": "error", "error": "音声を聞き取れませんでした。もう一度、はっきり話してください"})
        return
    target_lang = "id" if src_lang == "ja" else "ja"
    # 1. 聞き取った文をすぐスマホに見せる
    update(jid, {"source_lang": src_lang, "source_text": text, "target_lang": target_lang})

    def fields_for(res: dict, provider: str, status: str) -> dict:
        return {
            "status": status,
            "source_lang": src_lang,
            "source_text": text,
            "target_lang": target_lang,
            "target_text": res["translation"],
            "reading": res["reading"] if src_lang == "ja" else "",
            "provider": provider,
            "error": None,
        }

    # 2. ローカル LLM（約 1 秒）で先に訳して見せる（処理中のまま）
    upper = refine_providers(provider_order(job.get("owner_id")))
    quick = None
    if "ollama" in PROVIDERS and upper:
        try:
            t1 = time.time()
            quick = via_ollama(build_prompt(src_lang, text))
            update(jid, fields_for(quick, "ollama", "processing"))
            log(f"速い訳 ollama {time.time() - t1:.1f}s: {quick['translation']}")
        except Exception as e:
            log("速い訳に失敗:", str(e)[:200])
    # 3. 優先順位の高い翻訳（アプリで選んだ順。既定は ChatGPT → Gemini → Claude）で差し替える。全部だめなら速い訳で確定。
    #    速い訳が出ていれば、差し替えは別の作業として進め、次の通訳を待たせない
    def refine() -> None:
        errors: list[str] = []
        try:
            res, provider, errors = translate(src_lang, text, upper if quick else upper + [p for p in PROVIDERS if p == "ollama"])
        except Exception as e:
            if not quick:
                raise
            res, provider, errors = quick, "ollama", [str(e)[:300]]
        fields = fields_for(res, provider, "done")
        finish(jid, fields)
        with _log_lock, (AUDIO_DIR / "log.jsonl").open("a", encoding="utf-8") as f:
            f.write(json.dumps({"id": jid, "created_at": job.get("created_at"), "mode": mode, **fields, "skipped": errors}, ensure_ascii=False) + "\n")
        log(f"完了 {time.time() - t0:.1f}s {provider}: {res['translation']}")

    if quick is None:
        refine()
        return

    def refine_bg() -> None:
        try:
            refine()
        except Exception as e:  # 速い訳があるので、それで確定する
            log("差し替えに失敗:", str(e)[:200])
            try:
                finish(jid, fields_for(quick, "ollama", "done"))
            except Exception:
                pass

    _refiners.submit(refine_bg)


_refiners = ThreadPoolExecutor(max_workers=REFINE_WORKERS, thread_name_prefix="refine")
_log_lock = threading.Lock()


def warm_up() -> None:
    """起動時にローカル LLM を読み込んでおく（最初の通訳を待たせない）"""
    try:
        t0 = time.time()
        requests.post(
            f"{OLLAMA_URL}/api/chat",
            json={"model": OLLAMA_MODEL, "stream": False, "keep_alive": "24h", "options": {"num_ctx": OLLAMA_NUM_CTX, "num_predict": 1}, "messages": [{"role": "user", "content": "ok"}]},
            timeout=180,
        )
        log(f"ローカル LLM の準備ができました（{time.time() - t0:.1f}s）")
    except Exception as e:
        log("ローカル LLM を読み込めませんでした:", str(e)[:200])


def fetch_jobs() -> list[dict]:
    # 受付中のもの＋5 分以上処理中のまま止まったもの（再起動など）
    # URL に「+」を入れると空白として読まれるので、UTC の Z 表記にする
    stale = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%SZ")
    q = (
        "interpret_jobs?select=*&order=created_at.asc&limit=5"
        f"&or=(status.eq.queued,and(status.eq.processing,claimed_at.lt.{stale},attempts.lt.3))"
    )
    return rest("GET", q).json()


def main() -> int:
    if not SUPABASE_URL or not SERVICE_KEY:
        print("worker/.env に SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY を書いてください（.env.example 参照）", file=sys.stderr)
        return 2
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    log(f"通訳プログラムを起動しました（使う翻訳: {', '.join(PROVIDERS)}、既定の順: {' → '.join(refine_providers(DEFAULT_ORDER))}、保存先: {AUDIO_DIR}）")
    whisper_model()
    if "ollama" in PROVIDERS:
        warm_up()
    stop = threading.Event()
    threading.Thread(target=heartbeat_loop, args=(stop,), daemon=True).start()
    threading.Thread(target=audio_sync_loop, args=(stop,), daemon=True).start()
    # クラウドの空きの見張り（空き 10% 未満で古いファイルを PC に退避してから消す）
    keeper = storage_keeper.Keeper(SUPABASE_URL, SERVICE_KEY, BUCKET, AUDIO_DIR.parent / "cloud-archive", log)
    threading.Thread(target=storage_keeper.keeper_loop, args=(keeper, stop), daemon=True).start()
    # 機能追加の依頼（アプリの設定から）を Claude Code で実装し、検査が通れば配信する
    if os.environ.get("FEATURE_AGENT", "1") == "1":
        threading.Thread(target=feature_agent.agent_loop, args=(feature_agent.Agent(SUPABASE_URL, SERVICE_KEY, log), stop), daemon=True).start()
    # 起動時に、最近の受付から持ち主を知っておく（録音の取り寄せ用）
    try:
        for row in rest("GET", "interpret_jobs?select=owner_id&order=created_at.desc&limit=20").json():
            _owners.add(row["owner_id"])
    except Exception:
        pass
    while True:
        try:
            for job in fetch_jobs():
                claimed = claim(job)
                if not claimed:
                    continue
                try:
                    process(claimed)
                except Exception as e:
                    traceback.print_exc()
                    retry = int(claimed.get("attempts") or 1) < 3 and isinstance(e, requests.RequestException)
                    try:
                        finish(claimed["id"], {"status": "queued" if retry else "error", "error": str(e)[:500]})
                    except Exception:
                        pass
        except KeyboardInterrupt:
            stop.set()
            return 0
        except Exception as e:  # 通信断などは待ってやり直す
            log("受付の確認に失敗:", e)
            time.sleep(10)
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    sys.exit(main())
