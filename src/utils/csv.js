'use strict';

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  let str = String(val);
  // Prevent CSV formula injection in Excel/Sheets
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(rows, columns) {
  const header = columns.map((c) => escapeCsvCell(c.label || c.key)).join(',');
  const lines = rows.map((row) =>
    columns.map((c) => escapeCsvCell(typeof c.get === 'function' ? c.get(row) : row[c.key])).join(',')
  );
  return [header, ...lines].join('\r\n');
}

module.exports = { toCsv, escapeCsvCell };
