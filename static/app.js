"use strict";

const $ = (s) => document.querySelector(s);
const view = $("#view"), grid = $("#grid"), menu = $("#menu"), dialog = $("#dialog");

const state = {
  path: "",           // текущая папка
  trash: false,
  items: [],
  selected: new Set(), // ключи выделенных элементов
  anchor: null,        // начало диапазона для Shift
  clipboard: null,     // {op: "copy"|"move", items: [...]}
  query: "",
  sort: { by: "name", desc: false },
  snapshot: "",
};

const keyOf = (item) => (state.trash ? item.id : item.path);
const selectedItems = () => state.items.filter((i) => state.selected.has(keyOf(i)));
const join = (dir, name) => (dir ? `${dir}/${name}` : name);
const parentOf = (path) => path.split("/").slice(0, -1).join("/");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (name) => `<svg><use href="icons.svg#${name}"/></svg>`;
const hashFor = (path) => "#/" + path.split("/").map(encodeURIComponent).join("/");

/* ---------- сервер ---------- */

async function api(url, { method = "GET", params, body } = {}) {
  if (params) url += "?" + new URLSearchParams(params);
  const headers = { "X-FileShare": "1" };
  if (body) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch("/api/" + url, { method, headers, body: body && JSON.stringify(body) });
  } catch {
    throw new Error(t("noConnection"));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorText(data.detail, res.status));
  return data;
}

const errorText = (detail, status) =>
  (detail?.code && t("err_" + detail.code, detail)) || t("error", { status });

let toastTimer;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4000);
}

/** Выполняет действие, показывает ошибку и обновляет список. */
async function run(action) {
  try {
    await action();
  } catch (e) {
    toast(e.message);
  }
  await load(true);
}

/* ---------- иконки файлов ---------- */

const KINDS = [
  ["image", "#2e9d62", "jpg jpeg png gif bmp webp svg heic tif tiff"],
  ["video", "#8250c4", "mp4 mkv avi mov wmv webm m4v"],
  ["audio", "#d9488b", "mp3 wav flac ogg m4a aac"],
  ["archive", "#b7791f", "zip rar 7z tar gz bz2 xz iso"],
  ["pdf", "#d13438", "pdf"],
  ["word", "#2b579a", "doc docx odt rtf"],
  ["sheet", "#217346", "xls xlsx ods csv"],
  ["slides", "#c43e1c", "ppt pptx odp"],
  ["app", "#0078d4", "exe msi apk deb appimage"],
  ["text", "#6b7280", "txt md log ini cfg json xml yml yaml py js html css sh bat"],
];

const extOf = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");

function typeOf(item) {
  if (item.dir) return t("folder");
  const ext = extOf(item.name);
  const kind = KINDS.find((k) => k[2].split(" ").includes(ext));
  return kind ? t(kind[0]) : ext ? t("extFile", { ext: ext.toUpperCase() }) : t("file");
}

function iconFor(item) {
  if (item.dir) {
    return `<svg viewBox="0 0 64 64"><path fill="#e8a317" d="M5 14a4 4 0 0 1 4-4h15l7 7h24a4 4 0 0 1 4 4v8H5z"/>
      <path fill="#ffd262" d="M5 23h54v27a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path fill="#ffe59a" d="M5 23h54v3H5z"/></svg>`;
  }
  const ext = extOf(item.name);
  const kind = KINDS.find((k) => k[2].split(" ").includes(ext));
  const color = kind ? kind[1] : "#8a8f98";
  return `<svg viewBox="0 0 64 64"><path fill="#fff" stroke="#c4c7cc" d="M14 5h25l13 13v39a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/>
    <path fill="#e4e6ea" stroke="#c4c7cc" d="M39 5v11a2 2 0 0 0 2 2h11z"/><rect x="8" y="34" width="40" height="17" rx="3" fill="${color}"/>
    <text x="28" y="46.5" text-anchor="middle" fill="#fff" font-size="11" font-weight="700" font-family="Segoe UI,sans-serif">${esc(ext.slice(0, 5).toUpperCase())}</text></svg>`;
}

function formatSize(n) {
  const units = t("units");
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toLocaleString(t("locale"), { maximumFractionDigits: i && n < 10 ? 1 : 0 })} ${units[i]}`;
}
const formatDate = (seconds) => new Date(seconds * 1000).toLocaleString(t("locale"), { dateStyle: "short", timeStyle: "short" });

/* ---------- список ---------- */

let loadSeq = 0;
async function load(keepSelection = false) {
  const seq = ++loadSeq;
  let data, error = "";
  try {
    if (state.trash) data = await api("trash");
    else if (state.query) data = await api("search", { params: { q: state.query, path: state.path } });
    else data = await api("list", { params: { path: state.path } });
  } catch (e) {
    error = e.message;
    data = { items: [] };
  }
  if (seq !== loadSeq) return; // пока грузили, перешли в другое место
  if (data.free !== undefined) $("#disk").textContent = t("free", { free: formatSize(data.free), total: formatSize(data.total) });
  const snapshot = JSON.stringify([state.path, state.trash, state.query, data.items, error]);
  if (!keepSelection) state.selected.clear();
  else if (snapshot === state.snapshot) return updateSelection();
  state.snapshot = snapshot;
  state.items = data.items;
  render(error);
}

function sortItems() {
  const { by, desc } = state.sort;
  const collator = new Intl.Collator(t("locale"), { numeric: true, sensitivity: "base" });
  const compare = {
    name: () => 0,
    mtime: (a, b) => a.mtime - b.mtime,
    size: (a, b) => a.size - b.size,
    type: (a, b) => collator.compare(typeOf(a), typeOf(b)),
  }[by];
  state.items.sort((a, b) => b.dir - a.dir || (compare(a, b) || collator.compare(a.name, b.name)) * (desc ? -1 : 1));
}

function render(error = "") {
  const coarse = matchMedia("(pointer: coarse)").matches;
  sortItems();
  grid.innerHTML = state.items.map((item, i) => {
    const title = `${item.name}\n${t("type")}: ${typeOf(item)}${item.dir ? "" : `\n${t("size")}: ${formatSize(item.size)}`}\n${t(state.trash ? "deleted" : "modified")}: ${formatDate(item.mtime)}`;
    const where = state.trash || state.query ? `<span class="where">${esc(parentOf(item.path) || t("root"))}</span>` : "";
    return `<div class="item" data-i="${i}" draggable="${!state.trash && !coarse}" title="${esc(title)}">${iconFor(item)}<span class="name">${esc(item.name)}</span>${where}</div>`;
  }).join("");
  $("#empty").textContent = error || (state.items.length ? "" :
    t(state.trash ? "trashEmpty" : state.query ? "noResults" : "folderEmpty"));
  updateSelection();
}

function updateSelection() {
  const keys = new Set(state.items.map(keyOf));
  for (const k of state.selected) if (!keys.has(k)) state.selected.delete(k);
  const cut = new Set(state.clipboard?.op === "move" ? state.clipboard.items.map((i) => i.path) : []);
  for (const el of grid.children) {
    const item = state.items[el.dataset.i];
    el.classList.toggle("selected", state.selected.has(keyOf(item)));
    el.classList.toggle("cut", !state.trash && cut.has(item.path));
  }
  const sel = selectedItems();
  const size = sel.reduce((s, i) => s + i.size, 0);
  $("#status").textContent = t("items", { count: state.items.length }) +
    (sel.length ? ` · ${t("selectedCount", { count: sel.length })}${sel.some((i) => i.dir) ? "" : ` (${formatSize(size)})`}` : "");

  const enabled = {
    newFolder: !state.trash && !state.query,
    upload: !state.trash && !state.query,
    download: !state.trash && sel.length > 0,
    cut: !state.trash && sel.length > 0,
    copy: !state.trash && sel.length > 0,
    paste: !state.trash && !state.query && !!state.clipboard,
    rename: !state.trash && sel.length === 1,
    delete: sel.length > 0,
    restore: sel.length > 0,
    sortMenu: true,
  };
  for (const b of document.querySelectorAll(".commandbar button[data-cmd]")) {
    b.disabled = !enabled[b.dataset.cmd];
    if (b.dataset.cmd === "restore") b.hidden = !state.trash;
  }
}

/* ---------- навигация ---------- */

let depth = 0; // сколько шагов можно сделать назад внутри приложения

function route() {
  const hash = location.hash;
  state.trash = hash === "#trash";
  try {
    state.path = state.trash ? "" : decodeURIComponent(hash.replace(/^#\/?/, "")).replace(/\/+$/, "");
  } catch {
    state.path = "";
  }
  state.query = "";
  state.anchor = null;
  state.selected.clear();
  $("#search").value = "";
  grid.innerHTML = "";
  $("#empty").textContent = "";
  view.scrollTop = 0;
  renderCrumbs();
  load();
}

function renderCrumbs() {
  const parts = state.path ? state.path.split("/") : [];
  const crumbs = state.trash
    ? [[t("trash"), "#trash"]]
    : [[t("root"), "#/"], ...parts.map((p, i) => [p, hashFor(parts.slice(0, i + 1).join("/"))])];
  $("#crumbs").innerHTML = crumbs.map(([name, hash]) =>
    `<button data-hash="${esc(hash)}" data-path="${esc(decodeURIComponent(hash.slice(2)))}">${esc(name)}</button>`).join(icon("chevron_right"));
  $("#nav-home").classList.toggle("active", !state.trash);
  $("#nav-trash").classList.toggle("active", state.trash);
  $("#up").disabled = !state.path && !state.trash;
  document.title = `${crumbs.at(-1)[0]} — ${t("appName")}`;
}

function go(hash) {
  if (location.hash === hash) return;
  depth++;
  location.hash = hash;
}

$("#crumbs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) go(b.dataset.hash);
});
$("#back").onclick = () => history.back();
$("#forward").onclick = () => history.forward();
$("#up").onclick = () => go(hashFor(parentOf(state.path)));
$("#refresh").onclick = () => load(true);
window.addEventListener("hashchange", route);

let searchTimer;
$("#search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.query = state.trash ? "" : e.target.value.trim();
    load();
  }, 300);
});

/* ---------- диалоги ---------- */

/** Модальное окно. Возвращает value нажатой кнопки или null. */
function modal(html, buttons) {
  dialog.innerHTML = `<form method="dialog"><div class="body">${html}</div><footer>${buttons.map(([value, label], i) =>
    `<button value="${value}" class="${i ? "" : "primary"}">${label}</button>`).join("")}</footer></form>`;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue || null), { once: true }));
}

async function promptName(title, value, stem = value.length) {
  const answer = modal(`<h2>${title}</h2><input type="text" id="prompt" autocomplete="off" value="${esc(value)}">`,
    [["ok", t("ok")], ["cancel", t("cancel")]]);
  const input = $("#prompt");
  input.focus();
  input.setSelectionRange(0, stem);
  return (await answer) === "ok" ? input.value.trim() : null;
}

const confirmBox = async (title, text, ok) =>
  (await modal(`<h2>${title}</h2>${esc(text)}`, [["ok", ok], ["cancel", t("cancel")]])) === "ok";

/** Спрашивает про совпадающие имена. Map: имя -> replace|skip|rename, null — отмена. */
async function askConflicts(names) {
  const result = new Map();
  let forAll = null;
  for (const [index, name] of names.entries()) {
    let choice = forAll;
    if (!choice) {
      const rest = names.length - index - 1;
      const answer = modal(
        `<h2>${t("conflictTitle")}</h2>${esc(t("conflictText", { name })).replace("\n", "<br>")}
         ${rest ? `<label class="check"><input type="checkbox" id="for-all"> ${t("applyAll", { count: rest })}</label>` : ""}`,
        [["replace", t("replace")], ["skip", t("skip")], ["rename", t("keepBoth")], ["cancel", t("cancel")]]);
      choice = await answer;
      if (!choice || choice === "cancel") return null;
      if ($("#for-all")?.checked) forAll = choice;
    }
    result.set(name, choice);
  }
  return result;
}

/* ---------- действия ---------- */

function download(url) {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.append(a);
  a.click();
  a.remove();
}
const zipUrl = (items) => "/api/zip?" + new URLSearchParams(items.map((i) => ["path", i.path]));

/** Файлы скачиваются как есть, папки — каждая своим архивом. */
async function downloadItems(items) {
  for (const item of items) {
    download(item.dir ? zipUrl([item]) : "/api/download?" + new URLSearchParams({ path: item.path }));
    await new Promise((r) => setTimeout(r, 400)); // иначе браузер теряет часть загрузок
  }
}

function openItem(item) {
  if (state.trash) return properties();
  if (item.dir) go(hashFor(item.path));
  else if (isViewable(item)) openViewer(item);
  else downloadItems([item]);
}

async function newFolder() {
  const name = await promptName(t("newFolder"), t("newFolder"));
  if (name) await run(async () => {
    const made = await api("mkdir", { method: "POST", body: { path: state.path, name } });
    state.selected = new Set([join(state.path, made.name)]);
  });
}

async function rename() {
  const [item] = selectedItems();
  const dot = item.dir ? -1 : item.name.lastIndexOf(".");
  const name = await promptName(t("rename"), item.name, dot > 0 ? dot : item.name.length);
  if (name && name !== item.name) await run(async () => {
    await api("rename", { method: "POST", body: { path: item.path, name } });
    state.selected = new Set([join(parentOf(item.path), name)]);
    state.clipboard = null;
  });
}

async function remove(permanent = false) {
  const items = selectedItems();
  if (!items.length) return;
  const what = items.length === 1 ? t("oneItem", { name: items[0].name }) : t("manyItems", { count: items.length });
  if (state.trash) {
    if (await confirmBox(t("delForeverTitle"), t("delForeverText", { what }), t("del")))
      await run(() => api("trash/delete", { method: "POST", body: { ids: items.map((i) => i.id) } }));
    return;
  }
  const ok = permanent
    ? await confirmBox(t("delForeverTitle"), t("delForeverText", { what }), t("del"))
    : await confirmBox(t("delTitle"), t("delText", { what }), t("yes"));
  if (ok) await run(() => api(`delete?permanent=${permanent}`, { method: "POST", body: { paths: items.map((i) => i.path) } }));
}

const restore = () => run(() => api("trash/restore", { method: "POST", body: { ids: selectedItems().map((i) => i.id) } }));

function toClipboard(op) {
  state.clipboard = { op, items: selectedItems().map((i) => ({ path: i.path, name: i.name })) };
  updateSelection();
}

async function transfer(op, items, dest) {
  await run(async () => {
    const elsewhere = items.filter((i) => parentOf(i.path) !== dest);
    const { existing } = await api("check", { method: "POST", body: { path: dest, names: elsewhere.map((i) => i.name) } });
    const choices = await askConflicts(existing);
    if (!choices) return;
    await api("transfer", {
      method: "POST",
      body: {
        op, dest,
        items: items.map((i) => ({ path: i.path, conflict: (parentOf(i.path) !== dest && choices.get(i.name)) || "rename" })),
      },
    });
    if (op === "move") state.clipboard = null;
  });
}

const paste = (dest = state.path) => state.clipboard && transfer(state.clipboard.op, state.clipboard.items, dest);

async function properties() {
  const items = selectedItems();
  const item = items[0];
  let rows;
  if (state.trash) {
    rows = [[t("name"), item.name], [t("type"), typeOf(item)], [t("from"), parentOf(item.path) || t("root")], [t("deleted"), formatDate(item.mtime)]];
  } else {
    const targets = items.length ? items : [{ path: state.path, name: state.path.split("/").pop() || t("root"), dir: true }];
    let size = 0, files = 0, folders = 0;
    try {
      for (const target of targets) {
        const info = await api("info", { params: { path: target.path } });
        size += info.size; files += info.files; folders += info.folders;
      }
    } catch (e) {
      return toast(e.message);
    }
    const one = targets.length === 1 ? targets[0] : null;
    rows = [
      [t("name"), one ? one.name : t("selectedCount", { count: targets.length })],
      one && [t("type"), typeOf(one)],
      one && [t("location"), parentOf(one.path) || t("root")],
      [t("size"), formatSize(size)],
      (!one || one.dir) && [t("contains"), t("contents", { files, folders })],
      one?.mtime && [t("modified"), formatDate(one.mtime)],
    ].filter(Boolean);
  }
  modal(`<h2>${t("properties")}</h2><dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`, [["ok", t("ok")]]);
}

const commands = {
  newFolder,
  upload: () => $("#file-input").click(),
  download: () => downloadItems(selectedItems()),
  cut: () => toClipboard("move"),
  copy: () => toClipboard("copy"),
  paste: () => paste(),
  rename,
  delete: () => remove(),
  restore,
  sortMenu: (button) => {
    const r = button.getBoundingClientRect();
    showMenu(r.left, r.bottom + 4, sortEntries());
  },
};
document.querySelector(".commandbar").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b?.dataset.cmd) commands[b.dataset.cmd](b);
});

/* ---------- контекстное меню ---------- */

// Пункт: [подпись, действие, иконка|отметка, клавиши]; null — разделитель
function showMenu(x, y, entries) {
  menu.innerHTML = "";
  for (const entry of entries) {
    if (!entry) { menu.append(document.createElement("hr")); continue; }
    const [label, action, mark = "", keys = ""] = entry;
    const b = document.createElement("button");
    b.innerHTML = (/^[a-z_]+$/.test(mark) ? icon(mark) : `<span class="blank">${mark}</span>`) + `${label}<small>${keys}</small>`;
    b.disabled = !action;
    b.onclick = () => { menu.hidden = true; action(); };
    menu.append(b);
  }
  menu.hidden = false;
  menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4)) + "px";
  menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4)) + "px";
}

function sortEntries() {
  const set = (patch) => () => { Object.assign(state.sort, patch); render(); };
  const mark = (on) => (on ? "●" : "");
  return [
    [t("name"), set({ by: "name" }), mark(state.sort.by === "name")],
    [t("modified"), set({ by: "mtime" }), mark(state.sort.by === "mtime")],
    [t("type"), set({ by: "type" }), mark(state.sort.by === "type")],
    [t("size"), set({ by: "size" }), mark(state.sort.by === "size")],
    null,
    [t("ascending"), set({ desc: false }), mark(!state.sort.desc)],
    [t("descending"), set({ desc: true }), mark(state.sort.desc)],
  ];
}

function selectAll() {
  state.selected = new Set(state.items.map(keyOf));
  updateSelection();
}

function contextMenu(x, y, el) {
  if (el) {
    const key = keyOf(state.items[el.dataset.i]);
    if (!state.selected.has(key)) { state.selected = new Set([key]); state.anchor = key; }
  } else {
    state.selected.clear();
  }
  updateSelection();
  const sel = selectedItems();
  const one = sel.length === 1 ? sel[0] : null;
  const canPaste = state.clipboard && !state.query;
  let entries;
  if (state.trash) {
    entries = el
      ? [[t("restore"), restore, "arrow_undo"], [t("delForever"), () => remove(), "delete", "Del"], null, [t("properties"), one && properties, "info"]]
      : [[t("selectAll"), selectAll, "select_all_on", "Ctrl+A"], [t("refresh"), () => load(true), "arrow_clockwise"]];
  } else if (el) {
    entries = [
      [t("open"), one && (() => openItem(one)), "open", "Enter"],
      [t("download"), commands.download, "arrow_download"],
      (!one || one.dir) && [t("downloadZip"), () => download(zipUrl(sel)), "folder_zip"],
      null,
      [t("cut"), commands.cut, "cut", "Ctrl+X"],
      [t("copy"), commands.copy, "copy", "Ctrl+C"],
      one?.dir && [t("pasteInto"), state.clipboard && (() => paste(one.path)), "clipboard_paste"],
      null,
      [t("rename"), one && rename, "rename", "F2"],
      [t("del"), () => remove(), "delete", "Del"],
      null,
      [t("properties"), properties, "info"],
    ].filter((e) => e === null || e);
  } else {
    entries = [
      [t("newFolder"), !state.query && newFolder, "folder_add"],
      [t("uploadFiles"), !state.query && commands.upload, "arrow_upload"],
      [t("paste"), canPaste && (() => paste()), "clipboard_paste", "Ctrl+V"],
      null,
      ...sortEntries(),
      null,
      [t("selectAll"), selectAll, "select_all_on", "Ctrl+A"],
      [t("refresh"), () => load(true), "arrow_clockwise"],
      [t("properties"), properties, "info"],
    ];
  }
  showMenu(x, y, entries);
}

view.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (touch.active) return; // на телефоне меню открывает долгое нажатие
  contextMenu(e.clientX, e.clientY, e.target.closest(".item"));
});
document.addEventListener("pointerdown", (e) => { if (!menu.contains(e.target)) menu.hidden = true; }, true);
window.addEventListener("resize", () => (menu.hidden = true));

/* ---------- выделение мышью ---------- */

function click(el, e) {
  const i = Number(el.dataset.i);
  const key = keyOf(state.items[i]);
  const from = state.items.findIndex((it) => keyOf(it) === state.anchor);
  if (e.shiftKey && from >= 0) {
    const range = state.items.slice(Math.min(from, i), Math.max(from, i) + 1).map(keyOf);
    state.selected = new Set(e.ctrlKey || e.metaKey ? [...state.selected, ...range] : range);
  } else if (e.ctrlKey || e.metaKey) {
    state.selected.has(key) ? state.selected.delete(key) : state.selected.add(key);
    state.anchor = key;
  } else {
    state.selected = new Set([key]);
    state.anchor = key;
  }
  updateSelection();
}

grid.addEventListener("click", (e) => {
  const el = e.target.closest(".item");
  if (!el || touch.active) return;
  view.focus({ preventScroll: true });
  click(el, e);
});
grid.addEventListener("dblclick", (e) => {
  const el = e.target.closest(".item");
  if (el && !touch.active && !e.ctrlKey && !e.shiftKey) openItem(state.items[el.dataset.i]);
});

// Рамка выделения по пустому месту
view.addEventListener("mousedown", (e) => {
  if (e.button !== 0 || touch.active || e.target.closest(".item")) return;
  const rect = view.getBoundingClientRect();
  if (e.clientX - rect.left > view.clientWidth) return; // полоса прокрутки
  e.preventDefault();
  view.focus({ preventScroll: true });
  const lasso = $("#lasso");
  const point = (ev) => [ev.clientX - rect.left + view.scrollLeft, ev.clientY - rect.top + view.scrollTop];
  const [x0, y0] = point(e);
  const base = new Set(e.ctrlKey ? state.selected : []);
  state.selected = new Set(base);
  updateSelection();
  const moveTo = (ev) => {
    const [x, y] = point(ev);
    const box = { left: Math.min(x, x0), top: Math.min(y, y0), right: Math.max(x, x0), bottom: Math.max(y, y0) };
    Object.assign(lasso.style, { left: box.left + "px", top: box.top + "px", width: box.right - box.left + "px", height: box.bottom - box.top + "px" });
    lasso.hidden = false;
    state.selected = new Set(base);
    for (const el of grid.children) {
      if (el.offsetLeft < box.right && el.offsetLeft + el.offsetWidth > box.left &&
          el.offsetTop < box.bottom && el.offsetTop + el.offsetHeight > box.top)
        state.selected.add(keyOf(state.items[el.dataset.i]));
    }
    updateSelection();
  };
  const stop = () => {
    lasso.hidden = true;
    removeEventListener("mousemove", moveTo);
    removeEventListener("mouseup", stop);
  };
  addEventListener("mousemove", moveTo);
  addEventListener("mouseup", stop);
});

/* ---------- телефон: касание открывает, долгое нажатие — меню ---------- */

const touch = { active: false, timer: 0, long: false, x: 0, y: 0 };

addEventListener("pointerdown", (e) => (touch.active = e.pointerType === "touch"), true);
view.addEventListener("pointerdown", (e) => {
  if (!touch.active) return;
  touch.long = false;
  touch.x = e.clientX;
  touch.y = e.clientY;
  const el = e.target.closest(".item");
  clearTimeout(touch.timer);
  touch.timer = setTimeout(() => {
    touch.long = true;
    contextMenu(touch.x, touch.y, el);
  }, 500);
});
view.addEventListener("pointermove", (e) => {
  if (Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 10) clearTimeout(touch.timer);
});
view.addEventListener("pointercancel", () => clearTimeout(touch.timer));
view.addEventListener("pointerup", () => clearTimeout(touch.timer));
view.addEventListener("click", (e) => {
  if (!touch.active || touch.long) return;
  const el = e.target.closest(".item");
  if (!el) { state.selected.clear(); return updateSelection(); }
  const item = state.items[el.dataset.i];
  // если что-то уже выбрано, касание добавляет или убирает из выбора
  if (state.selected.size || !item.dir) {
    const key = keyOf(item);
    state.selected.has(key) ? state.selected.delete(key) : state.selected.add(key);
    updateSelection();
  } else {
    openItem(item);
  }
});

/* ---------- клавиатура ---------- */

addEventListener("keydown", (e) => {
  if (e.key === "Escape") menu.hidden = true;
  if (dialog.open || viewer.open || e.target.tagName === "INPUT") return;
  const sel = selectedItems();
  const mod = e.ctrlKey || e.metaKey;
  const can = (cmd) => !$(`[data-cmd="${cmd}"]`).disabled;
  const run_ = (cmd) => { e.preventDefault(); if (can(cmd)) commands[cmd](); };
  if (mod && e.code === "KeyA") { e.preventDefault(); selectAll(); }
  else if (mod && e.code === "KeyC") run_("copy");
  else if (mod && e.code === "KeyX") run_("cut");
  else if (mod && e.code === "KeyV") run_("paste");
  else if (e.key === "F2") run_("rename");
  else if (e.key === "Delete") { e.preventDefault(); remove(e.shiftKey); }
  else if (e.key === "Enter" && sel.length === 1 && e.target.tagName !== "BUTTON") { e.preventDefault(); openItem(sel[0]); }
  else if (e.key === "Backspace") { e.preventDefault(); history.back(); }
  else if (e.key === "Escape") { state.selected.clear(); updateSelection(); }
});

/* ---------- загрузка на сервер ---------- */

let uploading = null; // {queue, xhr, cancelled}

function putFile(job, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    uploading.xhr = xhr;
    xhr.open("PUT", "/api/upload?" + new URLSearchParams({ path: job.dir, name: job.file.name, conflict: job.conflict }));
    xhr.setRequestHeader("X-FileShare", "1");
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status === 200) return resolve();
      let detail;
      try { detail = JSON.parse(xhr.responseText).detail; } catch { /* не JSON */ }
      reject(new Error(errorText(detail, xhr.status)));
    };
    xhr.onerror = () => reject(new Error(t("uploadFailed", { name: job.file.name })));
    xhr.onabort = () => reject(new Error(t("uploadCancelled")));
    xhr.send(job.file);
  });
}

async function processQueue() {
  const panel = $("#transfers");
  let done = 0, count = 0;
  panel.hidden = false;
  while (uploading.queue.length && !uploading.cancelled) {
    const job = uploading.queue.shift();
    count++;
    const total = () => done + job.file.size + uploading.queue.reduce((s, j) => s + j.file.size, 0);
    const show = (loaded) => {
      $("#transfer-title").textContent = t("uploading", { n: count, total: count + uploading.queue.length });
      $("#transfer-file").textContent = job.file.name;
      $("#transfer-progress").value = total() ? (done + loaded) / total() : 0;
    };
    show(0);
    try {
      await putFile(job, show);
    } catch (e) {
      toast(e.message);
    }
    done += job.file.size;
    if (!uploading.queue.length) await load(true);
  }
  panel.hidden = true;
  uploading = null;
  await load(true);
}

/** files: [{rel: "папка/файл.txt", file}], dirs: ["папка", "папка/пустая"] */
async function upload(files, dirs, dest) {
  if (!files.length && !dirs.length) return;
  try {
    const names = [...new Set(files.map((f) => f.rel))];
    const { existing } = await api("check", { method: "POST", body: { path: dest, names } });
    const choices = await askConflicts(existing);
    if (!choices) return;
    if (dirs.length) await api("makedirs", { method: "POST", body: { path: dest, names: dirs } });
    const jobs = files.map((f) => ({
      file: f.file,
      dir: join(dest, parentOf(f.rel)),
      conflict: choices.get(f.rel) || "rename",
    })).filter((j, i) => choices.get(files[i].rel) !== "skip");
    if (!jobs.length) return load(true);
    if (uploading) return void uploading.queue.push(...jobs);
    uploading = { queue: jobs, cancelled: false };
    await processQueue();
  } catch (e) {
    toast(e.message);
    load(true);
  }
}

$("#transfer-close").onclick = () => {
  if (!uploading) return;
  uploading.cancelled = true;
  uploading.xhr?.abort();
};
addEventListener("beforeunload", (e) => { if (uploading) e.preventDefault(); });

$("#file-input").addEventListener("change", (e) => {
  upload([...e.target.files].map((file) => ({ rel: file.name, file })), [], state.path);
  e.target.value = "";
});

/** Обходит перетащенные папки, включая пустые. */
async function readEntries(entries) {
  const files = [], dirs = [];
  async function walk(entry, rel) {
    if (entry.isFile) {
      files.push({ rel, file: await new Promise((ok, fail) => entry.file(ok, fail)) });
      return;
    }
    dirs.push(rel);
    const reader = entry.createReader();
    for (;;) { // readEntries отдаёт порциями по 100
      const batch = await new Promise((ok, fail) => reader.readEntries(ok, fail));
      if (!batch.length) break;
      for (const child of batch) await walk(child, `${rel}/${child.name}`);
    }
  }
  for (const entry of entries) await walk(entry, entry.name);
  return { files, dirs };
}

/* ---------- drag and drop ---------- */

const DRAG_TYPE = "application/x-fileshare";

function dropTarget(e) {
  if (state.trash) return null;
  const crumb = e.target.closest("#crumbs button");
  if (crumb) return { el: crumb, path: crumb.dataset.path };
  if (e.target.closest("#nav-home")) return { el: $("#nav-home"), path: "" };
  const el = e.target.closest(".item");
  const item = el && state.items[el.dataset.i];
  if (item?.dir) return { el, path: item.path };
  if (e.target.closest("#view") && !state.query) return { el: view, path: state.path };
  return null;
}

let dropEl = null;
function highlight(el) {
  dropEl?.classList.remove("drop");
  dropEl = el;
  dropEl?.classList.add("drop");
}

grid.addEventListener("dragstart", (e) => {
  const el = e.target.closest(".item");
  const item = state.items[el.dataset.i];
  if (!state.selected.has(item.path)) { state.selected = new Set([item.path]); updateSelection(); }
  const items = selectedItems().map((i) => ({ path: i.path, name: i.name }));
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(items));
  e.dataTransfer.effectAllowed = "copyMove";
  // Chrome/Edge: перетаскивание одного файла из окна на рабочий стол
  if (items.length === 1 && !item.dir) {
    const url = new URL("/api/download?" + new URLSearchParams({ path: item.path }), location.href);
    e.dataTransfer.setData("DownloadURL", `application/octet-stream:${item.name}:${url}`);
  }
});

addEventListener("dragover", (e) => {
  e.preventDefault(); // иначе браузер откроет брошенный мимо файл
  const internal = e.dataTransfer.types.includes(DRAG_TYPE);
  const external = e.dataTransfer.types.includes("Files") && !internal;
  const target = !dialog.open && !viewer.open && (internal || external) ? dropTarget(e) : null;
  highlight(target?.el);
  e.dataTransfer.dropEffect = !target ? "none" : external || e.ctrlKey ? "copy" : "move";
});
addEventListener("dragleave", (e) => { if (!e.relatedTarget) highlight(null); });
addEventListener("dragend", () => highlight(null));

addEventListener("drop", async (e) => {
  e.preventDefault();
  highlight(null);
  const target = !dialog.open && !viewer.open && dropTarget(e);
  if (!target) return;
  const internal = e.dataTransfer.getData(DRAG_TYPE);
  if (internal) {
    const items = JSON.parse(internal).filter((i) => i.path !== target.path);
    const moving = items.filter((i) => e.ctrlKey || parentOf(i.path) !== target.path);
    if (moving.length) transfer(e.ctrlKey ? "copy" : "move", moving, target.path);
    return;
  }
  // DataTransfer живёт только до первого await — забираем всё сразу
  const list = [...e.dataTransfer.items].filter((i) => i.kind === "file");
  const entries = list.map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  try {
    if (entries.length) {
      const { files, dirs } = await readEntries(entries);
      await upload(files, dirs, target.path);
    } else {
      await upload([...e.dataTransfer.files].map((file) => ({ rel: file.name, file })), [], target.path);
    }
  } catch {
    toast(t("readFailed"));
  }
});

/* ---------- запуск ---------- */

// Чтобы изменения, сделанные другими, появлялись сами
setInterval(() => {
  if (!document.hidden && !dialog.open && !viewer.open && menu.hidden && !state.query && !uploading && $("#lasso").hidden) load(true);
}, 5000);

document.querySelector(".lang").addEventListener("click", (e) => {
  const b = e.target.closest("[data-lang]");
  if (!b) return;
  setLang(b.dataset.lang);
  renderCrumbs();
  state.snapshot = ""; // перерисовать список на новом языке
  load(true);
});

applyLang();
route();
