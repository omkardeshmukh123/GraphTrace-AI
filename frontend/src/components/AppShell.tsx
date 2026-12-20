import { Icon } from './Icon';
import { intelligenceSections, sections, workspaceSections } from '../navigation';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, isDemoMode } from '../api';
import type { ProjectSummary } from '../api';
import UploadModal from './UploadModal';
import CommandPalette from './CommandPalette';
import { GraphTraceBrand } from './GraphTraceBrand';
import { THEME_LIST, useTheme } from '../themeStore';
import type { ThemeId } from '../themeStore';

export default function AppShell({ children }: {
  children: (openUpload: () => void, projectRevision: number) => React.ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();

  // Normalize trailing slashes so direct URLs like /projects/demo/ match routes & active nav
  const cleanPath = location.pathname.replace(/\/+$/, '') || '/';
  // Extract project ID from pathname (e.g. /projects/demo/graph -> demo)
  const pathMatch = cleanPath.match(/\/projects\/([^/]+)/);
  const currentProjectId = pathMatch ? pathMatch[1] : null;

  const [health, setHealth] = useState<{ status: string; store: string } | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [projectRevision, setProjectRevision] = useState(0);
  const openUpload = () => setShowUploadModal(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

  const [compactOverride, setCompactOverride] = useState<boolean | null>(null);
  const compact = compactOverride ?? location.pathname.endsWith('/editor');
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);
  const mobile = mobileOpenPath === cleanPath;
  const setMobile = useCallback((open: boolean) => setMobileOpenPath(open ? cleanPath : null), [cleanPath]);
  const [themeId, setThemeId] = useTheme();
  const project = projects.find(item => item.id === currentProjectId);
  const base = '/projects/' + currentProjectId;
  const section = sections.find(([, , path]) => cleanPath === base + path);
  const isLanding = cleanPath === '/';
  const brand = (
    <Link onClick={() => setMobile(false)} className="brand" to="/" aria-label="GraphTrace Studio home">
      <GraphTraceBrand compact={Boolean(currentProjectId && compact)} />
    </Link>
  );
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
  }, [mobile, setMobile]);

  if (isLanding) {
    return (
      <div className="app-shell landing-shell">
        <main className="main-content">
          {isDemoMode && <p role="status" className="page-container">Demo data · backend integration unavailable in this preview.</p>}
          {children(openUpload, projectRevision)}
        </main>
        <UploadModal open={showUploadModal} onClose={() => setShowUploadModal(false)} onSuccess={handleUploadSuccess} />
        <CommandPalette
          open={showPalette}
          onClose={() => setShowPalette(false)}
          currentProjectId={currentProjectId}
          projects={projects}
          onOpenUpload={openUpload}
        />
      </div>
    );
  }

  return <div className={['app-shell', currentProjectId ? 'workspace' : 'library',
    compact ? 'compact' : '', mobile ? 'menu-open' : ''].join(' ')}>
    {currentProjectId && <>
      {mobile && <button className="menu-shade" aria-label="Close navigation" onClick={closeMenu} />}
      <aside inert={showUploadModal} className="rail" id="studio-nav">
        {brand}
        <nav aria-label="Project navigation">
          <Link to="/projects" title="All projects" onClick={closeMenu}><Icon name="projects" /><span>All projects</span></Link>
          <div className="rail-group-label"><span>WORKSPACE</span></div>
          {workspaceSections.map(([icon, title, path]) =>
            <Link key={icon} to={base + path} aria-label={title} title={title} onClick={closeMenu}
              aria-current={section?.[0] === icon ? 'page' : undefined}>
              <Icon name={icon} /><span>{title}</span>
            </Link>)}
          <div className="rail-group-label"><span>INTELLIGENCE</span></div>
          {intelligenceSections.map(([icon, title, path]) =>
            <Link key={icon} to={base + path} aria-label={title} title={title} onClick={closeMenu}
              aria-current={section?.[0] === icon ? 'page' : undefined}>
              <Icon name={icon} /><span>{title}</span>
            </Link>)}
        </nav>
        <button className="rail-toggle" aria-expanded={!compact} title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setCompactOverride(!compact)}><Icon name="panel" /><span>Collapse sidebar</span></button>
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
        <span className="crumb"><Icon name="next" size={14} />Projects</span>
      </>}
      <span className="topbar-spacer" />
      <button
        type="button"
        className="btn btn-secondary btn-sm cmd-trigger"
        onClick={() => setShowPalette(true)}
        aria-label="Open command palette"
        title="Search everything (Cmd+K / Ctrl+K)"
      >
        <Icon name="search" size={14} />
        <span className="cmd-trigger-text">Search</span>
        <kbd>⌘K</kbd>
      </button>
      <label className="theme-picker" title="Select color theme">
        <span className="theme-dot" />
        <select
          aria-label="Theme selector"
          value={themeId}
          onChange={event => setThemeId(event.target.value as ThemeId)}
        >
          {THEME_LIST.map(t => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
        </select>
      </label>
      {health && <span className="engine-status" data-offline={health.status === 'offline'}>
        {isDemoMode ? 'Read-only demo' : health.status === 'offline' ? 'Backend offline' : health.store === 'neo4j' ? 'Neo4j storage' : 'Local storage'}
      </span>}
      <button className="btn btn-primary import-action" onClick={openUpload} aria-label="Upload Project">
        <Icon name="plus" size={16} /><span className="import-label">Upload Project</span>
      </button>
    </header>
    <main key={location.pathname} className="main-content page-enter" inert={mobile || showUploadModal}>
      {isDemoMode && <p role="status" className="page-container">Demo data · backend integration unavailable in this preview.</p>}
      {children(openUpload, projectRevision)}
    </main>
    <UploadModal open={showUploadModal} onClose={() => setShowUploadModal(false)} onSuccess={handleUploadSuccess} />
    <CommandPalette
      open={showPalette}
      onClose={() => setShowPalette(false)}
      currentProjectId={currentProjectId}
      projects={projects}
      onOpenUpload={openUpload}
    />
  </div>;
}
