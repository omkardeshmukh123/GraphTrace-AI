import { Component, lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import { BrowserRouter, Link, Routes, Route, useLocation } from 'react-router-dom';
import AppShell from './components/AppShell';
import Home from './pages/Home';
import Projects from './pages/Projects';
import './index.css';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Architecture = lazy(() => import('./pages/Architecture'));
const GraphExplorer = lazy(() => import('./pages/GraphExplorer'));
const CodeEditor = lazy(() => import('./pages/CodeEditor'));
const ChangeImpact = lazy(() => import('./pages/ChangeImpact'));
const Traceability = lazy(() => import('./pages/Traceability'));
const Dependencies = lazy(() => import('./pages/Dependencies'));
const AskAI = lazy(() => import('./pages/AskAI'));
const Tests = lazy(() => import('./pages/Tests'));
const Documentation = lazy(() => import('./pages/Documentation'));

class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error: Error) {
    const msg = error?.message ?? '';
    const isChunkError = /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(msg);
    if (isChunkError && typeof window !== 'undefined') {
      try {
        if (!sessionStorage.getItem('gt_chunk_reload')) {
          sessionStorage.setItem('gt_chunk_reload', '1');
          window.location.reload();
        }
      } catch {
        // Ignore storage restrictions
      }
    }
  }

  render() {
    return this.state.failed ? <section className="page-container">
      <h1 role="alert">This page could not load</h1>
      <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload page</button>
    </section> : this.props.children;
  }
}

function ProjectRoutes({ openUpload, projectRevision }: { openUpload: () => void; projectRevision: number }) {
  const { pathname } = useLocation();
  return <PageErrorBoundary key={pathname}>
    <Suspense fallback={<section className="page-container"><p role="status">Loading page…</p></section>}>
      <Routes>
        <Route path="/" element={<Home openUpload={openUpload} projectRevision={projectRevision} />} />
        <Route path="/projects" element={<Projects openUpload={openUpload} projectRevision={projectRevision} />} />
        <Route path="/projects/:projectId" element={<Dashboard />} />
        <Route path="/projects/:projectId/architecture" element={<Architecture />} />
        <Route path="/projects/:projectId/graph" element={<GraphExplorer />} />
        <Route path="/projects/:projectId/editor" element={<CodeEditor />} />
        <Route path="/projects/:projectId/change-impact" element={<ChangeImpact />} />
        <Route path="/projects/:projectId/traceability" element={<Traceability />} />
        <Route path="/projects/:projectId/dependencies" element={<Dependencies />} />
        <Route path="/projects/:projectId/ask" element={<AskAI />} />
        <Route path="/projects/:projectId/tests" element={<Tests />} />
        <Route path="/projects/:projectId/documentation" element={<Documentation />} />
        <Route path="*" element={<section className="page-container"><h1 className="page-title">Page not found</h1><Link to="/projects">Return to projects</Link></section>} />
      </Routes>
    </Suspense>
  </PageErrorBoundary>;
}

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AppShell>
        {(openUpload, projectRevision) => <ProjectRoutes openUpload={openUpload} projectRevision={projectRevision} />}
      </AppShell>
    </BrowserRouter>
  );
}
