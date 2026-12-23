import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import Editor, { DiffEditor, loader } from '@monaco-editor/react';
import { api, isDemoMode } from '../api';
import type { GraphEdge, GraphNode, GraphView } from '../api';
import { Icon } from '../components/Icon';
import { nodeColor } from '../nodeColors';
import { formatTypeLabel } from '../graphLayout';
import {
  computeLineDiff,
  detectLanguageFromPath,
  discardAllDrafts,
  discardFileDraft,
  loadProjectDrafts,
  saveFileDraft,
} from '../draftStore';
import type { FileDraft } from '../draftStore';
import {
  extractFolderFilesToRetainedSource,
  extractZipToRetainedSource,
  loadRetainedSource,
} from '../sourceStore';
import type { RetainedRepoSource } from '../sourceStore';
import { analyzeSemanticFileDiff } from '../semanticAnalyzer';
import type { SemanticFileDiff } from '../semanticAnalyzer';
import { useTheme } from '../themeStore';
import './CodeEditor.css';

// Configure locally bundled Monaco workers (no external CDN)
if (typeof self !== 'undefined' && !(self as unknown as { MonacoEnvironment?: unknown }).MonacoEnvironment) {
  (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
    getWorker(_: unknown, label: string) {
      if (label === 'json') return new jsonWorker();
      if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
      if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
      if (label === 'typescript' || label === 'javascript') return new tsWorker();
      return new editorWorker();
    },
  };
}
loader.config({ monaco });

monaco.editor.defineTheme('graphtrace-alpine', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '829CAF', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'FFAD78' },
    { token: 'identifier.function', foreground: 'B9D9F3' },
    { token: 'type', foreground: 'A5C7E2' },
    { token: 'string', foreground: '91CFBC' },
    { token: 'number', foreground: 'EDC18A' },
  ],
  colors: {
    'editor.background': '#0C1926',
    'editor.foreground': '#E3EDF4',
    'editorLineNumber.foreground': '#718BA2',
    'editorLineNumber.activeForeground': '#FF9857',
    'editor.lineHighlightBackground': '#172C3D',
    'editor.selectionBackground': '#284B64',
    'editorCursor.foreground': '#FF9857',
    'editorGutter.background': '#0C1926',
    'diffEditor.insertedTextBackground': '#8BC5B022',
    'diffEditor.removedTextBackground': '#E07A7A22',
  },
});

monaco.editor.defineTheme('graphtrace-chatgpt', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6E6E6E', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'FFFFFF', fontStyle: 'bold' },
    { token: 'string', foreground: 'D4D4D4' },
    { token: 'number', foreground: 'B4B4B4' },
    { token: 'type', foreground: 'E5E5E5' },
  ],
  colors: {
    'editor.background': '#0D0D0D',
    'editor.foreground': '#ECECEC',
    'editorLineNumber.foreground': '#525252',
    'editorLineNumber.activeForeground': '#FFFFFF',
    'editor.lineHighlightBackground': '#171717',
    'editor.selectionBackground': '#FFFFFF24',
    'editorCursor.foreground': '#FFFFFF',
    'editorGutter.background': '#0D0D0D',
    'diffEditor.insertedTextBackground': '#FFFFFF18',
    'diffEditor.removedTextBackground': '#EF444422',
  },
});

monaco.editor.defineTheme('graphtrace-midnight', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '647D82', fontStyle: 'italic' },
    { token: 'keyword', foreground: '2DDFC1' },
    { token: 'string', foreground: '36E5A7' },
    { token: 'number', foreground: 'F5B84B' },
    { token: 'type', foreground: 'A78BFA' },
  ],
  colors: {
    'editor.background': '#060B0E',
    'editor.foreground': '#EDF6F5',
    'editorLineNumber.foreground': '#4D6368',
    'editorLineNumber.activeForeground': '#2DDFC1',
    'editor.lineHighlightBackground': '#10181D',
    'editor.selectionBackground': '#2DDFC130',
    'editorCursor.foreground': '#2DDFC1',
    'editorGutter.background': '#060B0E',
    'diffEditor.insertedTextBackground': '#36E5A722',
    'diffEditor.removedTextBackground': '#F0647222',
  },
});

interface FileEntry {
  path: string;
  name: string;
  folder: string;
  nodeId?: string;
  isFixtureFile: boolean;
}

interface LoadedSource {
  status: 'ready' | 'unavailable';
  text: string;
  reason?: string;
  isFixture: boolean;
  excerptStart?: number;
  excerptNode?: string;
  gitCommit?: string;
  retainedSnapshot?: boolean;
}

const LANGUAGES = [
  'python',
  'typescript',
  'javascript',
  'java',
  'cpp',
  'c',
  'html',
  'css',
  'json',
  'sql',
  'markdown',
  'yaml',
  'plaintext',
];

function baseUrl(): string {
  return (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
}

export default function CodeEditor() {
  const { projectId = 'ecommerce-platform' } = useParams<{ projectId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [themeId] = useTheme();
  const monacoTheme = themeId === 'chatgpt' ? 'graphtrace-chatgpt' : themeId === 'alpine' ? 'graphtrace-alpine' : 'graphtrace-midnight';

  const [graphData, setGraphData] = useState<GraphView | null>(null);
  const [fixtureManifest, setFixtureManifest] = useState<Record<string, number>>({});
  const [retainedSource, setRetainedSource] = useState<RetainedRepoSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [drafts, setDrafts] = useState<Record<string, FileDraft>>(() => loadProjectDrafts(projectId));
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const [sources, setSources] = useState<Record<string, LoadedSource>>({});
  const [viewMode, setViewMode] = useState<'editor' | 'diff'>('editor');
  const [diffInline, setDiffInline] = useState(false);
  const [mobilePane, setMobilePane] = useState<'none' | 'explorer' | 'intel'>('none');
  const [semanticDiff, setSemanticDiff] = useState<SemanticFileDiff | null>(null);

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [fileSearch, setFileSearch] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['src', 'tests', 'root']));
  const [quickOpenVisible, setQuickOpenVisible] = useState(false);
  const [quickOpenQuery, setQuickOpenQuery] = useState('');
  const [fileContextMenu, setFileContextMenu] = useState<{ entry: FileEntry; x: number; y: number } | null>(null);

  const [leftWidth, setLeftWidth] = useState(252);
  const [rightWidth, setRightWidth] = useState(316);
  const [fullscreen, setFullscreen] = useState(false);
  const [wordWrap, setWordWrap] = useState<'off' | 'on'>('off');
  const [fontSize, setFontSize] = useState(14);
  const [languageOverride, setLanguageOverride] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [intelTab, setIntelTab] = useState<'symbols' | 'relationships' | 'impact'>('symbols');
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [selectedSymbolId, setSelectedSymbolId] = useState<string | null>(searchParams.get('nodeId'));
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [gitReconnecting, setGitReconnecting] = useState(false);
  const [revealRevision, setRevealRevision] = useState(0);

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const diffEditorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const handledLink = useRef('');
  const pendingLocation = useRef<{path: string; line: number} | null>(null);
  const pendingDiff = useRef<{path: string; direction: 'next' | 'previous'} | null>(null);

  // Load graph + retained IndexedDB source + sample_project manifest (ONLY ecommerce-platform)
  useEffect(() => {
    let active = true;

    const loadAll = async () => {
      try {
        const [g, retained] = await Promise.all([
          api.getGraph(projectId),
          loadRetainedSource(projectId),
        ]);
        if (!active) return;
        setDrafts(loadProjectDrafts(projectId));
        setSources({});
        setOpenTabs([]);
        setActivePath(null);
        setGraphData(g);
        setRetainedSource(retained);

        if (isDemoMode && projectId === 'ecommerce-platform') {
          const mfRes = await fetch(`${baseUrl()}sample-source/manifest.json`).catch(() => null);
          if (mfRes?.ok) {
            const mf = (await mfRes.json()) as { files?: Record<string, number> };
            if (active && mf.files) setFixtureManifest(mf.files);
          }
        } else {
          setFixtureManifest({});
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Failed to load project graph');
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadAll();
    return () => {
      active = false;
    };
  }, [projectId]);

  const snapshotVersion = graphData ? `${graphData.nodes.length}:${graphData.relationships.length}` : '0:0';
  const gitRevision = graphData?.nodes.find(n => n.id === projectId)?.properties.git_revision;
  const gitSnapshot = Boolean(gitRevision);
  const gitHubUrl = gitRevision && typeof gitRevision === 'object' && 'repository_url' in gitRevision &&
    typeof gitRevision.repository_url === 'string' ? gitRevision.repository_url : null;

  // Build deduplicated file list from graph FILE/TEST_FILE/DOCUMENT nodes + retained local source + sample fixture (ecommerce-platform only)
  const fileEntries = useMemo<FileEntry[]>(() => {
    const map = new Map<string, FileEntry>();
    for (const n of graphData?.nodes ?? []) {
      const p = typeof n.properties?.path === 'string' ? n.properties.path.replaceAll('\\', '/') : '';
      if (!p) continue;
      if (n.type === 'FILE' || n.type === 'TEST_FILE' || n.type === 'DOCUMENT' || !map.has(p)) {
        const parts = p.split('/');
        const name = parts[parts.length - 1];
        const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : 'root';
        const existing = map.get(p);
        if (!existing || n.type === 'FILE' || n.type === 'TEST_FILE') {
          map.set(p, {
            path: p,
            name,
            folder,
            nodeId: n.id,
            isFixtureFile: Boolean(projectId === 'ecommerce-platform' && fixtureManifest[p] && !retainedSource?.files[p]),
          });
        }
      }
    }
    if (retainedSource) {
      for (const p of [...Object.keys(retainedSource.files), ...retainedSource.binaryPaths]) {
        if (!map.has(p)) {
          const parts = p.split('/');
          map.set(p, {
            path: p,
            name: parts[parts.length - 1],
            folder: parts.length > 1 ? parts.slice(0, -1).join('/') : 'root',
            isFixtureFile: false,
          });
        }
      }
    }
    if (projectId === 'ecommerce-platform') {
      for (const p of Object.keys(fixtureManifest)) {
        if (!map.has(p)) {
          const parts = p.split('/');
          map.set(p, {
            path: p,
            name: parts[parts.length - 1],
            folder: parts.length > 1 ? parts.slice(0, -1).join('/') : 'root',
            isFixtureFile: !retainedSource?.files[p],
          });
        }
      }
    }
    return [...map.values()].sort((a, b) => a.path.localeCompare(b.path));
  }, [graphData, fixtureManifest, retainedSource, projectId]);

  const folderTree = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    const groups = new Map<string, FileEntry[]>();
    for (const f of fileEntries) {
      if (q && !f.path.toLowerCase().includes(q)) continue;
      const list = groups.get(f.folder) ?? [];
      list.push(f);
      groups.set(f.folder, list);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [fileEntries, fileSearch]);

  // Load source text safely for a file path
  const openFile = useCallback(
    async (path: string, targetLine?: number, sourceNodeId?: string, forceReload = false) => {
      pendingLocation.current = targetLine ? {path, line: targetLine} : null;
      if (targetLine) setRevealRevision(previous => previous + 1);
      setActivePath(path);
      setLanguageOverride(null);
      setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
      setRecentFiles((prev) => [path, ...prev.filter((p) => p !== path)].slice(0, 8));

      if (forceReload || !sources[path] || (sourceNodeId && sources[path].excerptNode && sources[path].excerptNode !== sourceNodeId)) {
        const entry = fileEntries.find((f) => f.path === path);
        let loaded: LoadedSource | null = null;
        let gitReason = '';

        if (!isDemoMode) {
          try {
            const source = await (gitSnapshot ? api.gitFile(projectId, path) : api.retainedFile(projectId, path));
            if (source.status === 'available') {
              loaded = { status: 'ready', text: source.text, isFixture: false, gitCommit: source.commit ?? undefined, retainedSnapshot: true };
            } else {
              gitReason = source.reason;
            }
          } catch (error) {
            gitReason = error instanceof Error ? error.message : 'Could not load the committed source.';
          }
        }

        // 0. Check frontend-local retained source (IndexedDB for this projectId only)
        if (!loaded && retainedSource?.files[path] !== undefined) {
          loaded = { status: 'ready', text: retainedSource.files[path], isFixture: false };
        } else if (!loaded && retainedSource?.binaryPaths.includes(path)) {
          loaded = {
            status: 'unavailable',
            text: '',
            reason: 'Binary or oversized (>512 KB) file cannot be opened safely in the text editor.',
            isFixture: false,
          };
        }

        // 1. Try backend source excerpt API if nodeId exists
        if (!loaded && drafts[path]) {
          loaded = { status: 'ready', text: drafts[path].original, isFixture: drafts[path].isFixture };
        }
        if (!loaded && (sourceNodeId || entry?.nodeId)) {
          try {
            const controller = new AbortController();
            const excerptNode = sourceNodeId || entry!.nodeId!;
            const res = await api.sourceExcerpt(projectId, excerptNode, controller.signal);
            if (res.status === 'available' && res.text) {
              loaded = { status: 'ready', text: res.text, isFixture: false,
                excerptStart: res.line_start, excerptNode };
            }
          } catch {
            // Fall through to fixture or unavailable state
          }
        }

        // 2. Try bundled sample_project demonstration fixture (clearly labelled)
        if (!loaded && isDemoMode && projectId === 'ecommerce-platform' && fixtureManifest[path]) {
          try {
            const res = await fetch(`${baseUrl()}sample-source/${path}`);
            if (res.ok) {
              const text = await res.text();
              if (text.length > 1_000_000) {
                loaded = {
                  status: 'unavailable',
                  text: '',
                  reason: 'File exceeds 1 MB safe browser editing limit.',
                  isFixture: true,
                };
              } else {
                loaded = { status: 'ready', text, isFixture: true };
              }
            }
          } catch {
            // Ignore fetch failure
          }
        }

        // 3. Honest unavailable state
        if (!loaded) {
          loaded = {
            status: 'unavailable',
            text: '',
            reason: gitReason ||
              'Source content is not retained in the backend snapshot for this file (metadata-only graph node or binary/excluded asset).',
            isFixture: false,
          };
        }

        setSources((prev) => ({ ...prev, [path]: loaded! }));
      }

    },
    [sources, fileEntries, projectId, fixtureManifest, retainedSource, drafts, gitSnapshot]
  );

  async function reconnectGitSource() {
    if (!activePath) return;
    setGitReconnecting(true);
    try {
      if (gitHubUrl) {
        await api.inspectGitHub(gitHubUrl);
        await openFile(activePath, undefined, undefined, true);
      } else {
        const selected = await api.selectGitRepository();
        if (!selected.cancelled && selected.repository) await openFile(activePath, undefined, undefined, true);
      }
    } catch (error) {
      setStatusNotice(error instanceof Error ? error.message : 'Could not reconnect the Git repository.');
    } finally {
      setGitReconnecting(false);
    }
  }

  // Auto-open file from ?nodeId= or ?path= or default to first available file
  useEffect(() => {
    if (loading || !fileEntries.length) return;
    const nodeParam = searchParams.get('nodeId');
    const pathParam = searchParams.get('path')?.replaceAll('\\', '/');
    const linkKey = projectId + ':' + searchParams.toString();
    const node = graphData?.nodes.find(n => n.id === nodeParam);
    const linkedPath = pathParam || (typeof node?.properties.path === 'string' ? node.properties.path.replaceAll('\\', '/') : '');
    if (linkedPath && fileEntries.some(f => f.path === linkedPath) && handledLink.current !== linkKey) {
      handledLink.current = linkKey;
      const line = Number(searchParams.get('line') || node?.properties.line_start);
      queueMicrotask(() => {
        if (node) setSelectedSymbolId(node.id);
        void openFile(linkedPath, Number.isInteger(line) && line > 0 ? line : undefined, node?.id);
      });
      return;
    }
    if ((nodeParam || pathParam) && !activePath && !linkedPath) {
      if (handledLink.current !== linkKey) {
        handledLink.current = linkKey;
        queueMicrotask(() => setStatusNotice('This graph entity has no associated source file. Select a file from the explorer.'));
      }
      return;
    }
    if (linkedPath && !fileEntries.some(f => f.path === linkedPath) && !activePath) {
      if (handledLink.current !== linkKey) {
        handledLink.current = linkKey;
        queueMicrotask(() => setStatusNotice(`Source file ${linkedPath} is unavailable in this project. Select a file from the explorer.`));
      }
      return;
    }
    if (!activePath) {
      const preferred =
        fileEntries.find(f => drafts[f.path]) ??
        fileEntries.find((f) => f.path === 'src/payment_gateway.py') ??
        fileEntries.find((f) => f.isFixtureFile) ??
        fileEntries[0];
      if (preferred) queueMicrotask(() => void openFile(preferred.path));
    }
  }, [loading, fileEntries, searchParams, graphData, activePath, openFile, projectId, drafts]);

  const currentSource = activePath ? sources[activePath] : undefined;
  const excerptOnly = currentSource?.excerptStart !== undefined;
  const currentDraft = activePath ? drafts[activePath] : undefined;
  const originalText = currentDraft?.original ?? currentSource?.text ?? '';
  const workingText = currentDraft?.draft ?? currentSource?.text ?? '';
  const isDirty = Boolean(activePath && currentSource?.status === 'ready' && workingText !== originalText);
  const isStaleDraft = Boolean(currentDraft && graphData && currentDraft.snapshotVersion !== snapshotVersion);

  const modifiedPaths = useMemo(() => Object.keys(drafts), [drafts]);

  const revealLocation = useCallback((editor: monaco.editor.IStandaloneCodeEditor) => {
    const pending = pendingLocation.current;
    if (!pending || pending.path !== activePath || currentSource?.status !== 'ready') return;
    const line = Math.max(1, pending.line - (currentSource.excerptStart ?? 1) + 1);
    const position = editor.getModel()?.validatePosition({lineNumber: line, column: 1});
    if (position) {
      editor.revealLineInCenter(position.lineNumber);
      editor.setPosition(position);
      setCursorPos({ line: position.lineNumber + (currentSource.excerptStart ?? 1) - 1, col: position.column });
      pendingLocation.current = null;
    }
  }, [activePath, currentSource]);

  useEffect(() => {
    if (viewMode === 'editor' && editorRef.current) revealLocation(editorRef.current);
  }, [viewMode, revealLocation, revealRevision]);

  function selectDiff(path: string, direction: 'next' | 'previous' = 'next') {
    pendingDiff.current = {path, direction};
    setViewMode('diff');
    void openFile(path);
  }

  function revealPendingDiff(editor: monaco.editor.IStandaloneDiffEditor, path: string) {
    const pending = pendingDiff.current;
    const changes = editor.getLineChanges();
    if (!pending || pending.path !== path || !changes?.length) return;
    const change = pending.direction === 'next' ? changes[0] : changes.at(-1)!;
    const line = Math.max(1, change.modifiedStartLineNumber);
    editor.getModifiedEditor().setPosition({lineNumber: line, column: 1});
    editor.getModifiedEditor().revealLineInCenter(line);
    pendingDiff.current = null;
  }

  function reviewDiff() {
    const path = activePath && drafts[activePath] ? activePath : modifiedPaths[0];
    if (path) {
      selectDiff(path);
      if (viewMode === 'diff' && path === activePath && diffEditorRef.current) {
        revealPendingDiff(diffEditorRef.current, path);
      }
    } else setViewMode('diff');
  }

  function navigateChange(direction: 'next' | 'previous') {
    if (!modifiedPaths.length) return;
    const editor = diffEditorRef.current;
    const index = activePath ? modifiedPaths.indexOf(activePath) : -1;
    if (index >= 0 && editor) {
      const currentLine = editor.getModifiedEditor().getPosition()?.lineNumber ?? 1;
      const changes = editor.getLineChanges();
      const hasNext = changes?.some(change => direction === 'next'
        ? change.modifiedStartLineNumber > currentLine : change.modifiedStartLineNumber < currentLine);
      if (hasNext || modifiedPaths.length === 1) {
        editor.goToDiff(direction);
        return;
      }
    }
    const next = index < 0 ? (direction === 'next' ? 0 : modifiedPaths.length - 1)
      : (index + (direction === 'next' ? 1 : -1) + modifiedPaths.length) % modifiedPaths.length;
    selectDiff(modifiedPaths[next], direction);
  }

  const lineDiff = useMemo(() => {
    if (!activePath || currentSource?.status !== 'ready') return null;
    return computeLineDiff(originalText, workingText, activePath);
  }, [activePath, currentSource?.status, originalText, workingText]);

  // Debounced, cancellable language-aware semantic AST change detection
  useEffect(() => {
    if (!activePath || !isDirty) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void analyzeSemanticFileDiff(activePath, originalText, workingText).then((result) => {
        if (!cancelled) setSemanticDiff(result);
      });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activePath, isDirty, originalText, workingText]);

  const activeSemanticDiff = activePath && isDirty ? semanticDiff : null;

  const handleLoadLocalZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const record = await extractZipToRetainedSource(projectId, file);
      setRetainedSource(record);
      setSources({});
      const firstPath = Object.keys(record.files)[0];
      setStatusNotice(`Loaded ${Object.keys(record.files).length} files from ${file.name} into local project storage.`);
      if (firstPath) void openFile(firstPath);
    } catch {
      setStatusNotice('Failed to read ZIP archive locally.');
    }
    e.target.value = '';
  };

  const handleLoadLocalFolder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const record = await extractFolderFilesToRetainedSource(projectId, files);
      setRetainedSource(record);
      setSources({});
      const firstPath = Object.keys(record.files)[0];
      setStatusNotice(`Loaded ${Object.keys(record.files).length} files from local folder into project storage.`);
      if (firstPath) void openFile(firstPath);
    } catch {
      setStatusNotice('Failed to read local folder.');
    }
    e.target.value = '';
  };

  // Entities inside the active file + their graph intelligence
  const fileEntities = useMemo(() => {
    if (!graphData || !activePath) return [] as GraphNode[];
    return graphData.nodes.filter(
      (n) => typeof n.properties?.path === 'string' && n.properties.path.replaceAll('\\', '/') === activePath
    );
  }, [graphData, activePath]);

  const activeEntity = useMemo(() => {
    if (!fileEntities.length) return null;
    return fileEntities.find((n) => n.id === selectedSymbolId) ?? fileEntities[0];
  }, [fileEntities, selectedSymbolId]);

  const entityIntelligence = useMemo(() => {
    if (!activeEntity || !graphData) {
      return { incoming: [] as GraphEdge[], outgoing: [] as GraphEdge[], reqs: [] as GraphNode[], tests: [] as GraphNode[], docs: [] as GraphNode[] };
    }
    const nodeMap = new Map(graphData.nodes.map((n) => [n.id, n]));
    const inc = graphData.relationships.filter((e) => e.target === activeEntity.id);
    const out = graphData.relationships.filter((e) => e.source === activeEntity.id);
    const connected = [...inc.map((e) => nodeMap.get(e.source)), ...out.map((e) => nodeMap.get(e.target))].filter(
      Boolean
    ) as GraphNode[];

    return {
      incoming: inc,
      outgoing: out,
      reqs: connected.filter((n) => n.type === 'REQUIREMENT'),
      tests: connected.filter((n) => n.type.startsWith('TEST_')),
      docs: connected.filter((n) => n.type === 'DOCUMENT' || n.type === 'SECTION'),
    };
  }, [activeEntity, graphData]);

  // Register Monaco CodeLens provider for entities with real line_start & graph links
  useEffect(() => {
    if (!graphData || !activePath || !fileEntities.length) return;
    const cmdId = `graphtrace.openEntity.${projectId}`;
    const disposableCmd = monaco.editor.registerCommand(cmdId, (_acc, entityId: string) => {
      if (entityId) {
        setSelectedSymbolId(entityId);
        setIntelTab('relationships');
      }
    });
    const provider = monaco.languages.registerCodeLensProvider(['python', 'typescript', 'javascript'], {
      provideCodeLenses: () => {
        const lenses = fileEntities
          .filter((n) => typeof n.properties?.line_start === 'number' && n.properties.line_start > 0)
          .map((n) => {
            const line = Number(n.properties.line_start);
            const refs = graphData.relationships.filter((r) => r.target === n.id).length;
            const deps = graphData.relationships.filter((r) => r.source === n.id).length;
            return {
              range: new monaco.Range(line, 1, line, 1),
              id: `lens-${n.id}`,
              command: {
                id: cmdId,
                title: `${refs} ref${refs === 1 ? '' : 's'} · ${deps} dep${deps === 1 ? '' : 's'}`,
                arguments: [n.id],
              },
            };
          });
        return { lenses, dispose: () => {} };
      },
    });
    return () => {
      provider.dispose();
      disposableCmd.dispose();
    };
  }, [graphData, activePath, fileEntities, projectId]);

  const handleEditorChange = (val: string | undefined) => {
    if (!activePath || val === undefined || currentSource?.status !== 'ready' || excerptOnly) return;
    const entry: FileDraft = {
      path: activePath,
      original: originalText,
      draft: val,
      lastAnalyzed: currentDraft?.lastAnalyzed ?? null,
      snapshotVersion,
      updatedAt: Date.now(),
      isFixture: currentSource.isFixture,
    };
    setDrafts(saveFileDraft(projectId, entry));
  };

  const handleSaveDraft = useCallback(() => {
    if (!activePath || currentSource?.status !== 'ready' || excerptOnly) return;
    setStatusNotice(`Saved local draft for ${activePath} in browser storage.`);
    window.setTimeout(() => setStatusNotice(null), 2600);
  }, [activePath, currentSource?.status, excerptOnly]);

  const handleResetFile = (path: string) => {
    setDrafts(discardFileDraft(projectId, path));
    setStatusNotice(`Reset ${path} to baseline source.`);
    window.setTimeout(() => setStatusNotice(null), 2400);
  };

  const handleResetAll = () => {
    if (!modifiedPaths.length) return;
    if (!window.confirm(`Discard all ${modifiedPaths.length} local draft file(s) for this project?`)) return;
    setDrafts(discardAllDrafts(projectId));
    setStatusNotice('All local drafts discarded.');
    window.setTimeout(() => setStatusNotice(null), 2400);
  };

  const handleDownloadFile = () => {
    if (!activePath) return;
    const blob = new Blob([workingText], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = activePath.split('/').pop() || 'source.txt';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleExportPatch = () => {
    const patches = modifiedPaths.map((p) => {
      const d = drafts[p];
      return computeLineDiff(d.original, d.draft, p).unifiedDiff;
    });
    const content = patches.length ? patches.join('\n\n') : lineDiff?.unifiedDiff ?? '';
    if (!content) return;
    const blob = new Blob([content], { type: 'text/x-diff;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${projectId}-changes.diff`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // Global IDE keyboard shortcuts (Cmd/Ctrl+P, Cmd/Ctrl+S, Alt+Shift+I)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p' && !e.shiftKey) {
        e.preventDefault();
        setQuickOpenVisible((v) => !v);
        setQuickOpenQuery('');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveDraft();
      } else if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        navigate(`/projects/${projectId}/change-impact?mode=editor`);
      } else if (e.key === 'Escape') {
        setQuickOpenVisible(false);
        setFileContextMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSaveDraft, navigate, projectId]);

  const startResizeLeft = (e: React.PointerEvent) => {
    e.preventDefault();
    const sx = e.clientX;
    const sw = leftWidth;
    const onMove = (ev: PointerEvent) => setLeftWidth(Math.max(180, Math.min(420, sw + (ev.clientX - sx))));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResizeRight = (e: React.PointerEvent) => {
    e.preventDefault();
    const sx = e.clientX;
    const sw = rightWidth;
    const onMove = (ev: PointerEvent) => setRightWidth(Math.max(240, Math.min(480, sw + (sx - ev.clientX))));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (loading) {
    return (
      <div className="page-container">
        <p role="status">Loading Code Editor workspace…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page-container">
        <p role="alert">{error}</p>
      </div>
    );
  }

  const detectedLang = activePath ? detectLanguageFromPath(activePath) : 'plaintext';
  const activeLanguage = languageOverride ?? detectedLang;

  return (
    <div className={`ide-shell ${fullscreen ? 'ide-fullscreen' : ''}`}>
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip"
        style={{ display: 'none' }}
        onChange={handleLoadLocalZip}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '' } as Record<string, string>)}
        style={{ display: 'none' }}
        onChange={handleLoadLocalFolder}
      />
      {/* Top IDE Toolbar */}
      <header className="ide-toolbar">
        <div className="ide-toolbar-group">
          <button
            type="button"
            className="btn btn-secondary btn-sm ide-mobile-toggle"
            onClick={() => setMobilePane((p) => (p === 'explorer' ? 'none' : 'explorer'))}
          >
            Files
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm ide-mobile-toggle"
            onClick={() => setMobilePane((p) => (p === 'intel' ? 'none' : 'intel'))}
          >
            Intel
          </button>
          <div className="ide-segmented" role="tablist" aria-label="Editor workspace mode">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'editor'}
              className={viewMode === 'editor' ? 'active' : ''}
              onClick={() => setViewMode('editor')}
            >
              Editor
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'diff'}
              className={viewMode === 'diff' ? 'active' : ''}
              onClick={reviewDiff}
            >
              Compare Changes {modifiedPaths.length > 0 && `(${modifiedPaths.length})`}
            </button>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => navigate(`/projects/${projectId}/change-impact?mode=editor`)}
            title="Analyze change impact (Alt+Shift+I)"
          >
            <Icon name="changeImpact" size={14} /> Analyze Impact
          </button>
          {currentSource?.gitCommit ? (
            <span className="ide-fixture-badge" title={currentSource.gitCommit}>
              Git commit {currentSource.gitCommit.slice(0, 8)}
            </span>
          ) : currentSource?.retainedSnapshot ? (
            <span className="ide-fixture-badge">Retained snapshot</span>
          ) : retainedSource && !currentSource?.isFixture ? (
            <span className="ide-fixture-badge" title={retainedSource.sourceLabel}>
              {retainedSource.sourceLabel}
            </span>
          ) : currentSource?.isFixture ? (
            <span className="ide-fixture-badge" title="Loaded from bundled sample_project source files">
              Sample source
            </span>
          ) : null}
        </div>

        <div className="ide-toolbar-group">
          {viewMode === 'diff' && (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDiffInline((v) => !v)}>
                {diffInline ? 'Side-by-side' : 'Inline diff'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => navigateChange('previous')}
                disabled={modifiedPaths.length === 0}
              >
                Prev change
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => navigateChange('next')}
                disabled={modifiedPaths.length === 0}
              >
                Next change
              </button>
            </>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleSaveDraft} disabled={!activePath || excerptOnly} title="Save local draft (Cmd/Ctrl+S)">
            Save draft
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadFile} disabled={!activePath || excerptOnly} title="Download modified file">
            <Icon name="download" size={14} /> Download
          </button>

          <div className="v2-popover-anchor">
            <button
              type="button"
              className={`btn btn-secondary btn-sm ${moreMenuOpen ? 'btn-primary' : ''}`}
              onClick={() => setMoreMenuOpen((v) => !v)}
              aria-expanded={moreMenuOpen}
              aria-label="More editor actions"
            >
              <Icon name="more" size={14} /> More
            </button>
            {moreMenuOpen && (
              <div className="v2-overflow-menu ide-more-menu" role="menu">
                <div style={{ padding: '6px 10px' }}>
                  <select
                    aria-label="Select language"
                    className="ide-select"
                    style={{ width: '100%' }}
                    value={activeLanguage}
                    onChange={(e) => {
                      setLanguageOverride(e.target.value);
                      setMoreMenuOpen(false);
                    }}
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="button" role="menuitem" onClick={() => { setWordWrap((w) => (w === 'off' ? 'on' : 'off')); setMoreMenuOpen(false); }}>
                  Word wrap: {wordWrap}
                </button>
                <button type="button" role="menuitem" onClick={() => setFontSize((s) => Math.max(12, s - 1))}>
                  Font size: A- ({fontSize}px)
                </button>
                <button type="button" role="menuitem" onClick={() => setFontSize((s) => Math.min(20, s + 1))}>
                  Font size: A+ ({fontSize}px)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    const line = window.prompt('Go to line number:');
                    const num = line ? Number.parseInt(line, 10) : NaN;
                    if (Number.isFinite(num) && num > 0) {
                      editorRef.current?.revealLineInCenter(num);
                      editorRef.current?.setPosition({ lineNumber: num, column: 1 });
                      editorRef.current?.focus();
                    }
                  }}
                >
                  Go to line…
                </button>
                <button type="button" role="menuitem" onClick={() => { void navigator.clipboard?.writeText(workingText); setMoreMenuOpen(false); }}>
                  Copy file source
                </button>
                <button type="button" role="menuitem" disabled={modifiedPaths.length === 0 && !isDirty} onClick={() => { handleExportPatch(); setMoreMenuOpen(false); }}>
                  Export .diff
                </button>
                {activePath && drafts[activePath] && (
                  <button type="button" role="menuitem" onClick={() => { handleResetFile(activePath); setMoreMenuOpen(false); }}>
                    Reset file
                  </button>
                )}
                {modifiedPaths.length > 0 && (
                  <button type="button" role="menuitem" onClick={() => { handleResetAll(); setMoreMenuOpen(false); }}>
                    Reset all ({modifiedPaths.length})
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setFullscreen((v) => !v)}
            title="Toggle fullscreen editor"
          >
            <Icon name={fullscreen ? 'exitFullscreen' : 'fullscreen'} size={14} />
          </button>
        </div>
      </header>

      {/* Live Change Banner */}
      {(modifiedPaths.length > 0 || statusNotice || isStaleDraft) && (
        <div className="ide-banner" role="status">
          <span>
            {statusNotice ??
              (isStaleDraft
                ? 'Snapshot changed since this local draft was created — review diff before analyzing.'
                : `Changes detected (${modifiedPaths.length} modified ${modifiedPaths.length === 1 ? 'file' : 'files'}) — Saved locally`)}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={reviewDiff}>
              Review Diff
            </button>
            {activePath && drafts[activePath] && <button type="button" className="btn btn-secondary btn-sm"
              onClick={() => handleResetFile(activePath)}>Revert file</button>}
          </div>
        </div>
      )}

      {/* 3-Pane Workspace */}
      <div className="ide-workspace">
        {/* LEFT: File Explorer */}
        <aside className={`ide-left ${mobilePane === 'explorer' ? 'mobile-open' : ''}`} style={{ width: leftWidth }} aria-label="Repository file explorer">
          <div className="ide-pane-head">
            <span>EXPLORER</span>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="btn-icon"
                title="Quick open (Cmd/Ctrl+P)"
                onClick={() => setQuickOpenVisible(true)}
              >
                <Icon name="search" size={14} />
              </button>
              <button
                type="button"
                className="btn-icon"
                title="Collapse all folders"
                onClick={() => setExpandedFolders(new Set())}
              >
                <Icon name="minus" size={14} />
              </button>
            </div>
          </div>

          <div style={{ padding: '0 8px 8px' }}>
            <input
              type="search"
              value={fileSearch}
              onChange={(e) => setFileSearch(e.target.value)}
              placeholder="Filter files…"
              aria-label="Filter repository files"
              style={{ width: '100%', fontSize: 12, padding: '6px 8px' }}
            />
          </div>

          <div className="ide-tree">
            {recentFiles.length > 0 && !fileSearch && (
              <div className="ide-recent">
                <div className="ide-tree-section">RECENT</div>
                {recentFiles.slice(0, 3).map((p) => (
                  <button
                    key={`rec-${p}`}
                    type="button"
                    className={`ide-file-row ${activePath === p ? 'active' : ''}`}
                    onClick={() => void openFile(p)}
                  >
                    <Icon name="file" size={13} />
                    <span className="ide-file-name">{p.split('/').pop()}</span>
                    {drafts[p] && <span className="ide-dirty-dot" title="Modified draft" />}
                  </button>
                ))}
              </div>
            )}

            <div className="ide-tree-section">FILES ({fileEntries.length})</div>
            {folderTree.map(([folder, items]) => {
              const isOpen = expandedFolders.has(folder) || Boolean(fileSearch);
              return (
                <div key={folder} className="ide-folder-block">
                  <button
                    type="button"
                    className="ide-folder-row"
                    onClick={() => {
                      setExpandedFolders((prev) => {
                        const next = new Set(prev);
                        if (next.has(folder)) next.delete(folder);
                        else next.add(folder);
                        return next;
                      });
                    }}
                  >
                    <Icon name="projects" size={13} />
                    <span>{folder}</span>
                    <small>{items.length}</small>
                  </button>
                  {isOpen && (
                    <div className="ide-folder-children">
                      {items.map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          className={`ide-file-row ${activePath === f.path ? 'active' : ''}`}
                          onClick={() => void openFile(f.path)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setFileContextMenu({ entry: f, x: e.clientX, y: e.clientY });
                          }}
                          title={f.path}
                        >
                          <Icon name={f.path.includes('test') ? 'tests' : f.path.endsWith('.md') ? 'document' : 'file'} size={13} />
                          <span className="ide-file-name">{f.name}</span>
                          {drafts[f.path] && <span className="ide-dirty-dot" title="Modified local draft" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="ide-resizer-right" onPointerDown={startResizeLeft} />
        </aside>

        {/* CENTER: Multi-Tab Monaco Editor / Diff Viewer */}
        <main className="ide-center">
          <div className="ide-tabs" role="tablist" aria-label="Open files">
            {openTabs.map((p) => {
              const name = p.split('/').pop() ?? p;
              const dirty = Boolean(drafts[p]);
              return (
                <div key={p} className={`ide-tab ${activePath === p ? 'active' : ''}`}>
                  <button type="button" role="tab" aria-selected={activePath === p} onClick={() => void openFile(p)}>
                    <span>{name}</span>
                    {dirty && <span className="ide-dirty-dot" />}
                  </button>
                  <button
                    type="button"
                    aria-label={`Close ${name}`}
                    className="ide-tab-close"
                    onClick={() => {
                      const next = openTabs.filter((t) => t !== p);
                      setOpenTabs(next);
                      if (activePath === p) setActivePath(next[next.length - 1] ?? null);
                    }}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              );
            })}
          </div>

          {activePath && (
            <div className="ide-breadcrumb">
              <span>{projectId}</span>
              <Icon name="next" size={12} />
              <span>{activePath}</span>
              {excerptOnly && <span className="ide-fixture-badge">Retained excerpt · read only</span>}
              {gitSnapshot && currentSource?.gitCommit && currentDraft && currentDraft.original !== currentSource.text &&
                <span className="ide-fixture-badge" title="The saved draft uses a different original file">Saved draft has a different baseline</span>}
              {gitSnapshot && excerptOnly && <button type="button" className="btn btn-secondary btn-sm"
                disabled={gitReconnecting} onClick={() => void reconnectGitSource()}>{gitHubUrl ? 'Reconnect GitHub repository' : 'Reconnect Git folder'}</button>}
              {lineDiff && isDirty && (
                <span className="ide-diff-counts">
                  +{lineDiff.added} / -{lineDiff.removed} lines
                </span>
              )}
            </div>
          )}

          <div className="ide-editor-host">
            {!activePath ? (
              <div className="ide-empty-state">Select a repository file from the explorer to view or edit locally.</div>
            ) : !currentSource ? (
              <div className="ide-empty-state" role="status">Loading {activePath}…</div>
            ) : currentSource?.status === 'unavailable' ? (
              <div className="ide-empty-state">
                <strong>Source unavailable for {activePath}</strong>
                <p>{currentSource.reason}</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginTop: 8 }}>
                  {gitSnapshot && <button type="button" className="btn btn-primary btn-sm"
                    disabled={gitReconnecting} onClick={() => void reconnectGitSource()}>
                    {gitReconnecting ? 'Connecting repository…' : gitHubUrl ? 'Reconnect GitHub repository' : 'Reconnect Git folder'}
                  </button>}
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => zipInputRef.current?.click()}>
                    Load Local ZIP
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => folderInputRef.current?.click()}>
                    Load Local Folder
                  </button>
                </div>
              </div>
            ) : viewMode === 'diff' ? (
              <DiffEditor
                key={activePath}
                height="100%"
                theme={monacoTheme}
                language={activeLanguage}
                original={originalText}
                modified={workingText}
                keepCurrentOriginalModel
                keepCurrentModifiedModel
                onMount={(editor) => {
                  diffEditorRef.current = editor;
                  editor.onDidUpdateDiff(() => revealPendingDiff(editor, activePath));
                  revealPendingDiff(editor, activePath);
                  const models = editor.getModel();
                  editor.onDidDispose(() => {
                    if (diffEditorRef.current === editor) diffEditorRef.current = null;
                    // The wrapper otherwise disposes the models while the diff widget still owns them.
                    queueMicrotask(() => {
                      models?.original.dispose();
                      models?.modified.dispose();
                    });
                  });
                }}
                options={{
                  renderSideBySide: !diffInline,
                  readOnly: true,
                  fontSize,
                  fontFamily: 'JetBrains Mono, ui-monospace, monospace',
                  minimap: { enabled: false },
                }}
              />
            ) : (
              <Editor
                key={activePath}
                height="100%"
                theme={monacoTheme}
                language={activeLanguage}
                value={workingText}
                onChange={handleEditorChange}
                onMount={(editor) => {
                  editorRef.current = editor;
                  editor.onDidDispose(() => { if (editorRef.current === editor) editorRef.current = null; });
                  editor.onDidChangeCursorPosition((e) => {
                    setCursorPos({ line: e.position.lineNumber + (currentSource?.excerptStart ?? 1) - 1, col: e.position.column });
                  });
                  revealLocation(editor);
                }}
                options={{
                  readOnly: excerptOnly,
                  lineNumbers: excerptOnly ? line => String(line + (currentSource?.excerptStart ?? 1) - 1) : 'on',
                  fontSize,
                  lineHeight: 22,
                  fontFamily: 'JetBrains Mono, ui-monospace, monospace',
                  wordWrap,
                  folding: true,
                  bracketPairColorization: { enabled: true },
                  guides: { indentation: true },
                  stickyScroll: { enabled: true },
                  smoothScrolling: true,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                }}
              />
            )}
          </div>
        </main>

        {/* RIGHT: Graph Intelligence Panel */}
        <aside className={`ide-right ${mobilePane === 'intel' ? 'mobile-open' : ''}`} style={{ width: rightWidth }} aria-label="Graph intelligence panel">
          <div className="ide-resizer-left" onPointerDown={startResizeRight} />
          <div className="ide-pane-head">
            <span>GRAPH INTELLIGENCE</span>
            {activePath && (
              <button
                type="button"
                className="v2-link-btn"
                onClick={() => {
                  const targetId = activeEntity?.id;
                  navigate(
                    targetId
                      ? `/projects/${projectId}/graph?nodeId=${encodeURIComponent(targetId)}`
                      : `/projects/${projectId}/graph`
                  );
                }}
              >
                Reveal in graph
              </button>
            )}
          </div>

          <div className="ide-intel-tabs" role="tablist" aria-label="Graph intelligence tabs">
            {(['symbols', 'relationships', 'impact'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={intelTab === t}
                className={intelTab === t ? 'active' : ''}
                onClick={() => setIntelTab(t)}
              >
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>

          <div className="ide-intel-body">
            {fileEntities.length > 0 ? (
              <>
                {intelTab === 'symbols' && (
                  <div className="ide-symbol-tree">
                    <div className="inspector-box-title">{activePath?.split('/').pop()} ({fileEntities.length})</div>
                    {fileEntities.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        className={`ide-symbol-row ${activeEntity?.id === n.id ? 'active' : ''} ${n.type === 'METHOD' || n.type === 'FUNCTION' ? 'nested' : ''}`}
                        onClick={() => {
                          setSelectedSymbolId(n.id);
                          const line = typeof n.properties?.line_start === 'number' ? n.properties.line_start : undefined;
                          if (line && editorRef.current) {
                            editorRef.current.revealLineInCenter(line);
                            editorRef.current.setPosition({ lineNumber: line, column: 1 });
                          }
                        }}
                      >
                        <span className="v2-dot" style={{ background: nodeColor(n.type) }} />
                        <span className="ide-symbol-name">{n.name}</span>
                        <small>{formatTypeLabel(n.type)}</small>
                      </button>
                    ))}
                  </div>
                )}

                {activeEntity && intelTab === 'relationships' && (
                  <div className="inspector-card-box">
                    <div className="inspector-box-title">
                      {activeEntity.name} · Linked Summary
                    </div>
                    <div className="ide-intel-counts">
                      <span>Incoming: <b>{entityIntelligence.incoming.length}</b></span>
                      <span>Outgoing: <b>{entityIntelligence.outgoing.length}</b></span>
                      <span>Requirements: <b>{entityIntelligence.reqs.length}</b></span>
                      <span>Tests: <b>{entityIntelligence.tests.length}</b></span>
                      <span>Docs: <b>{entityIntelligence.docs.length}</b></span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => navigate(`/projects/${projectId}/dependencies?nodeId=${encodeURIComponent(activeEntity.id)}`)}
                      >
                        Dependencies
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => navigate(`/projects/${projectId}/ask?query=${encodeURIComponent(`Explain ${activeEntity.name} in ${activePath}`)}`)}
                      >
                        Ask AI
                      </button>
                    </div>
                  </div>
                )}

                {activeEntity && intelTab === 'impact' && (
                  <div className="inspector-card-box">
                    <div className="inspector-box-title">{formatTypeLabel(activeEntity.type)}</div>
                    <strong>{activeEntity.name}</strong>
                    <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '6px 0' }}>
                      {entityIntelligence.incoming.length} incoming reference(s) · {entityIntelligence.tests.length} linked test(s)
                    </p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        navigate(`/projects/${projectId}/change-impact?mode=entity&entityId=${encodeURIComponent(activeEntity.id)}`)
                      }
                    >
                      Analyze impact
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p className="inspector-note">No graph entities mapped directly to this file path.</p>
            )}

            {activeSemanticDiff && (
              <div className="inspector-card-box">
                <div className="inspector-box-title">
                  Semantic AST Diff (
                  {activeSemanticDiff.mode === 'ts_compiler_ast'
                    ? 'TypeScript/JS AST'
                    : activeSemanticDiff.mode === 'python_structural_ast'
                      ? 'Python Structural AST'
                      : 'Textual Heuristic'}
                  )
                </div>
                {activeSemanticDiff.hasSyntaxErrors && (
                  <p style={{ fontSize: 11, color: '#f59e0b', margin: '0 0 6px' }}>
                    Syntax warning: {activeSemanticDiff.diagnostics[0] ?? 'Check syntax'}
                  </p>
                )}
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'grid', gap: 4 }}>
                  {activeSemanticDiff.addedFunctions.length > 0 && (
                    <div>+ Added functions: <b style={{ color: '#10b981' }}>{activeSemanticDiff.addedFunctions.map((f) => f.name).join(', ')}</b></div>
                  )}
                  {activeSemanticDiff.deletedFunctions.length > 0 && (
                    <div>- Deleted functions: <b style={{ color: '#ef4444' }}>{activeSemanticDiff.deletedFunctions.map((f) => f.name).join(', ')}</b></div>
                  )}
                  {activeSemanticDiff.modifiedFunctions.length > 0 && (
                    <div>
                      ~ Modified functions:{' '}
                      <b style={{ color: '#f59e0b' }}>
                        {activeSemanticDiff.modifiedFunctions.map((f) => `${f.name}${f.signatureChanged ? ' (sig)' : ''}`).join(', ')}
                      </b>
                    </div>
                  )}
                  {activeSemanticDiff.renamedSymbols.length > 0 && (
                    <div>
                      ⇄ Probable rename (inferred):{' '}
                      <b>{activeSemanticDiff.renamedSymbols.map((r) => `${r.fromName} → ${r.toName}`).join(', ')}</b>
                    </div>
                  )}
                  {activeSemanticDiff.addedClasses.length > 0 && (
                    <div>+ Added classes: <b style={{ color: '#10b981' }}>{activeSemanticDiff.addedClasses.map((c) => c.name).join(', ')}</b></div>
                  )}
                  {activeSemanticDiff.modifiedClasses.length > 0 && (
                    <div>~ Modified classes: <b style={{ color: '#f59e0b' }}>{activeSemanticDiff.modifiedClasses.map((c) => c.name).join(', ')}</b></div>
                  )}
                  {activeSemanticDiff.addedImports.length > 0 && (
                    <div>+ Added imports: <b style={{ color: '#22d3ee' }}>{activeSemanticDiff.addedImports.map((i) => i.module).join(', ')}</b></div>
                  )}
                  {activeSemanticDiff.removedImports.length > 0 && (
                    <div>- Removed imports: <b style={{ color: '#ef4444' }}>{activeSemanticDiff.removedImports.map((i) => i.module).join(', ')}</b></div>
                  )}
                  {activeSemanticDiff.addedCalls.length > 0 && (
                    <div>+ Added calls: <b>{activeSemanticDiff.addedCalls.slice(0, 4).map((c) => `${c.caller}→${c.callee}`).join(', ')}</b></div>
                  )}
                  {activeSemanticDiff.removedCalls.length > 0 && (
                    <div>- Removed calls: <b>{activeSemanticDiff.removedCalls.slice(0, 4).map((c) => `${c.caller}→${c.callee}`).join(', ')}</b></div>
                  )}
                  {activeSemanticDiff.addedFunctions.length === 0
                    && activeSemanticDiff.deletedFunctions.length === 0
                    && activeSemanticDiff.modifiedFunctions.length === 0
                    && activeSemanticDiff.addedImports.length === 0
                    && activeSemanticDiff.removedImports.length === 0
                    && activeSemanticDiff.addedCalls.length === 0
                    && activeSemanticDiff.removedCalls.length === 0 && (
                      <div>No structural symbol changes detected yet.</div>
                    )}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Status Bar */}
      <footer className="ide-statusbar">
        <span>
          Ln {cursorPos.line}, Col {cursorPos.col} · {activeLanguage} · UTF-8
        </span>
        <span title="Working drafts are saved locally in browser storage; original repository files are untouched.">
          {isDirty ? 'Local Working Draft' : 'Original Snapshot'} · Saved locally
        </span>
      </footer>

      {/* Quick Open (Cmd/Ctrl+P) */}
      {quickOpenVisible && (
        <div
          className="cmd-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQuickOpenVisible(false);
          }}
        >
          <div className="cmd-dialog" role="dialog" aria-label="Quick open file">
            <div className="cmd-input-row">
              <Icon name="search" size={16} />
              <input
                autoFocus
                type="text"
                value={quickOpenQuery}
                onChange={(e) => setQuickOpenQuery(e.target.value)}
                placeholder="Type a file path to open…"
              />
              <kbd>ESC</kbd>
            </div>
            <div className="cmd-list">
              {fileEntries
                .filter((f) => f.path.toLowerCase().includes(quickOpenQuery.toLowerCase()))
                .slice(0, 20)
                .map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    className="cmd-item"
                    onClick={() => {
                      setQuickOpenVisible(false);
                      void openFile(f.path);
                    }}
                  >
                    <Icon name="file" size={14} />
                    <span className="cmd-label">{f.name}</span>
                    <span className="cmd-meta">{f.path}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Explorer Context Menu */}
      {fileContextMenu && (
        <div
          className="v2-context-menu"
          style={{ position: 'fixed', left: fileContextMenu.x, top: fileContextMenu.y }}
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              void navigator.clipboard?.writeText(fileContextMenu.entry.path);
              setFileContextMenu(null);
            }}
          >
            Copy relative path
          </button>
          {fileContextMenu.entry.nodeId && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                navigate(`/projects/${projectId}/graph?nodeId=${encodeURIComponent(fileContextMenu.entry.nodeId!)}`);
                setFileContextMenu(null);
              }}
            >
              Reveal in knowledge graph
            </button>
          )}
          {drafts[fileContextMenu.entry.path] && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                handleResetFile(fileContextMenu.entry.path);
                setFileContextMenu(null);
              }}
            >
              Reset local draft
            </button>
          )}
        </div>
      )}
    </div>
  );
}
