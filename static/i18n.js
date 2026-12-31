"use strict";

const STRINGS = {
  en: {
    locale: "en-US", appName: "File share", root: "Shared folder", trash: "Recycle Bin", search: "Search",
    newFolder: "New folder", upload: "Upload", uploadFiles: "Upload files", download: "Download",
    downloadZip: "Download as one archive", cut: "Cut", copy: "Copy", paste: "Paste", pasteInto: "Paste into folder",
    rename: "Rename", del: "Delete", delForever: "Delete permanently", restore: "Restore", sort: "Sort",
    open: "Open", properties: "Properties", selectAll: "Select all", refresh: "Refresh",
    back: "Back", forward: "Forward", up: "Up", cancel: "Cancel", ok: "OK", yes: "Yes",
    replace: "Replace", skip: "Skip", keepBoth: "Keep both", applyAll: "Do this for all ({count} more)",
    conflictTitle: "Name already exists",
    conflictText: "The folder already contains “{name}”.\nIf you replace it, the old version goes to the Recycle Bin.",
    delTitle: "Delete?", delForeverTitle: "Delete permanently?",
    delText: "Move {what} to the Recycle Bin?", delForeverText: "Delete {what}? This cannot be undone.",
    oneItem: "“{name}”", manyItems: "the selected items ({count})",
    name: "Name", type: "Type", size: "Size", modified: "Date modified", deleted: "Date deleted",
    location: "Location", from: "Original location", contains: "Contains", contents: "files: {files}, folders: {folders}",
    selectedCount: "Selected: {count}", ascending: "Ascending", descending: "Descending",
    items: "Items: {count}", free: "{free} free of {total}",
    trashEmpty: "Recycle Bin is empty", noResults: "Nothing found",
    folderEmpty: "This folder is empty. Drag files or folders here.",
    uploading: "Uploading: {n} of {total}", cancelUpload: "Cancel",
    uploadFailed: "Could not upload “{name}”", uploadCancelled: "Upload cancelled",
    readFailed: "Could not read the dropped files", noConnection: "No connection to the server",
    error: "Error {status}",
    units: ["B", "KB", "MB", "GB", "TB"],
    folder: "File folder", file: "File", extFile: "{ext} file",
    image: "Image", video: "Video", audio: "Audio", archive: "Archive", pdf: "PDF document",
    word: "Word document", sheet: "Spreadsheet", slides: "Presentation", app: "Application", text: "Text document",
    err_disk_offline: "The storage drive is not connected",
    err_disk_error: "Disk error: {name}",
    err_bad_name: "Invalid name: {name}",
    err_bad_path: "Invalid path",
    err_reserved: "This name is used by the system",
    err_links: "Links are not supported",
    err_not_found: "Not found: {name}",
    err_root: "The root folder cannot be changed",
    err_not_folder: "This is not a folder",
    err_not_file: "This is not a file",
    err_exists: "Already exists: {name}",
    err_file_in_way: "A file with the same name is in the way: {name}",
    err_replace_self: "A folder cannot be replaced by its own contents",
    err_into_self: "A folder cannot be placed inside itself",
    err_bad_id: "Invalid identifier",
    err_gone: "Already removed from the Recycle Bin",
    err_restore_failed: "Could not recreate the original folder",
    err_bad_operation: "Unknown operation",
    err_rejected: "Request rejected",
    err_aborted: "Upload interrupted",
    err_not_viewable: "This file cannot be previewed",
    close: "Close", previous: "Previous", next: "Next",
    cannotShow: "Could not open this file",
    tooLarge: "The file is too large to preview. Download it instead.",
  },
  ru: {
    locale: "ru", appName: "Файлообменник", root: "Общая папка", trash: "Корзина", search: "Поиск",
    newFolder: "Создать папку", upload: "Загрузить", uploadFiles: "Загрузить файлы", download: "Скачать",
    downloadZip: "Скачать одним архивом", cut: "Вырезать", copy: "Копировать", paste: "Вставить", pasteInto: "Вставить в папку",
    rename: "Переименовать", del: "Удалить", delForever: "Удалить навсегда", restore: "Восстановить", sort: "Сортировать",
    open: "Открыть", properties: "Свойства", selectAll: "Выделить всё", refresh: "Обновить",
    back: "Назад", forward: "Вперёд", up: "Вверх", cancel: "Отмена", ok: "ОК", yes: "Да",
    replace: "Заменить", skip: "Пропустить", keepBoth: "Сохранить оба", applyAll: "Применить для всех (ещё {count})",
    conflictTitle: "Такое имя уже есть",
    conflictText: "В папке уже есть «{name}».\nПри замене старая версия попадёт в корзину.",
    delTitle: "Удалить?", delForeverTitle: "Удалить навсегда?",
    delText: "Переместить {what} в корзину?", delForeverText: "Удалить {what} без возможности восстановления?",
    oneItem: "«{name}»", manyItems: "выбранные элементы ({count})",
    name: "Имя", type: "Тип", size: "Размер", modified: "Дата изменения", deleted: "Дата удаления",
    location: "Расположение", from: "Откуда", contains: "Содержит", contents: "файлов: {files}, папок: {folders}",
    selectedCount: "Выбрано: {count}", ascending: "По возрастанию", descending: "По убыванию",
    items: "Элементов: {count}", free: "Свободно {free} из {total}",
    trashEmpty: "Корзина пуста", noResults: "Ничего не найдено",
    folderEmpty: "Эта папка пуста. Перетащите сюда файлы или папки.",
    uploading: "Загрузка: {n} из {total}", cancelUpload: "Отменить",
    uploadFailed: "Не удалось загрузить «{name}»", uploadCancelled: "Загрузка отменена",
    readFailed: "Не удалось прочитать перетащенные файлы", noConnection: "Нет связи с сервером",
    error: "Ошибка {status}",
    units: ["Б", "КБ", "МБ", "ГБ", "ТБ"],
    folder: "Папка с файлами", file: "Файл", extFile: "Файл {ext}",
    image: "Изображение", video: "Видео", audio: "Аудио", archive: "Архив", pdf: "Документ PDF",
    word: "Документ Word", sheet: "Таблица", slides: "Презентация", app: "Приложение", text: "Текстовый документ",
    err_disk_offline: "Диск хранилища не подключён",
    err_disk_error: "Ошибка диска: {name}",
    err_bad_name: "Недопустимое имя: {name}",
    err_bad_path: "Недопустимый путь",
    err_reserved: "Это имя занято системой",
    err_links: "Ссылки не поддерживаются",
    err_not_found: "Не найдено: {name}",
    err_root: "Нельзя изменить корневую папку",
    err_not_folder: "Это не папка",
    err_not_file: "Это не файл",
    err_exists: "Уже существует: {name}",
    err_file_in_way: "Мешает файл с таким именем: {name}",
    err_replace_self: "Нельзя заменить папку её же содержимым",
    err_into_self: "Нельзя поместить папку внутрь самой себя",
    err_bad_id: "Неверный идентификатор",
    err_gone: "Уже удалено из корзины",
    err_restore_failed: "Не удалось воссоздать исходную папку",
    err_bad_operation: "Неизвестная операция",
    err_rejected: "Запрос отклонён",
    err_aborted: "Загрузка прервана",
    err_not_viewable: "Этот файл нельзя посмотреть",
    close: "Закрыть", previous: "Предыдущий", next: "Следующий",
    cannotShow: "Не удалось открыть файл",
    tooLarge: "Файл слишком большой для просмотра. Скачайте его.",
  },
};

let lang = "en";
try {
  if (localStorage.getItem("lang") === "ru") lang = "ru";
} catch { /* хранилище браузера отключено */ }

function t(key, params = {}) {
  const value = STRINGS[lang][key];
  return typeof value === "string" ? value.replace(/\{(\w+)\}/g, (_, p) => params[p]) : value;
}

/** Переводит неизменяемые части страницы. */
function applyLang() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll("[data-t-title]")) el.title = t(el.dataset.tTitle) + (el.dataset.keys ? ` (${el.dataset.keys})` : "");
  for (const el of document.querySelectorAll("[data-t-placeholder]")) el.placeholder = t(el.dataset.tPlaceholder);
  for (const el of document.querySelectorAll("[data-lang]")) el.classList.toggle("active", el.dataset.lang === lang);
}

function setLang(value) {
  lang = value;
  try {
    localStorage.setItem("lang", value);
  } catch { /* выбор не запомнится */ }
  applyLang();
}
