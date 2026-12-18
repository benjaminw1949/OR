import { workerData, parentPort } from 'node:worker_threads';
import fs from 'node:fs/promises';

const { stagingPath, extension, operation, args } = workerData;
async function pdf() {
  if (operation === 'read') {
    const { getDocumentProxy, extractText } = await import('unpdf');
    const document = await getDocumentProxy(new Uint8Array(await fs.readFile(stagingPath)));
    if (document.numPages > 200) throw new Error('PDF page limit exceeded');
    const { text, totalPages } = await extractText(document, { mergePages: false });
    return { pages: args.offset < 0 ? text.slice(args.offset) : text.slice(args.offset, args.offset + args.length), totalPages };
  }
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  async function fromText(content) {
    const document = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const lines = content.split('\n').flatMap(line => line.match(/.{1,85}/gu) ?? ['']);
    if (lines.length > 3000) throw new Error('PDF text exceeds page limit');
    for (let index = 0; index < lines.length; index += 45) {
      const page = document.addPage([612, 792]);
      for (const [row, line] of lines.slice(index, index + 45).entries()) page.drawText(line, { x: 40, y: 740 - row * 15, size: 11, font });
    }
    return document;
  }
  if (operation === 'write' && args.mode !== 'append') {
    const document = await fromText(args.content);
    await fs.writeFile(stagingPath, await document.save());
    return { written: true };
  }
  if (operation !== 'edit_pdf') throw new Error('Unsupported PDF operation');
  const document = await PDFDocument.load(await fs.readFile(stagingPath));
  if (document.getPageCount() > 200) throw new Error('PDF page limit exceeded');
  for (const item of args.operations) {
    if (item.type === 'delete') {
      const indexes = [...new Set(item.pageIndexes)].sort((a, b) => b - a);
      if (indexes.some(index => index >= document.getPageCount()) || indexes.length >= document.getPageCount()) throw new Error('Invalid page deletion');
      for (const index of indexes) document.removePage(index);
    } else {
      const source = item.source ? await PDFDocument.load(item.source) : await fromText(item.markdown);
      if (item.pageIndex > document.getPageCount() || document.getPageCount() + source.getPageCount() > 200) throw new Error('Invalid page insertion');
      const pages = await document.copyPages(source, source.getPageIndices());
      for (const [offset, page] of pages.entries()) document.insertPage(item.pageIndex + offset, page);
    }
  }
  await fs.writeFile(stagingPath, await document.save());
  return { pages: document.getPageCount() };
}

try {
  let result;
  if (extension === '.pdf') result = await pdf();
  else {
    const handler = extension === '.docx' ? new (await import('./vendor/documents/docx.ts')).DocxFileHandler() : new (await import('./vendor/documents/excel.ts')).ExcelFileHandler();
    if (operation === 'read') result = await handler.read(stagingPath, args);
    else if (operation === 'write') { await handler.write(stagingPath, args.content, args.mode ?? 'rewrite'); result = { written: true }; }
    else {
      result = extension === '.docx'
        ? await handler.editRange(stagingPath, '', { oldStr: args.oldText, newStr: args.newText, expectedReplacements: args.expectedOccurrences })
        : await handler.editRange(stagingPath, args.range, args.content);
      if (!result.success) throw new Error('Document edit did not match or was invalid');
    }
  }
  if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024) throw new Error('Document response exceeds limit');
  parentPort.postMessage({ result });
} catch { parentPort.postMessage({ error: 'Document operation failed or format is unsupported' }); }
