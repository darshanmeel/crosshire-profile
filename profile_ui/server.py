"""The screen for people: a small server on this computer only. It starts the same commands that stand on the page, each as its own process.
Results lie in a private temporary folder until they are downloaded, and are deleted when the server ends."""
import hmac
import json
import os
import re
import secrets
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from profiler.sources import SourceError, no_secrets

STEPS = ("load", "profile", "make", "check")
PAGE = Path(__file__).parent / "screen"
FILES = {"/": ("index.html", "text/html"), "/look.js": ("look.js", "text/javascript"), "/screen.js": ("screen.js", "text/javascript"), "/screen.css": ("screen.css", "text/css")}
SHOWN = {"parquet", "csv", "tsv", "json", "jsonl", "ndjson", "duckdb", "ddb", "db", "sqlite", "sqlite3"}
SAFE = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"}
EXCEL = 1_048_575
ONCE = 120                # seconds that the address handed to the browser is good for


class ScreenError(SourceError):
    pass


class Replaced(ScreenError):
    """The page shows a result that is gone: it must not put the old label over new rows."""


class Work:
    """What one server holds: the results of the steps, and at most one running command."""
    def __init__(self):
        self.folder = Path(tempfile.mkdtemp(prefix=f"profiler_{os.getpid()}_screen_"))
        self.reading, self.ready = threading.RLock(), {}         # reading: no result is replaced while a page or a file is made from it
        self.lock, self.done, self.job, self.count, self.kept, self.over = threading.RLock(), {}, None, 0, None, False


# --- the commands ---

def words(x, name):
    """A list of short texts from the page. None may look like an option."""
    given = x.get(name) or []
    out = [str(v).strip() for v in ([given] if isinstance(given, str) else given) if str(v).strip()]
    if any(v.startswith("-") for v in out):
        raise ScreenError(f"{name}: a name cannot begin with a minus.")
    return out


def whole(x, name):
    v = x.get(name)
    if v in (None, ""):
        return None
    if not re.fullmatch(r"\d{1,12}", str(v)) or int(v) < 1:
        raise ScreenError(f"{name}: write a whole number above 0.")
    return str(int(v))


def reading(x):
    out = []
    if tables := words(x, "tables"):
        out += ["--tables", ",".join(tables)]
    if limit := whole(x, "limit"):
        out += ["--limit", limit]
    return out + ["--no-header"] * bool(x.get("no_header")) + ["--yes"] * bool(x.get("yes"))


def command(work, step, x, folder):
    """(arguments as they run, arguments as a person would type them)."""
    if step == "load":
        source = words(x, "source")
        if len(source) == 1 and "," in source[0] and not Path(source[0]).expanduser().exists():          # a comma can stand in a file name
            source = words({"source": source[0].split(",")}, "source")
        no_secrets([*source, *words(x, "tables")])               # before it stands in a list of processes
        if not source:
            raise ScreenError("Choose a file, a folder or a connection first.")
        ask = {"source": source, "read": reading(x)}
        if x.get("limit") or words(x, "tables"):
            from profiler.databases import address_of
            if not all(address_of(s, {"limit": 1}) for s in source):
                raise ScreenError("'Only these tables' and 'At most about so many rows' work for databases only. Empty these two fields, or name the files you want, with commas.")
        return ["tables", *source, *ask["read"]], ["tables", *source, *ask["read"]], ask
    if "load" not in work.done:
        raise ScreenError("Load the tables first.")
    source, read = work.done["load"]["ask"]["source"], work.done["load"]["ask"]["read"]
    if step == "profile":
        more = [w for name in ("hide", "keep_values") if (v := words(x, name)) for w in ("--" + name.replace("_", "-"), ",".join(v))]
        closed = x.get("anonymize", True) is not False
        line = lambda out: ["profile", *source, "-o", out, *(["--anonymize"] * closed), *more, *read]
        return line(str(folder / "profile.json")) + ["--real"] * (not closed), line("profile.json"), {"anonymize": closed}
    if "profile" not in work.done:
        raise ScreenError("Make the profile first.")
    closed = work.done["profile"]["ask"]["anonymize"]
    if step == "make":
        size = ["--rows", n] if (n := whole(x, "rows")) else ["--times", str(float(x["times"]))] if x.get("times") else []
        form = x.get("format") if x.get("format") in ("parquet", "csv", "json", "duckdb") else "parquet"
        size += ["--seed", whole(x, "seed") or "1", "--format", form]
        compared = ["--source", *source, *read] if closed else []
        line = lambda profile, out: ["make", profile, "-o", out, *size, *compared]
        return line(str(work.done["profile"]["folder"] / "profile.json"), str(folder / "made")) + ["--real"] * (not closed), line("profile.json", "made"), {"format": form}
    if "make" not in work.done:
        raise ScreenError("Make rows first.")
    line = lambda made, out: ["check", *source, "--made", made, "-o", out, *read]
    return line(str(work.done["make"]["folder"] / "made"), str(folder / "check.html")), line("made", "check.html"), {}


def start(work, step, x):
    if step not in STEPS:
        raise ScreenError("There is no such step.")
    with work.lock:
        if work.over:
            raise ScreenError("The screen is closing.")
        if work.job and work.job["running"]:
            raise ScreenError("A command is still running. Stop it first, or wait.")
        work.count += 1
        folder = work.folder / f"{work.count}_{step}"
        run, shown, ask = command(work, step, x, folder)
        folder.mkdir(mode=0o700)
        env = os.environ | {"PYTHONUNBUFFERED": "1", "TMPDIR": tempfile.gettempdir(), "PYTHONPATH": os.pathsep.join([str(Path(__file__).parents[1]), *filter(None, [os.environ.get("PYTHONPATH")])])}
        child = subprocess.Popen([sys.executable, "-P", "-m", "profiler", *run, "--json"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace", env=env, start_new_session=True)
        work.job = {"step": step, "command": "python -m profiler " + shlex.join(shown), "running": True, "onward": bool(x.get("onward")), "said": [], "stopped": False, "child": child, "error": None}
        # -P above: a duckdb.py in the folder of the data must not run
        threading.Thread(target=follow, args=(work, work.job, folder, ask), daemon=True).start()


def follow(work, job, folder, ask):
    child, out = job["child"], []
    reader = threading.Thread(target=lambda: out.append(child.stdout.read()), daemon=True)
    reader.start()
    for line in child.stderr:
        if line.strip() and str(work.folder) not in line:          # hints for a terminal, with paths that nobody needs here
            job["said"] = [*job["said"][-7:], line.strip()[:300]]
    reader.join()
    child.wait()
    try:
        result = json.loads(out[0])
    except (ValueError, IndexError):
        result = {"exit_code": 1, "error": "The command ended without an answer. The computer may be short of memory."}
    with work.reading, work.lock:
        if job["stopped"]:
            job["error"] = "Stopped."
        elif result.get("error"):
            job["error"] = result["error"]
        else:
            for later in STEPS[STEPS.index(job["step"]):]:       # only now: a typing error must not cost the results that are there
                if old := work.done.pop(later, None):
                    shutil.rmtree(old["folder"], ignore_errors=True)
            work.kept = None
            work.done[job["step"]] = {"folder": folder, "ask": ask, "result": result, "command": job["command"], "number": work.count, "part": part(folder) if job["step"] == "profile" else ""}
            if job["step"] == "check" and result.get("safe_passed") is False:
                found_later(work, result)
        if job["error"]:
            shutil.rmtree(folder, ignore_errors=True)
        job["running"] = False


def part(folder):
    """'customers about 150 of 600 rows': what --limit has read, in words. Nothing when every row was read."""
    from profiler.label import part_read
    return part_read(json.loads((folder / "profile.json").read_text(encoding="utf-8"))).strip().replace("read and compared", "read")


def found_later(work, result):
    """The check of step 4 is newer and looks at more than the one of step 3: what it finds takes the clean label away."""
    from profiler.label import FOUND, OPEN, write_beside
    made_ = work.done["make"]
    if made_["result"]["label"]["state"] == OPEN:
        return
    label = made_["result"]["label"] | {"state": FOUND, "found": [], "text": "do not pass it on. The check of step 4 found: " + "; ".join(s["text"] for s in result["safe"] if s["passed"] is False)}
    made_["result"] = made_["result"] | {"label": label, "may_be_shared": False}
    made_["number"] = work.count
    write_beside(made(work), label)


def stop(work):
    """Ends the command that this screen started, nothing else. It deletes its own temporary folder."""
    with work.lock:
        job = work.job
        if not job or not job["running"]:
            return
        job["stopped"] = True
    job["child"].terminate()
    try:
        job["child"].wait(8)
    except subprocess.TimeoutExpired:
        job["child"].kill()


def close(work):
    with work.lock:
        work.over = True
    stop(work)
    shutil.rmtree(work.folder, ignore_errors=True)


# --- what the page shows ---

def state(work):
    with work.lock:
        job = work.job
        return {"steps": {s: {"command": d["command"], "result": d["result"], "ask": d["ask"], "number": d["number"], "part": d["part"]} for s, d in work.done.items()},
                "job": job and {k: job[k] for k in ("step", "command", "running", "said", "error", "onward")}}


def same(work, x, *steps):
    """Does the page speak of the results that are here now? Another window may have replaced them."""
    seen = x.get("seen") or {}
    if any(seen.get(s) != work.done.get(s, {}).get("number") for s in steps):
        raise Replaced("Another window has replaced this result. The page now shows the new one.")


def held(work):
    """The profile of the last step 2, read once."""
    with work.lock:
        if "profile" not in work.done:
            raise ScreenError("There is no profile yet.")
        if work.kept is None:
            from profiler.__main__ import read_profile
            from profiler.facts import facts, faults
            from profiler.ask import once
            profile = read_profile(str(work.done["profile"]["folder"] / "profile.json"))
            work.kept = profile, once(profile, facts(profile)), faults(profile)
        return work.kept


def in_words(f):
    from profiler.facts import percent
    return f["text"] + (f" ({percent(f['share'])})" if f["share"] is not None and f["share"] < 1 and f["sort"] not in ("relation", "key", "spike", "ending", "peak day") else "")


def marks(c):
    """What stands out in a column, in a few words each."""
    numbers, text, out = c.get("numbers") or {}, c.get("text") or {}, []
    share = lambda x: f"{x:.1%}".replace("%", " %")
    if c.get("distinct") == 1:
        out.append("one value only")
    if (c.get("nulls") or 0) >= .2:
        out.append(f"{share(c['nulls'])} empty")
    if c.get("empty"):
        out.append(f"{share(c['empty'])} blank texts")
    if (many := sum(v or 0 for v in (numbers.get("outliers") or {}).values())) and not c.get("values"):
        out.append(f"{share(many)} far from the others")
    if numbers.get("negative"):
        out.append(f"{share(numbers['negative'])} negative")
    if text.get("other_spelling"):
        out.append(f"{share(text['other_spelling'])} spelled in another way")
    if any((text.get("spaces") or {}).values()):
        out.append("spaces at the start or end")
    if c.get("read_as"):
        out.append(f"a {c['read_as']['as']} stored as text")
    return out


def as_rule(f):
    return {"sort": f["sort"], "text": in_words(f), "columns": f["columns"], "details": f["details"]}


def links(profile):
    """Which columns point to which, and which columns repeat a value of the row they point to."""
    out = []
    for b in profile.get("between") or []:
        (child, *mine), (parent, *theirs) = b["from"], b["to"]
        many = b.get("per_parent") or {}
        out.append({"from": child, "to": parent, "pairs": list(zip(mine, theirs)), "how": "key", "found": b["found"], "missing": b["orphans"], "empty": b["nulls"],
                    "many": [next((v for q, v in many.get("quantiles") or [] if q == .5), None), (many.get("ends") or [None])[-1]]})
        out += [{"from": child, "to": parent, "pairs": [(v["from"], v["to"])], "how": "same value", "found": v["share"]} for v in b.get("values_agree") or []]
    return out


# how the page groups what stands out: (title, words in the text). The first ones are faults, the ones after None are mostly normal
KINDS = [("Rows point to a row that is not there", "points to a row"), ("A rule is broken in some rows", "breaks the rule"), ("Rows stand twice", "full copies|looks like a key"),
         ("The same value in several spellings", "another spelling|space at the"), ("Empty text instead of null", "empty text")]
NORMAL = {1: "Columns with nulls", 2: "A few very high or low values"}


def as_fault(f):
    from profiler.facts import percent
    normal = "Stored as another type" if f["text"].startswith("stored as") else NORMAL.get(f["last"])
    return {"table": f["table"], "column": f["column"], "text": "empty (null)" if f["text"] == "null" else f["text"], "share": percent(f["share"]), "also": f["also"], "normal": bool(normal),
            "kind": normal or next((title for title, words in KINDS if re.search(words, f["text"])), "Odd or unreadable values")}


def overview(work, x):
    from profiler.ask import key_words
    same(work, x, "profile")
    profile, found, wrong = held(work)
    rules = [f for f in found if f["sort"] not in ("relation", "key")]
    return {"tables": [{"name": t, "rows": i["rows"], "columns": len(i["columns"]), "key": key_words(i) if i.get("keys") else "", "rules": sum(t in f["tables"] for f in rules), "faults": sum(f["table"] == t and not f["last"] for f in wrong)} for t, i in profile["tables"].items()],
            "links": links(profile),
            "faults": [as_fault(f) for f in wrong], "made_up": [f"{t}.{n}" for t, i in profile["tables"].items() for n, c in i["columns"].items() if c["kind"] in ("person", "mail", "phone", "iban", "address", "text", "url")], "left_out": [str(v) for v in profile.get("left_out") or []], "shows": profile.get("shows_values_of") or []}


def one_table(work, x):
    from profiler.ask import key_words, summary
    from profiler.facts import few_rows, plain_facts
    from profiler.pages import bars, drawing, spread_drawing
    same(work, x, "profile")
    profile, found, _ = held(work)
    t, info = list(profile["tables"].items())[int(x["table"])]
    mine = [f for f in found if t in f["tables"]]
    months = [(m, k) for m, k, *_ in ((profile.get("over_time") or {}).get(t) or {}).get("rows") or []]
    columns = [{"name": n, "type": c["type"], "kind": c["kind"], "nulls": c.get("nulls"), "distinct": c.get("distinct"), "drawing": drawing(n, c), "words": summary(n, c, info["rows"], few_rows(profile)), "hidden": [str(h) for h in c.get("hidden") or []], "comment": c.get("comment"),
                "big": next((spread_drawing(c[k], n) for k in ("numbers", "times") if (c.get(k) or {}).get("quantiles")), ""), "marks": marks(c),
                **{k: c.get(k) for k in ("numbers", "times", "text", "values", "values_hidden", "per_value", "distinct_share", "empty")}} for n, c in info["columns"].items()]
    return {"name": t, "rows": info["rows"], "key": key_words(info) if info.get("keys") else "", "facts": plain_facts(profile, t), "columns": columns, "rules": [as_rule(f) for f in mine],
            "comment": info.get("comment"), "months": bars([k or 0 for _, k in months], f"Rows of {t} by month", 480, 44) if len(months) > 2 else "", "span": f"Rows by month, {months[0][0]} to {months[-1][0]}" if len(months) > 2 else ""}


def made(work):
    if "make" not in work.done:
        raise ScreenError("There are no made rows yet.")
    return work.done["make"]["folder"] / "made"


def made_tables(work):
    from profiler.__main__ import made_views
    from profiler.sources import connect
    con = connect(memory="500MB", threads=2)
    return con, made_views(con, made(work))


def rows(work, x):
    same(work, x, "make")
    con, views = made_tables(work)
    try:
        t = list(views)[int(x["table"])]
        got = con.execute(f"SELECT COLUMNS(*)::VARCHAR FROM {views[t]} LIMIT 50 OFFSET {max(0, int(x.get('page') or 0)) * 50}")
        return {"tables": list(views), "name": t, "columns": [c[0] for c in got.description], "rows": got.fetchall(), "there": con.execute(f"SELECT count(*) FROM {views[t]}").fetchone()[0]}
    finally:
        con.close()


def related(work, x):
    """The made rows of other tables that belong to one row: first what points to it, step by step, then what it points to. {table, values} name the row."""
    same(work, x, "make")
    keys = [l for l in links(held(work)[0]) if l["how"] == "key" and l["from"] != l["to"]]
    con, views = made_tables(work)
    try:
        start, given = x.get("table"), x.get("values")
        if start not in views or not isinstance(given, dict):
            raise ScreenError("There is no such row.")
        there = {t: {c[0] for c in con.execute(f"SELECT * FROM {views[t]} LIMIT 0").description} for t in views}
        name = lambda c: '"' + c.replace('"', '""') + '"'
        given = {c: v for c, v in given.items() if c in there[start]}
        if not given:
            raise ScreenError("There is no such row.")
        # a row is found again by all its values, equal rows count once
        asked = {start: f"SELECT * FROM {views[start]} WHERE " + " AND ".join(f"{name(c)}::VARCHAR IS NOT DISTINCT FROM ?" for c in given) + " LIMIT 1"}
        out, values = [], list(given.values())
        for down in (True, False):
            at = [start]
            while at and len(out) < 12:
                t = at.pop(0)
                for l in keys:
                    here, other = (l["to"], l["from"]) if down else (l["from"], l["to"])
                    pairs = [(b, a) if down else (a, b) for a, b in l["pairs"]]          # (column here, column there)
                    if here != t or other in asked or other not in views or any(a not in there[t] or b not in there[other] for a, b in pairs):
                        continue
                    asked[other] = f"SELECT * FROM {views[other]} o WHERE EXISTS (SELECT 1 FROM ({asked[t]}) h WHERE " + " AND ".join(f"h.{name(a)}::VARCHAR = o.{name(b)}::VARCHAR" for a, b in pairs) + ")"
                    count = con.execute(f"SELECT count(*) FROM ({asked[other]})", values).fetchone()[0]
                    got = con.execute(f"SELECT COLUMNS(*)::VARCHAR FROM ({asked[other]}) LIMIT 5", values)
                    out.append({"table": other, "by": [b for _, b in pairs], "over": t, "points": down, "there": count, "columns": [c[0] for c in got.description], "rows": got.fetchall()})
                    at.append(other)
        return {"related": out}
    finally:
        con.close()


def files(work, x):
    """Folders and files with tables. Hidden ones are left out, and nothing is opened."""
    here = Path(x.get("path") or Path.home()).expanduser().resolve()
    if not here.is_dir():
        raise ScreenError("There is no such folder.")
    inside = sorted((p for p in here.iterdir() if not p.name.startswith(".")), key=lambda p: (not p.is_dir(), p.name.lower()))
    fine = [p for p in inside if p.is_dir() or p.name.lower().removesuffix(".gz").rsplit(".", 1)[-1] in SHOWN]
    return {"path": str(here), "up": str(here.parent) if here != here.parent else None, "tables": sum(not p.is_dir() for p in fine),
            "inside": [{"name": p.name, "path": str(p), "folder": p.is_dir(), "bytes": None if p.is_dir() else p.stat().st_size} for p in fine[:500] if p.exists()], "more": max(0, len(fine) - 500)}


def connections(work, x):
    from profiler.databases import names
    return {"names": [f"{kind}:{name}" for kind, name in names()]}


def alone(what):
    def one(work, x):
        with work.reading:
            return what(work, x)
    return one


def ready(work, x):
    """Makes a file and gives an address for it that works once: the key itself never stands in an address of a download."""
    path, name, folder = download(work, str(x.get("what")), x)
    ticket = secrets.token_urlsafe(24)
    work.ready[ticket] = path, name, folder
    for old in list(work.ready)[:-3]:                            # made and never fetched
        shutil.rmtree(work.ready.pop(old)[2], ignore_errors=True)
    return {"address": "/get/" + ticket}


ANSWERS = {"/api/state": lambda work, x: state(work), "/api/overview": alone(overview), "/api/table": alone(one_table), "/api/rows": alone(rows), "/api/related": alone(related), "/api/ready": alone(ready), "/api/files": files, "/api/connections": connections,
           "/api/start": lambda work, x: start(work, x.get("step"), x) or state(work), "/api/stop": lambda work, x: stop(work) or state(work)}


# --- downloads ---

def fit(work, *steps):
    """The word in front of a file name. Nothing when every part may be passed on."""
    from profiler.label import CHECKED, FOUND, OPEN
    results = [work.done[s]["result"] for s in steps if s in work.done]
    if all(r.get("may_be_shared") for r in results):
        return ""
    states = [(r.get("label") or {}).get("state") for r in results]
    return "NOT-ANONYMISED_" if OPEN in states else "CHECK-FOUND-SOMETHING_" if FOUND in states else "NOT-PROVEN_" if set(states) != {CHECKED} else "DO-NOT-PASS-ON_"


def zipped(to, parts):
    with zipfile.ZipFile(to, "w", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        for name, path in parts:
            for f in sorted(path.rglob("*")) if path.is_dir() else [path]:
                if f.is_file():
                    z.write(f, name if f == path else f"{name}/{f.relative_to(path)}")


def one_file(work, to, table, form):
    con, views = made_tables(work)
    try:
        t = list(views)[table]
        if form != "xlsx":
            con.execute(f"COPY (SELECT * FROM {views[t]}) TO '{str(to).replace(chr(39), chr(39) * 2)}' ({'FORMAT parquet' if form == 'parquet' else 'FORMAT csv, HEADER'})")
            return t
        try:
            from openpyxl import Workbook
            from openpyxl.cell import WriteOnlyCell
        except ImportError:
            raise ScreenError('Excel files need one more package: pip install openpyxl. CSV works without it.') from None
        if con.execute(f"SELECT count(*) FROM {views[t]}").fetchone()[0] > EXCEL:
            raise ScreenError(f"{t} has more rows than one Excel sheet holds. Take CSV or Parquet.")
        got = con.execute(f"SELECT * FROM {views[t]}")
        book = Workbook(write_only=True)
        sheet = book.create_sheet("rows")

        def cell(v):
            """Texts stay texts: a value that begins with = is no formula."""
            if v is None or isinstance(v, (bool, int, float)) and abs(v) < 1e15:
                return v
            c = WriteOnlyCell(sheet, re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(v)) if not hasattr(v, "as_tuple") else v)
            if not hasattr(v, "as_tuple"):
                c.data_type = "s"
            return c
        sheet.append([cell(c[0]) for c in got.description])
        while batch := got.fetchmany(5000):
            for row in batch:
                sheet.append([cell(v) for v in row])
        book.save(to)
        return t
    finally:
        con.close()


def download(work, what, x):
    """(path, file name). Something that may not be passed on needs a clear yes, and its name says it."""
    folder = lambda s: work.done[s]["folder"]
    x = {"table": 0} | x
    needs = {"profile.json": ["profile"], "profile.html": ["profile"], "rows.zip": ["make"], "table": ["make"], "check.html": ["check"], "all.zip": ["profile"]}.get(what)
    if not needs or any(s not in work.done for s in needs):
        raise ScreenError("This is not there yet.")
    parts = [s for s in ("profile", "make") if s in work.done] if what == "all.zip" else ["make"] if what == "check.html" else needs
    same(work, x, *(STEPS[1:] if what == "all.zip" else {*needs, *parts}))
    word = fit(work, *parts)
    if word and x.get("sure") is not True:
        raise ScreenError("This may not be passed on. Confirm it on the page first.")
    out = Path(tempfile.mkdtemp(dir=work.folder, prefix="get_"))
    try:
        if what == "profile.json":
            return folder("profile") / what, word + what, out
        if what == "check.html":
            return folder("check") / what, word + what, out
        if what == "table":
            form = x.get("as") if x.get("as") in ("csv", "parquet", "xlsx") else "csv"
            to = out / f"table.{form}"
            name = one_file(work, to, int(x["table"]), form)
            return to, f"{word}{re.sub(r'[^A-Za-z0-9_.-]', '_', name)}.{form}", out
        if what in ("profile.html", "all.zip"):
            from profiler.pages import profile_page
            (out / "profile.html").write_text(profile_page(held(work)[0]), encoding="utf-8")
            if what == "profile.html":
                return out / what, word + what, out
        inside = [("made", made(work))] if "make" in work.done else []
        if what == "all.zip":
            inside = [("profile.json", folder("profile") / "profile.json"), ("profile.html", out / "profile.html"), *inside, *([("check.html", folder("check") / "check.html")] if "check" in work.done else [])]
        zipped(out / what, inside)
        return out / what, word + what, out
    except BaseException:
        shutil.rmtree(out, ignore_errors=True)
        raise


# --- the server ---

class Handler(BaseHTTPRequestHandler):
    protocol_version, timeout, server_version, sys_version = "HTTP/1.1", 60, "profile", ""

    def log_message(self, *_):
        pass

    def answer(self, code, body, kind="application/json", **more):
        body = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False, default=str).encode()
        self.send_response(code)
        for k, v in {**SAFE, "Content-Type": kind + "; charset=utf-8", "Content-Length": len(body), **{k.replace("_", "-"): v for k, v in more.items()}}.items():
            self.send_header(k, str(v))
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        """Only with the key, in a header that no other site can set. No cookie: a cookie goes to every port of this computer."""
        return hmac.compare_digest((self.headers.get("X-Profile") or "").encode(), self.server.key.encode())

    def here(self):
        port = self.server.server_address[1]
        return self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}")

    def do_GET(self):
        self.safely(self.get)

    def do_POST(self):
        self.safely(self.post)

    def safely(self, what):
        from profiler.__main__ import own, plain
        try:
            what()
        except (BrokenPipeError, ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception as e:
            self.answer(409 if isinstance(e, Replaced) else 400 if own(e) else 500, {"error": plain(e)})

    def get(self):
        path = urlsplit(self.path).path
        if not self.here():
            return self.answer(403, {"error": "Open the address that the command has printed."})
        if path in FILES:                                        # the empty page: whatever is shown on it needs the key
            name, kind = FILES[path]
            return self.answer(200, (PAGE / name).read_bytes(), kind)
        path, name, folder = self.server.work.ready.pop(path.removeprefix("/get/"), (None, None, None))
        if not path:
            return self.answer(404, {"error": "There is no such page. A download works once: press its button again."})
        try:
            with open(path, "rb") as f:
                self.send_response(200)
                for k, v in {**SAFE, "Content-Type": "application/octet-stream", "Content-Length": os.fstat(f.fileno()).st_size, "Content-Disposition": f'attachment; filename="{name}"'}.items():
                    self.send_header(k, str(v))
                self.end_headers()
                shutil.copyfileobj(f, self.wfile, 1 << 20)
        finally:
            shutil.rmtree(folder, ignore_errors=True)

    def post(self):
        size = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(size) if 0 <= size <= 1_000_000 else None
        if self.here() and self.path == "/api/enter" and body:
            return self.enter(json.loads(body))
        if not self.here() or not self.allowed():
            return self.answer(403, {"error": "Open the address that the command has printed."})
        answer = ANSWERS.get(urlsplit(self.path).path)
        if not answer or body is None:
            return self.answer(404, {"error": "There is no such page."})
        x = json.loads(body or b"{}")
        self.answer(200, answer(self.server.work, x if isinstance(x, dict) else {}) or {})


    def enter(self, x):
        """The address that opens the browser stands in the list of processes, so it holds a word that works once and for a short time."""
        with self.server.work.lock:
            once, until = self.server.once
            fine = bool(once) and time.monotonic() < until and hmac.compare_digest(str(x.get("once") if isinstance(x, dict) else "").encode(), once.encode())
            if fine:
                self.server.once = None, 0
        self.answer(*((200, {"key": self.server.key}) if fine else (403, {"error": "This address has been used, or is too old. Open the one that the command has printed. When nobody else could have used it, that is all; otherwise end the program with Ctrl+C and start it again."})))


def server(port=0):
    try:
        s = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError:
        raise ScreenError(f"Port {port} is in use. Take another one with --port, or 0 for any free one.") from None
    s.daemon_threads, s.key, s.once, s.work = True, secrets.token_urlsafe(24), (None, 0), Work()
    return s


def serve(port, browser=True):
    from profiler.sources import _sweep
    _sweep()
    s = server(port)
    address = f"http://127.0.0.1:{s.server_address[1]}/#"
    for name in ("SIGTERM", "SIGHUP"):                           # SIGHUP: the window of the terminal was closed
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), lambda *_: threading.Thread(target=s.shutdown, daemon=True).start())
    print(f"The screen: {address}key={s.key}\nOnly for this computer. Results are deleted when it ends: download what you need. End it with Ctrl+C.", flush=True)
    if browser:
        s.once = secrets.token_urlsafe(24), time.monotonic() + ONCE
        webbrowser.open(f"{address}once={s.once[0]}")
    try:
        s.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        close(s.work)
        s.server_close()
    try:
        print("Ended. The temporary results are deleted.", flush=True)
    except OSError:                                              # the terminal is gone
        os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
