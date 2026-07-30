function normalizeSpaces(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function isPureNumber(line) {
  return /^\d+$/.test(line);
}

async function extractPdfLines(bytes) {
  const pdf = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
  const lines = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageLines = [];
    let current = "";
    let lastY = null;

    content.items.forEach((item) => {
      const text = item.str || "";
      const y = item.transform ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(lastY - y) > 2) {
        if (current.trim()) pageLines.push(normalizeSpaces(current));
        current = text;
      } else {
        current += (current && text && !current.endsWith(" ") && !text.startsWith(" ") ? " " : "") + text;
      }
      if (y !== null) lastY = y;
    });

    if (current.trim()) pageLines.push(normalizeSpaces(current));
    lines.push(...pageLines);
  }

  return lines.filter(Boolean);
}

function pickHeader(lines, label) {
  const prefix = `${label}:`;
  const found = lines.find((line) => line.startsWith(prefix));
  if (!found) return "";
  return normalizeSpaces(found.slice(prefix.length));
}

function findTableStart(lines) {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].toLowerCase();
    if (line.includes("№") && line.includes("товар") && (line.includes("шт") || line.includes("фото"))) {
      return i + 1;
    }
    if (line === "шт" || line === "№ фото товар шт") {
      return i + 1;
    }
  }

  // Fallback: first lone number after header block
  for (let i = 0; i < lines.length; i += 1) {
    if (isPureNumber(lines[i]) && Number(lines[i]) === 1) return i;
  }
  return -1;
}

function splitProductBody(bodyLines) {
  const joined = bodyLines.map(normalizeSpaces).filter(Boolean);
  if (!joined.length) {
    return { title: "", article: "", barcodes: "" };
  }

  const barcodeIdx = joined.findIndex((line) => /штрих[-\s]?код/i.test(line));
  let titleParts;
  let barcodeParts;

  if (barcodeIdx >= 0) {
    titleParts = joined.slice(0, barcodeIdx + 1);
    barcodeParts = joined.slice(barcodeIdx + 1);
  } else {
    titleParts = joined;
    barcodeParts = [];
  }

  const titleJoined = titleParts.join(" ");
  const barcodeMatch = titleJoined.match(/^(.*?)(?:\s*штрих[-\s]?код\s*:?\s*)(.*)$/i);
  let title = titleJoined;
  let barcodes = barcodeParts.join(", ");

  if (barcodeMatch) {
    title = normalizeSpaces(barcodeMatch[1]);
    const inlineCodes = normalizeSpaces(barcodeMatch[2]);
    barcodes = [inlineCodes, barcodes].filter(Boolean).join(", ");
  }

  // Split trailing article token from title when possible:
  // "... L +34 fox-360-green-black-L(50)" → title + article
  const tokens = title.split(" ");
  let article = "";
  if (tokens.length >= 2) {
    const last = tokens[tokens.length - 1];
    if (/[a-z]/i.test(last) && /[-_/]/.test(last)) {
      article = last;
      title = normalizeSpaces(tokens.slice(0, -1).join(" "));
    }
  }

  barcodes = barcodes
    .split(",")
    .map((part) => normalizeSpaces(part))
    .filter(Boolean)
    .join(", ");

  return { title, article, barcodes };
}

function formatProductCell({ title, article, barcodes }) {
  const head = [title, article].filter(Boolean).join(" ");
  if (!barcodes) return head;
  return `${head}\n\nШтрих-код: ${barcodes}`;
}

function parseAssemblyList(lines) {
  const meta = {
    printDate: pickHeader(lines, "Дата печати"),
    organization: pickHeader(lines, "Организация"),
    externalOrder: pickHeader(lines, "Внешний номер заказа"),
    warehouse: pickHeader(lines, "Склад назначения"),
    consignee: pickHeader(lines, "Грузополучатель")
  };

  const start = findTableStart(lines);
  if (start < 0) {
    throw new Error("Не нашёл таблицу товаров в PDF. Нужен лист сборки WB.");
  }

  const items = [];
  let i = start;
  let expectedIndex = 1;

  while (i < lines.length) {
    // Seek the next expected index line.
    while (i < lines.length && !(isPureNumber(lines[i]) && Number(lines[i]) === expectedIndex)) {
      i += 1;
    }
    if (i >= lines.length) break;

    i += 1; // skip index line
    const block = [];
    while (i < lines.length) {
      if (isPureNumber(lines[i]) && Number(lines[i]) === expectedIndex + 1) {
        break;
      }
      block.push(lines[i]);
      i += 1;
    }

    let qty = null;
    let qtyAt = -1;
    for (let j = block.length - 1; j >= 0; j -= 1) {
      if (isPureNumber(block[j]) && block[j].length < 8) {
        qty = Number(block[j]);
        qtyAt = j;
        break;
      }
    }

    if (qty === null || qtyAt < 0) {
      expectedIndex += 1;
      continue;
    }

    const bodyClean = block.slice(0, qtyAt);
    if (!bodyClean.length) {
      expectedIndex += 1;
      continue;
    }

    const parts = splitProductBody(bodyClean);
    items.push({
      index: expectedIndex,
      qty,
      product: formatProductCell(parts),
      ...parts
    });
    expectedIndex += 1;
  }

  if (!items.length) {
    throw new Error("В PDF не удалось разобрать позиции листа сборки.");
  }

  return { meta, items };
}

async function buildWorkbook(parsed) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Nostradamus";
  const sheet = workbook.addWorksheet("PDF to Excel", {
    properties: { defaultRowHeight: 18 },
    views: [{ state: "normal", showGridLines: true }]
  });

  sheet.columns = [
    { key: "num", width: 8 },
    { key: "photo", width: 16 },
    { key: "product", width: 74 },
    { key: "qty", width: 10 }
  ];

  const headerLines = [
    metaLine("Дата печати", parsed.meta.printDate),
    metaLine("Организация", parsed.meta.organization),
    metaLine("Внешний номер заказа", parsed.meta.externalOrder),
    metaLine("Склад назначения", parsed.meta.warehouse),
    metaLine("Грузополучатель", parsed.meta.consignee || "Wildberries")
  ];

  headerLines.forEach((text, idx) => {
    const rowNumber = idx + 1;
    sheet.mergeCells(rowNumber, 1, rowNumber, 4);
    const cell = sheet.getCell(rowNumber, 1);
    cell.value = text;
    cell.font = { bold: true, size: 12 };
  });

  const tableHeaderRow = 7;
  const headers = ["№", "Фото", "Товар", "Шт"];
  headers.forEach((title, col) => {
    const cell = sheet.getCell(tableHeaderRow, col + 1);
    cell.value = title;
    cell.font = { bold: true };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFEFEFEF" }
    };
    cell.border = thinBorder();
  });
  sheet.getRow(tableHeaderRow).height = 22;

  parsed.items.forEach((item, offset) => {
    const rowNumber = tableHeaderRow + 1 + offset;
    const row = sheet.getRow(rowNumber);
    row.height = 72;

    const values = [String(item.index), null, item.product, item.qty];
    values.forEach((value, col) => {
      const cell = row.getCell(col + 1);
      cell.value = value;
      cell.border = thinBorder();
      if (col === 0 || col === 1 || col === 3) {
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      } else {
        cell.alignment = { horizontal: "left", vertical: "top", wrapText: true };
      }
      cell.font = { size: 11 };
    });
  });

  sheet.pageSetup = {
    orientation: "portrait",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    paperSize: 9
  };

  return workbook;
}

function metaLine(label, value) {
  const text = value ? `${label}: ${value}` : `${label}:`;
  return text;
}

function thinBorder() {
  const side = { style: "thin", color: { argb: "FFB0B0B0" } };
  return { top: side, left: side, bottom: side, right: side };
}

async function workbookToBytes(workbook) {
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

function downloadBytes(bytes, filename) {
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function convertedFilename(originalName) {
  const base = (originalName || "list.pdf").replace(/\.pdf$/i, "");
  return `${base}_converted.xlsx`;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderPreview(root, parsed) {
  const meta = [
    metaLine("Дата печати", parsed.meta.printDate),
    metaLine("Организация", parsed.meta.organization),
    metaLine("Внешний номер заказа", parsed.meta.externalOrder),
    metaLine("Склад назначения", parsed.meta.warehouse),
    metaLine("Грузополучатель", parsed.meta.consignee || "Wildberries")
  ]
    .map((line) => `<div>${escapeHtml(line)}</div>`)
    .join("");

  const rows = parsed.items
    .map(
      (item) => `<tr>
        <td class="num">${escapeHtml(item.index)}</td>
        <td class="photo"></td>
        <td class="product">${escapeHtml(item.product)}</td>
        <td class="qty">${escapeHtml(item.qty)}</td>
      </tr>`
    )
    .join("");

  root.innerHTML = `
    <h3>Превью листа сборки</h3>
    <div class="meta">${meta}</div>
    <table>
      <thead>
        <tr>
          <th>№</th>
          <th>Фото</th>
          <th>Товар</th>
          <th>Шт</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function initListTool(root) {
  if (!root || root.dataset.listReady === "true") return;
  root.dataset.listReady = "true";

  const dropzone = root.querySelector("#list-dropzone");
  const fileInput = root.querySelector("#list-file");
  const status = root.querySelector("#list-status");
  const preview = root.querySelector("#list-preview");
  const processBtn = root.querySelector("#list-process");
  const downloadBtn = root.querySelector("#list-download");
  const printBtn = root.querySelector("#list-print");

  let currentFile = null;
  let excelBytes = null;
  let parsed = null;

  function setStatus(message, tone = "info") {
    status.textContent = message;
    status.dataset.tone = tone;
  }

  function resetOutput() {
    excelBytes = null;
    parsed = null;
    preview.innerHTML = "";
    downloadBtn.disabled = true;
    printBtn.disabled = true;
    processBtn.disabled = !currentFile;
  }

  async function processFile(file) {
    if (!file) return;
    currentFile = file;
    resetOutput();
    setStatus("Читаем PDF листа сборки…", "info");
    processBtn.disabled = true;

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const lines = await extractPdfLines(bytes);
      parsed = parseAssemblyList(lines);
      const workbook = await buildWorkbook(parsed);
      excelBytes = await workbookToBytes(workbook);
      renderPreview(preview, parsed);
      setStatus(
        `Готово: ${parsed.items.length} позиций. Склад: ${parsed.meta.warehouse || "—"}. Можно скачать Excel или печатать.`,
        "success"
      );
      downloadBtn.disabled = false;
      printBtn.disabled = false;
    } catch (error) {
      console.error(error);
      setStatus(error?.message || "Не удалось сконвертировать PDF.", "error");
    } finally {
      processBtn.disabled = !currentFile;
    }
  }

  function pickFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name)) {
      setStatus("Нужен файл в формате PDF.", "error");
      return;
    }
    currentFile = file;
    resetOutput();
    setStatus(`Выбран файл: ${file.name}. Нажмите «Конвертировать».`, "info");
    processBtn.disabled = false;
  }

  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-dragover");
    pickFile(event.dataTransfer?.files?.[0]);
  });

  fileInput.addEventListener("change", () => pickFile(fileInput.files?.[0]));
  processBtn.addEventListener("click", () => processFile(currentFile));
  downloadBtn.addEventListener("click", () => {
    if (!excelBytes || !currentFile) return;
    downloadBytes(excelBytes, convertedFilename(currentFile.name));
  });
  printBtn.addEventListener("click", () => {
    if (!parsed) return;
    window.print();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initListTool(document.querySelector("#list-app"));
});
