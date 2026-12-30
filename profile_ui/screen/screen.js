"use strict";
// Real values are only drawn: they never go into the address, the console or the store of the browser. The store holds the key of this tab, nothing else.
const STEPS = [["load", "Load"], ["profile", "Profile"], ["make", "Make"], ["check", "Check"]];
let state = { steps: {}, job: null }, view = "load", table = 0, column = 0, page = 0, find = "", all = false, whole = null, asked = 0, key = "", loaded = "", focused = "";
const form = { source: "", tables: "", limit: "", no_header: false, yes: false, anonymize: true, hide: "", keep_values: "", rows: "", times: "", format: "parquet", seed: "1" };
const $ = id => document.getElementById(id), num = n => n == null ? "not known" : Number(n).toLocaleString("en-US"), list = t => t.split(",").map(x => x.trim()).filter(Boolean);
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
  if (r.status === 409) { state = await call("state"); whole = null; table = column = page = 0; setTimeout(() => { draw(said.error); if (running()) follow(); }); }
  if (!r.ok) throw Error(said.error || "That did not work.");
  return said;
}
const running = () => state.job && state.job.running;
const result = s => state.steps[s] && state.steps[s].result;

// ---- running a step ----
async function start(step, onward) {
  all = !!onward; view = step;
  if (step === "load" && form.source !== loaded) Object.assign(form, { hide: "", keep_values: "", rows: "", times: "" });          // wishes for other tables
  try {
    state = await call("start", { ...form, step, onward: all, source: form.source, tables: list(form.tables), hide: list(form.hide), keep_values: list(form.keep_values) });
    whole = null; table = column = page = 0; draw(); follow();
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
    const got = result("load"), browse = h("div"), known = h("div");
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
      got && h("div", {}, h("h2", {}, plural(got.tables.length, "table")), h("div", { className: "wide" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Table"), h("th", { className: "n" }, "Rows"))), h("tbody", {}, got.tables.map(t => h("tr", {}, h("td", { className: "mono" }, t.table), h("td", { className: "n" }, t.rows == null ? "counted later" : num(t.rows))))))), h("p", { className: "row", style: "margin-top:18px" }, h("button", { className: "go", onclick: () => { form.anonymize = true; start("profile", true); } }, "Do all steps, anonymised"), h("button", { onclick: () => { view = "profile"; draw(); } }, "Step by step"))));
  },

  async profile() {
    if (!result("profile")) return h("div", { className: "form" }, h("h2", {}, "Measure the tables"), h("p", {}, "The profile holds figures, spreads, relations and rules. It is what made rows are made from."), profile_form());
    whole ||= await call("overview");
    const d = await call("table", { table }), c = d.columns[Math.min(column, d.columns.length - 1)];
    const names = h("nav", { "aria-label": "Tables" }, h("h3", { style: "margin-top:0" }, plural(whole.tables.length, "table")), whole.tables.length > 12 && h("input", { value: find, placeholder: "Find a table", "aria-label": "Find a table", oninput: e => { find = e.target.value.toLowerCase(); fill(); } }));
    const ul = h("ul", { className: "names" }), fill = () => ul.replaceChildren(...whole.tables.map((t, i) => [t, i]).filter(([t]) => t.name.toLowerCase().includes(find)).map(([t, i]) => h("li", {}, h("button", { "aria-current": i === table ? "true" : null, onclick: () => { table = i; column = 0; draw(); } }, h("span", { className: "mono" }, t.name), h("span", {}, num(t.rows))))));
    fill(); names.append(ul, h("h3", {}, "All tables together"));
    const part = (title, lines) => h("details", {}, h("summary", {}, `${title} (${lines.length})`), h("ul", {}, lines.map(x => h("li", {}, x))));
    const pick = i => { column = i; draw(); };
    const others = h("section", { style: "margin-top:36px" }, h("h2", {}, "All tables together"), drawn(whole.drawing), part("How they belong together", whole.relations), part("Rules over several tables", whole.many), part("Faults and oddities", whole.faults), part("Left out on purpose", whole.left_out), whole.shows.length ? part("Columns whose real texts stand in the profile: read through them", whole.shows) : null,
      h("details", {}, h("summary", {}, "Measure again with other options"), h("div", { className: "form" }, profile_form())));
    names.append(h("button", { className: "link", onclick: () => others.scrollIntoView() }, "Relations, rules, what was left out"));
    return h("div", { className: "lists three" }, names, h("div", {}, h("h2", { className: "mono" }, d.name), h("p", { className: "dim" }, `${num(d.rows)} rows${d.key ? ", key: " + d.key : ""}`), d.comment && h("p", {}, d.comment), h("ul", {}, d.facts.map(f => h("li", {}, f))), d.months && [drawn(d.months), h("p", { className: "dim" }, d.span)],
      h("div", { className: "wide" }, h("table", {}, h("thead", {}, h("tr", {}, ["Column", "Kind"].map(x => h("th", {}, x)), h("th", { className: "n" }, "Empty"), h("th", { className: "n" }, "Different"), h("th", {}, "Spread"))),
        h("tbody", {}, d.columns.map((x, i) => h("tr", { className: x === c ? "on" : "" }, h("td", {}, h("button", { className: "link mono", "aria-current": x === c ? "true" : null, onclick: () => pick(i) }, x.name)), h("td", {}, x.kind), h("td", { className: "n" }, x.nulls == null ? "" : (x.nulls * 100).toPrecision(2) * 1 + " %"), h("td", { className: "n" }, x.distinct == null ? "" : num(x.distinct)), h("td", {}, drawn(x.drawing))))))),
      d.rules.length ? [h("h3", {}, `Rules of ${d.name}`), h("ul", {}, d.rules.slice(0, 40).map(r => h("li", {}, r.text, r.details.length ? h("div", { className: "dim" }, r.details.join("; ")) : null))), d.rules.length > 40 ? h("p", { className: "dim" }, `and ${d.rules.length - 40} more, all in the downloaded page`) : null] : null, others),
      c && h("aside", { className: "side" }, h("h2", { className: "mono" }, c.name), h("p", { className: "dim" }, `${c.kind}, ${c.type.toLowerCase()}`), c.comment && h("p", {}, c.comment), drawn(c.drawing), h("p", { style: "margin-top:12px" }, c.words), c.hidden.length ? h("p", { className: "dim" }, "Not shown: " + c.hidden.join("; ")) : null,
        d.rules.some(about(d, c)) ? [h("h3", {}, "Rules with this column"), h("ul", {}, d.rules.filter(about(d, c)).slice(0, 8).map(r => h("li", {}, r.text)))] : null));
  },

  async make() {
    const got = result("make"), options = [h("label", { htmlFor: "size" }, "How many rows"), h("select", { id: "size", onchange: e => { [form.times, form.rows] = e.target.value === "n" ? ["", form.rows || "1000"] : [e.target.value, ""]; draw(); } }, [["", state.steps.profile.part ? "as many as were read" : "as many as the real tables"], ["0.1", "a tenth"], ["2", "twice as many"], ["10", "ten times as many"], ["n", "a number for the biggest table"]].map(([v, t]) => h("option", { value: v, selected: form.rows ? v === "n" : v === form.times }, t))),
      form.rows && text("rows", "Rows of the biggest table", "the others grow with it", number), h("label", { htmlFor: "format" }, "Format"), h("select", { id: "format", onchange: e => form.format = e.target.value }, ["parquet", "csv", "json", "duckdb"].map(f => h("option", { value: f, selected: f === form.format }, f))), text("seed", "Seed", "the same seed gives the same rows", number)];
    if (!got) return h("div", { className: "form" }, h("h2", {}, "Make new rows"), h("p", {}, "They come from the profile alone. When the profile is anonymised, they are then compared with the real tables."), options, go("make", "Make rows"), no_copy());
    const d = await call("rows", { table, page }), last = Math.max(0, Math.ceil(d.there / 50) - 1);
    return h("div", { className: "lists" }, h("nav", { "aria-label": "Tables" }, h("ul", { className: "names" }, d.tables.map((t, i) => h("li", {}, h("button", { "aria-current": i === table ? "true" : null, onclick: () => { table = i; page = 0; draw(); } }, h("span", { className: "mono" }, t), h("span", {}, num((got.made || {})[t])))))), h("details", {}, h("summary", {}, "Make other rows"), options, go("make", "Make rows")), no_copy()),
      h("div", {}, h("h2", { className: "mono" }, d.name), h("p", { className: "dim" }, `Made rows ${num(page * 50 + 1)} to ${num(Math.min(d.there, page * 50 + 50))} of ${num(d.there)}`),
        h("p", { className: "row" }, h("button", { disabled: !page, onclick: () => { page--; draw(); } }, "Back"), h("button", { disabled: page >= last, onclick: () => { page++; draw(); } }, "Next"), h("span", { className: "dim" }, "This table as"), ["csv", "parquet", "xlsx"].map(f => h("button", { onclick: () => save({ what: "table", table, as: f }, d.name, "make") }, f === "xlsx" ? "Excel" : f === "csv" ? "CSV" : "Parquet"))),
        h("div", { className: "wide" }, h("table", { className: "rows" }, h("thead", {}, h("tr", {}, d.columns.map(c => h("th", {}, c)))), h("tbody", {}, d.rows.map(r => h("tr", {}, r.map(v => h("td", { title: v ?? "", className: v == null ? "dim" : "" }, v ?? "empty")))))))));
  },

  async check() {
    const r = result("check");
    if (!r) return h("div", { className: "form" }, h("h2", {}, "Compare made rows with the real tables"), h("p", {}, "How alike are they, and does anything real stand in them?"), go("check", "Compare"));
    const bad = r.safe.filter(x => x.passed === false);
    const show = x => x == null ? "" : typeof x === "number" ? (Math.abs(x) >= 100 ? num(Math.round(x)) : +x.toPrecision(3)) : String(x);
    return h("div", {}, h("h2", {}, headline(r)), h("p", { className: "dim" }, "Some differences are usual: made rows follow the profile, not each row. The greater a distance, the less alike."),
      bad.length ? [h("h3", {}, "Found again"), h("ul", {}, bad.map(x => h("li", {}, x.text)))] : null,
      h("h3", {}, "Clearly different"), h("div", { className: "wide" }, h("table", { className: "stack" }, h("thead", {}, h("tr", {}, ["Table", "Columns", "What"].map(x => h("th", {}, x)), ["Real", "Made"].map(x => h("th", { className: "n" }, x)))), h("tbody", {}, r.alike.filter(x => x.word === "differs").slice(0, 100).map(x => h("tr", {}, h("td", { className: "mono" }, x.table), h("td", { className: "mono" }, [x.columns].flat().join(", ")), h("td", {}, x.measure, x.real == null && x.made == null ? h("span", { className: "dim" }, `: ${x.text || "distance " + show(x.distance)}`) : null), h("td", { className: "n", "data-name": x.real == null ? null : "real" }, show(x.real)), h("td", { className: "n", "data-name": x.made == null ? null : "made" }, show(x.made))))))),
      go("check", "Compare again"));
  },
};
function headline(r) {
  const all = Object.values(r.summary), n = all.reduce((k, s) => k + s.of, 0), differ = all.reduce((k, s) => k + s.differs, 0);
  return (r.safe_passed ? "No real value or row was found again. " : "NOT SAFE: real values or rows were found again. ")
    + (!n ? "Nothing could be compared for likeness." : differ === n ? `Nothing is alike: all ${num(n)} comparisons differ.` : differ ? `${num(n - differ)} of ${num(n)} comparisons are alike, ${num(differ)} differ${differ === 1 ? "s" : ""}.` : `All ${num(n)} comparisons are alike.`);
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
