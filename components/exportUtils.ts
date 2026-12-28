import * as XLSX from 'xlsx';

const applyTwoDecimalPaiseFormat = (ws: XLSX.WorkSheet, headers: string[], rowCount: number) => {
  headers.forEach((h, colIdx) => {
    const lower = h.toLowerCase();
    const isPaiseCol =
      lower.includes('paise') ||
      lower.includes('amount') ||
      lower.includes('interest') ||
      lower.includes('gst') ||
      lower.includes('tax') ||
      lower.includes('total') ||
      lower.includes('value') ||
      lower.includes('amt') ||
      lower.includes('inr');
    const isWeightCol = lower.includes('weight') || lower.includes('_wt_') || lower.endsWith('_g');
    if (!isPaiseCol && !isWeightCol) return;

    const fmt = isWeightCol ? '0.000' : '0.00';
    for (let r = 1; r <= rowCount; r++) {
      const addr = XLSX.utils.encode_cell({ r, c: colIdx });
      const cell = ws[addr];
      if (!cell) continue;
      if (typeof cell.v === 'number') {
        cell.z = fmt;
      } else if (typeof cell.v === 'string' && /^-?\d+(\.\d+)?$/.test(cell.v.trim())) {
        const num = Number(cell.v);
        if (!isNaN(num)) {
          cell.v = num;
          cell.t = 'n';
          cell.z = fmt;
        }
      }
    }
  });
};

export const exportToExcel = (data: any[], filename: string, customHeaders?: Record<string, string>) => {
  if (!data || data.length === 0) {
    alert('No data available to export.');
    return;
  }

  const keys = Object.keys(data[0]);
  const headers = keys.map(k => customHeaders?.[k] || k);
  const formattedRows = data.map(row => {
    const out: Record<string, any> = {};
    keys.forEach((k, idx) => {
      const label = headers[idx];
      const val = row[k];
      out[label] = val !== null && val !== undefined && typeof val === 'object' ? JSON.stringify(val) : val ?? '';
    });
    return out;
  });

  const ws = XLSX.utils.json_to_sheet(formattedRows);
  applyTwoDecimalPaiseFormat(ws, headers, formattedRows.length);
  ws['!cols'] = headers.map(label => {
    const maxLen = Math.max(label.length, ...formattedRows.map(r => String(r[label] ?? '').length));
    return { wch: Math.min(Math.max(maxLen + 3, 12), 42) };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data');
  XLSX.writeFile(wb, `${filename}_${new Date().toISOString().split('T')[0]}.xlsx`);
};

export const exportToCsv = (data: any[], filename: string, customHeaders?: Record<string, string>) => {
  if (!data || data.length === 0) {
    alert('No data available to export.');
    return;
  }
  const keys = Object.keys(data[0]);
  const headerRow = keys
    .map(k => `"${String(customHeaders?.[k] || k).replace(/"/g, '""')}"`)
    .join(',');
  const rows = data.map(row =>
    keys
      .map(k => {
        let val = row[k];
        if (val === null || val === undefined) val = '';
        if (typeof val === 'object') val = JSON.stringify(val);
        return `"${String(val).replace(/"/g, '""')}"`;
      })
      .join(',')
  );
  const csvContent = '\uFEFF' + [headerRow, ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const exportMultiSheetExcel = (
  sheets: { name: string; rows: Record<string, any>[] }[],
  filename: string
) => {
  const wb = XLSX.utils.book_new();

  sheets.forEach((s, idx) => {
    const safeName = (s.name || `Sheet_${idx + 1}`).replace(/[\\/?*[\]:]/g, '').slice(0, 31) || `Sheet_${idx + 1}`;
    const rows = s.rows.length > 0 ? s.rows : [{ Notice: 'No records in selected date range' }];
    const ws = XLSX.utils.json_to_sheet(rows);
    const headers = Object.keys(rows[0]);
    applyTwoDecimalPaiseFormat(ws, headers, rows.length);
    ws['!cols'] = headers.map(h => {
      const maxLen = Math.max(h.length, ...rows.map(r => String(r[h] ?? '').length));
      return { wch: Math.min(Math.max(maxLen + 3, 12), 40) };
    });
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  });

  XLSX.writeFile(wb, `${filename}_${new Date().toISOString().split('T')[0]}.xlsx`);
};
