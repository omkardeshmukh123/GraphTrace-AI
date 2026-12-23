import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, isDemoMode } from '../api';
import type { ProjectSummary } from '../api';
import { Icon } from '../components/Icon';
import { nodeColor } from '../nodeColors';
import RepositoryCache from '../components/RepositoryCache';

export default function Projects({ openUpload, projectRevision }: { openUpload: () => void; projectRevision: number }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [showCache, setShowCache] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    api.listProjects()
      .then(result => {
        if (!active) return;
        setProjects(result);
        setError('');
      })
      .catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectRevision]);

  async function handleDeleteProject(id: string, name: string) {
    if (
      !window.confirm(
        `Are you sure you want to reset and delete "${name}"?\n\nThis removes the project so you can re-upload and demonstrate it cleanly from scratch.`
      )
    ) {
      return;
    }
    try {
      await api.deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (e: unknown) {
      alert(`Failed to delete project: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const filteredProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    p.id.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const totalNodesAcrossProjects = projects.reduce((acc, p) => acc + p.node_count, 0);
  const totalEdgesAcrossProjects = projects.reduce((acc, p) => acc + p.relationship_count, 0);

  return (
    <div className="page-container projects-page">
      <header className="page-header" id="projects">
        <div>
          <h1>Projects</h1>
          {!loading && !error && (
            <p className="page-subtitle">
              {projects.length} {projects.length === 1 ? 'project' : 'projects'} · {totalNodesAcrossProjects.toLocaleString()} entities · {totalEdgesAcrossProjects.toLocaleString()} relationships
            </p>
          )}
        </div>
        <div className="actions">
          <label className="search-input-wrapper">
            <span className="search-icon-inside"><Icon name="search" size={16} /></span>
            <input
              type="search"
              aria-label="Search projects by name or ID"
              className="search-input"
              placeholder="Search projects…"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
            />
          </label>
          {!isDemoMode && <button className="btn btn-secondary" aria-expanded={showCache} onClick={() => setShowCache(value => !value)}>
            Repository cache
          </button>}
          <button className="btn btn-primary" onClick={openUpload}>
            <Icon name="upload" size={16} />Import project
          </button>
        </div>
      </header>

      {showCache && <RepositoryCache />}

      {loading && <p role="status">Loading projects…</p>}
      {error && <p role="alert">{error}</p>}

      {!loading && !error && !projects.length && (
        <div className="empty-library">
          <Icon name="projects" size={28} />
          <h3>No projects yet</h3>
          <p>Import a repository ZIP or a saved graph to get started.</p>
          <button className="btn btn-secondary" onClick={openUpload}>Import project</button>
        </div>
      )}

      {!loading && !!projects.length && !filteredProjects.length && (
        <p role="status">No projects match this search.</p>
      )}

      <div className="project-grid">
        {filteredProjects.map(p => {
          const types = Object.entries(p.counts || {}).sort(([, a], [, b]) => b - a);
          return (
            <article className="project-card" key={p.id}>
              <header>
                <Icon name="projects" size={22} />
                <h3>{p.name}</h3>
                <details>
                  <summary aria-label={'Actions for ' + p.name}>•••</summary>
                  <button className="btn btn-secondary delete" onClick={() => handleDeleteProject(p.id, p.name)}>Delete project</button>
                </details>
              </header>
              <p className="project-ref">{p.source} · <code>{p.id}</code></p>
              <div className="project-stats">
                <span><b>{p.node_count}</b> entities</span>
                <span><b>{p.relationship_count}</b> links</span>
                <span><b>{types.length}</b> types</span>
              </div>
              <div className="spectrum">
                {types.map(([type, count]) => (
                  <span key={type} title={type + ' · ' + count} style={{ flex: count, background: nodeColor(type) }} />
                ))}
              </div>
              <div className="type-key">
                {types.slice(0, 4).map(([type, count]) => (
                  <span key={type}>
                    <i style={{ background: nodeColor(type) }} />{type.toLowerCase().replaceAll('_', ' ')} {count}
                  </span>
                ))}
              </div>
              <div className="actions">
                <button className="btn btn-secondary" onClick={() => navigate('/projects/' + p.id)}>Overview</button>
                <button className="btn btn-secondary" onClick={() => navigate('/projects/' + p.id + '/graph')}>
                  <Icon name="graph" size={16} />Explore graph
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
