const fileInput = document.getElementById("fileInput");
const dropZone = document.getElementById("dropZone");
const results = document.getElementById("results");

const maxWidthEl = document.getElementById("maxWidth");
const maxHeightEl = document.getElementById("maxHeight");
const qualityEl = document.getElementById("quality");
const formatEl = document.getElementById("format");

const outputStore = new Map(); // id -> { blob, name }
const downloadAllBtn = document.getElementById("downloadAllBtn");
const zipProgressBar = document.getElementById("zipProgressBar");
const zipStatus = document.getElementById("zipStatus");
let nextId = 1;

/* Drag and select */
fileInput.addEventListener("change", () => handleFiles(fileInput.files));

["dragenter", "dragover"].forEach((evt) =>
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.add("active");
  })
);
["dragleave", "drop"].forEach((evt) =>
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (evt === "drop") handleFiles(e.dataTransfer.files);
    dropZone.classList.remove("active");
  })
);

function handleFiles(fileList) {
  const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
  if (files.length === 0) return;
  files.forEach(processOne);
}

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024,
    sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const val = bytes / Math.pow(k, i);
  return `${val.toFixed(val >= 100 ? 0 : val >= 10 ? 1 : 2)} ${sizes[i]}`;
}

function createCard(title, id) {
  const card = document.createElement("article");
  card.className = "card";
  card.dataset.id = id;
  card.innerHTML = `
    <div class="card_head">
      <div class="file-title"></div>
      <span class="badge">Pending</span>
    </div>
    <img class="preview" alt="preview" />
    <div class="card_body">
      <div class="meta js_meta"></div>
      <div class="actions">
        <button class="btn btn_primary js_download" disabled><span class="btn_glow"></span>Download</button>
        <button class="btn js_recompress" disabled><span class="btn_glow"></span>Try smaller</button>
      </div>
      <div class="progress"><div class="progress_bar"></div></div>
    </div>
  `;
  card.querySelector(".file-title").textContent = title;
  results.prepend(card);
  return card;
}

async function processOne(file) {
  const id = nextId++;
  const card = createCard(file.name, id);
  const badge = card.querySelector(".badge");
  const img = card.querySelector(".preview");
  const meta = card.querySelector(".js_meta");
  const btnDownload = card.querySelector(".js_download");
  const btnRe = card.querySelector(".js_recompress");
  const bar = card.querySelector(".progress_bar");

  try {
    bar.style.width = "10%";
    const arrayBuf = await file.arrayBuffer();
    const blobOriginal = new Blob([arrayBuf], { type: file.type });
    const bitmap = await createImageBitmap(blobOriginal);
    bar.style.width = "30%";

    const maxW = clampInt(maxWidthEl.value, 1, 20000);
    const maxH = clampInt(maxHeightEl.value, 1, 20000);
    const quality = clampNum(qualityEl.value, 0, 1);
    const chosenFormat = formatEl.value;

    const { canvas, outWidth, outHeight } = drawToCanvas(bitmap, maxW, maxH);
    bar.style.width = "60%";

    // Decide final output type
    let finalType;
    if (chosenFormat === "auto") {
      if (hasAlphaCandidate(file.type)) {
        finalType = "image/webp";
      } else if (file.type.includes("jpeg") || file.type.includes("jpg")) {
        finalType = "image/jpeg";
      } else {
        finalType = "image/png";
      }
    } else {
      finalType = chosenFormat; // honour manual choice
    }

    const outBlob = await canvasToBlob(canvas, finalType, quality);
    bar.style.width = "85%";

    // Choose which blob to keep
    const bestBlob =
      chosenFormat === "auto" && outBlob.size >= blobOriginal.size
        ? blobOriginal
        : outBlob;

    const previewUrl = URL.createObjectURL(bestBlob);
    img.src = previewUrl;

    const saved = blobOriginal.size - bestBlob.size;
    const pct = blobOriginal.size
      ? Math.round((saved * 100) / blobOriginal.size)
      : 0;

    const ext = mimeToExt(bestBlob.type) || extFromName(file.name) || "bin";
    const outName = normaliseName(file.name, ext);

    meta.innerHTML = `
      Original ${formatBytes(blobOriginal.size)}  →  Output ${formatBytes(
      bestBlob.size
    )}<br/>
      Size change ${saved >= 0 ? "saved" : "added"} ${formatBytes(
      Math.abs(saved)
    )}  (${pct}%)<br/>
      Output type ${
        bestBlob.type || "unknown"
      }  •  ${outWidth} by ${outHeight}px
    `;

    btnDownload.disabled = false;
    btnDownload.onclick = () => downloadBlob(bestBlob, outName);

    btnRe.disabled = false;
    btnRe.onclick = async () => {
      qualityEl.value = Math.max(0.6, quality - 0.1).toFixed(2);
      await processAgain(card, id, bitmap, blobOriginal, previewUrl);
    };

    outputStore.set(id, { blob: bestBlob, name: outName });
    updateBatchUI();

    badge.textContent = "Done";
    badge.style.borderColor = getComputedStyle(
      document.documentElement
    ).getPropertyValue("--ok");
    badge.style.color = "#d1ffd8";
    bar.style.width = "100%";
  } catch (err) {
    console.error(err);
    badge.textContent = "Failed";
    badge.style.borderColor = getComputedStyle(
      document.documentElement
    ).getPropertyValue("--bad");
    badge.style.color = "#ffd6d4";
  }
}

function clampInt(v, min, max) {
  const n = Math.floor(Number(v));
  return Math.min(max, Math.max(min, isNaN(n) ? min : n));
}
function clampNum(v, min, max) {
  const n = Number(v);
  return Math.min(max, Math.max(min, isNaN(n) ? min : n));
}

function hasAlphaCandidate(mime) {
  return mime.includes("png") || mime.includes("webp");
}
function mimeToExt(mime) {
  if (!mime) return "";
  if (mime.includes("jpeg")) return "jpg";
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  return "";
}
function extFromName(name) {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/i);
  return m ? m[1] : "";
}
function normaliseName(name, newExt) {
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  return `${base}.${newExt}`;
}

function drawToCanvas(bitmap, maxW, maxH) {
  const { width, height } = bitmap;
  const scale = Math.min(maxW / width, maxH / height, 1);
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));

  let canvas;
  if (typeof OffscreenCanvas !== "undefined") {
    canvas = new OffscreenCanvas(outW, outH);
  } else {
    canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
  }

  const ctx = canvas.getContext("2d", { alpha: true, desynchronized: true });
  if (ctx.imageSmoothingEnabled !== undefined) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
  }
  ctx.clearRect(0, 0, outW, outH);
  ctx.drawImage(bitmap, 0, 0, outW, outH);

  if (!(canvas instanceof OffscreenCanvas)) {
    canvas.width = outW;
    canvas.height = outH;
    const ctx2 = canvas.getContext("2d", { alpha: true });
    ctx2.imageSmoothingEnabled = true;
    ctx2.imageSmoothingQuality = "high";
    ctx2.drawImage(bitmap, 0, 0, outW, outH);
  }

  return { canvas, outWidth: outW, outHeight: outH };
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    if (
      typeof OffscreenCanvas !== "undefined" &&
      canvas instanceof OffscreenCanvas
    ) {
      canvas.convertToBlob({ type, quality }).then(resolve).catch(reject);
      return;
    }
    const c = canvas;
    c.toBlob(
      (blob) => {
        if (!blob) reject(new Error("Failed to create blob"));
        else resolve(blob);
      },
      type,
      quality
    );
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function processAgain(card, id, bitmap, blobOriginal, oldUrl) {
  const badge = card.querySelector(".badge");
  const img = card.querySelector(".preview");
  const meta = card.querySelector(".js_meta");
  const btnDownload = card.querySelector(".js_download");
  const bar = card.querySelector(".progress_bar");

  URL.revokeObjectURL(oldUrl);
  badge.textContent = "Recomputing";
  bar.style.width = "15%";

  const maxW = clampInt(maxWidthEl.value, 1, 20000);
  const maxH = clampInt(maxHeightEl.value, 1, 20000);
  const quality = clampNum(qualityEl.value, 0, 1);
  const chosenFormat = formatEl.value;

  const { canvas, outWidth, outHeight } = drawToCanvas(bitmap, maxW, maxH);
  bar.style.width = "50%";

  // Same finalType logic as processOne
  let finalType;
  if (chosenFormat === "auto") {
    if (hasAlphaCandidate(blobOriginal.type)) {
      finalType = "image/webp";
    } else if (
      blobOriginal.type.includes("jpeg") ||
      blobOriginal.type.includes("jpg")
    ) {
      finalType = "image/jpeg";
    } else {
      finalType = "image/png";
    }
  } else {
    finalType = chosenFormat;
  }

  const outBlob = await canvasToBlob(canvas, finalType, quality);
  bar.style.width = "85%";

  const bestBlob =
    chosenFormat === "auto" && outBlob.size >= blobOriginal.size
      ? blobOriginal
      : outBlob;

  const previewUrl = URL.createObjectURL(bestBlob);
  img.src = previewUrl;

  const saved = blobOriginal.size - bestBlob.size;
  const pct = blobOriginal.size
    ? Math.round((saved * 100) / blobOriginal.size)
    : 0;
  const ext = mimeToExt(bestBlob.type) || extFromName("out") || "bin";
  const outName = normaliseName("recompressed", ext);

  meta.innerHTML = `
    Output ${formatBytes(bestBlob.size)}  •  ${pct}% change<br/>
    Type ${bestBlob.type || "unknown"}  •  ${outWidth} by ${outHeight}px
  `;

  btnDownload.disabled = false;
  btnDownload.onclick = () => downloadBlob(bestBlob, outName);

  outputStore.set(id, { blob: bestBlob, name: outName });
  updateBatchUI();

  badge.textContent = "Done";
  bar.style.width = "100%";
}

/* Batch zip */
downloadAllBtn.addEventListener("click", async () => {
  if (outputStore.size === 0) return;

  downloadAllBtn.disabled = true;
  zipStatus.textContent = "Preparing archive";
  zipProgressBar.style.width = "2%";

  const zip = new JSZip();
  let index = 1;
  for (const { blob, name } of outputStore.values()) {
    const safeName = name.replace(/[^a-z0-9._-]/gi, "_");
    const num = String(index).padStart(2, "0");
    const finalName = `${num}_${safeName}`;
    zip.file(finalName, blob);
    index += 1;
  }

  const total = outputStore.size;
  const blobZip = await zip.generateAsync(
    { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
    (meta) => {
      const pct = Math.max(2, Math.floor(meta.percent));
      zipProgressBar.style.width = `${pct}%`;
      zipStatus.textContent = `Zipping ${Math.min(
        100,
        pct
      )}% of ${total} files`;
    }
  );

  const timeStamp = new Date().toISOString().replace(/[:.]/g, "");
  const zipName = `SWC_Image_Compressor_${timeStamp}.zip`;
  downloadBlob(blobZip, zipName);

  zipStatus.textContent = `Archive ready: ${total} files`;
  setTimeout(() => {
    zipProgressBar.style.width = "0%";
    zipStatus.textContent = "Done";
    downloadAllBtn.disabled = false;
  }, 800);
});

function updateBatchUI() {
  const count = outputStore.size;
  downloadAllBtn.disabled = count === 0;
  zipStatus.textContent =
    count === 0 ? "No files yet" : `${count} file${count > 1 ? "s" : ""} ready`;
}

// Email preset
;(() => {
  const field = id => document.getElementById(id);
  const control = field('toolExtra');
  control.addEventListener('click', () => {
    const values = {"maxWidth": 1280, "maxHeight": 1280, "quality": 0.75};
    for (const [key, value] of Object.entries(values)) {
      const input = field(key);
      input.value = value;
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
    }
  });
})();
