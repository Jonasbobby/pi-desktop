// Small synthetic PDFs with explicit page streams and byte offsets. No real documents.
function pdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  for (const [index, lines] of pages.entries()) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`);
    // A one-pixel image stands in for a scan without a text layer.
    const stream = lines === null ? 'q 240 0 0 160 60 60 cm BI /W 1 /H 1 /BPC 8 /CS /G /F /AHx ID ff> EI Q'
      : `BT /F1 12 Tf 16 TL 60 740 Td ${lines.map(line => `(${line.replace(/[()\\]/g, '\\$&')}) Tj`).join(' T* ')} ET`;
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  }
  let content = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f \n'];
  objects.forEach((value, i) => {
    offsets.push(`${String(content.length).padStart(10, '0')} 00000 n \n`);
    content += `${i + 1} 0 obj\n${value}\nendobj\n`;
  });
  return Buffer.from(`${content}xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${content.length}\n%%EOF\n`, 'latin1');
}

module.exports = { pdf };
