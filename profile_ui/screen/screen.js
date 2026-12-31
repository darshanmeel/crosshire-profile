"use strict";
// Real values are only drawn: they never go into the address, the console or the store of the browser. The store holds the key of this tab, nothing else.
const STEPS = [["load", "Load"], ["profile", "Profile"], ["make", "Make"], ["check", "Check"]];
let state = { steps: {}, job: null }, view = "load", table = 0, home = true, tab = "Columns", cards = false, only = "", column = null, chosen = null, repeats = false, kind = "", part = {}, page = 0, find = "", all = false, whole = null, asked = 0, key = "", loaded = "", focused = "";
const form = { source: "", tables: "", limit: "", no_header: false, yes: false, anonymize: true, hide: "", keep_values: "", rows: "", times: "", format: "parquet", seed: "1" };
const $ = id => document.getElementById(id), num = n => n == null ? "not known" : Number(n).toLocaleString("en-US"), list = t => t.split(",").map(x => x.trim()).filter(Boolean);
const size = b => b == null ? "" : b < 1048576 ? `${num(Math.ceil(b / 1024))} KB` : `${num(+(b / 1048576).toPrecision(3))} MB`;
const plural = (n, word) => `${num(n)} ${word}${n === 1 ? "" : "s"}`;

function h(tag, more = {}, ...inside) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(more)) k.startsWith("on") ? e.addEventListener(k.slice(2), v) : k in e && k !== "list" ? e[k] = v : v != null && e.setAttribute(k, v);
  e.append(...inside.flat(9).filter(x => x != null && x !== false));
  return e;
}
function drawn(svg) { const e = h("div"); e.innerHTML = svg || ""; return e; }                 // written and escaped by pages.py

async function call(what, x = {}) {
  let r;
  try { r = await fetch("/api/" + what, { method: "POST", headers: { "X-Profile": key, "Content-Type": "application/json" }, body: JSON.stringify({ seen: Object.fromEntries(Object.entries(state.steps).map(([s, d]) => [s, d.number])), ...x }) }); }
  catch { throw Error("The program does not answer. It may have been ended: start it again with crosshire-profile-ui."); }
  const said = await r.json();
  if (r.status === 409) { state = await call("state"); fresh(); setTimeout(() => { draw(said.error); if (running()) follow(); }); }
  if (!r.ok) throw Error(said.error || "That did not work.");
  return said;
}
const fresh = () => { whole = null; table = page = 0; column = null; home = true; tab = "Columns"; only = ""; };
const running = () => state.job && state.job.running;
const result = s => state.steps[s] && state.steps[s].result;

// ---- running a step ----
async function start(step, onward) {
  all = !!onward; view = step;
  if (step === "load" && form.source !== loaded) Object.assign(form, { hide: "", keep_values: "", rows: "", times: "" });          // wishes for other tables
  try {
    state = await call("start", { ...form, step, onward: all, source: form.source, tables: list(form.tables), hide: list(form.hide), keep_values: list(form.keep_values) });
    fresh(); draw(); follow();
  } catch (e) { all = false; draw(e.message); }
}
async function follow() {
  while (running()) {
    await new Promise(r => setTimeout(r, 600));
    try { state = await call("state"); } catch (e) { return draw(e.message); }
    if (running()) band();
  }
  if (state.steps.load) loaded = form.source;
  const job = state.job, next = STEPS[STEPS.findIndex(s => s[0] === job.step) + 1];
  if (all && !job.error && next) return start(next[0], true);
  all = false; draw();
}

// ---- header, label, command ----
const TONE = { "ANONYMISED AND CHECKED": ["good", "✓"], "NOT ANONYMISED": ["warn", "⚠"], "NOT PROVEN": ["warn", "?"], "ANONYMISED, BUT SOME COLUMNS NEED A DECISION": ["warn", "?"], "ANONYMISED, BUT THE CHECK FOUND SOMETHING": ["bad", "✕"] };
function said(s) {
  const r = result(s), n = r && (s === "load" ? r.tables.length : Object.keys(r.tables || r.made || {}).length);
  if (running() && state.job.step === s) return "running";
  if (!r) return "not done yet";
  return s === "load" ? plural(n, "table") : s === "check" ? (r.passed ? "passed" : "read the result") : r.may_be_shared ? "✓ checked" : "⚠ not to be passed on";
}
function steps() {
  $("steps").replaceChildren(...STEPS.map(([s, name], i) => h("button", { "aria-current": s === view ? "step" : null, disabled: running() || i > 0 && !state.steps[STEPS[i - 1][0]], onclick: () => { view = s; page = 0; draw(); } }, h("b", {}, name), h("span", {}, said(s)))));
}
function band() {
  const now = $("now");
  if (running() && now) { now.textContent = state.job.said[state.job.said.length - 1] || "starting"; return; }          // the Stop button stays the same one, so it keeps the focus
  const b = $("band"), r = view === "check" ? result("make") : result(view), job = state.job;
  b.className = "";
  if (running()) return b.replaceChildren(h("b", {}, "RUNNING, NOT CHECKED YET"), h("p", { id: "now" }, job.said[job.said.length - 1] || "starting"), h("button", { onclick: async e => { e.target.disabled = true; all = false; state = await call("stop"); } }, "Stop"));
  if (view === "load" || !r || !r.label) {
    b.replaceChildren(h("p", {}, view === "load" ? "Runs only on this computer. The real rows are read, measured and never shown here." : "Nothing here yet, so there is nothing to pass on."));
    return;
  }
  const [tone, sign] = TONE[r.label.state] || ["warn", "?"], what = view === "profile" ? "This profile" : "These made rows";
  const part = state.steps.profile.part;
  b.className = tone;
  const short = { good: "No real value was found again.", bad: "Do not pass it on. The check found real values: see the places below.", warn: r.label.state === "NOT ANONYMISED" ? "Real values can be inside. It stays on this computer." : "Do not pass it on yet." }[tone];
  const found = (r.label.found || []).slice(0, 60);
  b.replaceChildren(h("b", {}, `${sign} ${r.label.state}`), h("p", {}, `${what}: ${short}`, part ? h("br") : null, part), h("div", { className: "row" }, downloads(r)),
    h("details", { open: tone === "bad" }, h("summary", {}, "What was checked, and what this does not see"), h("p", {}, r.label.text), found.length ? h("ul", {}, found.map(f => h("li", {}, `${f.where}: ${f.values} ${f.text}`))) : null));
}
function downloads(r) {
  const get = { profile: [["profile.json", "Profile"], ["profile.html", "Page"]], make: [["rows.zip", "All rows (zip)"]], check: [["check.html", "Result as a page"], ["all.zip", "Everything (zip)"]] }[view] || [];
  return get.map(([what, name], i) => h("button", { className: r.may_be_shared && i === get.length - 1 ? "go" : "", onclick: () => save({ what }, name, view === "profile" ? "profile" : "make", what === "all.zip") }, (r.may_be_shared ? "Download " : "Save for this computer only: ") + name.replace(/^./, c => r.may_be_shared ? c.toLowerCase() : c)));
}
function save(what, name, step, both) {
  const parts = (both ? ["profile", "make"] : [step]).map(result).filter(Boolean), bad = parts.find(r => !r.may_be_shared), go = async sure => {
    try { const a = h("a", { href: (await call("ready", { ...what, sure })).address, download: "" }); document.body.append(a); a.click(); a.remove(); } catch (e) { draw(e.message); }
  };
  if (!bad) return go(false);
  const d = $("sure");
  d.replaceChildren(h("h2", {}, bad.label.state), h("p", {}, "This file is not to be passed on: not to a colleague without the right to see the real data, not to an AI agent, not by mail."), h("p", { className: "dim" }, "The name of the file will say so."),
    h("div", { className: "row" }, h("button", { autofocus: true, onclick: () => d.close() }, "Cancel"), h("button", { onclick: () => { d.close(); go(true); } }, "Save it on this computer")));
  d.showModal();
}
function command() {
  const c = running() ? state.job.command : state.steps[view] && state.steps[view].command;
  $("command").replaceChildren(...(c ? [h("span", {}, running() ? "Running:" : "Same in a terminal:"), h("code", {}, c), h("button", { onclick: async e => { try { await navigator.clipboard.writeText(c); e.target.textContent = "Copied"; } catch { getSelection().selectAllChildren($("command").querySelector("code")); } } }, "Copy")] : []));
}

// ---- parts of a form ----
const text = (name, label, hint, more = {}) => [h("label", { htmlFor: name }, label, hint ? h("small", {}, " " + hint) : null), h("input", { id: name, value: form[name], autocomplete: "off", spellcheck: false, oninput: e => form[name] = e.target.value, ...more })];
const tick = (name, label) => h("label", { className: "pick" }, h("input", { type: "checkbox", checked: form[name], onchange: e => form[name] = e.target.checked }), label);
const number = { type: "number", min: 1, step: 1 };
const go = (step, name, more) => h("p", { className: "row", style: "margin-top:22px" }, h("button", { className: "go", disabled: running(), onclick: () => start(step) }, name), more);

const VIEWS = {
  async load() {
    const got = result("load"), measured = (result("profile") || {}).tables || {}, sizes = got && got.tables.some(t => t.bytes != null), counted = got && got.tables.some(t => (t.rows ?? measured[t.table]) != null), browse = h("div"), known = h("div");
    const open = async path => {
      try {
        const d = await call("files", { path });
        const take = p => { form.source = p; $("source").value = p; browse.replaceChildren(); $("source").focus(); };
        browse.replaceChildren(h("div", { className: "browse" }, h("div", { className: "row" }, h("b", { className: "mono" }, d.path), h("span", { className: "row" }, d.up && h("button", { onclick: () => open(d.up) }, "Up"), d.tables ? h("button", { className: "go", onclick: () => take(d.path) }, "Take this folder") : null)),
          d.inside.map(f => h("div", { className: "row" }, h("button", { className: "link", onclick: () => f.folder ? open(f.path) : take(f.path) }, f.name + (f.folder ? "/" : "")), h("span", { className: "dim" }, f.folder ? "" : num(Math.ceil(f.bytes / 1024)) + " KB"))),
          d.inside.length ? null : h("p", { className: "dim" }, "No folder and no file with tables here."), d.more ? h("p", {}, `and ${num(d.more)} more`) : null));
      } catch (e) { browse.replaceChildren(h("p", { className: "error" }, e.message)); }
    };
    const connections = async () => {
      try {
        const { names } = await call("connections");
        known.replaceChildren(names.length ? h("div", { className: "browse" }, h("p", { className: "dim" }, "Names only, nothing was contacted. Add /schema behind the name."), names.map(n => h("div", {}, h("button", { className: "link", onclick: () => { form.source = n + "/"; $("source").value = form.source; $("source").focus(); } }, n)))) : h("p", { className: "dim" }, "This computer knows no database connection. The README says where they are looked for."));
      } catch (e) { known.replaceChildren(h("p", { className: "error" }, e.message)); }
    };
    return h("div", { className: got ? "lists" : "form", style: got ? "grid-template-columns:minmax(300px,560px) minmax(0,1fr)" : "" }, h("div", {}, h("h2", {}, "Which tables?"),
      text("source", "File, folder or database connection", "CSV, JSON, Parquet, DuckDB, SQLite, postgres:shop/public"), h("p", { className: "row", style: "margin-top:8px" }, h("button", { onclick: () => open(form.source.startsWith("/") ? form.source.replace(/\/[^/]*\.[^/]*$/, "") : "") }, "Look for files"), h("button", { onclick: connections }, "Show known connections")), browse, known,
      h("details", { open: !!(form.tables || form.limit) }, h("summary", {}, "Only a part, and other options"), text("tables", "Only these tables", "databases only, with commas"), text("limit", "At most about so many rows of each table", "databases only; joins stay", number), tick("no_header", "The CSV files have no line with column names"), tick("yes", "Read more than 5 million rows")),
      h("p", { className: "row", style: "margin-top:22px" }, h("button", { className: got ? "" : "go", onclick: () => start("load") }, got ? "Load again" : "Load tables"))),
      got && h("div", {}, h("h2", {}, plural(got.tables.length, "table")), h("div", { className: "wide" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Table"), sizes && h("th", { className: "n" }, "Size"), counted && h("th", { className: "n" }, "Rows"))), h("tbody", {}, got.tables.map(t => h("tr", {}, h("td", { className: "mono" }, t.table), sizes && h("td", { className: "n" }, size(t.bytes)), counted && h("td", { className: "n" }, num(t.rows ?? measured[t.table]))))))), counted ? null : h("p", { className: "dim" }, "The next step counts the rows."), h("p", { className: "row", style: "margin-top:18px" }, h("button", { className: "go", onclick: () => { form.anonymize = true; start("profile", true); } }, "Do all steps, anonymised"), h("button", { onclick: () => { view = "profile"; draw(); } }, "Step by step"))));
  },

  async profile() {
    if (!result("profile")) return h("div", { className: "form" }, h("h2", {}, "Measure the tables"), h("p", {}, "The profile holds figures, spreads, relations and rules. It is what made rows are made from."), profile_form());
    whole ||= await call("overview");
    const many = whole.tables.length > 1, to = i => { home = i == null; table = i ?? 0; column = chosen = null; draw(); scrollTo(0, 0); };
    const ul = h("ul", { className: "names" }), fill = () => ul.replaceChildren(...whole.tables.map((t, i) => [t, i]).filter(([t]) => t.name.toLowerCase().includes(find)).map(([t, i]) => h("li", {}, h("button", { "aria-current": !home && i === table ? "true" : null, onclick: () => to(i) }, h("span", { className: "mono" }, t.name), h("span", {}, num(t.rows))))));
    fill();
    const beside = page => many ? h("div", { className: "lists" }, h("nav", { "aria-label": "Tables" }, h("ul", { className: "names one" }, h("li", {}, h("button", { "aria-current": home ? "true" : null, onclick: () => to(null) }, h("span", {}, "All tables"), h("span", {}, num(whole.tables.length))))),
      whole.tables.length > 12 && h("input", { value: find, placeholder: "Find a table", "aria-label": "Find a table", oninput: e => { find = e.target.value.toLowerCase(); fill(); } }), ul), page) : page;
    const list_of = (title, lines) => lines.length ? h("details", {}, h("summary", {}, `${title} (${lines.length})`), h("ul", {}, lines.map(x => h("li", {}, x)))) : null;
    const about = h("section", { className: "card" }, h("h4", {}, "About this profile"), list_of("Left out on purpose", whole.left_out), list_of("Columns whose real texts stand in the profile: read through them", whole.shows),
      h("details", {}, h("summary", {}, "Measure again with other options"), h("div", { className: "form" }, profile_form())));
    if (many && home) return beside(all_tables(to, about));
    const d = await call("table", { table }), c = column == null ? null : d.columns[typeof column === "string" ? column = Math.max(0, d.columns.findIndex(x => x.name === column)) : column];
    const pick = i => { column = i; draw(); scrollTo(0, 0); };
    if (c) return beside(column_page(d, c, pick));
    const wrong = whole.faults.filter(f => f.table === d.name), keys = whole.links.filter(l => l.how === "key" && (l.from === d.name || l.to === d.name));
    d.columns.forEach(c => { c.said = [...c.marks, ...wrong.filter(f => !f.normal && KNOWN[f.kind] && f.column && f.column.split(" + ").includes(c.name)).map(f => `${f.share} ${KNOWN[f.kind]}`)]; });
    const odd = d.columns.filter(c => c.said.length), real = wrong.filter(f => !f.normal).length;
    const TABS = [["Columns", d.columns.length], ["Links", keys.length], ["Rules", d.rules.length], ["To look at", real]].filter(([name, n]) => n || name === "Columns" || name === "To look at" && wrong.length);
    if (!TABS.some(x => x[0] === tab)) tab = "Columns";
    const shown = { Columns: () => [h("p", { className: "row" }, ["List", "Cards"].map((x, i) => h("button", { className: "pickone", "aria-pressed": String(cards === !!i), onclick: () => { cards = !!i; draw(); } }, x)), h("span", { className: "dim" }, "Click a column to see it from every side.")), cards ? column_cards(d, pick, odd) : column_list(d, pick, odd)],
      Links: () => links_card(d.name), Rules: () => [rules_card(d.name, d.rules), rule_groups(d.rules)], "To look at": () => h("section", { className: "card" }, fault_groups(wrong, true)) };
    return beside(h("div", {}, h("div", { className: "head" }, h("div", {}, h("h2", { className: "mono" }, d.name), h("p", { className: "dim" }, `${num(d.rows)} rows${d.key ? ", key: " + d.key : ""}. ${real ? plural(real, "fault") : "No fault found"}, ${odd.length} of ${plural(d.columns.length, "column")} stand out.`), d.comment && h("p", {}, d.comment), h("ul", {}, d.facts.map(f => h("li", {}, f)))), d.months ? h("div", { className: "months" }, drawn(d.months), h("p", { className: "dim" }, d.span)) : null),
      h("div", { className: "tabs", role: "group", "aria-label": `What to see of ${d.name}` }, TABS.map(([name, n]) => h("button", { "aria-pressed": String(name === tab), onclick: () => { tab = name; draw(); } }, name, h("span", { className: "dim" }, ` ${num(n)}`)))), shown[tab](), many ? null : about));
  },

  async make() {
    const got = result("make"), options = [h("label", { htmlFor: "size" }, "How many rows"), h("select", { id: "size", onchange: e => { [form.times, form.rows] = e.target.value === "n" ? ["", form.rows || "1000"] : [e.target.value, ""]; draw(); } }, [["", state.steps.profile.part ? "as many as were read" : "as many as the real tables"], ["0.1", "a tenth"], ["2", "twice as many"], ["10", "ten times as many"], ["n", "a number for the biggest table"]].map(([v, t]) => h("option", { value: v, selected: form.rows ? v === "n" : v === form.times }, t))),
      form.rows && text("rows", "Rows of the biggest table", "the others grow with it", number), h("label", { htmlFor: "format" }, "Format"), h("select", { id: "format", onchange: e => form.format = e.target.value }, ["parquet", "csv", "json", "duckdb"].map(f => h("option", { value: f, selected: f === form.format }, f))), text("seed", "Seed", "the same seed gives the same rows", number)];
    if (!got) return h("div", { className: "form" }, h("h2", {}, "Make new rows"), h("p", {}, "They come from the profile alone. When the profile is anonymised, they are then compared with the real tables."), options, go("make", "Make rows"), no_copy());
    const d = await call("rows", { table, page }), last = Math.max(0, Math.ceil(d.there / 50) - 1);
    whole ||= await call("overview");
    const linked = whole.links.some(l => l.how === "key" && l.from !== l.to && [l.from, l.to].includes(d.name)), belongs = h("section", { "aria-live": "polite" });
    const cells = r => r.map(v => h("td", { title: v ?? "", className: v == null ? "dim" : "" }, v ?? "empty")), body = h("tbody", {}, d.rows.map((r, i) => { const tr = h("tr", linked ? { className: "pick", onclick: () => follow_row(i) } : {}, cells(r)); if (linked) tr.firstChild.replaceChildren(h("button", { className: "link mono" }, r[0] ?? "empty")); return tr; }));
    const follow_row = async i => {
      const mine = asked, name = d.rows[i][0] ?? "this row"; [...body.children].forEach((tr, k) => tr.classList.toggle("on", k === i)); belongs.dataset.row = i;
      let said; try { said = (await call("related", { table: d.name, values: Object.fromEntries(d.columns.map((c, k) => [c, d.rows[i][k]])) })).related; } catch (e) { if (mine === asked) belongs.replaceChildren(h("p", { className: "error" }, e.message)); return; }
      if (mine !== asked || belongs.dataset.row !== String(i)) return;
      const some = said.filter(t => t.there), none = said.filter(t => !t.there);
      belongs.replaceChildren(h("h3", {}, "What belongs to ", h("span", { className: "mono" }, name)), h("p", { className: "dim" }, "The keys fit across the made tables, so joins work as they do in the real ones. Click another row to follow it."),
        h("div", { className: "pictures wider" }, some.map(t => h("section", { className: "card" }, h("h4", {}, h("span", { className: "mono" }, t.table), h("span", { className: "dim" }, `${plural(t.there, "row")}, ${t.points ? "" : `${t.over} points to it `}by ${t.by.join(" + ")}`)), h("div", { className: "wide" }, h("table", { className: "rows" }, h("thead", {}, h("tr", {}, t.columns.map(c => h("th", {}, c)))), h("tbody", {}, t.rows.map(r => h("tr", {}, cells(r)))))), t.there > t.rows.length ? h("p", { className: "dim" }, `and ${num(t.there - t.rows.length)} more`) : null))),
        none.length ? h("p", { className: "dim" }, `No row in ${none.map(t => t.table).join(", ")}.`) : "");
    };
    if (linked && d.rows.length) follow_row(0);
    return h("div", { className: "lists" }, h("nav", { "aria-label": "Tables" }, h("ul", { className: "names" }, d.tables.map((t, i) => h("li", {}, h("button", { "aria-current": i === table ? "true" : null, onclick: () => { table = i; page = 0; draw(); } }, h("span", { className: "mono" }, t), h("span", {}, num((got.made || {})[t])))))), h("details", {}, h("summary", {}, "Make other rows"), options, go("make", "Make rows")), no_copy()),
      h("div", {}, h("h2", { className: "mono" }, d.name), h("p", { className: "dim" }, `Made rows ${num(page * 50 + 1)} to ${num(Math.min(d.there, page * 50 + 50))} of ${num(d.there)}`),
        h("p", { className: "row" }, h("button", { disabled: !page, onclick: () => { page--; draw(); } }, "Back"), h("button", { disabled: page >= last, onclick: () => { page++; draw(); } }, "Next"), h("span", { className: "dim" }, "This table as"), ["csv", "parquet", "xlsx"].map(f => h("button", { onclick: () => save({ what: "table", table, as: f }, d.name, "make") }, f === "xlsx" ? "Excel" : f === "csv" ? "CSV" : "Parquet"))),
        likeness(d.name), h("div", { className: "wide tall" }, h("table", { className: "rows" }, h("thead", {}, h("tr", {}, d.columns.map(c => h("th", {}, c)))), body)), belongs));
  },

  async check() {
    const r = result("check");
    if (!r) return h("div", { className: "form" }, h("h2", {}, "Compare made rows with the real tables"), h("p", {}, "How alike are they, and does anything real stand in them?"), go("check", "Compare"));
    whole ||= await call("overview");
    return check_page(r);
  },
};
function headline(r) {
  const all = Object.values(r.summary), n = all.reduce((k, s) => k + s.of, 0), differ = all.reduce((k, s) => k + s.differs, 0);
  return (r.safe_passed ? "No real value or row was found again. " : "NOT SAFE: real values or rows were found again. ")
    + (!n ? "Nothing could be compared for likeness." : differ === n ? `Nothing is alike: all ${num(n)} comparisons differ.` : differ ? `${num(n - differ)} of ${num(n)} comparisons are alike, ${num(differ)} differ${differ === 1 ? "s" : ""}.` : `All ${num(n)} comparisons are alike.`);
}
// --- all tables: how many, how they are linked, what is wrong ---
function all_tables(to, about) {
  const keys = whole.links.filter(l => l.how === "key" && l.from !== l.to), wrong = whole.faults.filter(f => !f.normal), sum = k => whole.tables.reduce((n, t) => n + (t[k] || 0), 0);
  const linked = new Set(keys.flatMap(l => [l.from, l.to])), free = whole.tables.filter(t => !linked.has(t.name));
  const line = t => h("tr", {}, h("td", {}, h("button", { className: "link mono", onclick: () => go_table(t.name) }, t.name)), h("td", { className: "n" }, num(t.rows)), h("td", { className: "n" }, num(t.columns)), h("td", { className: "mono" }, t.key), h("td", { className: "n" }, num(t.rules)), h("td", { className: "n" }, t.faults ? h("span", { className: "mark" }, num(t.faults)) : "0"));
  return h("div", {}, h("h2", {}, `${plural(whole.tables.length, "table")}, ${wrong.length ? plural(wrong.length, "fault") + " to look at" : "no fault found"}`),
    h("dl", { className: "strip whole" }, [["Tables", whole.tables.length], ["Rows", sum("rows")], ["Columns", sum("columns")], ["Links by a key", keys.length], ["Faults", wrong.length]].map(([name, n]) => h("div", {}, h("dt", {}, name), h("dd", {}, num(n))))),
    look_first(wrong),
    keys.length ? h("section", { className: "card links" }, h("h4", {}, "How they are linked"), linked.size > 30 ? h("p", {}, "Too many tables for one picture. Click a table to see what it is linked to.") : table_map(keys),
      h("p", { className: "dim" }, "Lines run from column to column. Amber: some rows point to a row that is not there. Click a table or a column to go there."), free.length ? h("p", {}, "Not linked by a key: ", h("span", { className: "mono" }, free.map(t => t.name).join(", "))) : null) : null,
    h("section", { className: "card" }, h("h4", {}, wrong.length ? `All ${plural(wrong.length, "fault")}, by kind` : "What to look at"), whole.faults.length ? fault_groups(whole.faults) : h("p", {}, "Nothing stands out.")),
    h("section", { className: "card" }, h("h4", {}, "The tables"), h("div", { className: "wide" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Table"), ["Rows", "Columns"].map(x => h("th", { className: "n" }, x)), h("th", {}, "Key"), ["Rules", "Faults"].map(x => h("th", { className: "n" }, x)))), h("tbody", {}, whole.tables.map(line))))), about);
}
// parents on the left, each table as far right as its longest way. A link that closes a circle is left out of the picture
function table_map(keys) {
  const all = keys.flatMap(l => l.pairs.map(([a, b]) => ({ ...l, a, b }))), level = new Map(), depth = (t, way) => { if (level.has(t)) return level.get(t); const n = Math.max(0, ...keys.filter(l => l.from === t && !way.includes(l.to)).map(l => depth(l.to, [...way, t]) + 1)); if (!way.length) level.set(t, n); return n; };
  new Set(all.flatMap(e => [e.from, e.to])).forEach(t => depth(t, []));
  for (const t of level.keys()) if (!keys.some(l => l.from === t)) level.set(t, Math.max(0, Math.min(...keys.filter(l => l.to === t).map(l => level.get(l.from))) - 1));     // beside what points to it
  const info = new Map(whole.tables.map(t => [t.name, t]));
  const map = paint(level, all.filter(e => level.get(e.from) > level.get(e.to)), { bands: false, wide: 180, gap: 46, go: go_table, go_in: (t, c) => go_column(JSON.stringify([t, c])), box: t => ({ title: t, under: `${num(info.get(t)?.rows)} rows`, cls: "by", ...(info.get(t)?.faults ? { pill: plural(info.get(t).faults, "fault"), warn: true } : {}) }) });
  return [map, goes_on(map)];
}
const goes_on = map => { const more = h("p", { className: "dim", hidden: true }, "The picture goes on to the right: scroll it sideways."); setTimeout(() => { more.hidden = map.scrollWidth <= map.clientWidth + 2; }, 30); return more; };
// what goes wrong when nobody repairs it, for each kind of server.py
const HARM = { "Rows point to a row that is not there": "An inner join drops these rows.", "Rows stand twice": "A join or a sum counts them twice.", "A rule is broken in some rows": "All other rows follow it.", "The same value in several spellings": "A GROUP BY counts each spelling on its own.", "Empty text instead of null": "IS NULL does not find them." };
const place_of = f => f.table + (f.column ? "." + f.column : ""), go_fault = f => f.column ? go_column(JSON.stringify([f.table, f.column.split(" + ")[0]])) : go_table(f.table);
function look_first(faults) {
  const first = [...new Set(faults.map(f => f.kind))].map(k => faults.find(f => f.kind === k)).slice(0, 4);          // the server sends the largest share first
  return first.length ? h("section", { className: "card" }, h("h4", {}, "Look at these first"), first.map(f => h("div", { className: "first" }, h("b", {}, f.share), h("div", {}, h("strong", {}, f.kind), h("p", {}, h("span", { className: "mono" }, place_of(f)), ` ${f.text}. ${HARM[f.kind] || ""}`)),
    h("button", { onclick: () => go_fault(f), "aria-label": `Show ${place_of(f)}` }, f.column ? "Show the column" : "Show the table")))) : null;
}
function fault_groups(faults, open) {
  const kinds = [...new Set(faults.map(f => f.kind))].map(k => [k, faults.filter(f => f.kind === k)]).sort((a, b) => a[1][0].normal - b[1][0].normal), top = Math.max(...kinds.map(k => k[1].length));
  const place = f => h("button", { className: "link mono", onclick: () => go_fault(f) }, place_of(f));
  const group = ([k, some]) => h("details", { className: "rule kind", open: !!open && !some[0].normal }, h("summary", {}, h("span", {}, k), h("i", { className: some[0].normal ? "calm" : "", style: `--w:${some.length / top * 100}%` }), h("b", {}, some.length)),
    h("ul", {}, some.map(f => h("li", {}, place(f), ` ${f.share} `, h("span", { className: "dim" }, f.text), f.also.length ? h("details", {}, h("summary", {}, `The same rows most likely break ${plural(f.also.length, "more rule")}`), h("ul", {}, f.also.map(x => h("li", {}, x)))) : null))));
  const normal = kinds.filter(k => k[1][0].normal), real = kinds.filter(k => !k[1][0].normal);
  return [real.length ? real.map(group) : h("p", {}, "No fault found."), normal.length ? [h("h5", {}, "Good to know, mostly normal"), normal.map(group)] : null];
}

// --- the columns of a table: as pictures or as a list ---
// the spread as 24 bars. A few very high or low values would press all others into one bar: then the bars end at 95 % and a line says so
function spread_bars(c) {
  const q = ((c.numbers || c.times || {}).quantiles || []).map(([k, v]) => [k, typeof v === "number" ? v : Date.parse(v)]); if (q.length < 3 || q.some(x => !Number.isFinite(x[1])) || q[0][1] === q.at(-1)[1]) return null;
  const v = k => (q.find(x => x[0] === k) || q.at(-1))[1], low = q[0][1], high = q.at(-1)[1], far = v(.95) > low && high - low > 3 * (v(.95) - low), end = far ? v(.95) : high, bars = Array(24).fill(0);
  q.slice(1).forEach(([k, to], i) => { const [k0, from] = q[i]; for (let m = 0; m < 40; m++) { const x = from + (to - from) * (m + .5) / 40; if (x <= end) bars[Math.min(23, Math.floor((x - low) / (end - low) * 24))] += (k - k0) / 40; } });
  const top = Math.max(...bars), said = x => c.numbers ? figure(x) : new Date(x).toISOString().slice(0, 10);
  return [h("div", { className: "spread", role: "img", "aria-label": `Spread of ${c.name}, ${said(low)} to ${said(high)}` }, bars.map(b => h("i", { style: `height:${b / top * 100}%` }))), h("p", { className: "ends dim" }, h("span", {}, said(low)), h("span", {}, said(end))), far ? h("p", { className: "small" }, `5 % are higher, up to ${said(high)}`) : null];
}
// faults that the marks of a column do not name
const KNOWN = { "Rows point to a row that is not there": "point to no row", "Rows stand twice": "share their key", "A rule is broken in some rows": "break a rule" };
const in_two = (d, odd) => odd.length && odd.length < d.columns.length ? [["Look at these first", odd], [`${plural(d.columns.length - odd.length, "column")} without anything odd`, d.columns.filter(c => !odd.includes(c))]] : [["", d.columns]];
function column_cards(d, pick, odd) {
  const patterns = c => c.text && c.text.patterns && c.text.patterns.length ? [bar_list(c.text.patterns.slice(0, 3)), h("p", { className: "small dim" }, "Shapes: A = a capital, a = a small letter, 9 = a digit")] : null;
  const inside = c => (c.distinct > 12 && spread_bars(c)) || (c.values && c.values.length ? bar_list(c.values.slice(0, 4)) : null) || spread_bars(c) || patterns(c) || h("p", { className: "dim" }, c.words || "No figures.");
  return in_two(d, odd).map(([title, some]) => [title && h("h3", {}, title), h("div", { className: "pictures" }, some.map(c => h("section", { className: "card column", onclick: e => { if (e.target.tagName !== "BUTTON" && !String(getSelection())) pick(d.columns.indexOf(c)); } }, h("h4", {}, h("button", { className: "link mono", onclick: () => pick(d.columns.indexOf(c)) }, c.name), h("span", { className: "dim" }, c.kind)), h("div", {}, inside(c)),
    h("p", { className: "foot" }, h("span", { className: "dim" }, [c.distinct == null ? "" : c.distinct_share === 1 ? "another value in each row" : `${num(c.distinct)} different`, c.nulls && c.nulls < .2 ? `${pct(c.nulls)} empty` : ""].filter(Boolean).join(", ")), c.said.map(m => h("span", { className: "mark" }, m))))))]);
}
const column_list = (d, pick, odd) => h("section", { className: "card" }, h("div", { className: "wide" }, h("table", { className: "columns" }, h("thead", {}, h("tr", {}, ["Column", "Kind"].map(x => h("th", {}, x)), ["Empty", "Different"].map(x => h("th", { className: "n" }, x)), ["Spread", "Lowest to highest", "Most frequent", "Stands out"].map(x => h("th", {}, x)))),
  in_two(d, odd).map(([title, some]) => h("tbody", {}, title && h("tr", { className: "part" }, h("th", { colSpan: 8, scope: "rowgroup" }, title)), some.map(x => { const bars = x.distinct > 12 && spread_bars(x), ends = (x.numbers || x.times || {}).ends, length = x.text && x.text.length; return h("tr", {}, h("td", {}, h("button", { className: "link mono", onclick: () => pick(d.columns.indexOf(x)) }, x.name)), h("td", {}, x.kind), h("td", { className: "n" }, pct(x.nulls)),
    h("td", { className: "n" }, x.distinct == null ? "" : num(x.distinct), h("small", { className: "dim" }, x.distinct_share ? ` ${pct(x.distinct_share)}` : "")), h("td", { className: "mini" }, bars ? [bars[0], bars[2]] : drawn(x.drawing)), h("td", { className: "mono" }, ends ? `${figure(ends[0])} to ${figure(ends[1])}` : length ? h("span", { className: "dim" }, `length ${figure(length.ends[0])}${length.ends[0] === length.ends[1] ? "" : " to " + figure(length.ends[1])}`) : ""),
    h("td", {}, x.values && x.values.length ? [h("span", { className: "mono" }, figure(x.values[0][0])), h("small", { className: "dim" }, " " + pct(x.values[0][1]))] : ""), h("td", {}, x.said.map(m => h("span", { className: "mark" }, m)))); }))))));

// --- check: table by table, then what differs, in plain words ---
const WORDS = { "length of the text": "texts are longer or shorter", "spread": "values lie elsewhere", "outside of the real range": "share of rows below the lowest or above the highest real value", "shares by hour": "other hours of the day", "shares by weekday": "other days of the week", "shares of the values": "values are not as frequent as in the real table", "share of nulls": "share of empty rows",
  "rank correlation": "how closely the two rise and fall together, 1 is always", "level of the number by category": "how much the number depends on the other column", "strength of the dependence": "how strongly one depends on the other, 1 is fully", "rows by month": "other months have many or few rows" };
const table_of = x => x.table.split(", ")[0];
const usual = x => x.measure === "length of the text" && whole.made_up.includes(`${x.table}.${[x.columns].flat()[0]}`);
const alike_of = (r, t) => { const mine = r.alike.filter(x => table_of(x) === t), n = w => mine.filter(x => x.word === w).length; return { all: mine.length, very: n("very close"), close: n("close"), differs: n("differs") }; };
const alike_bar = a => h("span", { className: "alike", role: "img", "aria-label": `${a.very} very close, ${a.close} close, ${a.differs} clearly different` }, [["very", a.very], ["close", a.close], ["differs", a.differs]].filter(x => x[1]).map(([w, n]) => h("i", { className: w, style: `flex:${n}` })));
function likeness(t) {
  const r = result("check"), a = r && alike_of(r, t);
  return h("p", { className: "row" }, a && a.all ? [h("span", {}, `${num(a.all - a.differs)} of ${num(a.all)} comparisons with the real table are alike.`), h("button", { className: "link", onclick: () => { view = "check"; only = t; draw(); scrollTo(0, 0); } }, a.differs ? `See the ${num(a.differs)} that differ` : "See the comparison")] : h("button", { className: "link", onclick: () => { view = "check"; draw(); } }, "Compare with the real tables"));
}
function check_page(r) {
  const names = Object.keys(r.tables), bad = r.safe.filter(x => x.passed === false), differ = r.alike.filter(x => x.word === "differs").sort((a, b) => b.must - a.must || (b.distance || 0) - (a.distance || 0)), expected = differ.filter(usual);
  if (!names.includes(only)) only = "";
  const look = differ.filter(x => !usual(x) && (!only || table_of(x) === only)), show = x => x == null ? "" : typeof x === "number" ? (Math.abs(x) >= 100 ? num(Math.round(x)) : +x.toPrecision(3)) : String(x);
  const share = x => x.group === "rules" || /share|range/.test(x.measure), two = x => typeof x.real === "number" && typeof x.made === "number";
  const pair = x => { const top = Math.max(Math.abs(x.real), Math.abs(x.made), 1e-9), as = v => share(x) ? pct(v) || "0 %" : show(v), bar = (word, v) => [h("span", {}, word), h("i", { className: word, style: `--w:${Math.abs(v) / top * 100}%` }), h("span", { className: "mono" }, as(v))];
    return h("div", { className: "pair" }, h("div", {}, h("b", { className: "mono" }, [x.columns].flat().length ? `${table_of(x)}.${[x.columns].flat().join(" and ")}` : x.table), h("p", { className: "dim" }, x.text ? `share of rows where this holds: ${x.text}` : WORDS[x.measure] || x.measure)),
      h("div", { className: "sides" }, two(x) ? [bar("real", x.real), bar("made", x.made)] : [h("span", {}, "apart"), h("i", { className: "made", style: `--w:${Math.min(1, x.distance || 0) * 100}%` }), h("span", { className: "mono" }, show(x.distance))])); };
  const few = (some, draw_one, n) => [some.slice(0, n).map(draw_one), some.length > n ? h("details", { className: "more" }, h("summary", {}, `${some.length - n} more`), some.slice(n).map(draw_one)) : null];
  const line = t => { const a = alike_of(r, t); return h("tr", { className: t === only ? "on" : "" }, h("td", {}, h("button", { className: "link mono", "aria-pressed": String(t === only), onclick: () => { only = only === t ? "" : t; draw(); } }, t)), h("td", { className: "fill" }, alike_bar(a)), h("td", { className: "n" }, num(a.all)), h("td", { className: "n" }, num(a.differs))); };
  const some = v => v.slice(0, 5).map(show).join(", ") + (v.length > 5 ? " …" : ""), asked_both = [...(r.useful || [])].sort((a, b) => (b.word === "differs") - (a.word === "differs")).filter(u => !only || u.table === only), good = asked_both.filter(u => u.word !== "differs").length;
  const usual_here = expected.filter(x => !only || table_of(x) === only).length, answers = asked_both.length - good;
  const whom = `${only ? only + ": " : ""}${[look.length && `${num(look.length)} worth a look`, usual_here && `${num(usual_here)} expected, because names and texts are made up`, answers && `${plural(answers, "answer")} of a report`].filter(Boolean).join(", ") || "nothing differs clearly"}.`;
  const question = u => h("div", { className: "asked" }, h("div", {}, h("b", { className: "mono" }, u.table), " ", u.question, u.sql ? h("details", {}, h("summary", {}, "SQL"), h("pre", {}, u.sql)) : null), h("dl", {}, h("dt", {}, "real"), h("dd", { className: "mono" }, some(u.real)), h("dt", {}, "made"), h("dd", { className: "mono" }, some(u.made))), h("span", { className: u.word === "differs" ? "mark" : "mark fine" }, u.word));
  return h("div", {}, h("h2", {}, headline(r)), h("p", { className: "dim" }, whom),
    bad.length ? h("section", { className: "card" }, h("h4", {}, "Found again"), h("ul", {}, bad.map(x => h("li", {}, x.text)))) : null,
    h("div", { className: "two even" }, h("section", { className: "card" }, h("h4", {}, "Table by table"), h("div", { className: "wide" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Table"), h("th", {}, "How alike"), h("th", { className: "n" }, "Compared"), h("th", { className: "n" }, "Differ"))), h("tbody", {}, names.map(line)))),
        h("p", { className: "legend" }, [["very", "very close"], ["close", "close"], ["differs", "clearly different"]].map(([w, t]) => h("span", {}, h("i", { className: w }), t))), h("p", { className: "dim" }, "Click a table to see only its differences.")),
      h("section", { className: "card" }, h("h4", {}, only ? `Worth a look in ${only}` : "Worth a look", h("span", { className: "dim" }, num(look.length)), only ? h("button", { className: "link", onclick: () => { only = ""; draw(); } }, "all tables") : null), look.length ? few(look, pair, 5) : h("p", {}, "Nothing differs clearly."),
        look.some(x => !two(x)) ? h("p", { className: "dim" }, "Apart: 0 is the same, 1 is nothing in common.") : null)),
    asked_both.length ? h("section", { className: "card" }, h("h4", {}, `Would a report on the made rows be right? ${num(good)} of ${num(asked_both.length)} answers are close`), h("p", { className: "dim" }, "The same questions, asked to the real and to the made tables."), few(asked_both, question, 6)) : null,
    expected.length || (r.not_kept || []).length || (r.lost || []).length ? h("section", { className: "card" }, h("h4", {}, "Expected"), expected.length ? h("p", {}, "Names, mails and free texts are made up, so their length differs: ", h("span", { className: "mono" }, expected.map(x => `${x.table}.${[x.columns].flat()[0]}`).join(", "))) : null,
      [["What made rows never keep", r.not_kept], ["Left out, because only a few rows or persons stand behind it", r.lost]].filter(x => (x[1] || []).length).map(([title, all]) => h("details", {}, h("summary", {}, `${title} (${all.length})`), h("ul", {}, all.map(x => h("li", {}, String(x))))))) : null,
    go("check", "Compare again"));
}
// --- rules: short lines in groups, figures behind a click ---
const GROUPS = [["Sums and calculations", ["sum", "cases", "running total"]], ["Links to other tables", ["relation", "key", "values agree"]], ["One column decides another", ["same", "one thing", "rule", "limit", "always", "null when", "nulls together", "never together", "nulls by category"]],
  ["Order and time", ["order", "sequence", "over time", "season", "weekday", "hour", "peak day", "change", "time by category"]], ["Columns that move together", ["correlation", "two categories", "number by category", "band"]], ["Values that stand out", ["spike", "ending"]]];
const grouped = rules => { const known = GROUPS.flatMap(g => g[1]); return [...GROUPS, ["Others", null]].map(([title, sorts]) => [title, rules.filter(r => sorts ? sorts.includes(r.sort) : !known.includes(r.sort))]).filter(g => g[1].length); };
const with_names = r => { const names = [...new Set(r.columns.flatMap(c => [c, c.slice(c.lastIndexOf(".") + 1)]))].sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return r.text.split(new RegExp(`(?<![\\w.'])(${names.join("|")})(?![\\w'])`)).map((x, i) => i % 2 ? h("code", {}, x) : x); };
// "by city: 'Berlin' 5.75 on average (12 % have none), 'Hamburg' …" becomes a title and a list of its parts
const pieces = text => text.split("; ").map(x => { const [, title, rest] = x.match(/^(.{0,140}?): (?=.*, )(.*)$/) || [null, "", x], all = rest.split(/, (?=(?:[^']*'[^']*')*[^']*$)/); return all.length > 1 ? h("div", { className: "piece" }, title && h("p", { className: "dim" }, title), h("ul", { className: "chips" }, all.map(a => h("li", {}, a)))) : h("p", { className: "dim" }, x); });
const rule = r => r.details.length ? h("details", { className: "rule" }, h("summary", {}, with_names(r)), r.details.flatMap(pieces)) : h("p", { className: "rule" }, with_names(r));
const rule_groups = (rules, most = 6) => h("div", { className: "cards" }, grouped(rules).map(([title, some]) => h("section", { className: "card" }, h("h4", {}, title, h("span", { className: "dim" }, plural(some.length, "rule"))), some.slice(0, most).map(rule),
  some.length > most ? h("details", { className: "more" }, h("summary", {}, `${some.length - most} more: ${title.toLowerCase()}`), some.slice(most).map(rule)) : null)));

// --- links: the picked table or column in the middle, what it points to on the left, what points to it on the right ---
const TALL = 58, LANE = 18;
const steps_of = (n, word) => `${n} STEP${n === 1 ? "" : "S"} ${word}`;
// {id: level}: below 0 what the start points to, above 0 what points to it. The longest way counts, so that a line always leads outwards
function levels(start, edges, most) {
  const level = new Map([[start, 0]]);
  for (const side of [-1, 1]) {
    const next = id => edges.filter(e => (side < 0 ? e.from : e.to) === id).map(e => side < 0 ? e.to : e.from), mine = new Map([[start, 0]]);
    const walk = (id, far, way) => { if (far > most || way.length > 12) return; for (const n of next(id)) if (!way.includes(n) && n !== start && (mine.get(n) ?? 0) < far) { mine.set(n, far); walk(n, far + 1, [...way, n]); } };
    walk(start, 1, [start]);
    mine.forEach((far, id) => { if (!level.has(id)) level.set(id, side * far); });
  }
  return level;
}
function graph(start, edges, box, go, go_in) {
  let most = 6, level = levels(start, edges, most);
  while (level.size > 30 && most > 1) level = levels(start, edges, --most);
  return paint(level, edges.filter(e => level.has(e.from) && level.has(e.to) && level.get(e.from) > level.get(e.to)), { box, go, go_in });
}
// boxes in columns by level, lines from the right side of e.to to the left side of e.from. In a box one row for each e.a and e.b
function paint(level, seen, { box, go, go_in, row = c => c, wide: BOX = 200, gap = 100, line: ROW = 24, heads = true, bands = heads }) {
  const STEP = BOX + gap, top = bands ? 64 : 14, low = Math.min(...level.values()), high = Math.max(...level.values());
  // a line over several steps gets a free lane in each column that it passes
  const slots = new Map(); for (let l = low; l <= high; l++) slots.set(l, []);
  const inside = new Map([...level.keys()].map(id => [id, []]));           // the columns of a box that a line ends at
  for (const e of [...seen].sort((a, b) => (a.how === "key" ? 0 : 1) - (b.how === "key" ? 0 : 1))) for (const [id, c] of [[e.to, e.b], [e.from, e.a]]) if (c != null && !inside.get(id).includes(c)) inside.get(id).push(c);
  const height = id => TALL + (inside.get(id).length ? inside.get(id).length * ROW + 14 : 0);
  level.forEach((l, id) => slots.get(l).push({ id, tall: height(id) + 26 }));
  const ways = seen.map((e, i) => { const way = [e.to]; for (let l = level.get(e.to) + 1; l < level.get(e.from); l++) { const lane = { id: `${i}@${l}`, tall: LANE }; slots.get(l).push(lane); way.push(lane.id); } way.push(e.from); return way; });
  const middle = new Map(), all = Math.max(...[...slots.values()].map(s => s.reduce((a, x) => a + x.tall, 0)));
  for (const l of [...slots.keys()].sort((a, b) => Math.abs(a) - Math.abs(b))) {
    const near = x => { const ys = ways.flatMap(w => { const k = w.indexOf(x.id); return k < 0 ? [] : [w[k - 1], w[k + 1]].filter(n => middle.has(n)).map(n => middle.get(n)); }); return ys.length ? ys.reduce((a, b) => a + b) / ys.length : 0; };
    const some = slots.get(l).map(x => [near(x), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    let y = top + (all - some.reduce((a, x) => a + x.tall, 0)) / 2;
    for (const x of some) { middle.set(x.id, y + x.tall / 2); y += x.tall; }
  }
  const wide = (high - low) * STEP + BOX + 40, tall = all + top + 12, left = l => 20 + (l - low) * STEP;
  const source = e => e.to + "\n" + (e.b || ""), track = new Map([...new Set(seen.map(source))].map((s, i) => [s, (i % 7 - 3) * gap * .09]));      // lines of different columns never share an upright
  const port = (id, c) => middle.get(id) + (c != null && inside.has(id) ? TALL + (inside.get(id).indexOf(c) + .5) * ROW - height(id) / 2 : 0);
  const line = (way, e) => { let l = level.get(e.to), x = left(l) + BOX, y = port(e.to, e.b), out = `M${x},${y}`;
    for (const id of way.slice(1)) { l++; const to = id === e.from ? port(id, e.a) : middle.get(id), turn = x + (STEP - BOX) / 2 + track.get(source(e)), r = Math.min(8, Math.abs(to - y) / 2), s = Math.sign(to - y);
      out += r ? `H${turn - r}Q${turn},${y} ${turn},${y + s * r}V${to - s * r}Q${turn},${to} ${turn + r},${to}H${left(l)}` : `H${left(l)}`; x = left(l) + BOX; y = to; if (id !== e.from) out += `H${x}`; }
    return `<path d="${out}"${e.rule == null ? "" : ` data-r="${e.rule}"`} class="${e.how === "key" ? "" : "same"}${e.missing > 0 ? " gone" : ""}"/>`; };
  const band = (from, to, cls, head) => from > to || !bands ? null : h("div", { className: `band ${cls}`, style: `left:${left(from) - 10}px;width:${(to - from) * STEP + BOX + 20}px;height:${tall}px` }, h("b", {}, head),
    Array.from({ length: to - from + 1 }, (_, k) => from + k).map(l => h("span", { style: `left:${left(l) - left(from) + 10}px;width:${BOX}px` }, l ? steps_of(Math.abs(l), "AWAY") : "PICKED")));
  const count = side => [...level.values()].filter(l => l * side > 0).length;
  return h("div", { className: "wide map" }, h("div", { style: `width:${wide}px;height:${tall}px` }, band(low, -1, "to", `POINTS TO \u00b7 ${count(-1)}`), band(0, 0, "me", "THIS ONE"), band(1, high, "by", `POINTED TO BY \u00b7 ${count(1)}`),
    drawn(`<svg width="${wide}" height="${tall}" viewBox="0 0 ${wide} ${tall}" aria-hidden="true">${ways.map((w, i) => line(w, seen[i])).join("")}</svg>`),
    [...level].map(([id, l]) => { const { title, under, pill, warn, cls } = box(id, seen); return h("div", { className: `box ${cls || (l < 0 ? "to" : l ? "by" : "me")}`, style: `left:${left(l)}px;top:${middle.get(id) - height(id) / 2}px;width:${BOX}px;height:${height(id)}px` },
      h("button", { className: "name", title: `${title}, ${under}`, onclick: () => (l || !bands) && go(id) }, h("span", { className: "mono" }, title), h("small", {}, under)),
      inside.get(id).map(c => h("button", { className: `col${heads ? " mono" : " said"}`, "data-r": heads ? null : c, title: heads ? `${title}.${c}` : row(c), onclick: () => go_in(id, c) }, heads ? row(c) : h("span", {}, row(c)))), pill && h("em", { className: warn ? "warn" : "" }, pill)); })));
}
const lines_key = () => h("p", { className: "dim" }, "Solid line: a key. Dashed line: the same value, repeated in the other table. Amber: some rows point to a row that is not there. Click a table or a column to go there.");
const go_table = name => { home = false; table = whole.tables.findIndex(t => t.name === name); column = chosen = null; draw(); scrollTo(0, 0); };
const go_column = id => { home = false; const [t, c] = JSON.parse(id); table = whole.tables.findIndex(x => x.name === t); column = c; chosen = null; draw(); scrollTo(0, 0); };
const pill_of = (id, seen) => { const mine = seen.filter(e => e.from === id && e.how === "key"), worst = Math.max(0, ...mine.map(e => e.missing)); return !mine.length ? {} : worst ? { pill: `${pct(worst)} missing`, warn: true } : { pill: "all found" }; };
const column_edges = () => whole.links.flatMap(l => l.pairs.map(([a, b]) => ({ ...l, from: JSON.stringify([l.from, a]), to: JSON.stringify([l.to, b]) })));
const table_edges = () => whole.links.filter(l => (repeats || l.how === "key") && l.from !== l.to).flatMap(l => l.pairs.map(([a, b]) => ({ ...l, a, b })));
const column_graph = (t, c) => graph(JSON.stringify([t, c]), column_edges(), (id, seen) => { const [a, b] = JSON.parse(id); return { title: b, under: a, ...pill_of(id, seen) }; }, go_column);
// each way from the picked column outwards, step by step
function hops(t, c) {
  const start = JSON.stringify([t, c]), edges = column_edges(), rows = [];
  const walk = (id, side, way, used) => { for (const e of edges.filter(e => (side < 0 ? e.from : e.to) === id)) { const n = side < 0 ? e.to : e.from; if (way.includes(n) || rows.length > 60) continue; rows.push([side, [...way, n], [...used, e]]); walk(n, side, [...way, n], [...used, e]); } };
  walk(start, -1, [start], []); walk(start, 1, [start], []);
  const chip = id => h("button", { className: `step mono${id === start ? " me" : ""}`, onclick: () => id !== start && go_column(id) }, JSON.parse(id).join("."));
  return h("div", { className: "wide" }, h("table", {}, h("thead", {}, h("tr", {}, ["Way", "Steps", "Path", "How", "Found"].map(x => h("th", {}, x)))), h("tbody", {}, rows.map(([side, way, used]) => h("tr", {}, h("td", { className: side < 0 ? "to" : "by" }, side < 0 ? "\u2190 points to" : "\u2192 pointed to by"), h("td", {}, String(used.length)),
    h("td", {}, (side < 0 ? [...way].reverse() : way).flatMap((id, i) => i ? [" \u203a ", chip(id)] : [chip(id)])), h("td", {}, [...new Set(used.map(e => e.how === "key" ? "key" : "same value"))].join(", then ")), h("td", {}, used.map(e => pct(e.found)).join(", then ")))))));
}
function links_card(t) {
  const mine = whole.links.filter(l => l.from === t || l.to === t), keys = mine.filter(l => l.how === "key"); if (!mine.length) return null;
  const columns = [...new Set(mine.flatMap(l => l.pairs.flatMap(([a, b]) => [l.from === t && a, l.to === t && b].filter(Boolean))))];
  if (!columns.includes(chosen)) chosen = null;
  const chip = (c, word) => h("button", { className: "pickone mono", "aria-pressed": String(chosen === c), onclick: () => { const y = scrollY; chosen = c; draw(); requestAnimationFrame(() => setTimeout(() => scrollTo(0, y), 60)); } }, word || c);
  const names = (table, columns) => h("span", { className: "mono" }, `${table}.${columns.join(" + ")}`);
  return h("section", { className: "card links" }, h("h4", {}, chosen ? `Where ${t}.${chosen} points to, and what points to it` : `How ${t} is linked`), h("p", { className: "row way" }, "Follow", chip(null, "the whole table"), columns.map(c => chip(c))), !chosen && mine.length > keys.length ? h("p", {}, h("label", {}, h("input", { type: "checkbox", checked: repeats, onchange: e => { const y = scrollY; repeats = e.target.checked; draw(); setTimeout(() => scrollTo(0, y), 80); } }), " Also columns that repeat a value of the other table")) : null,
    chosen ? [column_graph(t, chosen), lines_key(), hops(t, chosen)] : [keys.length ? graph(t, table_edges(), (id, seen) => ({ title: id, under: `${num(whole.tables.find(x => x.name === id)?.rows)} rows`, ...pill_of(id, seen) }), go_table, (t, c) => go_column(JSON.stringify([t, c]))) : null, lines_key(),
      keys.length ? h("div", { className: "wide" }, h("table", {}, h("thead", {}, h("tr", {}, ["Column", "Points to", "Found", "Missing", "Empty", "Rows for each"].map(x => h("th", {}, x)))), h("tbody", {}, keys.map(l => h("tr", {}, h("td", {}, names(l.from, l.pairs.map(p => p[0]))), h("td", {}, names(l.to, l.pairs.map(p => p[1]))), h("td", {}, pct(l.found)),
        h("td", {}, l.missing ? h("span", { className: "mark" }, pct(l.missing)) : "0 %"), h("td", {}, pct(l.empty)), h("td", {}, l.many[1] == null ? "" : `usually ${figure(l.many[0])}, at most ${figure(Math.round(l.many[1]))}`)))))) : null]);
}
const column_links = (t, c) => whole.links.some(l => l.pairs.some(([a, b]) => l.from === t && a === c || l.to === t && b === c)) ? h("section", { className: "card links" }, h("h4", {}, `Where ${c} points to, and what points to it`), column_graph(t, c), lines_key(), hops(t, c)) : null;

// --- rules as a picture: from the columns that decide to the column that results, the rule stands in the box of the result ---
const BOTH = ["two categories", "correlation", "never together", "nulls together", "one thing"];
const FIRST = 10;
// one entry for each set of columns: {to, from, both, rules}
function flows(rules) {
  const all = new Map();
  for (const r of rules) {
    if (new Set(r.columns).size < 2 || ["relation", "key", "values agree"].includes(r.sort)) continue;
    const [a, b, ...more] = r.columns, [to, from] = r.sort === "order" || r.sort === "same" ? [b, [a, ...more]] : [a, [b, ...more]], both = BOTH.includes(r.sort), key = JSON.stringify([to, from, both]);
    if (!all.has(key)) all.set(key, { to, from: [...new Set(from)].filter(c => c !== to), both, rules: [] });
    all.get(key).rules.push(r);
  }
  return [...all.values()];
}
function rules_card(t, rules, column) {
  const kinds = grouped(rules).map(([title, some]) => [title, flows(some)]).filter(k => k[1].length); if (!kinds.length) return null;
  const [title, every] = kinds.find(k => k[0] === kind) || kinds[0], here = `${t}.${column || ""} ${title}`, at = part[here] || 0, some = every.slice(at, at + FIRST);
  const again = change => { const y = scrollY; change(); draw(); setTimeout(() => scrollTo(0, y), 80); };
  // a rule that would close a circle gets its result as a second box further right
  const out = new Map(), edges = [], reaches = (a, b) => a === b || (out.get(a) || []).some(n => reaches(n, b));
  some.forEach((f, i) => { let to = f.to; while (f.from.some(c => reaches(to, c))) to += " "; for (const c of f.from) { out.set(c, [...(out.get(c) || []), to]); edges.push({ to: c, from: to, a: i, how: f.both ? "same" : "key", rule: i }); } });
  const level = new Map(), depth = id => { if (!level.has(id)) level.set(id, Math.max(0, ...edges.filter(e => e.from === id).map(e => depth(e.to) + 1))); return level.get(id); };
  edges.forEach(e => depth(e.from));
  edges.map(e => e.to).filter(id => !edges.some(e => e.from === id)).forEach(id => level.set(id, Math.min(...edges.filter(e => e.to === id).map(e => level.get(e.from))) - 1));    // beside what it decides
  const parts = id => { const c = id.trim(), i = c.lastIndexOf("."); return [c.slice(0, i), c.slice(i + 1)]; };
  // the rule as its result would say it: "tax and total rise together: rank correlation 1.00, very strong" is "rises with total (1.00)" in the box of tax
  const said = i => { const { to, rules } = some[i], name = parts(to)[1]; let text = rules[0].text.replaceAll(`${t}.`, "");
    const own = [to, name].find(x => text.startsWith(x + " ")); if (own) text = text.slice(own.length + 1);
    for (const [form, short] of [[/^(\S+) (<=?) (\S+)(.*)$/, (all, a, sign, b, rest) => ![to, name].includes(b) ? all : `${sign.replace("<", ">")} ${a}${rest.replace(/ \(in the other.*/, "")}`], [/^and (.+) rise together: rank correlation (\S+),.*/, "rises with $1 ($2)"], [/^and (.+) go in opposite directions: rank correlation (\S+),.*/, "falls when $1 rises ($2)"],
      [/^and (.+) depend on each other \(strength (\S+) of 1\)/, "goes with $1 (strength $2)"], [/^(.+) decides [^:]+: one .+?( \([\d.]+ %\))?$/, "one value for each $1$2"], [/^depends on (.+): it explains (\S+ %).*/, "depends on $1 ($2)"], [/^from (\S+) on, the share of (.+) in \S+ is (.+), before (.+)$/, "$2: $3 from $1 on, $4 before"], [/^the share of (.+) in \S+ changes with ([^:]+):.*/, "share of $1 changes with $2"], [/ \(up to [\d.]+ apart\)/, ""], [/; on the other side.*/, ""]]) text = text.replace(form, short);
    return text.replace(/ %/g, "\u00a0%") + (rules.length > 1 ? ` (+${rules.length - 1} more)` : ""); };
  const full = h("div", { className: "full", "aria-live": "polite" }, h("p", { className: "dim" }, "Click a rule in a box to read all of it here."));
  const show = i => { full.replaceChildren(...some[i].rules.map(r => { const e = rule(r); if (e.open === false) e.open = true; return e; })); mark(i, true); };
  const map = paint(level, edges, { wide: 230, gap: 72, line: 42, heads: false, row: said, go: id => go_column(JSON.stringify(parts(id))), go_in: (_, i) => show(i),
    box: id => { const [table, name] = parts(id); return { title: name, under: table, cls: column === name && table === t ? "me" : table === t ? "by" : "to" }; } });
  let kept = null;
  const mark = (i, keep) => { if (keep) kept = i; const on = i ?? kept; map.classList.toggle("picked", on != null); map.querySelectorAll("[data-r]").forEach(e => e.classList.toggle("on", on != null && e.dataset.r === String(on))); };
  map.querySelectorAll("button[data-r]").forEach(e => { e.addEventListener("mouseenter", () => mark(e.dataset.r)); e.addEventListener("mouseleave", () => mark(null)); });
  const more = goes_on(map);
  return h("section", { className: "card links rulemap" }, h("h4", {}, `Rules of ${column || t} as a picture`), h("p", { className: "row way" }, "Show", kinds.map(([k, f]) => h("button", { className: "pickone", "aria-pressed": String(k === title), onclick: () => again(() => { kind = k; }) }, `${k} (${f.length})`))),
    map, more, h("p", { className: "dim" }, "From left to right: what decides, then what results. Dashed: they go together, neither decides. ", h("span", {}, `Amber box: a column of another table. Click a column to go there.`)), full,
    every.length > FIRST ? h("p", { className: "row way" }, h("button", { disabled: !at, onclick: () => again(() => { part[here] = at - FIRST; }) }, "Back"), h("button", { disabled: at + FIRST >= every.length, onclick: () => again(() => { part[here] = at + FIRST; }) }, `Next ${FIRST}`), `${at + 1} to ${Math.min(at + FIRST, every.length)} of ${every.length}, strongest first`) : null);
}

// --- one column, seen from every side ---
const pct = x => x == null ? "" : x > 0 && x < .001 ? "< 0.1 %" : +(x * 100).toPrecision(x >= .1 ? 3 : 2) + " %";
const figure = x => x == null ? "" : typeof x === "number" ? (Math.abs(x) >= 1000 ? num(Math.round(x)) : +x.toPrecision(4)) : String(x).replace("T", " ");
const card = (title, hint, ...inside) => h("section", { className: "card" }, h("h4", {}, title, hint && h("span", { className: "dim" }, hint)), inside);
function bar_list(rows, most = 12) {
  const top = Math.max(...rows.map(r => r[1] || 0), 0) || 1;
  const line = ([name, share, note]) => h("div", { className: "bar" }, h("span", { className: "mono", title: String(name) }, name === "" ? "(empty)" : String(name)), h("i", { style: `--w:${(share || 0) / top * 100}%` }), h("span", {}, note || pct(share)));
  return [h("div", { className: "bars" }, rows.slice(0, most).map(line)), rows.length > most ? h("details", { className: "more" }, h("summary", {}, `${rows.length - most} more`), h("div", { className: "bars" }, rows.slice(most).map(line))) : null];
}
const at = (spread, q) => (spread && spread.quantiles || []).find(x => x[0] === q)?.[1];
const big = svg => { const box = drawn(svg), e = box && (box.matches?.("svg") ? box : box.querySelector?.("svg")); if (e) { e.setAttribute("preserveAspectRatio", "none"); e.classList.add("big"); } return box; };
const POINTS = [[.01, "1 %"], [.05, "5 %"], [.1, "10 %"], [.2, "20 %"], [.3, "30 %"], [.4, "40 %"], [.5, "half"], [.6, "60 %"], [.7, "70 %"], [.8, "80 %"], [.9, "90 %"], [.95, "95 %"], [.99, "99 %"]];
const as_table = spread => h("details", { className: "more" }, h("summary", {}, "As a table"), h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "So many rows"), h("th", { className: "n" }, "lie at or below"))), h("tbody", {}, POINTS.filter(p => at(spread, p[0]) != null).map(([q, name]) => h("tr", {}, h("td", {}, name), h("td", { className: "n mono" }, figure(at(spread, q))))))));
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function column_page(d, c, pick) {
  const all = d.columns, i = all.indexOf(c), n = c.numbers, t = c.times, x = c.text, filled = c.nulls == null ? null : Math.round(d.rows * (1 - c.nulls)), mine = d.rules.filter(about(d, c));
  const strip = [["Rows", num(d.rows)], ["Empty", pct(c.nulls), c.empty ? `and ${pct(c.empty)} blank texts` : ""], ["Different", c.distinct == null ? "not known" : num(c.distinct), c.distinct_share ? `${pct(c.distinct_share)} of the filled rows` : ""]];
  if (c.values && c.values.length) strip.push(["Most frequent", figure(c.values[0][0]), pct(c.values[0][1])]);
  if (n) strip.push(["Lowest", figure(n.ends[0])], ["Median", figure(at(n, .5))], ["Highest", figure(n.ends[1])], ["Zero", pct(n.zero)], ["Negative", pct(n.negative)], ["Decimals", n.integer ? "whole numbers" : figure(n.decimals), n.step ? `in steps of ${figure(n.step)}` : ""]);
  if (t && t.ends) strip.push(["First", figure(t.ends[0])], ["Middle", figure(at(t, .5))], ["Last", figure(t.ends[1])], ["Exact to the", t.grain || ""]);
  if (x && x.length) strip.push(["Length", `${figure(x.length.ends[0])} to ${figure(x.length.ends[1])}`, `usually ${figure(at(x.length, .5))}`], ["Spellings", x.other_spelling ? pct(x.other_spelling) : "one per value", x.other_spelling ? "written in another way" : ""]);
  const left = [], right = [], quarter = t && t.month && [0, 3, 6, 9].map(q => [`${MONTHS[q]} to ${MONTHS[q + 2]}`, t.month.slice(q, q + 3).reduce((a, b) => a + (b || 0), 0)]);
  if (n || t && t.quantiles) left.push(card("Spread", "rows from the lowest to the highest value", big(c.big), h("p", { className: "ends dim" }, [.01, .5, .99].map((q, k) => h("span", {}, ["1 % lie below ", "half below ", "99 % below "][k], h("b", {}, figure(at(n || t, q)))))), as_table(n || t)));
  if (c.values && c.values.length) left.push(card("Values", !c.values_hidden ? `all ${num(c.distinct)}` : `${num(c.values.length)} of ${num(c.distinct)}, the frequent ones`, bar_list([...c.values, ...(c.values_hidden ? [["others", c.values_hidden]] : [])])));
  if (t && t.weekday) left.push(card("Day of the week", "", bar_list(t.weekday.map((s, k) => [DAYS[k], s]))));
  if (t && t.hour) left.push(card("Hour of the day", `most at ${t.hour.indexOf(Math.max(...t.hour))}:00`, h("div", { className: "hours", role: "img", "aria-label": t.hour.map((s, k) => `${k}:00 ${pct(s)}`).join(", ") }, t.hour.map((s, k) => h("div", { title: `${k}:00, ${pct(s)}` }, h("i", { style: `height:${s / Math.max(...t.hour) * 100}%` }), h("span", {}, k % 3 ? "" : k))))));
  if (quarter) right.push(card("Month and quarter", "", bar_list(t.month.map((s, k) => [MONTHS[k], s])), h("h5", {}, "Quarter"), bar_list(quarter)));
  if (x && x.patterns && x.patterns.length) left.push(card("Shapes of the texts, not values", "a = any small letter, A = any capital, 9 = any digit", bar_list(x.patterns, 8)));
  if (n) right.push(card("What stands out", "", bar_list([["far above the others", n.outliers?.high], ["far below the others", n.outliers?.low], ["zero", n.zero], ["negative", n.negative], ["not a number", n.not_finite]].filter(r => r[1] != null)),
    n.spikes?.length ? [h("h5", {}, "Single values with many rows"), bar_list(n.spikes.map(s => [figure(s[0]), s[1]]), 6)] : null, n.endings?.length ? [h("h5", {}, "Frequent endings"), bar_list(n.endings.map(s => [typeof s[0] === "number" ? s[0].toFixed(2).replace(/^0/, "") : s[0], s[1]]), 6)] : null));
  if (x && x.length) right.push(card("Form", "letters, spaces, length", x.prefix ? h("p", {}, "Begins with ", h("code", {}, x.prefix[0]), ` in ${pct(x.prefix[1])}`) : null,
    bar_list([["small letters", x.case?.lower], ["CAPITALS", x.case?.upper], ["First Capital", x.case?.title], ["mixed", x.case?.mixed], ["space at the start", x.spaces?.start], ["space at the end", x.spaces?.end]].filter(r => r[1])), x.words && at(x.words, .5) != null ? h("p", {}, `Words: usually ${figure(at(x.words, .5))}, at most ${figure(x.words.ends[1])}`) : null, as_table(x.length)));
  const again = q => Math.round(at(c.per_value, q)), once = c.per_value && again(.99) === 1;
  if (c.per_value && c.distinct_share) right.push(card("How often a value comes back", "", c.distinct_share === 1 ? h("p", {}, "Never: each value stands in one row.") : once ? h("p", {}, "Hardly ever: 99 % of the values stand in one row.")
    : bar_list([[.5, "half of the values"], [.9, "90 % of the values"], [.99, "99 % of the values"], [1, "the most frequent"]].filter(q => at(c.per_value, q[0]) != null).map(([q, name]) => [name, again(q), q < 1 ? `at most ${plural(again(q), "row")}` : `about ${plural(again(q), "row")}`]))));
  const go_to = (k, word) => h("button", { disabled: !all[k], onclick: () => pick(k) }, word, all[k] ? h("span", { className: "mono" }, " " + all[k].name) : "");
  return h("div", {}, h("p", { className: "row way" }, h("button", { onclick: () => pick(null) }, `All columns of ${d.name}`), h("span", { style: "flex:1" }), go_to(i - 1, "Previous"), go_to(i + 1, "Next")),
    h("h2", { className: "mono" }, c.name), h("p", { className: "dim" }, `${c.kind}, ${c.type.toLowerCase()}, column ${i + 1} of ${all.length}`), c.comment && h("p", {}, c.comment), c.words && !c.values && h("p", {}, c.words),
    h("dl", { className: "strip" }, strip.map(([name, value, note]) => h("div", {}, h("dt", {}, name), h("dd", {}, value, note && h("small", {}, note))))),
    c.hidden.length ? h("p", { className: "dim" }, "Not shown: " + c.hidden.join("; ")) : null, c.marks.length ? h("p", {}, c.marks.map(m => h("span", { className: "mark" }, m))) : null,
    h("div", { className: "two" }, h("div", {}, left), h("div", {}, right)), column_links(d.name, c.name), mine.length ? [rules_card(d.name, mine, c.name), h("h3", {}, `What ${c.name} has to do with other columns`), rule_groups(mine)] : null);
}
const about = (d, c) => r => r.columns.includes(`${d.name}.${c.name}`);
const no_copy = () => h("p", { className: "dim", style: "margin-top:18px" }, "A copy with one row for each real row is made only on the command line (python -m profiler copy): each of its rows still belongs to a real person, so it stays where the real data is.");
function profile_form() {
  const kind = (v, label, hint) => h("label", { className: "pick" }, h("input", { type: "radio", name: "real", checked: form.anonymize === v, onchange: () => form.anonymize = v }), h("span", {}, label, h("small", {}, h("br"), hint)));
  return [h("fieldset", {}, h("legend", {}, "What may stand in it"), kind(true, "Anonymised", "No real value, except frequent categories such as a status. Checked against the real tables."), kind(false, "With real values: do not pass on", "Stays on this computer. Made rows then can hold real values too.")),
    h("details", { open: !!(form.hide || form.keep_values) }, h("summary", {}, "Decide about single columns"), text("hide", "Never show values of these columns", "with commas: city, orders.note"), text("keep_values", "Frequent values of these may stand there")), go("profile", "Measure")];
}

async function draw(error) {
  const mine = ++asked;
  const had = document.activeElement;
  focused = had !== document.body ? called(had) : focused;
  steps(); band(); command();
  const job = state.job, wrong = error || job && !job.running && job.error && job.step === view && (job.error === "Stopped." ? "Stopped. What this command had written is deleted. Results from before are still here." : job.error);
  let inside;
  if (running()) inside = h("div", { className: "form" }, h("h2", {}, { load: "Loading", profile: "Measuring", make: "Making rows", check: "Comparing" }[job.step]), h("p", {}, "You can stop at any time. Big tables take minutes."));
  else try { inside = await VIEWS[view](); } catch (e) { inside = h("p", { className: "error" }, e.message); }
  if (mine !== asked) return;
  const told = !running() && state.steps[view] && (state.steps[view].result.warnings || []);
  put([wrong && h("p", { className: "error", role: "alert" }, wrong), told && told.length ? h("div", { className: "error told" }, h("b", {}, plural(told.length, "warning")), h("ul", {}, told.map(t => h("li", {}, t)))) : null, inside].filter(Boolean));
}
// A click draws the page anew: the focus, what was opened and the place in the list stay.
const called = e => e.id || e.tagName + e.textContent;
function put(parts) {
  const main = $("main"), had = document.activeElement, inside = main.contains(had) || had === document.body, name = focused || called(had), before = main.querySelector("h2");
  const open = [...main.querySelectorAll("details[open]>summary")].map(e => e.textContent), top = (main.querySelector(".names") || {}).scrollTop || 0;
  main.replaceChildren(...parts);
  for (const s of main.querySelectorAll("summary")) if (open.includes(s.textContent)) s.parentElement.open = true;
  const names = main.querySelector(".names"), on = names && names.querySelector("[aria-current]");
  if (names) names.scrollTop = top;
  if (on && (on.offsetTop < names.offsetTop + names.scrollTop || on.offsetTop + on.offsetHeight > names.offsetTop + names.scrollTop + names.clientHeight)) names.scrollTop = on.offsetTop - names.offsetTop - names.clientHeight / 2;
  if (!before || !inside) return;
  const again = [...document.querySelectorAll("button,input,select,summary")].find(e => called(e) === name && !e.disabled), title = main.querySelector("h2");
  if (again) again.focus({ preventScroll: true });
  else if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
}
async function enter() {
  const given = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, "", "/");                          // the key does not stay in the address or the history
  if (given.get("once")) key = (await call("enter", { once: given.get("once") })).key;
  else key = given.get("key") || sessionStorage.getItem("key") || "";
  sessionStorage.setItem("key", key);
  return call("state");
}
enter().then(s => {
  state = s;
  const done = STEPS.filter(([x]) => s.steps[x]).pop();
  if (s.steps.load) form.source = loaded = s.steps.load.ask.source.join(", ");
  all = !!(s.job && s.job.running && s.job.onward);
  view = s.job && s.job.running ? s.job.step : done ? done[0] : "load";
  draw(); if (running()) follow();
}).catch(e => draw(e.message));
