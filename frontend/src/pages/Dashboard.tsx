import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { ProjectSummary } from '../api';
import { sections } from '../navigation';
import { Icon } from '../components/Icon';
import { nodeColor } from '../nodeColors';

export default function Dashboard() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!projectId) return;
    api.getProject(projectId)
      .then(setProject)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [projectId]);

  if (loading) {
    return (
      <div className="page-container">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 80, gap: 12, color: 'var(--text-secondary)' }}>
          <div className="spinner" /> Loading project dashboard…
        </div>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="page-container">
        <div style={{ padding: 20, background: 'color-mix(in srgb, var(--danger) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--danger) 30%, transparent)', borderRadius: 12, color: 'var(--danger-text)' }}>
          Could not load project — {error || 'Project not found'}
        </div>
      </div>
    );
  }

  const sortedTypes = Object.entries(project.counts || {}).sort(([, a], [, b]) => b - a);
  const totalCount = sortedTypes.reduce((acc, [, val]) => acc + val, 0);

  // Connectivity metric: edge-to-node ratio
  const connectivityRatio = project.node_count > 0
    ? (project.relationship_count / project.node_count).toFixed(2)
    : '0.00';

  const metrics = [
    ['Entities', project.node_count.toLocaleString()],
    ['Relationships', project.relationship_count.toLocaleString()],
    ['Links per entity', connectivityRatio],
    ['Entity types', sortedTypes.length],
  ];
  return <div className="page-container overview-page">
    <header className="page-header">
      <div><h1 className="page-title">{project.name}</h1>
        <p className="page-subtitle">{project.status} · {project.source} · <code>{project.id}</code></p>
      </div>
      <div className="actions">
        <a className="btn btn-secondary" href={`/api/projects/${project.id}/backup`}
          download={`${project.id}-graphtrace.json`}><Icon name="download" size={16}/>Backup</a>
        <button className="btn btn-primary" onClick={() => navigate(`/projects/${projectId}/graph`)}>
          <Icon name="graph"/>Explore graph</button>
      </div>
    </header>
    <dl className="stat-grid">{metrics.map(([label,value]) => <div className="stat-card" key={label}>
      <dt className="stat-label">{label}</dt><dd className="stat-value">{value}</dd>
    </div>)}</dl>
    <div className="summary-layout">
      <section className="glass-card composition"><h2>Graph composition</h2>
        <div className="spectrum">{sortedTypes.map(([type,count]) =>
          <span key={type} title={type + ' · ' + count} style={{ flex: count, background: nodeColor(type) }}/>)}</div>
        <div className="type-rows">{sortedTypes.map(([type,count]) =>
          <button key={type} onClick={() => navigate(`/projects/${projectId}/graph?nodeType=${type}`)}>
            <i style={{ background: nodeColor(type) }} />{type.toLowerCase().replaceAll('_',' ')}
            <small>{(count * 100 / (totalCount || 1)).toFixed(1)}%</small>
            <b>{count}</b><Icon name="next" size={14}/>
          </button>)}</div>
        {!sortedTypes.length && <p>No entities found.</p>}
      </section>
      <div className="summary-side">
        <section className="glass-card shortcuts"><h2>Explore project</h2>
          {sections.slice(1).map(([icon,label,path]) =>
            <button key={icon} onClick={() => navigate('/projects/' + projectId + path)}>
              <Icon name={icon}/>{label}<Icon name="next" size={14}/></button>)}
        </section>
        {project.analysis && <section className="glass-card diagnostics">
          <h2>Analysis diagnostics</h2>
          {Object.entries(project.analysis.files).map(([status,count]) =>
            <p key={status}>{status.replaceAll('_',' ')}<strong>{count.toLocaleString()}</strong></p>)}
          {Object.entries(project.analysis.exclusions).map(([reason,count]) =>
            <p key={reason}>Excluded for {reason.replaceAll('_',' ')}<strong>{count.toLocaleString()}</strong></p>)}
        </section>}
        <button className="btn btn-ghost delete" title="Reset this project to re-upload"
            onClick={async () => {
              if (
                window.confirm(
                  `Are you sure you want to reset and delete "${project.name}"?\n\nThis will remove the project so you can re-upload and demonstrate it from scratch.`
                )
              ) {
                try {
                  await api.deleteProject(project.id);
                  navigate('/');
                } catch (err: unknown) {
                  alert(
                    `Failed to reset project: ${
                      err instanceof Error ? err.message : String(err)
                    }`
                  );
                }
              }
            }}
          >
          Delete project</button>
      </div>
    </div>
  </div>;
}
