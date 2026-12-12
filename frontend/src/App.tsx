import { BrowserRouter, Routes, Route } from 'react-router-dom';
import AppShell from './components/AppShell';
import Home from './pages/Home';
import Dashboard from './pages/Dashboard';
import Architecture from './pages/Architecture';
import GraphExplorer from './pages/GraphExplorer';
import Traceability from './pages/Traceability';
import Dependencies from './pages/Dependencies';
import AskAI from './pages/AskAI';
import Tests from './pages/Tests';
import Documentation from './pages/Documentation';
import './index.css';

export default function App() {
  return (
    <BrowserRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/projects/:projectId" element={<Dashboard />} />
          <Route path="/projects/:projectId/architecture" element={<Architecture />} />
          <Route path="/projects/:projectId/graph" element={<GraphExplorer />} />
          <Route path="/projects/:projectId/traceability" element={<Traceability />} />
          <Route path="/projects/:projectId/dependencies" element={<Dependencies />} />
          <Route path="/projects/:projectId/ask" element={<AskAI />} />
          <Route path="/projects/:projectId/tests" element={<Tests />} />
          <Route path="/projects/:projectId/documentation" element={<Documentation />} />
        </Routes>
      </AppShell>
    </BrowserRouter>
  );
}
