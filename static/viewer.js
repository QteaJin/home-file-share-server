"use strict";

/* Просмотр картинок и текстовых файлов по двойному щелчку. */

const IMAGE_EXT = "jpg jpeg png gif bmp webp svg".split(" "); // HEIC и TIFF браузер не показывает
const TEXT_EXT = ["md", "txt"];
const TEXT_LIMIT = 2 * 1024 * 1024;

const viewer = $("#viewer");
const viewerBody = $("#viewer-body");
// html: false — файлы загружает кто угодно, их разметка не должна выполняться
const markdown = window.markdownit({ html: false, linkify: true }).disable("image");

const isViewable = (item) => !item.dir && [...IMAGE_EXT, ...TEXT_EXT].includes(extOf(item.name));

let viewed = null; // {items, index}
let viewSeq = 0;

function openViewer(item) {
  const items = state.items.filter(isViewable);
  viewed = { items, index: items.findIndex((i) => i.path === item.path) };
  viewer.showModal();
  showViewed();
}

/** Блокнот в Windows сохраняет по-разному: UTF-8, UTF-16 или windows-1251. */
function decodeText(buffer) {
  const [a, b] = new Uint8Array(buffer);
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1251").decode(buffer);
  }
}

function message(text) {
  const p = document.createElement("p");
  p.className = "note";
  p.textContent = text;
  viewerBody.replaceChildren(p);
}

async function showViewed() {
  const seq = ++viewSeq;
  const item = viewed.items[viewed.index];
  const ext = extOf(item.name);
  const url = "/api/view?" + new URLSearchParams({ path: item.path, v: item.mtime });
  $("#viewer-name").textContent = item.name;
  for (const id of ["#viewer-prev", "#viewer-next"]) $(id).hidden = viewed.items.length < 2;
  viewerBody.scrollTop = 0;
  viewerBody.replaceChildren();

  if (IMAGE_EXT.includes(ext)) {
    const img = new Image();
    img.alt = item.name;
    img.onerror = () => seq === viewSeq && message(t("cannotShow"));
    img.src = url;
    viewerBody.append(img);
    return;
  }
  if (item.size > TEXT_LIMIT) return message(t("tooLarge"));
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error();
    const text = decodeText(await res.arrayBuffer());
    if (seq !== viewSeq) return; // уже открыли другой файл
    const page = document.createElement(ext === "md" ? "article" : "pre");
    if (ext === "md") {
      page.innerHTML = markdown.render(text);
      for (const link of page.querySelectorAll("a")) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
    } else {
      page.textContent = text;
    }
    viewerBody.replaceChildren(page);
  } catch {
    if (seq === viewSeq) message(t("cannotShow"));
  }
}

function stepViewer(delta) {
  viewed.index = (viewed.index + delta + viewed.items.length) % viewed.items.length;
  showViewed();
}

$("#viewer-prev").onclick = () => stepViewer(-1);
$("#viewer-next").onclick = () => stepViewer(1);
$("#viewer-close").onclick = () => viewer.close();
$("#viewer-download").onclick = () => downloadItems([viewed.items[viewed.index]]);
viewer.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  if (viewed.items.length > 1) stepViewer(e.key === "ArrowLeft" ? -1 : 1);
});
viewer.addEventListener("close", () => {
  viewSeq++;
  viewerBody.replaceChildren();
  view.focus({ preventScroll: true });
});
addEventListener("hashchange", () => viewer.open && viewer.close());
