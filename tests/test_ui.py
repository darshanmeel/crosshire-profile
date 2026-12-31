"""The screen as a browser uses it: over HTTP, with the commands as real processes."""
import io
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
import zipfile
from http.client import HTTPConnection
from pathlib import Path
from types import SimpleNamespace

import duckdb
import pytest

from profile_ui import server as screen

fixture, parametrize = pytest.fixture, pytest.mark.parametrize


@fixture()
def shop(tmp_path):
    (tmp_path / "src").mkdir()
    for name, sql in {"customers": "SELECT 40000000 + i * 7919 AS customer_id, 'Greta Vanstadrok' || chr((97 + i // 25)::INT) || chr((97 + i % 25)::INT) AS full_name, '=1+' || i % 3 AS code FROM range(300) t(i)",
                      "orders": "SELECT i AS order_id, 40000000 + hash(i) % 300 * 7919 AS customer_id, (hash(i, 2) % 9000) / 100.0 AS total FROM range(900) t(i)"}.items():
        duckdb.sql(sql).write_parquet(str(tmp_path / f"src/{name}.parquet"))
    s = screen.server()
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield s, tmp_path / "src"
    s.shutdown()
    screen.close(s.work)
    s.server_close()
    assert not s.work.folder.exists()


def ask(s, path, body=None, **headers):
    port = s.server_address[1]
    con = HTTPConnection("127.0.0.1", port, timeout=60)
    con.request("GET" if body is None else "POST", path, None if body is None else json.dumps(body), {"Host": f"127.0.0.1:{port}", "X-Profile": s.key} | headers)
    r = con.getresponse()
    data = r.read()
    return r.status, dict(r.getheaders()), data


def numbers(s):
    return {k: d["number"] for k, d in s.work.done.items()}


def call(s, what, /, **x):
    code, _, data = ask(s, "/api/" + what, {"seen": numbers(s)} | x)
    return code, json.loads(data)


def get(s, what, /, **x):
    """A download as the page does it: first the address, then the file."""
    code, said = call(s, "ready", what=what, **x)
    if code != 200:
        return code, {}, said
    first, again = ask(s, said["address"], **{"X-Profile": ""}), ask(s, said["address"])
    assert again[0] == 404                                       # an address works once
    return first


def do(s, step, **x):
    code, said = call(s, "start", step=step, **x)
    assert code == 200, said
    while said["job"]["running"]:
        time.sleep(.2)
        said = call(s, "state")[1]
    return said


def test_the_door(shop):
    """Other sites, other users of the computer and wrong addresses do not get in."""
    s, src = shop
    assert s.server_address[0] == "127.0.0.1"
    code, head, _ = ask(s, "/")
    assert code == 200 and "script-src 'self'" in head["Content-Security-Policy"] and head["Cache-Control"] == "no-store" and "Set-Cookie" not in head
    assert ask(s, "/look.js")[0] == 200
    assert ask(s, "/", Host="evil.example")[0] == 403 and ask(s, "/api/state", {}, Host="evil.example")[0] == 403
    for key in ("", "1", "wrong"):
        assert ask(s, "/api/state", {}, **{"X-Profile": key, "Cookie": f"profile_{s.server_address[1]}={s.key}"})[0] == 403
    s.once = "first", time.monotonic() + 60
    enter = lambda word: ask(s, "/api/enter", {"once": word}, **{"X-Profile": ""})
    assert enter("wrong")[0] == 403 and json.loads(enter("first")[2]) == {"key": s.key} and enter("first")[0] == 403 and enter(None)[0] == 403
    s.once = "late", time.monotonic() - 1
    assert enter("late")[0] == 403
    assert ask(s, "/../sources.py")[0] == 404 and ask(s, "/get/../../profile.json")[0] == 404 and call(s, "ready", what="../profile.json")[0] == 400
    assert call(s, "start", step="load", source=["--help"])[0] == 400 and call(s, "start", step="profile")[0] == 400


def test_a_password_never_reaches_a_process(shop):
    s, src = shop
    for x in ({"source": "postgres://shop:hush-81@127.0.0.1:1/x"}, {"source": str(src), "tables": ["password=hush-82"]}):
        code, said = call(s, "start", step="load", **x)
        assert code == 400 and s.work.job is None and "hush" not in json.dumps([said, call(s, "state")])


def test_a_path_with_a_comma(shop):
    s, src = shop
    duckdb.sql("SELECT 1 AS a").write_csv(str(src / "Sales, 2024.csv"))
    for source, there in ((str(src / "Sales, 2024.csv"), ["Sales, 2024"]), (f"{src}/customers.parquet, {src}/orders.parquet", ["customers", "orders"])):
        assert [t["table"] for t in do(s, "load", source=source)["steps"]["load"]["result"]["tables"]] == there


def test_a_stale_window_never_puts_the_old_label_over_new_rows(shop):
    s, src = shop
    do(s, "load", source=str(src))
    do(s, "profile", anonymize=True)
    old = numbers(s)
    assert call(s, "overview")[0] == 200
    do(s, "profile", anonymize=False)
    for what, x in (("overview", {}), ("table", {"table": 0}), ("ready", {"what": "profile.json", "sure": True})):
        code, said = call(s, what, seen=old, **x)
        assert code == 409 and "Another window" in said["error"], what
    do(s, "make", rows="50")
    assert call(s, "rows", table=0, seen=old)[0] == 409 and call(s, "rows", table=0)[0] == 200


def test_results_stay_until_the_new_ones_are_there(shop):
    s, src = shop
    do(s, "load", source=str(src))
    do(s, "profile", anonymize=True)
    said = do(s, "load", source=str(src) + "x")
    assert "no such file" in said["job"]["error"] and set(said["steps"]) == {"load", "profile"} and get(s, "profile.json")[0] == 200
    call(s, "start", step="profile", anonymize=False)
    call(s, "stop")
    while (said := call(s, "state")[1])["job"]["running"]:
        time.sleep(.1)
    assert said["job"]["error"] == "Stopped." and said["steps"]["profile"]["result"]["may_be_shared"] and get(s, "profile.html")[0] == 200


def test_a_part_of_a_database_a_lost_join_and_only_numbers(tmp_path, shop):
    """What a person must know stands openly: how much was read, warnings, and how often a rule holds."""
    import sqlite3
    s, src = shop
    code, said = call(s, "start", step="load", source=str(src), limit="50")
    assert code == 400 and "databases only" in said["error"]
    con = sqlite3.connect(tmp_path / "n.db")
    con.execute("CREATE TABLE clients (id TEXT PRIMARY KEY, valid_to TEXT)")
    con.executemany("INSERT INTO clients VALUES (?, ?)", [(f"{i:05}", f"2024-0{1 + i % 5}-01") for i in range(1000, 1600)])
    con.execute("CREATE TABLE bills (bill_id INTEGER PRIMARY KEY, client_id INTEGER, net REAL, tax REAL, gross REAL)")
    con.executemany("INSERT INTO bills VALUES (?, ?, ?, ?, ?)", [(i, 1000 + i * 7 % 600, n := (i * 7919 % 90000) / 100, t := round(n * .19, 2), n + t if i % 40 else n) for i in range(2000)])
    con.commit()
    do(s, "load", source=str(tmp_path / "n.db"), limit="700")
    steps = do(s, "profile", anonymize=True)["steps"]
    assert "bills about" in steps["profile"]["part"] and "of 2,000 rows" in steps["profile"]["part"], steps["profile"]["part"]
    assert any("different types" in w for w in steps["profile"]["result"]["warnings"])
    of = {t["name"]: i for i, t in enumerate(call(s, "overview")[1]["tables"])}
    clients, bills = (call(s, "table", table=of[t])[1] for t in ("clients", "bills"))
    assert not [r for r in clients["rules"] if "by valid_to" in r["text"] and "clients.id" in r["columns"]]
    assert any(" %)" in r["text"] for r in bills["rules"]), [r["text"] for r in bills["rules"]]
    do(s, "make", times="1")
    assert "verdict" in do(s, "check")["steps"].get("check", {}).get("result", {})


def test_what_the_check_finds_takes_the_clean_label_away(shop):
    """The source changes after the rows were made, as a live table does."""
    s, src = shop
    do(s, "load", source=str(src))
    do(s, "profile", anonymize=True)
    assert do(s, "make", times="1", format="parquet")["steps"]["make"]["result"]["may_be_shared"]
    before, rows = numbers(s), s.work.done["make"]["folder"] / "made/customers.parquet"
    duckdb.sql(f"SELECT * FROM '{src}/customers.parquet' UNION ALL SELECT * FROM (FROM '{rows}' LIMIT 100)").write_parquet(str(src / "new.parquet"))
    (src / "new.parquet").replace(src / "customers.parquet")
    result = do(s, "check")["steps"]["make"]["result"]
    assert not result["may_be_shared"] and result["label"]["state"].endswith("FOUND SOMETHING")
    assert call(s, "rows", table=0, seen=before)[0] == 409
    for what in ("rows.zip", "check.html", "all.zip", "table"):
        assert get(s, what)[0] == 400
        assert 'filename="CHECK-FOUND-SOMETHING_' in get(s, what, sure=True)[1]["Content-Disposition"]
    assert "FOUND SOMETHING" in zipfile.ZipFile(io.BytesIO(get(s, "rows.zip", sure=True)[2])).read("made/LABEL.txt").decode()


@parametrize("name", ["SIGHUP", "SIGTERM", "SIGINT"])
def test_nothing_is_left_when_it_ends(tmp_path, name):
    """Also when the window of the terminal is closed. And a duckdb.py beside the data does not run."""
    (tmp_path / "duckdb.py").write_text("open('ran', 'w')\nraise SystemExit(5)")
    (tmp_path / "a.csv").write_text("a,b\n1,2\n3,4\n")
    (tmp_path / "temp").mkdir()
    code = "import sys; sys.path.remove(''); from profile_ui.server import serve; serve(0, False)"
    env = os.environ | {"PYTHONPATH": os.pathsep.join([str(Path(screen.__file__).parents[1]), *filter(None, [os.environ.get("PYTHONPATH")])]), "TMPDIR": str(tmp_path / "temp")}
    child = subprocess.Popen([sys.executable, "-u", "-c", code], cwd=tmp_path, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        port, key = re.search(r":(\d+)/#key=(\S+)", child.stdout.readline()).groups()
        s = SimpleNamespace(server_address=("127.0.0.1", int(port)), key=key, work=SimpleNamespace(done={}))
        assert do(s, "load", source="a.csv")["steps"]["load"]["result"]["tables"][0]["table"] == "a"
        assert list((tmp_path / "temp").iterdir()) and not (tmp_path / "ran").exists()
        child.send_signal(getattr(signal, name))
        assert child.wait(20) == 0 and not list((tmp_path / "temp").iterdir())
    finally:
        child.kill()


def test_the_browser_gets_a_word_that_works_once(monkeypatch):
    """What opens the browser can be read by every user of the computer."""
    opened, made = [], screen.server
    monkeypatch.setattr(screen.webbrowser, "open", opened.append)
    monkeypatch.setattr(screen.signal, "signal", lambda *_: None)

    def stopped(port):
        s = made(port)
        s.serve_forever = lambda: opened.append(s.key)
        return s
    monkeypatch.setattr(screen, "server", stopped)
    screen.serve(0)
    assert "/#once=" in opened[0] and opened[1] not in opened[0]


def test_all_steps_and_downloads(shop):
    s, src = shop
    said = do(s, "load", source=[str(src)])
    assert [t["table"] for t in said["steps"]["load"]["result"]["tables"]] == ["customers", "orders"]
    assert [f["name"] for f in call(s, "files", path=str(src))[1]["inside"]] == ["customers.parquet", "orders.parquet"]
    said = do(s, "profile", anonymize=True)
    assert said["steps"]["profile"]["result"]["may_be_shared"], said
    assert said["steps"]["profile"]["command"] == f"python -m profiler profile {src} -o profile.json --anonymize"
    whole, one = call(s, "overview")[1], call(s, "table", table=1)[1]
    assert whole["tables"][1]["rows"] == 900 and [c["name"] for c in one["columns"]] == ["order_id", "customer_id", "total"] and "Vanstadrok" not in json.dumps([whole, one, call(s, "table", table=0)])
    total = one["columns"][2]                                # what the page of one column is drawn from
    assert total["big"].startswith("<svg") and total["numbers"]["quantiles"] and total["per_value"]["quantiles"] and isinstance(total["marks"], list)
    key = next(l for l in whole["links"] if l["how"] == "key")
    assert (key["from"], key["to"], key["pairs"]) == ("orders", "customers", [["customer_id", "customer_id"]]) and key["found"] == 1 and len(key["many"]) == 2
    assert all({"sort", "text", "columns", "details"} == set(r) for r in one["rules"]) and any(len({c.rsplit(".", 1)[0] for c in r["columns"]}) > 1 for r in one["rules"])      # also rules over several tables
    said = do(s, "make", times="0.5", format="parquet", seed="3")
    assert said["steps"]["make"]["result"]["may_be_shared"]
    rows = call(s, "rows", table=1, page=1)[1]
    assert rows["there"] == 450 and len(rows["rows"]) == 50
    person = call(s, "rows", table=0)[1]                       # a made customer and the orders that belong to it, and back
    for row in person["rows"]:
        code, said = call(s, "related", table="customers", values=dict(zip(person["columns"], row)))
        assert code == 200 and [t["table"] for t in said["related"]] == ["orders"]
        mine = said["related"][0]
        at = mine["columns"].index("customer_id")
        assert len(mine["rows"]) == min(5, mine["there"]) and all(r[at] == row[0] for r in mine["rows"])
    assert mine["points"] is True and mine["by"] == ["customer_id"]
    code, said = call(s, "related", table="orders", values=dict(zip(rows["columns"], rows["rows"][0])))
    assert code == 200 and [(t["table"], t["there"], t["points"]) for t in said["related"]] == [("customers", 1, False)]
    for wrong in ({"table": "nothing", "values": {"a": "1"}}, {"table": "orders", "values": {'x" OR 1=1 --': "1"}}, {"table": "orders", "values": [1]}, {}):
        assert call(s, "related", **wrong)[0] == 400
    assert do(s, "check")["steps"]["check"]["result"]["verdict"]
    code, head, data = get(s, "all.zip")
    inside = zipfile.ZipFile(io.BytesIO(data)).namelist()
    assert code == 200 and 'filename="all.zip"' in head["Content-Disposition"] and {"profile.json", "profile.html", "check.html", "made/LABEL.txt", "made/orders.parquet"} <= set(inside)
    for form in ("csv", "parquet", "xlsx"):
        code, head, data = get(s, "table", table=0, **{"as": form})
        assert code == 200 and f'"customers.{form}"' in head["Content-Disposition"], data[:200]
    from openpyxl import load_workbook
    assert {c.data_type for r in load_workbook(io.BytesIO(data)).active.iter_rows(min_row=2) for c in r[2:3]} == {"s"}          # =1+2 is a text, no formula
    said = do(s, "profile", anonymize=True)                       # a new profile: rows and check of the old one are gone
    assert set(said["steps"]) == {"load", "profile"} and get(s, "rows.zip")[0] == 400


def test_faults_in_groups():
    of = lambda text, last=0: screen.as_fault({"table": "t", "column": "c", "share": .1, "text": text, "also": [], "last": last})
    assert [of(t)["kind"] for t in ("points to a row of customers that is not there", "breaks the rule: a = b", "3 rows are full copies of another row", "space at the end", "empty text, or only spaces", "infinite dates")] == [k for k, _ in screen.KINDS] + ["Odd or unreadable values"]
    assert [(of("null", 1)["kind"], of("null", 1)["normal"]), of("far above the usual values", 2)["kind"], of("stored as VARCHAR, but it is a number", 1)["kind"]] == [("Columns with nulls", True), "A few very high or low values", "Stored as another type"]


def test_real_values_need_a_second_yes(shop):
    s, src = shop
    do(s, "load", source=[str(src)])
    said = do(s, "profile", anonymize=False)
    assert said["steps"]["profile"]["result"]["label"]["state"] == "NOT ANONYMISED" and not said["steps"]["profile"]["result"]["may_be_shared"]
    assert get(s, "profile.json")[0] == 400
    code, head, data = get(s, "profile.json", sure=True)
    assert code == 200 and 'filename="NOT-ANONYMISED_profile.json"' in head["Content-Disposition"] and not json.loads(data)["anonymized"]
    do(s, "make", rows="50")
    assert 'filename="NOT-ANONYMISED_rows.zip"' in get(s, "rows.zip", sure=True)[1]["Content-Disposition"]


def test_stop_and_errors(shop):
    s, src = shop
    code, said = call(s, "start", step="load", source=[str(src / "nothing.csv")])
    while said["job"]["running"]:
        time.sleep(.1)
        said = call(s, "state")[1]
    assert "no such file" in said["job"]["error"] and not said["steps"]
    do(s, "load", source=[str(src)])
    call(s, "start", step="profile", anonymize=True)
    child = s.work.job["child"]
    assert call(s, "start", step="profile")[0] == 400             # one at a time
    call(s, "stop")
    assert child.wait(10) is not None
    while (said := call(s, "state")[1])["job"]["running"]:
        time.sleep(.1)
    assert said["job"]["error"] == "Stopped." and "profile" not in said["steps"] and len(list(s.work.folder.iterdir())) == 1
