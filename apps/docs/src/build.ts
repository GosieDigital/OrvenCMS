import { mkdir, writeFile } from 'node:fs/promises';
import { generateOpenApiDocument } from '@orven/api';
import { renderApiReference } from './render.js';

const outDir = new URL('../dist/', import.meta.url);
const document = generateOpenApiDocument();
await mkdir(outDir, { recursive: true });
await writeFile(new URL('openapi.json', outDir), `${JSON.stringify(document, null, 2)}\n`);
await writeFile(new URL('index.html', outDir), renderApiReference(document));
process.stdout.write(`API reference written to ${outDir.pathname}\n`);
