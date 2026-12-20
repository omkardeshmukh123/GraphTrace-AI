/**
 * Project-scoped frontend source retention store (IndexedDB with memory fallback).
 *
 * Stores original repository text files explicitly uploaded or selected by the user
 * without modifying backend contracts or mixing files across projects.
 */

import JSZip from 'jszip';
import { isDemoMode } from './dataMode.ts';
import { isExcludedSourcePath } from './sourcePolicy.ts';

export interface RetainedRepoSource {
  projectId: string;
  sourceLabel: string;
  storedAt: string;
  files: Record<string, string>;
  binaryPaths: string[];
  truncatedCount: number;
}

const DB_NAME = isDemoMode ? 'graphtrace_demo_sources_v1' : 'graphtrace_sources_v1';
const STORE_NAME = 'repos';
const MAX_TEXT_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_FILES = 1500;
const MAX_RETAINED_BYTES = 32 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.svgz',
  '.pdf', '.zip', '.tar', '.gz', '.bz2', '.7z', '.rar',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.mp4', '.wav', '.mov', '.avi', '.webm',
  '.pyc', '.pyo', '.so', '.dylib', '.dll', '.exe', '.bin', '.wasm',
  '.sqlite', '.db', '.jar', '.class',
]);

const memoryFallback = new Map<string, RetainedRepoSource>();

function filterRetained(record: RetainedRepoSource): RetainedRepoSource {
  return {...record, files: Object.fromEntries(Object.entries(record.files).filter(([path]) => !isExcludedSourcePath(path))),
    binaryPaths: record.binaryPaths.filter(path => !isExcludedSourcePath(path))};
}

function isBinaryFilename(path: string): boolean {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot >= 0 && BINARY_EXTENSIONS.has(lower.slice(dot));
}

function looksBinaryText(text: string): boolean {
  return text.includes('\u0000');
}

export function stripCommonTopFolder(paths: string[]): (path: string) => string {
  const nonEmpty = paths.map(p => p.replace(/^\/+/, '').replace(/\\/g, '/')).filter(Boolean);
  if (nonEmpty.length === 0) return p => p;
  const firstSegments = new Set(nonEmpty.map(p => p.split('/')[0]));
  const allHaveSlash = nonEmpty.every(p => p.includes('/'));
  if (firstSegments.size === 1 && allHaveSlash) {
    const prefix = `${[...firstSegments][0]}/`;
    return p => {
      const normalized = p.replace(/^\/+/, '').replace(/\\/g, '/');
      return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
    };
  }
  return p => p.replace(/^\/+/, '').replace(/\\/g, '/');
}

function openSourceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'projectId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveRetainedSource(record: RetainedRepoSource): Promise<void> {
  record = filterRetained(record);
  memoryFallback.set(record.projectId, record);
  const db = await openSourceDb();
  if (!db) return;
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadRetainedSource(projectId: string): Promise<RetainedRepoSource | null> {
  if (memoryFallback.has(projectId)) {
    return memoryFallback.get(projectId) ?? null;
  }
  const db = await openSourceDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(projectId);
      req.onsuccess = () => {
        const result = (req.result as RetainedRepoSource | undefined) ?? null;
        if (!result) { resolve(null); return; }
        const filtered = filterRetained(result);
        void saveRetainedSource(filtered).then(() => resolve(filtered));
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function clearRetainedSource(projectId: string): Promise<void> {
  memoryFallback.delete(projectId);
  const db = await openSourceDb();
  if (!db) return;
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function extractZipToRetainedSource(projectId: string, zipFile: File | Blob, label?: string,
  allowedPaths?: ReadonlySet<string>): Promise<RetainedRepoSource> {
  if (zipFile.size > MAX_ARCHIVE_BYTES) throw new Error('Archive exceeds the browser retention limit.');
  const archive = await JSZip.loadAsync(zipFile);
  const rawNames = Object.keys(archive.files).filter(name => !archive.files[name].dir);
  const strip = stripCommonTopFolder(rawNames);

  const files: Record<string, string> = {};
  const binaryPaths: string[] = [];
  let truncatedCount = 0;
  let retainedBytes = 0;

  for (const rawName of rawNames) {
    const cleanPath = strip(rawName);
    if (!cleanPath || isExcludedSourcePath(cleanPath) || (allowedPaths && !allowedPaths.has(cleanPath))) continue;
    if (Object.keys(files).length + binaryPaths.length >= MAX_TOTAL_FILES || retainedBytes >= MAX_RETAINED_BYTES) {
      truncatedCount += 1;
      continue;
    }
    if (isBinaryFilename(cleanPath)) {
      binaryPaths.push(cleanPath);
      continue;
    }
    const entry = archive.files[rawName];
    // JSZip's streaming reader lets us stop expansion before retaining oversized content.
    const stream = (entry as typeof entry & {
      internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
    }).internalStream('uint8array');
    const bytes = await new Promise<Uint8Array | null>((resolve, reject) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      stream.on('data', chunk => {
        size += chunk.byteLength;
        if (size > Math.min(MAX_TEXT_FILE_BYTES, MAX_RETAINED_BYTES - retainedBytes)) {
          stream.pause();
          resolve(null);
        } else chunks.push(chunk);
      }).on('error', reject).on('end', () => {
        const joined = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
        resolve(joined);
      }).resume();
    });
    if (!bytes) {
      binaryPaths.push(cleanPath);
      continue;
    }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (looksBinaryText(text)) {
      binaryPaths.push(cleanPath);
      continue;
    }
    files[cleanPath] = text;
    retainedBytes += bytes.byteLength;
  }

  const record: RetainedRepoSource = {
    projectId,
    sourceLabel: label ?? `Uploaded ZIP${zipFile instanceof File ? `: ${zipFile.name}` : ''}`,
    storedAt: new Date().toISOString(),
    files,
    binaryPaths,
    truncatedCount,
  };
  await saveRetainedSource(record);
  return record;
}

export async function extractFolderFilesToRetainedSource(projectId: string, fileList: FileList | File[], label?: string): Promise<RetainedRepoSource> {
  const list = Array.from(fileList);
  const rawPaths = list.map(f => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name);
  const strip = stripCommonTopFolder(rawPaths);

  const files: Record<string, string> = {};
  const binaryPaths: string[] = [];
  let truncatedCount = 0;
  let retainedBytes = 0;

  for (let i = 0; i < list.length; i += 1) {
    const file = list[i];
    const cleanPath = strip(rawPaths[i]);
    if (!cleanPath || isExcludedSourcePath(cleanPath)) continue;
    if (Object.keys(files).length + binaryPaths.length >= MAX_TOTAL_FILES) {
      truncatedCount += 1;
      continue;
    }
    if (isBinaryFilename(cleanPath) || file.size > MAX_TEXT_FILE_BYTES || retainedBytes + file.size > MAX_RETAINED_BYTES) {
      binaryPaths.push(cleanPath);
      continue;
    }
    const text = await file.text();
    if (looksBinaryText(text)) {
      binaryPaths.push(cleanPath);
      continue;
    }
    files[cleanPath] = text;
    retainedBytes += file.size;
  }

  const record: RetainedRepoSource = {
    projectId,
    sourceLabel: label ?? `Local Folder (${Object.keys(files).length} files)`,
    storedAt: new Date().toISOString(),
    files,
    binaryPaths,
    truncatedCount,
  };
  await saveRetainedSource(record);
  return record;
}
