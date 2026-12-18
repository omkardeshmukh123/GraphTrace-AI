/**
 * Project-scoped frontend source retention store (IndexedDB with memory fallback).
 *
 * Stores original repository text files explicitly uploaded or selected by the user
 * without modifying backend contracts or mixing files across projects.
 */

import JSZip from 'jszip';

export interface RetainedRepoSource {
  projectId: string;
  sourceLabel: string;
  storedAt: string;
  files: Record<string, string>;
  binaryPaths: string[];
  truncatedCount: number;
}

const DB_NAME = 'graphtrace_sources_v1';
const STORE_NAME = 'repos';
const MAX_TEXT_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_FILES = 1500;

const IGNORED_SEGMENTS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
  'dist',
  'build',
  '.next',
  'coverage',
]);

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.svgz',
  '.pdf', '.zip', '.tar', '.gz', '.bz2', '.7z', '.rar',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.mp4', '.wav', '.mov', '.avi', '.webm',
  '.pyc', '.pyo', '.so', '.dylib', '.dll', '.exe', '.bin', '.wasm',
  '.sqlite', '.db', '.jar', '.class',
]);

const memoryFallback = new Map<string, RetainedRepoSource>();

function isIgnoredPath(path: string): boolean {
  const parts = path.split('/').filter(Boolean);
  return parts.some(part => IGNORED_SEGMENTS.has(part));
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
        if (result) memoryFallback.set(projectId, result);
        resolve(result);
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

export async function extractZipToRetainedSource(projectId: string, zipFile: File | Blob, label?: string): Promise<RetainedRepoSource> {
  const archive = await JSZip.loadAsync(zipFile);
  const rawNames = Object.keys(archive.files).filter(name => !archive.files[name].dir);
  const strip = stripCommonTopFolder(rawNames);

  const files: Record<string, string> = {};
  const binaryPaths: string[] = [];
  let truncatedCount = 0;

  for (const rawName of rawNames) {
    const cleanPath = strip(rawName);
    if (!cleanPath || isIgnoredPath(cleanPath)) continue;
    if (Object.keys(files).length + binaryPaths.length >= MAX_TOTAL_FILES) {
      truncatedCount += 1;
      continue;
    }
    if (isBinaryFilename(cleanPath)) {
      binaryPaths.push(cleanPath);
      continue;
    }
    const entry = archive.files[rawName];
    const bytes = await entry.async('uint8array');
    if (bytes.byteLength > MAX_TEXT_FILE_BYTES) {
      binaryPaths.push(cleanPath);
      continue;
    }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (looksBinaryText(text)) {
      binaryPaths.push(cleanPath);
      continue;
    }
    files[cleanPath] = text;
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

  for (let i = 0; i < list.length; i += 1) {
    const file = list[i];
    const cleanPath = strip(rawPaths[i]);
    if (!cleanPath || isIgnoredPath(cleanPath)) continue;
    if (Object.keys(files).length + binaryPaths.length >= MAX_TOTAL_FILES) {
      truncatedCount += 1;
      continue;
    }
    if (isBinaryFilename(cleanPath) || file.size > MAX_TEXT_FILE_BYTES) {
      binaryPaths.push(cleanPath);
      continue;
    }
    const text = await file.text();
    if (looksBinaryText(text)) {
      binaryPaths.push(cleanPath);
      continue;
    }
    files[cleanPath] = text;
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
