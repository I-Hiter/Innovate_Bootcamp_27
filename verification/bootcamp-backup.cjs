const assert = require("node:assert/strict");
const { test } = require("node:test");
const Excel = require("../vendor/sheetjs-0.20.3.min.js");
const Backup = require("../bootcamp-backup.js");
globalThis.XLSX = Excel;

const state = { version: 2, draw: ["A", "B", "C", "D"], qualification: {}, elimination: {}, teamNames: { A: "星火" } };

test("ZIP and both entries share a Beijing timestamp and import restores the JSON", async () => {
  const excel = Excel.utils.book_new();
  Excel.utils.book_append_sheet(excel, Excel.utils.aoa_to_sheet([["星火"]]), "赛果");
  const workbook = Excel.write(excel, { type: "base64", bookType: "xlsx" });
  const archive = Backup.makeArchive(state, workbook, new Date("2026-12-13T03:04:05Z"));
  assert.equal(archive.name, "bootcamp27-2026-12-13_11-04-05.zip");
  const bytes = Buffer.from(archive.data, "base64");
  const zip = Excel.CFB.read(bytes, { type: "buffer" });
  assert.ok(Excel.CFB.find(zip, "/bootcamp27-2026-12-13_11-04-05.json"));
  const sheet = Excel.CFB.find(zip, "/bootcamp27-2026-12-13_11-04-05.xlsx");
  assert.equal(Excel.read(sheet.content, { type: "array" }).Sheets.赛果.A1.v, "星火");
  assert.deepEqual(await Backup.readBackup(new File([bytes], archive.name)), state);
});

test("imports the prior compressed reset ZIP and standalone JSON, and rejects an invalid ZIP", async () => {
  const zip = Excel.CFB.utils.cfb_new();
  Excel.CFB.utils.cfb_add(zip, "event-backup.json", new TextEncoder().encode(JSON.stringify(state)));
  Excel.CFB.utils.cfb_add(zip, "event-results.xlsx", Uint8Array.of(1, 2, 3));
  const bytes = Buffer.from(Excel.CFB.write(zip, { fileType: "zip", type: "base64", compression: true }), "base64");
  assert.equal(bytes.readUInt16LE(8), 8);
  assert.deepEqual(await Backup.readBackup(new File([bytes], "重置前备份.zip")), state);
  assert.deepEqual(await Backup.readBackup(new File([JSON.stringify(state)], "旧备份.json")), state);
  await assert.rejects(Backup.readBackup(new File(["bad!"], "invalid.zip")));
});
