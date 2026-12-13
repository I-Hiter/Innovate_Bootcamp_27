(() => {
  "use strict";

  const Excel = window.XLSX;
  const T = window.Tournament;
  const template = window.BootcampScoreSheetTemplate;
  const worksheetNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  function parse(xml) {
    return new DOMParser().parseFromString(xml, "application/xml");
  }

  function elements(node, name) {
    return [...node.getElementsByTagNameNS(worksheetNamespace, name)];
  }

  function append(node, name, text) {
    const element = node.ownerDocument.createElementNS(worksheetNamespace, name);
    if (text !== undefined) element.textContent = text;
    node.append(element);
    return element;
  }

  function applyDurationStyles(styles, templateTimeStyle) {
    const formats = styles.createElementNS(worksheetNamespace, "numFmts");
    styles.documentElement.prepend(formats);
    formats.setAttribute("count", "1");
    const format = append(formats, "numFmt");
    format.setAttribute("numFmtId", "164");
    format.setAttribute("formatCode", "[m]:ss");

    const definitions = elements(styles, "cellXfs")[0];
    function addDurationStyle(base) {
      const index = definitions.children.length;
      const definition = definitions.children[base].cloneNode(true);
      definition.setAttribute("numFmtId", "164");
      definition.setAttribute("applyNumberFormat", "1");
      definitions.append(definition);
      definitions.setAttribute("count", definitions.children.length);
      return index;
    }

    return { summary: addDurationStyle(0), detail: addDurationStyle(templateTimeStyle) };
  }

  function fillDetail(sheet, { record, winner }, timeStyle, teamName) {
    const qualifying = record.rounds.length === 1;
    if (qualifying) {
      elements(sheet, "dimension")[0].setAttribute("ref", "A1:M18");
      for (const row of elements(sheet, "row")) {
        if (Number(row.getAttribute("r")) > 18) row.remove();
      }
      for (const merge of elements(sheet, "mergeCell")) {
        if (Number(merge.getAttribute("ref").match(/\d+$/)[0]) > 18) merge.remove();
      }
      elements(sheet, "mergeCells")[0].setAttribute("count", elements(sheet, "mergeCell").length);
    }

    const columns = elements(sheet, "cols")[0];
    columns.replaceChildren();
    [17, 11, 12, 12, 12, 13, 17, 0, 13, 3, 15, 12, 16].forEach((width, index) => {
      const column = append(columns, "col");
      column.setAttribute("min", index + 1);
      column.setAttribute("max", index + 1);
      column.setAttribute("customWidth", "1");
      column.setAttribute("width", width);
      if (!width) column.setAttribute("hidden", "1");
    });

    const cells = new Map(elements(sheet, "c").map(cell => [cell.getAttribute("r"), cell]));
    function value(address, data, style) {
      let cell = cells.get(address);
      if (!cell) {
        const row = elements(sheet, "row").find(entry => entry.getAttribute("r") === address.slice(1));
        const following = elements(row, "c").find(entry => entry.getAttribute("r")[0] > address[0]);
        cell = sheet.createElementNS(worksheetNamespace, "c");
        cell.setAttribute("r", address);
        row.insertBefore(cell, following ?? null);
        cells.set(address, cell);
      }
      cell.replaceChildren();
      cell.removeAttribute("t");
      if (style !== undefined) cell.setAttribute("s", style);
      if (typeof data === "string") {
        cell.setAttribute("t", "inlineStr");
        append(append(cell, "is"), "t", data);
      } else if (data != null) {
        append(cell, "v", data);
      }
    }

    function formula(address, cached, replacement) {
      const cell = cells.get(address);
      if (replacement) elements(cell, "f")[0].textContent = replacement;
      for (const existing of elements(cell, "v")) existing.remove();
      append(cell, "v", cached);
    }

    const total = values => values.reduce((sum, points) => sum + points, 0);
    const team = index => teamName(record.teams[index]);
    value("M1", "正式用时");
    record.rounds.forEach((round, index) => {
      const offset = index * 18;
      const score = T.roundScore(round);
      value(`A${2 + offset}`, `攻方 · ${team(index)}`);
      value(`G${2 + offset}`, qualifying ? "无守方" : `守方 · ${team(1 - index)}`);
      round.areas.forEach((reached, position) => value(`B${4 + position + offset}`, Number(reached)));
      function applyObjects(items, start, fault) {
        items.forEach((item, position) => {
          const row = start + position + offset;
          value(`B${row}`, Number(item.done));
          value(`C${row}`, Number(item[fault]));
          value(`D${row}`, Number(item.multiplier === 12));
          value(`E${row}`, Number(item.multiplier === 14));
        });
      }
      applyObjects(round.pickup, 9, "dropped");
      applyObjects(round.placement, 14, "blocked");
      value(`B${17 + offset}`, Number(round.bonus));
      formula(`C${4 + offset}`, total(score.areas));
      formula(`F${9 + offset}`, total(score.pickup));
      formula(`F${14 + offset}`, total(score.placed) + score.bonus);
      formula(`I${14 + offset}`, score.defense);
      formula(`A${18 + offset}`, score.attack);
      formula(`G${18 + offset}`, score.defense);

      const seconds = T.officialSeconds(T.savedTime(round));
      value(`K${2 + index}`, team(index));
      value(`M${2 + index}`, round.timer?.skipped ? "已跳过" : seconds === null ? null : seconds / 86400, timeStyle);
    });
    const totals = T.totals(record);
    formula("L2", totals[0], qualifying ? "A18" : undefined);
    if (qualifying) {
      for (const address of ["K3", "L3", "M3"]) value(address, null);
    } else {
      formula("L3", totals[1]);
      if (winner) {
        value("K4", "胜方");
        value("L4", teamName(winner));
      }
    }
  }

  function write(book, details, teamName) {
    const options = { bookType: "xlsx", type: "base64", compression: true };
    if (!details.length) return Excel.write(book, options);
    const summaries = book.SheetNames.length;
    for (const { name } of details) {
      Excel.utils.book_append_sheet(book, Excel.utils.aoa_to_sheet([[name]]), name);
    }
    const zip = Excel.CFB.read(Excel.write(book, options), { type: "base64" });
    const serializer = new XMLSerializer();
    const worksheet = parse(template.worksheet);
    const styles = parse(template.styles);
    const templateTime = elements(worksheet, "c").find(cell => cell.getAttribute("r") === "M2").getAttribute("s");
    const time = applyDurationStyles(styles, Number(templateTime));
    const replace = (entry, xml) => {
      Excel.CFB.utils.cfb_del(zip, `/${entry}`);
      Excel.CFB.utils.cfb_add(zip, entry, encoder.encode(xml));
    };

    replace("xl/styles.xml", serializer.serializeToString(styles));
    replace("xl/theme/theme1.xml", template.theme);
    for (let i = 1; i <= summaries; i += 1) {
      const entry = `xl/worksheets/sheet${i}.xml`;
      const summary = parse(decoder.decode(Excel.CFB.find(zip, `/${entry}`).content));
      for (const cell of elements(summary, "c")) {
        if (Number(cell.getAttribute("s")) > 0) cell.setAttribute("s", time.summary);
      }
      replace(entry, serializer.serializeToString(summary));
    }
    details.forEach((detail, index) => {
      const sheet = worksheet.cloneNode(true);
      fillDetail(sheet, detail, time.detail, teamName);
      replace(`xl/worksheets/sheet${summaries + index + 1}.xml`, serializer.serializeToString(sheet));
    });
    return Excel.CFB.write(zip, { fileType: "zip", type: "base64", compression: true });
  }

  window.BootcampScoreSheetExport = { write };
})();
