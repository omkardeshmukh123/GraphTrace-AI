import { isDemoMode } from './dataMode.ts';
import { isExcludedSourcePath } from './sourcePolicy.ts';

export interface FileDraft {
  path: string;
  original: string;
  draft: string;
  lastAnalyzed: string | null;
  snapshotVersion: string;
  updatedAt: number;
  isFixture: boolean;
}

export interface LineDiffStats {
  added: number;
  removed: number;
  modified: number;
  hunks: { type: 'add' | 'del' | 'ctx'; oldLine?: number; newLine?: number; text: string }[];
  unifiedDiff: string;
}

export interface TextualChangeSummary {
  mode: 'textual_heuristic';
  changedFunctions: string[];
  changedClasses: string[];
  changedImports: string[];
  changedSignatures: string[];
}

const STORAGE_PREFIX = isDemoMode ? 'graphtrace.demo.drafts.v1:' : 'graphtrace.drafts.v1:';

export function loadProjectDrafts(projectId: string): Record<string, FileDraft> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${projectId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, FileDraft>;
    if (!parsed || typeof parsed !== 'object') return {};
    const filtered = Object.fromEntries(Object.entries(parsed).filter(([path, draft]) =>
      !isExcludedSourcePath(path) && draft && typeof draft.path === 'string' && !isExcludedSourcePath(draft.path)));
    if (Object.keys(filtered).length !== Object.keys(parsed).length) saveProjectDrafts(projectId, filtered);
    return filtered;
  } catch {
    return {};
  }
}

export function saveProjectDrafts(projectId: string, drafts: Record<string, FileDraft>): void {
  if (typeof window === 'undefined') return;
  try {
    const filtered = Object.fromEntries(Object.entries(drafts).filter(([path, draft]) =>
      !isExcludedSourcePath(path) && !isExcludedSourcePath(draft.path)));
    window.localStorage.setItem(`${STORAGE_PREFIX}${projectId}`, JSON.stringify(filtered));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function saveFileDraft(projectId: string, entry: FileDraft): Record<string, FileDraft> {
  const all = loadProjectDrafts(projectId);
  if (isExcludedSourcePath(entry.path)) return all;
  if (entry.draft === entry.original) {
    delete all[entry.path];
  } else {
    all[entry.path] = entry;
  }
  saveProjectDrafts(projectId, all);
  return all;
}

export function discardFileDraft(projectId: string, path: string): Record<string, FileDraft> {
  const all = loadProjectDrafts(projectId);
  delete all[path];
  saveProjectDrafts(projectId, all);
  return all;
}

export function discardAllDrafts(projectId: string): Record<string, FileDraft> {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${projectId}`);
  }
  return {};
}

export function markDraftsAnalyzed(projectId: string): Record<string, FileDraft> {
  const all = loadProjectDrafts(projectId);
  for (const key of Object.keys(all)) {
    all[key] = { ...all[key], lastAnalyzed: all[key].draft };
  }
  saveProjectDrafts(projectId, all);
  return all;
}

export function computeLineDiff(original: string, modified: string, filePath = 'file'): LineDiffStats {
  const a = original.split('\n');
  const b = modified.split('\n');
  const n = a.length;
  const m = b.length;

  // Bounded Myers/LCS DP for files up to 2500 lines; fallback to line-by-line for huge files
  const hunks: LineDiffStats['hunks'] = [];
  let added = 0;
  let removed = 0;

  if (n * m <= 900_000) {
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        hunks.push({ type: 'ctx', oldLine: i + 1, newLine: j + 1, text: a[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        hunks.push({ type: 'del', oldLine: i + 1, text: a[i] });
        removed++;
        i++;
      } else {
        hunks.push({ type: 'add', newLine: j + 1, text: b[j] });
        added++;
        j++;
      }
    }
    while (i < n) {
      hunks.push({ type: 'del', oldLine: i + 1, text: a[i] });
      removed++;
      i++;
    }
    while (j < m) {
      hunks.push({ type: 'add', newLine: j + 1, text: b[j] });
      added++;
      j++;
    }
  } else {
    const maxLen = Math.max(n, m);
    for (let k = 0; k < maxLen; k++) {
      if (k < n && k < m && a[k] === b[k]) {
        hunks.push({ type: 'ctx', oldLine: k + 1, newLine: k + 1, text: a[k] });
      } else {
        if (k < n) {
          hunks.push({ type: 'del', oldLine: k + 1, text: a[k] });
          removed++;
        }
        if (k < m) {
          hunks.push({ type: 'add', newLine: k + 1, text: b[k] });
          added++;
        }
      }
    }
  }

  const modifiedCount = Math.min(added, removed);
  const diffLines: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`, `@@ -1,${n} +1,${m} @@`];
  for (const h of hunks) {
    if (h.type === 'add') diffLines.push(`+${h.text}`);
    else if (h.type === 'del') diffLines.push(`-${h.text}`);
    else diffLines.push(` ${h.text}`);
  }

  return {
    added,
    removed,
    modified: modifiedCount,
    hunks,
    unifiedDiff: diffLines.join('\n'),
  };
}

export function detectTextualSymbolChanges(original: string, modified: string): TextualChangeSummary {
  const diff = computeLineDiff(original, modified);
  const changedLines = diff.hunks.filter((h) => h.type !== 'ctx').map((h) => h.text.trim());

  const fnSet = new Set<string>();
  const clsSet = new Set<string>();
  const impSet = new Set<string>();
  const sigSet = new Set<string>();

  for (const line of changedLines) {
    const pyDef = line.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
    const jsFn = line.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
    const clsMatch = line.match(/^(?:export\s+)?class\s+([A-Za-z_]\w*)/);
    const impMatch = line.match(/^(?:import|from)\s+([^\s;]+)/);

    if (pyDef) {
      fnSet.add(pyDef[1]);
      sigSet.add(line);
    }
    if (jsFn) {
      fnSet.add(jsFn[1]);
      sigSet.add(line);
    }
    if (clsMatch) clsSet.add(clsMatch[1]);
    if (impMatch) impSet.add(impMatch[1]);
  }

  return {
    mode: 'textual_heuristic',
    changedFunctions: [...fnSet],
    changedClasses: [...clsSet],
    changedImports: [...impSet],
    changedSignatures: [...sigSet],
  };
}

export function detectLanguageFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'py': return 'python';
    case 'ts':
    case 'tsx': return 'typescript';
    case 'js':
    case 'jsx': return 'javascript';
    case 'java': return 'java';
    case 'cpp':
    case 'cc':
    case 'cxx':
    case 'hpp': return 'cpp';
    case 'c':
    case 'h': return 'c';
    case 'html':
    case 'htm': return 'html';
    case 'css': return 'css';
    case 'json': return 'json';
    case 'sql': return 'sql';
    case 'md': return 'markdown';
    case 'yml':
    case 'yaml': return 'yaml';
    default: return 'plaintext';
  }
}
