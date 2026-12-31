# Crosshire Profile

**See what is really in your tables, and make new rows that behave like them: in the browser, only on your computer.** AI agents, testers and report builders work with the new rows, and you point everything to the real tables afterwards.

![All tables: how many rows and columns, how they are linked, and which faults to look at](images/screen-tables.png)

> **Beta.** Tested on a few datasets in finance and life sciences, not widely tested yet. What the check can miss stands in the README of [crosshire-profile-cli](https://github.com/darshanmeel/crosshire-profile-cli#what-the-check-can-miss).

## Install and start
Python 3.12 or newer.
```
python3 -m venv ~/crosshire-profile
~/crosshire-profile/bin/pip install "crosshire-profile @ git+https://github.com/darshanmeel/crosshire-profile.git@v0.9.0"
~/crosshire-profile/bin/crosshire-profile-ui
```

The first install brings the command `crosshire-profile` along. A clone alone does not: run `pip install -e .` in it once.

### From zip files
On GitHub, press **Code → Download ZIP** in both repos and unpack both files side by side. Then, in this order:
```
python3 -m venv ~/crosshire-profile
~/crosshire-profile/bin/pip install ./crosshire-profile-cli-main openpyxl
~/crosshire-profile/bin/pip install --no-deps ./crosshire-profile-main
~/crosshire-profile/bin/crosshire-profile-ui
```
`--no-deps` matters: without it pip looks for the command on GitHub again and stops. The packages from outside (DuckDB, numpy, pyarrow, openpyxl) still come from the internet.

## What you do there
Four steps: **Load** a file, a folder or a database, **Profile** it, **Make** rows, **Check** them. "Do all steps, anonymised" does it in one go. The page is light; "Dark look" at the top right switches it, and the browser keeps your choice.
- **The coloured line says what you may do:** green may be passed on, amber and red stay on this computer. Such a file needs a second yes, and its name says so.
- **Several tables start with what to look at first:** the largest fault of each kind, what it does to a join or a sum, and a button to the column. Below it the map of all tables with the columns that link them, all faults by kind, then each table. A single table opens at once.
- **Each table has four tabs:** Columns as a list or as cards, Links, Rules, and what to look at. Columns that stand out come first, the others below. Nulls and a few very high values stand apart, because they are mostly normal.

  ![The table orders: the columns that stand out first, each with its spread](images/screen-table.png)
- **Click a column to see it from every side:** its figures, spread, frequent values, patterns and lengths of texts, weekdays, hours, months, how often a value comes back, and its rules with other columns.

  ![One column: its figures, spread, weekdays, hours and months](images/screen-profile.png)
- **See how tables and columns are linked:** what a table or one column points to on the left, what points to it on the right, step by step, with the share of rows that find their partner. The linking columns stand in each box. Click a table or a column to go on from there.
- **See the rules as a picture:** what decides stands on the left, what results on the right, with the rule in the box of the result, such as `> ordered_at` in the box of `shipped_at`. For a whole table or for one column. Click a rule to read all of it.

  ![The rules of the table orders as a picture: columns as boxes, lines from what decides to what results](images/screen-rules.png)
- **Follow a made row:** click a customer and see the made orders, payments and tickets that belong to them. The keys fit across the tables.

  ![Made customers, and below them what belongs to the picked one](images/screen-make.png)
- **The check answers table by table:** how alike the made rows are, what differs in plain words, and whether a report on them would give the same answer.

  ![The check: a bar for each table, and the real and the made figure side by side](images/screen-check.png)
- **Each step shows its command,** to copy into a terminal or a script.
- **Results are deleted when you end it** with Ctrl+C. Download what you need: profile, page, rows as CSV, Excel or Parquet, or everything as one zip.

## Two repos
| Repo | Holds | Command |
|---|---|---|
| [crosshire-profile-cli](https://github.com/darshanmeel/crosshire-profile-cli) | the engine: measure, make, check, copy, answer questions. For programs and AI agents | `crosshire-profile` |
| `crosshire-profile` (this one) | the pages and a small local server that starts those commands | `crosshire-profile-ui` |

Installing the UI installs the command too, in one exact version (`pyproject.toml`). For a newer one: change the version there, run the tests, make a release.

## Work on it
```
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```
## Contact
Darshan Singh, [Crosshire](https://crosshire.ch) · darshansingh@crosshire.ch

## Licence
[MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), as you like.
