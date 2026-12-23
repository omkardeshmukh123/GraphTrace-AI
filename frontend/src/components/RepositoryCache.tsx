import { useEffect, useState } from 'react';
import { api } from '../api';
import type { GitHubCacheEntry, GitHubCacheUsage } from '../api';

function formatBytes(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let index = 0;
  let size = bytes;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index++;
  }
  return `${size.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[index]}`;
}

export default function RepositoryCache() {
  const [usage, setUsage] = useState<GitHubCacheUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [clearing, setClearing] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api.githubCache(controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setUsage(result);
        setError('');
      }
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not read repository cache.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [attempt]);

  async function clearHistory(entry: GitHubCacheEntry) {
    if (!window.confirm(`Clear downloaded history for ${entry.name}? Analyzed snapshots and retained source files will stay available. You can download the history again later.`)) return;
    setClearing(entry.id);
    setNotice('');
    setError('');
    try {
      const updated = await api.clearGitHubCache(entry.id);
      setUsage(updated);
      setNotice(`Cleared downloaded history for ${entry.name}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not clear repository history.');
    } finally {
      setClearing('');
    }
  }

  return <section className="glass-card repository-cache" aria-labelledby="repository-cache-heading">
    <div className="repository-cache-header">
      <div>
        <h2 id="repository-cache-heading">Repository cache</h2>
        <p>Downloaded GitHub history can include files excluded from analysis. Clearing history preserves analyzed snapshots and their retained committed source.</p>
      </div>
      <button className="btn btn-secondary btn-sm" disabled={loading || !!clearing} onClick={() => {
        setLoading(true);
        setNotice('');
        setAttempt(value => value + 1);
      }}>Refresh usage</button>
    </div>
    {loading && <p role="status">Checking repository storage…</p>}
    {error && <p role="alert" className="repository-cache-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {usage && <>
      <div className="repository-cache-usage">
        <div><strong title={`${usage.total_bytes.toLocaleString()} bytes`}>{formatBytes(usage.total_bytes)}</strong> of {formatBytes(usage.limit_bytes)} retained history limit</div>
        <progress aria-label="Repository history storage" max={usage.limit_bytes} value={Math.min(usage.total_bytes, usage.limit_bytes)} />
        {usage.total_bytes >= usage.limit_bytes && <p role="status">Storage limit reached. Clear a repository's downloaded history to make room.</p>}
      </div>
      {!usage.repositories.length ? <p className="repository-cache-empty">No downloaded repository history.</p> :
        <ul className="repository-cache-list">
          {usage.repositories.map(entry => <li key={entry.id}>
            <div><strong>{entry.name}</strong><small>{entry.repository_url ?? entry.id}</small></div>
            <span className="repository-cache-size" title={`${entry.size_bytes.toLocaleString()} bytes`}>{formatBytes(entry.size_bytes)}</span>
            <button className="btn btn-secondary btn-sm delete" disabled={loading || !!clearing}
              aria-label={`Clear history for ${entry.name}`} onClick={() => void clearHistory(entry)}>
              {clearing === entry.id ? 'Clearing…' : 'Clear history'}
            </button>
          </li>)}
        </ul>}
    </>}
  </section>;
}
