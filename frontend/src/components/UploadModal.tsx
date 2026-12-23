import { Icon } from './Icon';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { ProjectSummary, GitInspection, GitRepositoryList } from '../api';
import { extractZipToRetainedSource } from '../sourceStore';

interface Props {
  open: boolean;
  onClose: () => void;
  onSuccess: (project: ProjectSummary) => void;
}

type Tab = 'zip' | 'json' | 'git';

export default function UploadModal({ open, onClose, onSuccess }: Props) {
  const [tab, setTab] = useState<Tab>('zip');
  const [file, setFile] = useState<File | null>(null);
  const [reqFile, setReqFile] = useState<File | null>(null);
  const [mappingsFile, setMappingsFile] = useState<File | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [gitPath, setGitPath] = useState('');
  const [gitHubMode, setGitHubMode] = useState(false);
  const [gitHubUrl, setGitHubUrl] = useState('');
  const [gitDiscovery, setGitDiscovery] = useState<{ attempt: number; result?: GitRepositoryList; error?: string } | null>(null);
  const [gitDiscoveryAttempt, setGitDiscoveryAttempt] = useState(0);
  const [nativeGitRepo, setNativeGitRepo] = useState<{ name: string; path: string } | null>(null);
  const [folderPicking, setFolderPicking] = useState(false);
  const [gitRef, setGitRef] = useState('HEAD');
  const [gitRefs, setGitRefs] = useState<string[]>([]);
  const [gitHistory, setGitHistory] = useState<GitInspection | null>(null);
  const [gitKnownBaselines, setGitKnownBaselines] = useState<{ commit: string; subject: string }[]>([]);
  const [gitCommit, setGitCommit] = useState('');
  const [gitBaseline, setGitBaseline] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [jobId, setJobId] = useState(() => sessionStorage.getItem('graphtrace.analysisJob') ?? '');
  const [jobStage, setJobStage] = useState('');
  const [jobRetry, setJobRetry] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const uploadKey = useRef('');
  const pendingZipRef = useRef<File | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const notifySuccess = useEffectEvent(onSuccess);
  const activeDiscovery = gitDiscovery?.attempt === gitDiscoveryAttempt ? gitDiscovery : null;
  const gitRepositories = activeDiscovery?.result;
  const gitDiscoveryLoading = !activeDiscovery;
  const repositoryOptions = [...(gitRepositories?.repositories ?? [])];
  if (nativeGitRepo && !repositoryOptions.some(repo => repo.path === nativeGitRepo.path)) repositoryOptions.push(nativeGitRepo);
  const selectedGitRepo = repositoryOptions.find(repo => repo.path === gitPath);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    dialog.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [open]);

  useEffect(() => {
    if (!open || tab !== 'git' || gitHubMode || activeDiscovery) return;
    const controller = new AbortController();
    api.discoverGitRepositories(controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setGitDiscovery({ attempt: gitDiscoveryAttempt, result });
        setGitPath(previous => nativeGitRepo?.path === previous || result.repositories.some(repo => repo.path === previous)
          ? previous : result.repositories.length === 1 ? result.repositories[0].path : '');
        setGitRef('HEAD');
      })
      .catch(reason => {
        if (!controller.signal.aborted) setGitDiscovery({ attempt: gitDiscoveryAttempt,
          error: reason instanceof Error ? reason.message : 'Repository discovery failed.' });
      });
    return () => controller.abort();
  }, [open, tab, gitHubMode, gitDiscoveryAttempt, activeDiscovery, nativeGitRepo]);

  function clearJob() {
    sessionStorage.removeItem('graphtrace.analysisJob');
    setJobId('');
    setJobStage('');
    uploadKey.current = '';
    pendingZipRef.current = null;
  }

  useEffect(() => {
    if (!jobId || cancelling) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const poll = async () => {
      try {
        const job = await api.analysisJob(jobId, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
        if (controller.signal.aborted) return;
        setJobStage(job.stage);
        if (job.state === 'completed' && job.project_id) {
          if (pendingZipRef.current) {
            try {
              const graph = await api.getGraph(job.project_id);
              const allowedPaths = new Set(graph.nodes.flatMap(node =>
                typeof node.properties.path === 'string' ? [node.properties.path] : []));
              if (!controller.signal.aborted) {
                await extractZipToRetainedSource(job.project_id, pendingZipRef.current, undefined, allowedPaths);
              }
            } catch {
              // Non-fatal: backend analysis succeeded even if browser ZIP retention failed.
            }
            pendingZipRef.current = null;
          }
          api.invalidateProjectReads();
          const project = await api.getProject(job.project_id,
            AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
          if (!controller.signal.aborted) {
            clearJob();
            setError('');
            setFile(null);
            setReqFile(null);
            setMappingsFile(null);
            notifySuccess(project);
          }
        } else if (job.state === 'failed' || job.state === 'cancelled') {
          clearJob();
          setError(job.state === 'failed' ? `Analysis failed (${job.error ?? 'unknown error'}).` : '');
        } else {
          timer = window.setTimeout(poll, 600);
        }
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiError && reason.status === 404) {
          clearJob();
          setError('This analysis is no longer available. You can start a new upload.');
        } else {
          setError(reason instanceof Error ? reason.message : 'Could not check analysis progress.');
        }
      }
    };
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [jobId, jobRetry, cancelling]);

  async function cancelJob() {
    setCancelling(true);
    setError('');
    try {
      const job = await api.cancelAnalysis(jobId, AbortSignal.timeout(10000));
      if (job.state === 'cancelled') clearJob();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 404) {
        clearJob();
        setError('This analysis is no longer available. You can start a new upload.');
      } else {
        setError(reason instanceof Error ? reason.message : 'Could not cancel analysis.');
      }
    } finally {
      setCancelling(false);
    }
  }

  async function handleSubmit() {
    setError('');
    setLoading(true);
    try {
      if (tab === 'zip') {
        if (!file) {
          setError('Please select a project ZIP archive.');
          setLoading(false);
          return;
        }
        const fd = new FormData();
        fd.append('repository', file);
        if (reqFile) fd.append('requirements', reqFile);
        if (mappingsFile) fd.append('mappings', mappingsFile);
        if (!uploadKey.current) uploadKey.current = crypto.randomUUID();
        pendingZipRef.current = file;
        const job = await api.startAnalysis(fd, uploadKey.current);
        sessionStorage.setItem('graphtrace.analysisJob', job.id);
        setJobId(job.id);
        setJobStage(job.stage);
      } else if (tab === 'git') {
        if (!gitHistory || !gitCommit) {
          setError('Inspect Git history and select a commit first.');
          return;
        }
        const fd = new FormData();
        fd.append(gitHubMode ? 'url' : 'path', gitHubMode ? gitHubUrl.trim() : gitPath.trim());
        fd.append('commit', gitCommit);
        if (gitBaseline) fd.append('baseline_commit', gitBaseline);
        if (reqFile) fd.append('requirements', reqFile);
        if (mappingsFile) fd.append('mappings', mappingsFile);
        if (!uploadKey.current) uploadKey.current = crypto.randomUUID();
        const job = await api.startAnalysis(fd, uploadKey.current, gitHubMode ? 'github' : 'git');
        sessionStorage.setItem('graphtrace.analysisJob', job.id);
        setJobId(job.id);
        setJobStage(job.stage);
        setGitHistory(null);
        setGitCommit('');
        setGitBaseline('');
        setReqFile(null);
        setMappingsFile(null);
      } else {
        if (!jsonText.trim()) {
          setError('Please paste a valid ArtifactGraph JSON.');
          setLoading(false);
          return;
        }
        const graph = JSON.parse(jsonText);
        const project = graph?.version === '1' && graph.graph
          ? await api.restoreProject(graph) : await api.importProject(graph);
        onSuccess(project);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Upload failed. Please check backend logs.');
    } finally {
      setLoading(false);
    }
  }

  async function inspectGit(ref = gitRef, path = gitPath, refresh = true) {
    uploadKey.current = '';
    setError('');
    setGitHistory(null);
    setReqFile(null);
    setMappingsFile(null);
    setLoading(true);
    try {
      const [history, saved] = await Promise.all([
        gitHubMode ? api.inspectGitHub(gitHubUrl, ref, refresh) : api.inspectGit(path, ref),
        api.listProjects(),
      ]);
      setGitHistory(history);
      setGitRefs(gitHubMode ? history.refs.filter(ref => ref.startsWith('refs/remotes/origin/') && !ref.endsWith('/HEAD')) : history.refs);
      const known = new Map(history.commits.map(commit => [commit.commit, commit]));
      for (const project of saved) {
        const revision = project.git_revision;
        if (!gitHubMode && revision?.repository_key === history.repository_key && !known.has(revision.commit)) {
          known.set(revision.commit, { commit: revision.commit, subject: project.name + ' (imported snapshot)' });
        }
      }
      setGitKnownBaselines([...known.values()]);
      setGitCommit(history.head);
      setGitBaseline('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not inspect Git history.');
    } finally {
      setLoading(false);
    }
  }

  function refreshGitRepositories() {
    uploadKey.current = '';
    setGitHistory(null);
    setGitRefs([]);
    setGitCommit('');
    setGitBaseline('');
    setGitDiscoveryAttempt(value => value + 1);
  }

  function chooseGitMode(github: boolean) {
    setGitHubMode(github);
    setGitRef('HEAD');
    setError('');
    refreshGitRepositories();
  }

  async function chooseGitFolder() {
    setError('');
    setLoading(true);
    setFolderPicking(true);
    try {
      const selected = await api.selectGitRepository();
      if (selected.cancelled || !selected.repository) return;
      setNativeGitRepo(selected.repository);
      setGitPath(selected.repository.path);
      setGitRef('HEAD');
      setGitRefs([]);
      setFolderPicking(false);
      await inspectGit('HEAD', selected.repository.path);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not choose a local folder.');
    } finally {
      setFolderPicking(false);
      setLoading(false);
    }
  }

  function selectTab(next: Tab) {
    if (next !== tab) {
      uploadKey.current = '';
      setReqFile(null);
      setMappingsFile(null);
      setError('');
      setTab(next);
      if (next === 'git') refreshGitRepositories();
    }
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f?.name.endsWith('.zip')) {
      setFile(f);
      uploadKey.current = '';
    }
  }

  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={(e) => !loading && e.target === e.currentTarget && onClose()}>
      <div className="modal-window" ref={dialog} role="dialog" aria-modal="true"
        aria-labelledby="upload-dialog-title" tabIndex={-1} onKeyDown={event => {
          if (event.key === 'Escape' && !loading) { event.preventDefault(); onClose(); }
          if (event.key !== 'Tab') return;
          const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]',
          )].filter(element => element.getClientRects().length > 0);
          const first = focusable[0];
          const last = focusable.at(-1);
          if (!first) { event.preventDefault(); return; }
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
            event.preventDefault(); last?.focus();
          } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) {
            event.preventDefault(); first.focus();
          }
        }}>
        {/* Header */}
        <div style={{ padding: '24px 28px 18px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h2 id="upload-dialog-title" style={{ fontSize: 18, fontWeight: 600, color: 'var(--text-primary)' }}>Import project</h2>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>
              Choose a repository archive, Git commit or knowledge graph.
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            aria-label="Close upload dialog"
            style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', fontSize: 20, cursor: 'pointer', padding: 4 }}
          >
            ✕
          </button>
        </div>

        {/* Quick Load Sample Banner */}
        <div style={{
          margin: '16px 28px 0',
          padding: '12px 16px',
          background: 'var(--primary-dim)',
          border: '1px solid var(--border-glow)',
          borderRadius: 8,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary-light)', display: 'flex', alignItems: 'center', gap: 6 }}>
              CloudScale E-Commerce sample
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Browse the sample project’s requirements, code, tests, and documentation.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ fontSize: 12, padding: '6px 14px', whiteSpace: 'nowrap' }}
            disabled={loading}
            onClick={async () => {
              setLoading(true);
              setError('');
              try {
                const projects = await api.listProjects();
                const found = projects.find((p) => p.id === 'ecommerce-platform');
                if (found) {
                  onSuccess(found);
                } else {
                  setError('Sample platform not found in current store.');
                }
              } catch (e: unknown) {
                setError(e instanceof Error ? e.message : 'Failed to switch to sample project');
              } finally {
                setLoading(false);
              }
            }}
          >
            Switch to Sample
          </button>
        </div>

        {/* Tab Selectors */}
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border-subtle)', padding: '0 28px', background: 'var(--bg-base)', marginTop: 14 }}>
          <button
            style={{
              padding: '12px 18px',
              fontSize: 13,
              fontWeight: 600,
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              color: tab === 'zip' ? 'var(--text-primary)' : 'var(--text-muted)',
              borderBottom: `2px solid ${tab === 'zip' ? 'var(--primary-light)' : 'transparent'}`,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
            aria-pressed={tab === 'zip'} disabled={loading || Boolean(jobId)} onClick={() => selectTab('zip')}
          >
            Source ZIP
          </button>
          <button
            style={{
              padding: '12px 18px',
              fontSize: 13,
              fontWeight: 600,
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              color: tab === 'json' ? 'var(--text-primary)' : 'var(--text-muted)',
              borderBottom: `2px solid ${tab === 'json' ? 'var(--primary-light)' : 'transparent'}`,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
            aria-pressed={tab === 'json'} disabled={loading || Boolean(jobId)} onClick={() => selectTab('json')}
          >
            Graph JSON
          </button>
          <button type="button" disabled={loading || Boolean(jobId)}
            style={{ padding: '12px 18px', fontSize: 13, fontWeight: 600, background: 'transparent',
              border: 'none', color: tab === 'git' ? 'var(--text-primary)' : 'var(--text-muted)',
              borderBottom: `2px solid ${tab === 'git' ? 'var(--primary-light)' : 'transparent'}` }}
            aria-pressed={tab === 'git'} onClick={() => selectTab('git')}>Git / GitHub</button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '24px 28px' }}>
          {error && (
            <div role="alert" style={{ padding: '12px 16px', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--danger) 30%, transparent)', borderRadius: 8, color: 'var(--danger-text)', fontSize: 13, marginBottom: 18 }}>
              {error}
            </div>
          )}

          {tab === 'zip' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              {/* Dropzone */}
              <div
                className={`dropzone ${dragOver ? 'active' : ''}`}
                role="button"
                tabIndex={0}
                aria-label="Select repository ZIP"
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    document.getElementById('zip-input-dialog')?.click();
                  }
                }}
                onClick={() => document.getElementById('zip-input-dialog')?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
              >
                <div style={{ fontSize: 36, marginBottom: 10 }}><Icon name={file ? 'check' : 'upload'} size={28} /></div>
                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 }}>
                  {file ? file.name : 'Drop a repository ZIP here'}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  {file ? `${(file.size / (1024 * 1024)).toFixed(2)} MB archive selected` : 'or browse your files'}
                </div>
                <input
                  id="zip-input-dialog"
                  type="file"
                  accept=".zip"
                  style={{ display: 'none' }}
                  onChange={(e) => { uploadKey.current = ''; setFile(e.target.files?.[0] ?? null); }}
                />
              </div>

              {/* Requirements File Upload */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label htmlFor="upload-requirements" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Requirements (optional Markdown)
                </label>
                <input
                  type="file"
                  id="upload-requirements"
                  accept=".md,.markdown"
                  onChange={(e) => { uploadKey.current = ''; setReqFile(e.target.files?.[0] ?? null); }}
                  style={{
                    background: 'var(--bg-raised)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 8,
                    padding: '8px 12px',
                    color: 'var(--text-secondary)',
                    fontSize: 13,
                    outline: 'none'
                  }}
                />
              </div>
              <label htmlFor="upload-mappings">Manual mappings (optional JSON)</label>
              <input id="upload-mappings" type="file" accept=".json"
                onChange={event => { uploadKey.current = ''; setMappingsFile(event.target.files?.[0] ?? null); }} />
            </div>
          ) : tab === 'git' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div role="group" aria-label="Git repository source" style={{ display: 'flex', gap: 8 }}>
                <button type="button" className={gitHubMode ? 'btn btn-secondary' : 'btn btn-primary'} aria-pressed={!gitHubMode}
                  disabled={loading} onClick={() => chooseGitMode(false)}>Local folder</button>
                <button type="button" className={gitHubMode ? 'btn btn-primary' : 'btn btn-secondary'} aria-pressed={gitHubMode}
                  disabled={loading} onClick={() => chooseGitMode(true)}>GitHub</button>
              </div>
              {gitHubMode ? <>
                <label htmlFor="github-repository-url">GitHub repository URL</label>
                <input id="github-repository-url" type="url" value={gitHubUrl} disabled={loading}
                  placeholder="https://github.com/owner/repository" onChange={event => {
                    uploadKey.current = '';
                    setGitHubUrl(event.target.value);
                    setGitRef('HEAD');
                    setGitRefs([]);
                    setGitHistory(null);
                    setGitCommit('');
                    setGitBaseline('');
                  }} />
                <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Fetch recent branch history from GitHub. Analysis and stored source stay on this computer.</p>
                <button type="button" className="btn btn-secondary" disabled={loading || !gitHubUrl.trim()}
                  onClick={() => void inspectGit('HEAD')}>Fetch GitHub history</button>
              </> : <>
              <button type="button" className="dropzone" style={{ width: '100%' }} aria-label="Browse for a Git repository folder"
                disabled={loading || gitDiscoveryLoading} onClick={() => void chooseGitFolder()}>
                <div style={{ fontSize: 36, marginBottom: 10 }}><Icon name={selectedGitRepo ? 'check' : 'projects'} size={28} /></div>
                <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>
                  {selectedGitRepo ? selectedGitRepo.name : 'Select a Git repository folder'}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
                  {folderPicking ? 'Waiting for folder selection…' : selectedGitRepo ? 'Click to choose a different folder' : 'Browse your local folders'}
                </div>
              </button>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <label htmlFor="git-repository-picker">Local repository</label>
                <button type="button" className="btn btn-secondary btn-sm" disabled={loading || gitDiscoveryLoading}
                  onClick={refreshGitRepositories}>Refresh repositories</button>
              </div>
              <select id="git-repository-picker" value={gitPath} disabled={loading || gitDiscoveryLoading || !repositoryOptions.length}
                style={{ width: '100%', minWidth: 0 }}
                onChange={event => {
                  uploadKey.current = '';
                  setGitPath(event.target.value);
                  setGitRef('HEAD');
                  setGitRefs([]);
                  setGitHistory(null);
                  setGitCommit('');
                  setGitBaseline('');
                }}>
                <option value="">Select a repository</option>
                {repositoryOptions.map(repo => <option key={repo.path} value={repo.path}>{repo.name} · {repo.path}</option>)}
              </select>
              {gitDiscoveryLoading && <p role="status">Finding local Git repositories…</p>}
              {activeDiscovery?.error && <p role="alert">{activeDiscovery.error}</p>}
              {gitRepositories && !repositoryOptions.length && <p role="status">
                No saved repositories found. Browse for a local Git folder above.
              </p>}
              {gitRepositories && (gitRepositories.truncated || gitRepositories.unavailable_roots > 0) &&
                <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Some configured directories could not be searched completely. You can configure the repository directory directly if it is missing.
                </p>}
              <button type="button" className="btn btn-secondary" disabled={loading || gitDiscoveryLoading ||
                !selectedGitRepo}
                onClick={() => void inspectGit()}>Inspect Git history</button>
              </>}
              {(gitHistory || gitRefs.length > 0) && <>
                <label htmlFor="git-ref">{gitHubMode ? 'Branch' : 'Branch or tag'}</label>
                <select id="git-ref" value={gitRef} disabled={loading} onChange={event => {
                  const ref = event.target.value;
                  setGitRef(ref);
                  void inspectGit(ref, gitPath, false);
                }}>
                  <option value="HEAD">HEAD (current branch)</option>
                  {gitRefs.map(ref => <option key={ref} value={ref}>{ref.replace(/^refs\/(heads|remotes|tags)\//, '')}</option>)}
                </select>
              </>}
              {gitHistory && <>
                <label htmlFor="git-commit">Commit to import</label>
                <select id="git-commit" disabled={loading} value={gitCommit} onChange={event => {
                  uploadKey.current = '';
                  setGitCommit(event.target.value);
                  if (event.target.value === gitBaseline) setGitBaseline('');
                }}>
                  {gitHistory.commits.map(commit => <option key={commit.commit} value={commit.commit}>{commit.commit.slice(0, 8)} · {commit.subject}</option>)}
                </select>
                <label htmlFor="git-baseline">Baseline commit for Git change evidence (optional)</label>
                <select id="git-baseline" disabled={loading} value={gitBaseline} onChange={event => { uploadKey.current = ''; setGitBaseline(event.target.value); }}>
                  <option value="">No baseline</option>
                  {gitKnownBaselines.filter(commit => commit.commit !== gitCommit).map(commit =>
                    <option key={commit.commit} value={commit.commit}>{commit.commit.slice(0, 8)} · {commit.subject}</option>)}
                </select>
                <label htmlFor="git-requirements">Requirements (optional Markdown)</label>
                <input id="git-requirements" type="file" accept=".md,.markdown" disabled={loading}
                  onChange={event => { uploadKey.current = ''; setReqFile(event.target.files?.[0] ?? null); }} />
                <label htmlFor="git-mappings">Manual mappings (optional JSON)</label>
                <input id="git-mappings" type="file" accept=".json" disabled={loading}
                  onChange={event => { uploadKey.current = ''; setMappingsFile(event.target.files?.[0] ?? null); }} />
              </>}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                ArtifactGraph JSON
              </label>
              <textarea aria-label="ArtifactGraph JSON"
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                placeholder='{"project_id": "demo", "nodes": [...], "relationships": [...]}'
                rows={9}
                style={{
                  width: '100%',
                  background: 'var(--bg-raised)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 8,
                  padding: 14,
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  resize: 'vertical',
                  outline: 'none',
                }}
              />
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div style={{ padding: '16px 28px 24px', borderTop: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12, background: 'var(--bg-base)' }}>
          {jobId && <span role="status">Analysis {jobStage || 'status pending'}. Closing keeps it running.</span>}
          {jobId && error && <button type="button" className="btn btn-secondary" onClick={() => {
            setError(''); setJobRetry(previous => previous + 1);
          }}>Retry status</button>}
          {jobId && <button type="button" className="btn btn-secondary" disabled={cancelling || jobStage === 'publishing'}
            onClick={() => void cancelJob()}>{cancelling ? 'Cancelling…' : 'Cancel analysis'}</button>}
          <button className="btn btn-secondary" onClick={onClose} disabled={loading}>
            {jobId ? 'Close' : 'Cancel'}
          </button>
          <button className="btn btn-primary" onClick={handleSubmit} disabled={loading || Boolean(jobId) || (tab === 'git' && !gitHistory)}>
            {loading ? (
              <>
                <span className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} />
                {folderPicking ? 'Select a folder…' : 'Analyzing Project…'}
              </>
            ) : (
              tab === 'zip' ? 'Analyze Repository' : tab === 'git' ? 'Import Git commit' : 'Import Graph'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
