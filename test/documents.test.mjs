import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createCore } from '../src/tools.mjs';

const value = result => { assert(!result.isError, result.content[0].text); return JSON.parse(result.content[0].text); };

test('DOCX, XLSX and PDF creation, reading, edit and invalid archive denial', async t => {
  fs.mkdirSync('.or-local', { recursive: true });
  const scratchDirectory = fs.mkdtempSync(path.resolve('.or-local/documents-'));
  const root = path.join(scratchDirectory, 'workspace');
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(scratchDirectory, { recursive: true, force: true }));
  const core = createCore({ root, allowWrite: true, scratchDirectory });
  t.after(() => core.close());
  const call = (name, args) => core.call(name, args);
  assert.equal(value(await call('write_file', { path: 'report.docx', content: '# Report\nA unique sentence' })).written, true);
  assert.match(value(await call('read_file', { path: 'report.docx' })).content, /A unique sentence/);
  assert.equal(value(await call('edit_block', { path: 'report.docx', oldText: 'A unique sentence', newText: 'An updated sentence' })).success, true);
  assert.match(value(await call('read_file', { path: 'report.docx' })).content, /An updated sentence/);
  assert.equal(value(await call('write_file', { path: 'table.xlsx', content: JSON.stringify([['Item', 'Quantity'], ['Paper', 4]]) })).written, true);
  assert.match(value(await call('read_file', { path: 'table.xlsx' })).content, /Paper/);
  assert.equal(value(await call('edit_spreadsheet', { path: 'table.xlsx', range: 'Sheet1!B2', content: [[7]] })).success, true);
  assert.match(value(await call('read_file', { path: 'table.xlsx' })).content, /\b7\b/);
  assert.equal((await call('edit_spreadsheet', { path: 'table.xlsx', range: 'Sheet1!A1:A1', content: [[1, 2]] })).isError, true);
  assert.equal(value(await call('write_pdf', { path: 'note.pdf', content: 'OR synthetic PDF text' })).written, true);
  assert.match(value(await call('read_file', { path: 'note.pdf' })).pages.join(' '), /OR synthetic PDF text/);
  assert.equal(value(await call('write_pdf', { path: 'note.pdf', content: [{ type: 'insert', pageIndex: 1, markdown: 'Inserted fixture' }] })).pages, 2);
  assert.match(value(await call('read_file', { path: 'note.pdf' })).pages[1], /Inserted fixture/);
  assert.equal(value(await call('write_pdf', { path: 'note.pdf', content: [{ type: 'delete', pageIndexes: [0] }] })).pages, 1);
  assert.match(value(await call('read_file', { path: 'note.pdf' })).pages[0], /Inserted fixture/);
  assert.equal((await call('write_pdf', { path: 'note.pdf', content: [{ type: 'insert', pageIndex: 0, sourcePdfPath: '../outside.pdf' }] })).isError, true);
  fs.writeFileSync(path.join(root, 'invalid.xlsx'), 'not a zip');
  assert.equal((await call('read_file', { path: 'invalid.xlsx' })).isError, true);
  assert.equal((await call('write_file', { path: '../escape.docx', content: 'bad' })).isError, true);
});
