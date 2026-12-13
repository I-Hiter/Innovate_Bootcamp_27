(function (root) {
  "use strict";

  const MAX_JSON_BYTES = 100_000;
  const MAX_ARCHIVE_BYTES = 1_000_000;
  const ZIP_FILE_HEADER = 0x04034b50;
  const ZIP_DIRECTORY_HEADER = 0x02014b50;
  const ZIP_HEADER_BYTES = 30;
  const decoder = new TextDecoder("utf-8", { fatal: true });

  function makeArchive(state, excel, now = new Date()) {
    const timestamp = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Shanghai",
      dateStyle: "short",
      timeStyle: "medium",
    }).format(now).replace(" ", "_").replaceAll(":", "-");
    const stem = `bootcamp27-${timestamp}`;
    const { CFB } = root.XLSX;
    const zip = CFB.utils.cfb_new();
    CFB.utils.cfb_add(zip, `${stem}.json`, new TextEncoder().encode(JSON.stringify(state, null, 2)));
    CFB.utils.cfb_add(zip, `${stem}.xlsx`, Uint8Array.from(atob(excel), character => character.charCodeAt(0)));
    return { name: `${stem}.zip`, data: CFB.write(zip, { fileType: "zip", type: "base64" }) };
  }

  // Archives from the workbench put the JSON backup in an ordinary ZIP file entry.
  // Read only that entry, without opening the accompanying workbook.
  function findBackupEntry(buffer) {
    const view = new DataView(buffer);
    let offset = 0;
    let backup = null;
    while (offset + 4 <= view.byteLength) {
      const signature = view.getUint32(offset, true);
      if (signature === ZIP_DIRECTORY_HEADER) break;
      if (signature !== ZIP_FILE_HEADER || offset + ZIP_HEADER_BYTES > view.byteLength) {
        throw new Error("Invalid ZIP header");
      }
      const flags = view.getUint16(offset + 6, true);
      const method = view.getUint16(offset + 8, true);
      const compressedSize = view.getUint32(offset + 18, true);
      const size = view.getUint32(offset + 22, true);
      const nameLength = view.getUint16(offset + 26, true);
      const extraLength = view.getUint16(offset + 28, true);
      const nameOffset = offset + ZIP_HEADER_BYTES;
      const contentOffset = nameOffset + nameLength + extraLength;
      const nextOffset = contentOffset + compressedSize;
      if ((flags & 9) || nextOffset > view.byteLength) throw new Error("Unsupported ZIP entry");
      const filename = decoder.decode(new Uint8Array(buffer, nameOffset, nameLength));
      if (filename === "event-backup.json" || /^bootcamp27-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/.test(filename)) {
        if (backup || size > MAX_JSON_BYTES || ![0, 8].includes(method)) throw new Error("Invalid backup entry");
        backup = { bytes: new Uint8Array(buffer, contentOffset, compressedSize), method, size };
      }
      offset = nextOffset;
    }
    if (!backup) throw new Error("Missing JSON backup");
    return backup;
  }

  async function readEntry({ bytes, method, size }) {
    if (method === 0) {
      if (bytes.length !== size) throw new Error("Incorrect backup length");
      return decoder.decode(bytes);
    }
    const output = new Uint8Array(size);
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    let offset = 0;
    try {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        if (offset + chunk.value.length > size) throw new Error("Incorrect backup length");
        output.set(chunk.value, offset);
        offset += chunk.value.length;
      }
    } finally {
      await reader.cancel();
    }
    if (offset !== size) throw new Error("Incorrect backup length");
    return decoder.decode(output);
  }

  async function readBackup(file) {
    const zip = file.name.toLowerCase().endsWith(".zip");
    if (file.size > (zip ? MAX_ARCHIVE_BYTES : MAX_JSON_BYTES)) throw new Error("Backup is too large");
    const text = zip ? await readEntry(findBackupEntry(await file.arrayBuffer())) : await file.text();
    return JSON.parse(text);
  }

  const backup = { makeArchive, readBackup };
  if (typeof module === "object") module.exports = backup;
  else root.BootcampBackup = backup;
}(globalThis));
