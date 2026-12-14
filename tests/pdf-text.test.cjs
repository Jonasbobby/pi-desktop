const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { createPdfReader } = require('../main/pdf-text.cjs');
const { pdf } = require('./pdf-fixture.cjs');

const createReader = () => createPdfReader(join(__dirname, '..', 'main', 'pdf-text-worker.cjs'));
const bytes = buffer => Uint8Array.from(buffer).buffer;

test('extracts local PDF text in page order, including a marker for image-only pages', async () => {
  const result = await createReader().extract(bytes(pdf([['Äpfel, Öl und Grüße', 'Neue Zeile'], null, ['Letzte Seite']])));
  assert.deepEqual(result, { text: '--- Seite 1 ---\nÄpfel, Öl und Grüße\nNeue Zeile\n\n--- Seite 2 ---\n[Kein auslesbarer Text]\n\n--- Seite 3 ---\nLetzte Seite' });
});

test('rejects image-only, invalid and oversized PDFs without returning partial text', async () => {
  const reader = createReader();
  assert.match((await reader.extract(bytes(pdf([null])))).error, /Kein auslesbarer Text/);
  assert.match((await reader.extract(bytes(Buffer.from('%PDF-1.4\nungültig')))).error, /nicht gelesen/);
  assert.match((await reader.extract(bytes(Buffer.from('not a PDF')))).error, /nicht gelesen/);
  assert.match((await reader.extract(new ArrayBuffer(10 * 1024 * 1024 + 1))).error, /10 MiB/);
  assert.match((await reader.extract(bytes(pdf(Array(61).fill(['Test']))))).error, /mehr als 60 Seiten/);
  const manyLines = Array(40).fill(Array(40).fill('Grüße und Äpfel '.repeat(5)));
  assert.match((await reader.extract(bytes(pdf(manyLines)))).error, /128 KiB.*nicht gekürzt/);
});

test('rejects a password-protected PDF with a distinct error', async () => {
  // Synthetic "Synthetic protected test" page from pdf-fixture.cjs, encrypted with pypdf for this fixture.
  const locked = Buffer.from(`
JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4K
ZW5kb2JqCjIgMCBvYmoKPDwKL1R5cGUgL1BhZ2VzCi9Db3VudCAxCi9LaWRzIFsgMyAwIFIgXQo+
PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMCBSCi9NZWRpYUJveCBb
IDAgMCA2MTIgNzkyIF0KL1Jlc291cmNlcyA8PAovRm9udCA8PAovRjEgNCAwIFIKPj4KPj4KL0Nv
bnRlbnRzIDUgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9Gb250Ci9TdWJ0eXBlIC9U
eXBlMQovQmFzZUZvbnQgL0hlbHZldGljYQovRW5jb2RpbmcgL1dpbkFuc2lFbmNvZGluZwo+Pgpl
bmRvYmoKNSAwIG9iago8PAovTGVuZ3RoIDYxCj4+CnN0cmVhbQqdKtRjES024A8qpoflSQZ+RmHN
WIOx+9ctAeW1Si9Ir4+zeQoaOjtvyJ4i01H5dU3IHEHttP5doxxfsxtmCmVuZHN0cmVhbQplbmRv
YmoKNiAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNAovRmlsdGVyIC9TdGFuZGFy
ZAovTyA8ZTllOTAyNjliYmMxNjIyNDI4NjIyNGM4ODA1MmJiZTU2YzI4OWI5MDQ3NzNkNmQ0YTE3
ZDc2MjBlMDA3YjI5Nj4KL1UgPDFlMjE1MmFjYTdkYTE2ZDgzNzFkZDhmY2ViNmQ1OTg1MjhiZjRl
NWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgNwowMDAwMDAwMDAw
IDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA2NCAwMDAwMCBuIAowMDAwMDAw
MTIzIDAwMDAwIG4gCjAwMDAwMDAyNTEgMDAwMDAgbiAKMDAwMDAwMDM0OCAwMDAwMCBuIAowMDAw
MDAwNDU5IDAwMDAwIG4gCnRyYWlsZXIKPDwKL1NpemUgNwovUm9vdCAxIDAgUgovSUQgWyA8YmUz
ZWZmODNhZmUwZjVlYzczNDllYTI2YWE3NTZhYWQ+IDxiZTNlZmY4M2FmZTBmNWVjNzM0OWVhMjZh
YTc1NmFhZD4gXQovRW5jcnlwdCA2IDAgUgo+PgpzdGFydHhyZWYKNjY1CiUlRU9GCg==`, 'base64');
  assert.match((await createReader().extract(bytes(locked))).error, /Geschützte PDFs/);
});

test('rejects concurrent extraction and can cancel a worker before accepting another file', async () => {
  const reader = createReader(), source = pdf([['Ein Satz']]);
  const running = reader.extract(bytes(source));
  assert.match((await reader.extract(bytes(source))).error, /bereits ein PDF/);
  await reader.close();
  assert.match((await running).error, /abgebrochen/);
  assert.deepEqual(await reader.extract(bytes(source)), { text: '--- Seite 1 ---\nEin Satz' });
});
