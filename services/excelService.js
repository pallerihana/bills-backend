const ExcelJS = require('exceljs');

// ---------------------------------------------------------------
// Palette & formats
// ---------------------------------------------------------------
const NAVY = 'FF1F4E79';
const BLUE = 'FF2E75B6';
const LIGHT = 'FFE8F0F8';
const ZEBRA = 'FFF3F7FB';
const RED = 'FFB91C1C';
const PINK = 'FFFEE2E2';
const BORDER = 'FFD0D7DE';
const WHITE = 'FFFFFFFF';
const GREY = 'FF6B7280';
const FONT = 'Calibri';

// Indian digit grouping (15,00,000.00). Plain grouping alternative: '"₹"#,##0.00'.
const INR =
  '[>=10000000]"₹"##\\,##\\,##\\,##0.00;[>=100000]"₹"##\\,##\\,##0.00;"₹"##,##0.00';
const DATE_FMT = 'dd-mmm-yyyy';
const PCT = '0.0%';

// Status -> [fill, font]
const STATUS_STYLES = [
  [/APPROV|PAID|REIMBURS|SETTLED/, 'FFDCFCE7', 'FF166534'], // green
  [/REJECT|DECLIN|CANCEL/, 'FFFEE2E2', 'FF991B1B'], // red
  [/PENDING|REVIEW|PROGRESS|HOLD/, 'FFFEF3C7', 'FF92400E'], // amber
  [/.*/, 'FFDBEAFE', 'FF1E40AF'], // blue (submitted / other)
];
const statusStyle = (s) => STATUS_STYLES.find(([re]) => re.test(s));

// ---------------------------------------------------------------
// Safe helpers
// ---------------------------------------------------------------
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const list = (v) => {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (v == null || v === '') return [];
  return [String(v)];
};
const text = (v, fallback = '') => (v == null || v === '' ? fallback : String(v));

const istFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// Real Excel date for the IST calendar day (no one-day shift on UTC servers).
const toDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const [y, m, day] = istFormatter.format(d).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
};
const dateCell = (v) => toDate(v) || '-';
const fmtText = (v) => {
  const d = toDate(v);
  if (!d) return '-';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
};

const formatStatus = (s) => String(s || 'SUBMITTED').replace(/_/g, ' ').toUpperCase();
const employeeNo = (e) => Number(e.billNo) || 0;
const companyNo = (e) => Math.abs(Number(e.billNo) || 0);

// ---------------------------------------------------------------
// Styling helpers
// ---------------------------------------------------------------
const thin = { style: 'thin', color: { argb: BORDER } };
const allBorders = { top: thin, left: thin, bottom: thin, right: thin };
const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const font = (o = {}) => ({ name: FONT, size: 11, ...o });
const redFont = font({ color: { argb: RED }, bold: true });

const headRow = (row, ncols) => {
  for (let c = 1; c <= ncols; c++) {
    const cell = row.getCell(c);
    cell.font = font({ bold: true, color: { argb: WHITE } });
    cell.fill = solid(NAVY);
    cell.border = {
      top: thin, left: thin, right: thin,
      bottom: { style: 'medium', color: { argb: BLUE } },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  }
  row.height = 28;
  return row;
};

// Data row: borders, wrap, top alignment, optional fill/font, money/date/percent columns.
const styleRow = (row, ncols, o = {}) => {
  for (let c = 1; c <= ncols; c++) {
    const cell = row.getCell(c);
    cell.border = allBorders;
    cell.font = o.font || font();
    cell.alignment = {
      vertical: 'middle',
      wrapText: true,
      indent: 1,
      horizontal: (o.align && o.align[c - 1]) || 'left',
    };
    if (o.fill) cell.fill = solid(o.fill);
    if (o.money && o.money.includes(c)) cell.numFmt = INR;
    if (o.dates && o.dates.includes(c)) cell.numFmt = DATE_FMT;
    if (o.pct && o.pct.includes(c)) cell.numFmt = PCT;
  }
  return row;
};

// Full-width banner (title bars).
const banner = (ws, rowNo, from, to, value, o = {}) => {
  ws.mergeCells(rowNo, from, rowNo, to);
  const cell = ws.getCell(rowNo, from);
  cell.value = value;
  cell.font = font({ bold: true, size: o.size || 16, color: { argb: o.color || WHITE } });
  cell.fill = solid(o.fill || NAVY);
  cell.alignment = { vertical: 'middle', horizontal: o.align || 'left', indent: 1 };
  ws.getRow(rowNo).height = o.height || 34;
  return cell;
};

const nowIST = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date());

// ---------------------------------------------------------------
// Builder
// ---------------------------------------------------------------
exports.buildExcel = async (project, expenses = [], names = {}, company = []) => {
  // Sorted copies, same order as the PDF report.
  const empList = [...expenses].sort((a, b) => employeeNo(a) - employeeNo(b));
  const coList = [...company].sort((a, b) => companyNo(a) - companyNo(b));

  const empTotal = r2(empList.reduce((s, e) => s + num(e.amount), 0));
  const coTotal = r2(coList.reduce((s, c) => s + num(c.amount), 0)); // each company bill counted once
  const grandTotal = r2(empTotal + coTotal);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Expense & Reimbursement Management';
  wb.title = `Expense Report - ${text(project.collegeName)}`;
  wb.created = new Date();

  const ws = wb.addWorksheet('Expenses', {
    properties: { tabColor: { argb: NAVY } },
    views: [{ showGridLines: false }],
  });
  const NC = 14;

  // ---- Title banner (row 1) ----
  banner(ws, 1, 1, 11, `Expense & Reimbursement Report  |  ${text(project.collegeName, 'Project')}`);
  ws.mergeCells(1, 12, 1, NC);
  const gen = ws.getCell(1, 12);
  gen.value = `Generated: ${nowIST()}`;
  gen.font = font({ italic: true, size: 10, color: { argb: WHITE } });
  gen.fill = solid(NAVY);
  gen.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

  // ---- Project info (rows 2-3), two label/value pairs per row ----
  const infoPair = (rowNo, lc1, lc2, vc1, vc2, label, value, numFmt) => {
    ws.mergeCells(rowNo, lc1, rowNo, lc2);
    ws.mergeCells(rowNo, vc1, rowNo, vc2);
    const l = ws.getCell(rowNo, lc1);
    const v = ws.getCell(rowNo, vc1);
    l.value = label;
    l.font = font({ bold: true, color: { argb: NAVY } });
    l.fill = solid(LIGHT);
    l.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    v.value = value;
    v.font = font(numFmt ? { bold: true } : {});
    if (numFmt) v.numFmt = numFmt;
    v.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
    for (let c = lc1; c <= vc2; c++) ws.getCell(rowNo, c).border = allBorders;
  };
  infoPair(2, 1, 2, 3, 5, 'College Name', text(project.collegeName, '-'));
  infoPair(2, 6, 6, 7, 9, 'Subject', text(project.subject, '-'));
  infoPair(3, 1, 2, 3, 5, 'Project Start Date', fmtText(project.startDate));
  infoPair(3, 6, 6, 7, 9, 'Project End Date', project.endDate ? fmtText(project.endDate) : 'To be decided');
  infoPair(2, 10, 11, 12, NC, 'Total Bills', empList.length + coList.length);
  infoPair(3, 10, 11, 12, NC, 'Grand Total', grandTotal, INR);
  ws.getRow(2).height = 22;
  ws.getRow(3).height = 22;
  ws.getRow(4).height = 8; // spacer

  // ---- Header (row 5) ----
  const HEADER_ROW = 5;
  headRow(
    ws.addRow([
      'Bill No', 'Employee Name', 'Employee Email', 'Date', 'Reason', 'Members', 'Total Members',
      'Paid By', 'Amount', 'Proof File Name', 'Submission Date', 'Bill Type', 'Member Share', 'Status',
    ]),
    NC
  );
  // Rows 1-4 were written through ws.getCell; make sure addRow landed on row 5.
  while (ws.rowCount < HEADER_ROW - 1) ws.addRow([]);

  const align = [
    'center', 'left', 'left', 'center', 'left', 'left', 'center',
    'left', 'right', 'left', 'center', 'center', 'right', 'center',
  ];
  const DATE_COLS = [4, 11];
  const MONEY_COLS = [9, 13];

  // 1) Employee bill rows
  empList.forEach((e, i) => {
    const status = formatStatus(e.status);
    const email = text(e.employeeEmail);
    const row = ws.addRow([
      e.billNo,
      names[e.employeeEmail] || '',
      email,
      dateCell(e.date),
      text(e.reason),
      list(e.members).join(', '),
      num(e.totalMembers) || list(e.members).length,
      text(e.paidBy, '-'),
      num(e.amount),
      text(e.proofOriginalName),
      dateCell(e.submittedAt),
      'EMPLOYEE',
      '',
      status,
    ]);
    styleRow(row, NC, {
      align,
      dates: DATE_COLS,
      money: MONEY_COLS,
      fill: i % 2 === 1 ? ZEBRA : null,
    });

    // clickable email
    if (email) {
      row.getCell(3).value = { text: email, hyperlink: `mailto:${email}` };
      row.getCell(3).font = font({ color: { argb: BLUE }, underline: true });
    }
    // bill type badge
    row.getCell(12).font = font({ bold: true, size: 10, color: { argb: NAVY } });
    row.getCell(12).fill = solid('FFDBEAFE');
    // status badge
    const [, sFill, sFont] = statusStyle(status);
    row.getCell(14).fill = solid(sFill);
    row.getCell(14).font = font({ bold: true, size: 10, color: { argb: sFont } });
  });

  // 2) Company bills: ONE row per bill (C-1, C-2, ...).
  coList.forEach((c) => {
    const members = list(c.members);
    const n = members.length || 1;
    const amount = num(c.amount);
    const cents = Math.round(amount * 100);
    const base = Math.floor(cents / n) / 100;
    const extra = cents % n;

    const row = ws.addRow([
      `C-${companyNo(c)}`,
      'Company',
      list(c.memberEmails).join(', '),
      dateCell(c.date),
      text(c.reason),
      members.join(', '),
      n,
      text(c.paidBy, 'Company'),
      amount,
      text(c.proofOriginalName),
      dateCell(c.submittedAt),
      'COMPANY',
      base,
      '-',
    ]);
    styleRow(row, NC, {
      align,
      dates: DATE_COLS,
      money: MONEY_COLS,
      fill: PINK,
      font: redFont,
    });
    row.getCell(12).fill = solid('FFFECACA');

    if (extra) {
      row.getCell(13).note = `Shares add up exactly to ${amount}: the first ${extra} member(s) pay ${r2(base + 0.01)}, the rest pay ${base}.`;
    }
  });

  const firstData = HEADER_ROW + 1;
  const lastDataRow = ws.rowCount;
  const hasData = lastDataRow >= firstData;

  // Data bars on Amount (visual weight of each bill)
  if (hasData) {
    ws.addConditionalFormatting({
      ref: `I${firstData}:I${lastDataRow}`,
      rules: [
        {
          type: 'dataBar',
          gradient: true,
          minLength: 0,
          maxLength: 100,
          cfvo: [{ type: 'min' }, { type: 'max' }],
          color: { argb: 'FF9DC3E6' },
        },
      ],
    });
  }

  // ---- Totals (live formulas, so they react to edits) ----
  const tot = (label, value, formula, o = {}) => {
    const row = ws.addRow(['', '', '', '', '', '', '', label, formula ? { formula, result: value } : value]);
    const l = row.getCell(8);
    const v = row.getCell(9);
    const f = o.font || font({ bold: true });
    l.font = f;
    v.font = f;
    l.alignment = { horizontal: 'right', vertical: 'middle' };
    v.alignment = { horizontal: 'right', vertical: 'middle' };
    v.numFmt = INR;
    l.border = allBorders;
    v.border = allBorders;
    if (o.fill) {
      l.fill = solid(o.fill);
      v.fill = solid(o.fill);
    }
    return row;
  };

  const typeRange = `$L$${firstData}:$L$${lastDataRow}`;
  const amtRange = `$I$${firstData}:$I$${lastDataRow}`;

  ws.addRow([]);
  if (!coList.length) {
    tot('Total', empTotal, hasData ? `SUMIF(${typeRange},"EMPLOYEE",${amtRange})` : null, { fill: LIGHT });
  } else {
    const noteRow = ws.addRow([
      "Note: each company bill is one row. Its amount is counted once in the totals below. Member Share is that bill's total divided by its member count.",
    ]);
    ws.mergeCells(noteRow.number, 1, noteRow.number, NC);
    noteRow.getCell(1).font = font({ italic: true, size: 10, color: { argb: RED } });
    noteRow.getCell(1).alignment = { wrapText: true, vertical: 'middle' };
    noteRow.height = 30;
    ws.addRow([]);
    tot('Total Employee Bills', empTotal, `SUMIF(${typeRange},"EMPLOYEE",${amtRange})`);
    tot('Total Company Bills', coTotal, `SUMIF(${typeRange},"COMPANY",${amtRange})`, { font: redFont });
    tot('Grand Total', grandTotal, `SUM(${amtRange})`, { fill: LIGHT, font: font({ bold: true, size: 12, color: { argb: NAVY } }) });
  }
  if (hasData) {
    // Changes as filters are applied: sums only the rows currently visible.
    tot('Filtered Total (visible rows)', grandTotal, `SUBTOTAL(109,${amtRange})`, {
      font: font({ italic: true, color: { argb: GREY } }),
    });
  }

  [10, 20, 28, 14, 30, 30, 14, 26, 16, 28, 16, 13, 16, 15].forEach(
    (w, i) => (ws.getColumn(i + 1).width = w)
  );

  // Freeze header + Bill No column, filters, print setup.
  ws.views = [{ state: 'frozen', ySplit: HEADER_ROW, xSplit: 1, showGridLines: false }];
  if (lastDataRow > HEADER_ROW) {
    ws.autoFilter = {
      from: { row: HEADER_ROW, column: 1 },
      to: { row: lastDataRow, column: NC },
    };
  }
  ws.pageSetup = {
    orientation: 'landscape',
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}`,
    margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.2, footer: 0.3 },
  };
  ws.headerFooter = {
    oddHeader: `&L&B${text(project.collegeName)}&R&D`,
    oddFooter: '&LExpense & Reimbursement Report&CPage &P of &N&RConfidential',
  };

  // ---------------------------------------------------------------
  // Summary sheet
  // ---------------------------------------------------------------
  const sm = wb.addWorksheet('Summary', {
    properties: { tabColor: { argb: 'FF16A34A' } },
    views: [{ showGridLines: false }],
  });
  const SC = 6;
  [30, 40, 16, 24, 20, 14].forEach((w, i) => (sm.getColumn(i + 1).width = w));

  banner(sm, 1, 1, SC, `Summary  |  ${text(project.collegeName, 'Project')}`);
  sm.addRow([]);

  // KPI cards (labels row + values row)
  const kpiLabels = ['Employee Bills', 'Company Bills', 'Grand Total', 'Employee Bill Count', 'Company Bill Count', 'Employees'];
  const empCount = new Set(empList.map((e) => text(e.employeeEmail, '-'))).size;
  const eRng = (col) => `Expenses!$${col}$${firstData}:$${col}$${lastDataRow}`;
  const typeR = eRng('L'), amtR = eRng('I'), emailR = eRng('C'), statR = eRng('N');
  const F = (formula, result) => (hasData ? { formula, result } : result);
  const kpiValues = [
    F(`SUMIF(${typeR},"EMPLOYEE",${amtR})`, empTotal),
    F(`SUMIF(${typeR},"COMPANY",${amtR})`, coTotal),
    F(`SUM(${amtR})`, grandTotal),
    F(`COUNTIF(${typeR},"EMPLOYEE")`, empList.length),
    F(`COUNTIF(${typeR},"COMPANY")`, coList.length),
    empCount,
  ];
  const kl = sm.addRow(kpiLabels);
  const kv = sm.addRow(kpiValues);
  kl.height = 20;
  kv.height = 34;
  for (let c = 1; c <= SC; c++) {
    const accent = c === 2 ? RED : c === 3 ? 'FF16A34A' : NAVY;
    const l = kl.getCell(c);
    const v = kv.getCell(c);
    l.font = font({ bold: true, size: 10, color: { argb: GREY } });
    l.fill = solid(LIGHT);
    l.alignment = { horizontal: 'center', vertical: 'middle' };
    l.border = { top: { style: 'medium', color: { argb: accent } }, left: thin, right: thin };
    v.font = font({ bold: true, size: 16, color: { argb: accent } });
    v.fill = solid(LIGHT);
    v.alignment = { horizontal: 'center', vertical: 'middle' };
    v.border = { bottom: thin, left: thin, right: thin };
    if (c <= 3) v.numFmt = INR;
  }

  const section = (title) => {
    sm.addRow([]);
    banner(sm, sm.rowCount + 1, 1, SC, title, {
      size: 12, color: NAVY, fill: LIGHT, height: 24,
    });
    sm.getCell(sm.rowCount, 1).border = { left: { style: 'thick', color: { argb: BLUE } } };
  };
  const line = (values, ncols, o = {}) => styleRow(sm.addRow(values), ncols, o);
  const share = (v) => (grandTotal ? r2((v / grandTotal) * 10000) / 10000 : 0);

  // Employee-wise
  section('Employee-wise Summary (with company bills, adds up to 100%)');
  const empHead = headRow(sm.addRow(['Employee Name', 'Employee Email', 'Bills', 'Amount', '% of Grand Total']), 5);
  const byEmp = {};
  empList.forEach((e) => {
    const key = text(e.employeeEmail, '-');
    const g = byEmp[key] || (byEmp[key] = { name: names[e.employeeEmail] || key, count: 0, amount: 0 });
    g.count += 1;
    g.amount += num(e.amount);
  });
  const empRows = Object.entries(byEmp).sort((a, b) => a[1].name.localeCompare(b[1].name));
  const empFirst = sm.rowCount + 1;
  empRows.forEach(([email, g], i) => {
    const r = sm.rowCount + 1;
    const live = hasData && email !== '-';
    line([
      g.name, email,
      live ? { formula: `COUNTIFS(${emailR},B${r},${typeR},"EMPLOYEE")`, result: g.count } : g.count,
      live ? { formula: `SUMIFS(${amtR},${emailR},B${r},${typeR},"EMPLOYEE")`, result: r2(g.amount) } : r2(g.amount),
      { formula: `IF($C$4=0,0,D${r}/$C$4)`, result: share(g.amount) },
    ], 5, {
      money: [4], pct: [5], align: ['left', 'left', 'center', 'right', 'center'],
      fill: i % 2 === 1 ? ZEBRA : null,
    });
  });
  const empLast = sm.rowCount;
  const coRowNo = sm.rowCount + 1;
  line([
    'Company (shared bills)', 'Not tied to one employee',
    { formula: '$E$4', result: coList.length },
    { formula: '$B$4', result: coTotal },
    { formula: `IF($C$4=0,0,D${coRowNo}/$C$4)`, result: share(coTotal) },
  ], 5, {
    money: [4], pct: [5], align: ['left', 'left', 'center', 'right', 'center'],
    fill: PINK, font: redFont,
  });
  const empFirstRef = empFirst;
  const totRow = sm.rowCount + 1;
  line([
    'Grand Total', '',
    { formula: `SUM(C${empFirstRef}:C${coRowNo})`, result: empList.length + coList.length },
    { formula: `SUM(D${empFirstRef}:D${coRowNo})`, result: grandTotal },
    { formula: `SUM(E${empFirstRef}:E${coRowNo})`, result: grandTotal ? 1 : 0 },
  ], 5, {
    money: [4], pct: [5], align: ['left', 'left', 'center', 'right', 'center'],
    font: font({ bold: true }), fill: LIGHT,
  });
  if (empLast >= empFirst) {
    sm.addConditionalFormatting({
      ref: `D${empFirst}:D${empLast}`,
      rules: [{
        type: 'dataBar', gradient: true, minLength: 0, maxLength: 100,
        cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF9DC3E6' },
      }],
    });
    sm.autoFilter = { from: { row: empHead.number, column: 1 }, to: { row: empLast, column: 5 } };
  }

  // Status-wise
  section('Status-wise Summary (employee bills)');
  const stHead = headRow(sm.addRow(['Status', '', 'Bills', 'Amount', '% of Employee Bills']), 5);
  sm.mergeCells(stHead.number, 1, stHead.number, 2);
  const byStatus = new Map();
  empList.forEach((e) => {
    const k = formatStatus(e.status);
    const g = byStatus.get(k) || { count: 0, amount: 0 };
    g.count += 1;
    g.amount += num(e.amount);
    byStatus.set(k, g);
  });
  [...byStatus.entries()].forEach(([k, g]) => {
    const rn = sm.rowCount + 1;
    const r = line([
      k, '',
      F(`COUNTIFS(${statR},A${rn},${typeR},"EMPLOYEE")`, g.count),
      F(`SUMIFS(${amtR},${statR},A${rn},${typeR},"EMPLOYEE")`, r2(g.amount)),
      { formula: `IF($A$4=0,0,D${rn}/$A$4)`, result: empTotal ? r2((g.amount / empTotal) * 10000) / 10000 : 0 },
    ], 5, {
      money: [4], pct: [5], align: ['left', 'left', 'center', 'right', 'center'],
    });
    sm.mergeCells(rn, 1, rn, 2);
    const [, sFill, sFont] = statusStyle(k);
    r.getCell(1).fill = solid(sFill);
    r.getCell(1).font = font({ bold: true, color: { argb: sFont } });
  });

  // Company amount
  section('Company Amount (each company bill counted once)');
  headRow(sm.addRow(['Bill', 'Reason', 'Members', 'Paid By', 'Amount']), 5);
  coList.forEach((c) =>
    line(
      [`C-${companyNo(c)}`, text(c.reason), list(c.members).length || 1, text(c.paidBy, 'Company'), num(c.amount)],
      5,
      { money: [5], align: ['left', 'left', 'center', 'left', 'right'], fill: PINK, font: redFont }
    )
  );
  line(['Company Bills Total', '', '', '', coTotal], 5, {
    money: [5], align: ['left', 'left', 'center', 'left', 'right'], fill: PINK, font: redFont,
  });

  // Reimbursement by Paid By
  section('Reimbursement Summary by Paid By');
  headRow(sm.addRow(['Paid By', 'Type', 'Bills', 'Amount']), 4);
  const group = (items, type, fallback) => {
    const m = new Map();
    items.forEach((x) => {
      const label = text(x.paidBy, fallback).trim() || fallback;
      const key = label.toLowerCase();
      const g = m.get(key) || { label, type, count: 0, amount: 0 };
      g.count += 1;
      g.amount += num(x.amount);
      m.set(key, g);
    });
    return [...m.values()];
  };
  const reAlign = ['left', 'left', 'center', 'right'];
  group(empList, 'Paid personally (reimbursable to this person)', '-').forEach((g) =>
    line([g.label, g.type, g.count, r2(g.amount)], 4, { money: [4], align: reAlign })
  );
  group(coList, 'Company bill (not owed to any employee)', 'Company').forEach((g) =>
    line([g.label, g.type, g.count, r2(g.amount)], 4, {
      money: [4], align: reAlign, fill: PINK, font: redFont,
    })
  );
  line(['Owed to employees', '', '', empTotal], 4, { money: [4], align: reAlign, font: font({ bold: true }) });
  line(['Company-paid bills', '', '', coTotal], 4, { money: [4], align: reAlign, font: font({ bold: true }) });
  line(['Total', '', '', grandTotal], 4, {
    money: [4], align: reAlign, font: font({ bold: true, color: { argb: NAVY } }), fill: LIGHT,
  });

  sm.pageSetup = {
    orientation: 'landscape',
    paperSize: 9,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 1,
  };
  sm.headerFooter = { oddFooter: '&LSummary&CPage &P of &N&R&D' };

  return wb.xlsx.writeBuffer();
};
