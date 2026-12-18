import { Icon } from './Icon';
import { sections } from '../navigation';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { ProjectSummary } from '../api';
import UploadModal from './UploadModal';

export default function AppShell({ children }: {
  children: (openUpload: () => void, projectRevision: number) => React.ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();

  // Extract project ID from pathname (e.g. /projects/demo/graph -> demo)
  const pathMatch = location.pathname.match(/\/projects\/([^/]+)/);
  const currentProjectId = pathMatch ? pathMatch[1] : null;

  const [health, setHealth] = useState<{ status: string; store: string } | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [projectRevision, setProjectRevision] = useState(0);
  const openUpload = () => setShowUploadModal(true);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth({ status: 'offline', store: 'none' }));
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    api.listProjects().then(projects => { if (active) setProjects(projects); }).catch(() => {});
    return () => { active = false; };
  }, [location.pathname, projectRevision]);

  function handleUploadSuccess(newProject: ProjectSummary) {
    setProjectRevision(previous => previous + 1);
    if (showUploadModal) {
      setShowUploadModal(false);
      navigate(`/projects/${newProject.id}`);
    }
  }

  const [compact, setCompact] = useState(false);
  const [mobile, setMobile] = useState(false);
  const project = projects.find(item => item.id === currentProjectId);
  const base = '/projects/' + currentProjectId;
  const section = sections.find(([, , path]) => location.pathname === base + path);
  const brand = <Link onClick={() => setMobile(false)} className="brand" to="/" aria-label="GraphTrace Studio projects">
    <img src={`${import.meta.env.BASE_URL}studio.svg`} width="32" height="32" alt="" />
    <span>GraphTrace <em>Studio</em></span>
  </Link>;
  const closeMenu = () => setMobile(false);
  useEffect(() => {
    if (!mobile) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobile(false);
        document.querySelector<HTMLButtonElement>('.menu-trigger')?.focus();
      }
    };
    const desktop = matchMedia('(min-width: 1001px)');
    const close = () => setMobile(false);
    desktop.addEventListener('change', close);
    document.querySelector<HTMLElement>('.rail [aria-current]')?.focus();
    document.addEventListener('keydown', escape);
    return () => {
      desktop.removeEventListener('change', close);
      document.removeEventListener('keydown', escape);
    };
  }, [mobile]);

  return <div className={['app-shell', currentProjectId ? 'workspace' : 'library',
    compact ? 'compact' : '', mobile ? 'menu-open' : ''].join(' ')}>
    {currentProjectId && <>
      {mobile && <button className="menu-shade" aria-label="Close navigation" onClick={closeMenu} />}
      <aside inert={showUploadModal} className="rail" id="studio-nav">
        {brand}
        <nav aria-label="Project navigation">
          <Link to="/projects" title="All projects" onClick={closeMenu}><Icon name="projects" /><span>All projects</span></Link>
          {sections.map(([icon, title, path]) =>
            <Link key={icon} to={base + path} aria-label={title} title={title} onClick={closeMenu}
              aria-current={section?.[0] === icon ? 'page' : undefined}>
              <Icon name={icon} /><span>{title}</span>
            </Link>)}
        </nav>
        <button className="rail-toggle" aria-expanded={!compact} title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setCompact(value => !value)}><Icon name="panel" /><span>Collapse sidebar</span></button>
        <button className="menu-close" onClick={closeMenu}><Icon name="close" />Close navigation</button>
      </aside>
    </>}
    <header className="topbar" inert={mobile || showUploadModal}>
      {currentProjectId ? <>
        <button className="menu-trigger" aria-label="Open navigation" aria-expanded={mobile} aria-controls="studio-nav"
          onClick={() => setMobile(true)}><Icon name="panel" size={20} /></button>
        <label className="project-selector"><Icon name="projects" size={16} />
          <select aria-label="Switch project" value={currentProjectId}
            onChange={event => {
              const id = event.target.value;
              navigate(id === '__home__' ? '/projects' : '/projects/' + id + location.pathname.slice(base.length));
            }}>
            {!project && <option value={currentProjectId}>{currentProjectId}</option>}
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="__home__">All projects…</option>
          </select>
        </label>
        {section && <span className="crumb"><Icon name="next" size={14} />{section[1]}</span>}
      </> : <>
        {brand}
        <nav aria-label="Primary navigation" style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 12 }}>
          <Link to="/" className={`btn btn-sm ${location.pathname === '/' ? 'btn-secondary' : 'btn-ghost'}`}>Home</Link>
          <Link to="/projects" className={`btn btn-sm ${location.pathname === '/projects' ? 'btn-secondary' : 'btn-ghost'}`}>Projects</Link>
        </nav>
      </>}
      <span className="topbar-spacer" />
      {health && <span className="engine-status" data-offline={health.status === 'offline'}>
        {health.status === 'offline' ? 'Backend offline' : health.store === 'neo4j' ? 'Neo4j storage' : 'Local storage'}
      </span>}
      <button className="btn btn-primary import-action" onClick={openUpload}>
        <Icon name="plus" size={16} />Upload Project
      </button>
    </header>
    <main className="main-content" inert={mobile || showUploadModal}>{children(openUpload, projectRevision)}</main>
    <UploadModal open={showUploadModal} onClose={() => setShowUploadModal(false)} onSuccess={handleUploadSuccess} />
  </div>;
}
