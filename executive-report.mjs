const escape=value=>String(value).replace(/[^\x20-\x7e]/g,'?').replace(/[()\\]/g,'\\$&');

// Executive summary has a bounded set of short, ASCII metric labels and values.
export function executivePdf(rows){
  const lines=rows.slice(1).map(row=>row.join('   '));
  const stream=['BT /F1 22 Tf 55 775 Td (PriceNode executive summary) Tj /F1 12 Tf',
    ...lines.map((line,index)=>(index?'0 -26 Td':'0 -48 Td')+' ('+escape(line)+') Tj'),
    '0 -48 Td (Local observations and entered inventory. No causal uplift attributed.) Tj ET'].join('\n');
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'\nendstream'];
  let file='%PDF-1.4\n';
  const offsets=[];
  objects.forEach((node,index)=>{offsets.push(Buffer.byteLength(file));file+=(index+1)+' 0 obj\n'+node+'\nendobj\n';});
  const xref=Buffer.byteLength(file);
  return Buffer.from(file+'xref\n0 6\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
}
