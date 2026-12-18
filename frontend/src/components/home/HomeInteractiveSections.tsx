import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { GraphNode, GraphView, ProjectSummary } from '../../api';
import { computeGraphLayout, formatTypeLabel } from '../../graphLayout';
import type { GraphLayoutMode } from '../../graphLayout';
import { analyzeImpact } from '../../impactEngine';
import { GraphTraceBrand } from '../GraphTraceBrand';
import { Icon } from '../Icon';
import '../../pages/GraphExplorer.css';

const FlowGraphCanvas = lazy(() => import('../FlowGraphCanvas'));

interface Props {
  activeId: string;
  sampleProject?: ProjectSummary;
  sampleGraph: GraphView | null;
  openUpload: () => void;
  onNavigateWithTransition: (to: string) => void;
}

const PIPELINE_STEPS = [
  {
    step: '01',
    title: 'Upload repository',
    desc: 'Submit a project ZIP archive or import an ArtifactGraph JSON snapshot. Browser-side retention preserves original text files per project.',
  },
  {
    step: '02',
    title: 'Extract software artifacts',
    desc: 'Discover source files, classes, functions, APIs, test suites, requirements, and markdown documentation sections.',
  },
  {
    step: '03',
    title: 'Construct knowledge graph',
    desc: 'Store normalized nodes and typed relationships in LocalGraphStore or Neo4j without altering original source repositories.',
  },
  {
    step: '04',
    title: 'Resolve relationships',
    desc: 'Separate verified static links (CALLS, IMPORTS, IMPLEMENTED_BY, VERIFIED_BY) from inferred or candidate associations.',
  },
  {
    step: '05',
    title: 'Explore and investigate',
    desc: 'Inspect code in Monaco Editor, simulate non-destructive draft edits, trace requirements, and quantify downstream impact.',
  },
];

const ARCH_COMPONENTS = [
  { id: 'frontend', label: 'React + TypeScript Studio', status: 'Active', desc: 'Vite SPA with Canvas 2D Knowledge Graph, Monaco Editor, and Change Impact workspace.' },
  { id: 'retention', label: 'IndexedDB Source Store', status: 'Active', desc: 'Project-scoped browser retention for uploaded ZIPs and local folders without modifying backend files.' },
  { id: 'api', label: 'FastAPI Services', status: 'Active', desc: 'REST endpoints for projects, graph queries, shortest paths, traceability, tests, and documentation.' },
  { id: 'store', label: 'LocalGraphStore / Neo4j', status: 'Active', desc: 'Persists analyzed artifact graphs and entity counts; local JSON store active by default.' },
  { id: 'parser', label: 'Artifact Intelligence Parser', status: 'Optional plugin', desc: 'Configurable via GRAPHTRACE_PARSER in backend/.env for server-side ZIP extraction.' },
  { id: 'impact', label: 'Bounded BFS Impact Engine', status: 'Active', desc: 'Client-side cycle-safe traversal + AST diff overlay for Python, JavaScript, and TypeScript.' },
  { id: 'ai', label: 'AI Reasoning (Ollama / OpenAI)', status: 'Optional provider', desc: 'Grounded Q&A when configured; falls back transparently to deterministic graph queries.' },
];

const FAQ_ITEMS = [
  {
    q: 'What is GraphTrace Studio?',
    a: 'GraphTrace Studio is a software engineering intelligence workspace that connects source code, requirements, tests, and documentation into an explorable knowledge graph.',
  },
  {
    q: 'Which repositories can I upload?',
    a: 'You can upload any repository ZIP archive (or ArtifactGraph JSON) via Upload Repository, or attach a local folder/ZIP directly inside the Code Editor.',
  },
  {
    q: 'Which programming languages are supported?',
    a: 'Monaco Editor supports syntax highlighting for 12+ languages. Language-aware semantic AST diffing prioritizes Python, TypeScript, and JavaScript, with textual fallback for other formats.',
  },
  {
    q: 'How does change impact analysis work?',
    a: 'GraphTrace runs a bounded breadth-first traversal over actual graph dependents (direct, transitive, tests, requirements) and overlays AST changes from your local draft.',
  },
  {
    q: 'Can I edit source code safely without modifying my original repository?',
    a: 'Yes. Edits are saved exclusively as project-scoped browser drafts. Your original uploaded archive, GitHub repository, and backend graph snapshot are never overwritten.',
  },
  {
    q: 'Where is project data stored?',
    a: 'Analyzed graphs live in the backend store (Local JSON or Neo4j). Original retained files live in browser IndexedDB, and working drafts live in browser localStorage.',
  },
  {
    q: 'Does GraphTrace require an AI provider?',
    a: 'No. All graph exploration, AST diffing, traceability matrices, and change impact traversals work deterministically without an external AI key.',
  },
  {
    q: 'What is the difference between verified and inferred relationships?',
    a: 'Verified links come from explicit static structure or manual mappings. Inferred links are heuristic or draft-derived candidates and are visually marked with dashed edges.',
  },
];

export default function HomeInteractiveSections({
  activeId,
  sampleProject,
  sampleGraph,
  openUpload,
  onNavigateWithTransition,
}: Props) {
  const navigate = useNavigate();

  // Section 02: Problem -> Connected graph toggle
  const [organized, setOrganized] = useState(true);
  // Section 03: Scroll-driven pipeline stage
  const [activePipe, setActivePipe] = useState(0);
  // Section 04: Lazy-loaded live graph demo
  const graphHostRef = useRef<HTMLDivElement>(null);
  const [mountLiveGraph, setMountLiveGraph] = useState(false);
  const [demoLayout, setDemoLayout] = useState<GraphLayoutMode>('Radial');
  const [demoCollapsed, setDemoCollapsed] = useState<Set<string>>(new Set());
  const [demoSelected, setDemoSelected] = useState<GraphNode | null>(null);
  // Section 05: Real sample source viewer
  const [sampleCode, setSampleCode] = useState<string>('');
  const [selectedFn, setSelectedFn] = useState<'charge' | 'refund' | 'verify_signature'>('charge');
  // Section 06: Change Impact simulation
  const [impactWave, setImpactWave] = useState(3);
  // Section 07: Requirement Traceability
  const [selectedReqIdx, setSelectedReqIdx] = useState(0);
  // Section 08: AI Assistant deterministic demo
  const [selectedQuestionIdx, setSelectedQuestionIdx] = useState(0);
  // Section 09: Architecture hover
  const [hoveredArch, setHoveredArch] = useState(ARCH_COMPONENTS[0]);
  // Section 10: FAQ accordion
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Lazy-mount live graph when Section 04 enters viewport
  useEffect(() => {
    const el = graphHostRef.current;
    if (!el || mountLiveGraph) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setMountLiveGraph(true);
          obs.disconnect();
        }
      },
      { rootMargin: '250px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [mountLiveGraph]);

  // Fetch real sample_project payment_gateway.py for Section 05
  useEffect(() => {
    const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
    fetch(`${base}sample-source/src/payment_gateway.py`)
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => {
        if (t) setSampleCode(t);
      })
      .catch(() => {});
  }, []);

  const liveLaidOut = useMemo(() => {
    if (!sampleGraph) return { nodes: [], edges: [] };
    return computeGraphLayout(sampleGraph.nodes, sampleGraph.relationships, demoLayout, demoCollapsed, 'Module');
  }, [sampleGraph, demoLayout, demoCollapsed]);

  const reqNodes = useMemo(
    () => (sampleGraph?.nodes ?? []).filter((n) => n.type === 'REQUIREMENT').slice(0, 5),
    [sampleGraph]
  );

  const activeReq = reqNodes[selectedReqIdx] ?? reqNodes[0];
  const activeReqTrace = useMemo(() => {
    if (!activeReq || !sampleGraph) return { impls: [] as GraphNode[], files: [] as GraphNode[], tests: [] as GraphNode[], docs: [] as GraphNode[] };
    const byId = new Map(sampleGraph.nodes.map((n) => [n.id, n]));
    const connected = sampleGraph.relationships
      .filter((r) => r.source === activeReq.id || r.target === activeReq.id)
      .map((r) => byId.get(r.source === activeReq.id ? r.target : r.source))
      .filter(Boolean) as GraphNode[];
    return {
      impls: connected.filter((n) => n.type === 'CLASS' || n.type === 'FUNCTION' || n.type === 'METHOD' || n.type === 'SERVICE'),
      files: connected.filter((n) => n.type === 'FILE'),
      tests: connected.filter((n) => n.type.startsWith('TEST_')),
      docs: connected.filter((n) => n.type === 'DOCUMENT' || n.type === 'SECTION'),
    };
  }, [activeReq, sampleGraph]);

  const impactPreview = useMemo(() => {
    if (!sampleGraph) return null;
    const seed = sampleGraph.nodes.find((n) => n.name.includes('PaymentGateway') || n.name === 'charge') ?? sampleGraph.nodes[0];
    if (!seed) return null;
    return analyzeImpact([seed.id], sampleGraph.nodes, sampleGraph.relationships, 2, 40);
  }, [sampleGraph]);

  const fnConnections = useMemo(() => {
    if (!sampleGraph) return [];
    const target = sampleGraph.nodes.find((n) => n.name.toLowerCase().includes(selectedFn));
    if (!target) return [];
    const byId = new Map(sampleGraph.nodes.map((n) => [n.id, n]));
    return sampleGraph.relationships
      .filter((r) => r.source === target.id || r.target === target.id)
      .slice(0, 6)
      .map((r) => ({
        type: r.type,
        node: byId.get(r.source === target.id ? r.target : r.source),
      }))
      .filter((x) => Boolean(x.node));
  }, [sampleGraph, selectedFn]);

  const aiQuestions = [
    {
      q: 'How does authentication work?',
      summary: 'Deterministic Graph Query: AuthController delegates to AuthService and UserRepository across src/auth_service.py and src/controllers.py.',
      refs: (sampleGraph?.nodes ?? []).filter((n) => /auth/i.test(n.name)).slice(0, 4),
    },
    {
      q: 'Which functions call PaymentGateway.charge?',
      summary: 'Deterministic Graph Query: OrderService.create_order and payment checkout routes invoke PaymentGateway.charge.',
      refs: (sampleGraph?.nodes ?? []).filter((n) => /payment|order|charge/i.test(n.name)).slice(0, 4),
    },
    {
      q: 'Where is REQ-001 implemented?',
      summary: 'Deterministic Graph Query: REQ-001 maps via IMPLEMENTED_BY to AuthService and VERIFIED_BY to authentication test cases.',
      refs: (sampleGraph?.nodes ?? []).filter((n) => /REQ-001|AuthService|test_auth/i.test(n.name)).slice(0, 4),
    },
    {
      q: 'Which tests are connected to inventory?',
      summary: 'Deterministic Graph Query: Test cases referencing InventoryService and stock reservation methods.',
      refs: (sampleGraph?.nodes ?? []).filter((n) => /inventory/i.test(n.name)).slice(0, 4),
    },
    {
      q: 'What could be affected by changing PaymentGateway?',
      summary: `Deterministic Graph Query: ${impactPreview?.directDependents.length ?? 2} direct and ${impactPreview?.transitiveDependents.length ?? 6} transitive dependents identified within 2 hops.`,
      refs: (impactPreview?.directDependents ?? []).map((d) => d.node).slice(0, 4),
    },
  ];

  const codeSnippetLines = useMemo(() => {
    if (!sampleCode) {
      return [
        'class PaymentGateway:',
        '    def charge(self, order_id: str, amount: float) -> dict:',
        '        intent = self.client.create_payment_intent(amount)',
        '        return {"status": "charged", "id": intent["id"]}',
      ];
    }
    return sampleCode.split('\n').slice(0, 26);
  }, [sampleCode]);

  return (
    <div className="home-sections-wrap">
      {/* SECTION 02 — THE PROBLEM */}
      <section id="problem" className="home-section">
        <div className="home-section-inner">
          <div className="home-kicker">02 · THE PROBLEM</div>
          <h2>Software grows. Understanding gets harder.</h2>
          <p className="home-lead">
            Scattered documentation, complex dependencies, disconnected requirements, uncertain test coverage, and risky code changes slow engineering teams down.
          </p>
          <div className="home-problem-grid">
            <ul className="home-problem-list">
              <li><strong>Scattered documentation</strong><span>Specs, READMEs, and architecture notes drift away from code.</span></li>
              <li><strong>Complex dependencies</strong><span>Hidden call chains cross modules and services.</span></li>
              <li><strong>Disconnected requirements</strong><span>Hard to verify which functions implement each requirement.</span></li>
              <li><strong>Uncertain test impact</strong><span>Unclear which tests cover a proposed modification.</span></li>
            </ul>
            <div className="home-problem-visual alpine-panel">
              <div className="home-visual-bar">
                <span>{organized ? 'Connected Knowledge Graph' : 'Disconnected Artifacts'}</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOrganized((v) => !v)}>
                  {organized ? 'Show scattered state' : 'Connect artifacts'}
                </button>
              </div>
              <svg viewBox="0 0 460 250" className="home-mini-svg" aria-label="Artifacts connecting into graph">
                {[
                  { id: 'REQ-001', sx: 70, sy: 48, gx: 90, gy: 125, c: '#E6BDD0' },
                  { id: 'auth_service.py', sx: 370, sy: 55, gx: 230, gy: 75, c: '#87A6C1' },
                  { id: 'login()', sx: 110, sy: 205, gx: 230, gy: 165, c: '#A8D5DA' },
                  { id: 'test_auth.py', sx: 380, sy: 195, gx: 370, gy: 125, c: '#8BC5B0' },
                  { id: 'architecture.md', sx: 235, sy: 38, gx: 230, gy: 215, c: '#C8D8E5' },
                ].map((item, idx, arr) => {
                  const x = organized ? item.gx : item.sx;
                  const y = organized ? item.gy : item.sy;
                  const next = arr[(idx + 1) % arr.length];
                  return (
                    <g key={item.id}>
                      {organized && (
                        <line
                          x1={x}
                          y1={y}
                          x2={next.gx}
                          y2={next.gy}
                          stroke="rgba(185, 208, 227, 0.35)"
                          strokeWidth="1.4"
                        />
                      )}
                      <circle cx={x} cy={y} r="10" fill={item.c} style={{ transition: 'all 550ms var(--ease-alpine)' }} />
                      <text x={x} y={y + 22} textAnchor="middle" fill="var(--text-secondary)" fontSize="11" fontFamily="var(--font-mono)">
                        {item.id}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 03 — HOW GRAPHTRACE WORKS */}
      <section id="pipeline" className="home-section">
        <div className="home-section-inner">
          <div className="home-kicker">03 · HOW GRAPHTRACE WORKS</div>
          <h2>From repository to understanding.</h2>
          <div className="home-pipeline-grid">
            <div className="home-pipe-steps">
              {PIPELINE_STEPS.map((s, idx) => (
                <button
                  key={s.step}
                  type="button"
                  className={`home-pipe-step ${activePipe === idx ? 'active' : ''}`}
                  onClick={() => setActivePipe(idx)}
                >
                  <span className="home-pipe-num">{s.step}</span>
                  <div>
                    <strong>{s.title}</strong>
                    <p>{s.desc}</p>
                  </div>
                </button>
              ))}
            </div>
            <div className="alpine-panel home-pipe-detail">
              <div className="home-kicker">STAGE {PIPELINE_STEPS[activePipe].step}</div>
              <h3>{PIPELINE_STEPS[activePipe].title}</h3>
              <p>{PIPELINE_STEPS[activePipe].desc}</p>
              <div className="home-pipe-meta">
                <span>Active project: <b>{sampleProject?.name ?? 'CloudScale E-Commerce Platform'}</b></span>
                <span>Entities: <b>{sampleProject?.node_count ?? 144}</b> · Links: <b>{sampleProject?.relationship_count ?? 260}</b></span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 04 — INTERACTIVE KNOWLEDGE GRAPH */}
      <section id="graph-demo" className="home-section" ref={graphHostRef}>
        <div className="home-section-inner">
          <div className="home-section-head">
            <div>
              <div className="home-kicker">04 · INTERACTIVE KNOWLEDGE GRAPH</div>
              <h2>Explore your entire software ecosystem.</h2>
            </div>
            <div className="home-layout-pills">
              {(['Radial', 'Orbit', 'Hex', 'Force'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`btn btn-sm ${demoLayout === m ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setDemoLayout(m)}
                >
                  {m}
                </button>
              ))}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onNavigateWithTransition(`/projects/${activeId}/graph`)}
              >
                Open Full Graph <Icon name="arrowUpRight" size={14} />
              </button>
            </div>
          </div>

          <div className="home-live-graph-box alpine-panel">
            {mountLiveGraph && liveLaidOut.nodes.length > 0 ? (
              <Suspense fallback={<div className="home-graph-loading">Loading graph engine…</div>}>
                <FlowGraphCanvas
                  nodes={liveLaidOut.nodes}
                  edges={liveLaidOut.edges}
                  layout={demoLayout}
                  motion={true}
                  showLabels={true}
                  selectedId={demoSelected?.id ?? null}
                  hoverId={null}
                  impactIds={new Set()}
                  impactActive={false}
                  tracedNodeIds={[]}
                  tracedEdgeKeys={new Set()}
                  focusNeighborsMode={false}
                  collapsedGroups={demoCollapsed}
                  onSelectNode={(n) => setDemoSelected(n)}
                  onDoubleClickNode={(n) => {
                    if (n.isClusterHub && n.clusterKey) {
                      setDemoCollapsed((prev) => {
                        const next = new Set(prev);
                        if (next.has(n.clusterKey!)) next.delete(n.clusterKey!);
                        else next.add(n.clusterKey!);
                        return next;
                      });
                    }
                  }}
                  onHoverNode={() => {}}
                  onToggleCollapseGroup={(key) => {
                    setDemoCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    });
                  }}
                  onZoomChange={() => {}}
                />
              </Suspense>
            ) : (
              <div className="home-graph-loading">Preparing sample repository graph…</div>
            )}
            {demoSelected && (
              <div className="home-graph-selection">
                <strong>{demoSelected.name}</strong>
                <span>{formatTypeLabel(demoSelected.type)}</span>
                <button
                  type="button"
                  className="v2-link-btn"
                  onClick={() => navigate(`/projects/${activeId}/graph?nodeId=${encodeURIComponent(demoSelected.id)}`)}
                >
                  Inspect →
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 05 — CODE INTELLIGENCE */}
      <section id="code-demo" className="home-section">
        <div className="home-section-inner">
          <div className="home-section-head">
            <div>
              <div className="home-kicker">05 · CODE INTELLIGENCE</div>
              <h2>Understand code in context.</h2>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateWithTransition(`/projects/${activeId}/editor`)}
            >
              Open Code Editor <Icon name="arrowUpRight" size={14} />
            </button>
          </div>
          <div className="home-two-col">
            <div className="alpine-panel home-code-preview">
              <div className="home-code-bar">
                <span>src/payment_gateway.py</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {(['charge', 'refund', 'verify_signature'] as const).map((fn) => (
                    <button
                      key={fn}
                      type="button"
                      className={`btn btn-sm ${selectedFn === fn ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setSelectedFn(fn)}
                    >
                      {fn}()
                    </button>
                  ))}
                </div>
              </div>
              <pre className="home-code-lines">
                {codeSnippetLines.map((line, i) => {
                  const hit = line.includes(`def ${selectedFn}`);
                  return (
                    <div key={i} className={hit ? 'active-line' : ''}>
                      <span>{i + 1}</span>
                      <code>{line}</code>
                    </div>
                  );
                })}
              </pre>
            </div>
            <div className="alpine-panel">
              <h3>Connected Graph Entities ({selectedFn})</h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: 13.5 }}>
                Selecting a function highlights its verified and inferred graph links in real time.
              </p>
              <div className="home-rel-list">
                {fnConnections.length > 0 ? (
                  fnConnections.map((rel, i) => (
                    <div key={i} className="home-rel-row">
                      <span className="home-rel-type">{rel.type}</span>
                      <strong>{rel.node?.name}</strong>
                      <small>{rel.node?.type}</small>
                    </div>
                  ))
                ) : (
                  <p className="inspector-note">Click Open Code Editor to browse all symbols and CodeLens references.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 06 — CHANGE IMPACT */}
      <section id="impact-demo" className="home-section">
        <div className="home-section-inner">
          <div className="home-section-head">
            <div>
              <div className="home-kicker">06 · CHANGE IMPACT</div>
              <h2>Know what could change before you change it.</h2>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setImpactWave((w) => (w >= 3 ? 0 : w + 1))}>
                <Icon name="reset" size={14} /> Step wave ({impactWave}/3)
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onNavigateWithTransition(`/projects/${activeId}/change-impact`)}
              >
                Explore Change Impact <Icon name="arrowUpRight" size={14} />
              </button>
            </div>
          </div>
          <div className="home-impact-strip">
            <div className={`alpine-panel ${impactWave >= 0 ? 'lit-orange' : ''}`}>
              <small>MODIFIED DRAFT</small>
              <strong>PaymentGateway.charge()</strong>
              <span>Baseline + local draft diff</span>
            </div>
            <div className={`alpine-panel ${impactWave >= 1 ? 'lit-amber' : ''}`}>
              <small>DIRECT DEPENDENTS</small>
              <strong>{impactPreview?.directDependents.length ?? 2} entities</strong>
              <span>1-hop callers &amp; importers</span>
            </div>
            <div className={`alpine-panel ${impactWave >= 2 ? 'lit-ice' : ''}`}>
              <small>TRANSITIVE DEPENDENTS</small>
              <strong>{impactPreview?.transitiveDependents.length ?? 6} entities</strong>
              <span>Multi-hop downstream flow</span>
            </div>
            <div className={`alpine-panel ${impactWave >= 3 ? 'lit-mint' : ''}`}>
              <small>TESTS &amp; REQUIREMENTS</small>
              <strong>{(impactPreview?.affectedTests.length ?? 1) + (impactPreview?.connectedRequirements.length ?? 1)} linked</strong>
              <span>Recommended review scope</span>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 07 — REQUIREMENT TRACEABILITY */}
      <section id="trace-demo" className="home-section">
        <div className="home-section-inner">
          <div className="home-kicker">07 · REQUIREMENT TRACEABILITY</div>
          <h2>Follow every requirement to its evidence.</h2>
          <div className="home-req-tabs">
            {reqNodes.map((r, i) => (
              <button
                key={r.id}
                type="button"
                className={`btn btn-sm ${selectedReqIdx === i ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setSelectedReqIdx(i)}
              >
                {r.name.split(':')[0]}
              </button>
            ))}
          </div>
          <div className="home-trace-chain">
            <div className="alpine-panel">
              <small>REQUIREMENT</small>
              <strong>{activeReq?.name ?? 'REQ-001'}</strong>
            </div>
            <Icon name="arrowRight" size={16} />
            <div className="alpine-panel">
              <small>IMPLEMENTATION</small>
              <strong>{activeReqTrace.impls[0]?.name ?? 'No direct class/fn link'}</strong>
            </div>
            <Icon name="arrowRight" size={16} />
            <div className="alpine-panel">
              <small>SOURCE FILE</small>
              <strong>{activeReqTrace.files[0]?.name ?? 'Inspect in Traceability'}</strong>
            </div>
            <Icon name="arrowRight" size={16} />
            <div className="alpine-panel">
              <small>TEST</small>
              <strong>{activeReqTrace.tests[0]?.name ?? 'No linked test found'}</strong>
            </div>
            <Icon name="arrowRight" size={16} />
            <div className="alpine-panel">
              <small>DOCUMENTATION</small>
              <strong>{activeReqTrace.docs[0]?.name ?? 'Unlinked in snapshot'}</strong>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 08 — AI ASSISTANT */}
      <section id="ai-demo" className="home-section">
        <div className="home-section-inner">
          <div className="home-kicker">08 · AI ASSISTANT</div>
          <h2>Ask questions about your codebase.</h2>
          <div className="home-two-col">
            <div className="home-pipe-steps">
              {aiQuestions.map((item, idx) => (
                <button
                  key={item.q}
                  type="button"
                  className={`home-pipe-step ${selectedQuestionIdx === idx ? 'active' : ''}`}
                  onClick={() => setSelectedQuestionIdx(idx)}
                >
                  <strong>{item.q}</strong>
                </button>
              ))}
            </div>
            <div className="alpine-panel">
              <div className="home-kicker">GROUNDED RESPONSE (DETERMINISTIC FALLBACK WHEN LLM UNCONFIGURED)</div>
              <p style={{ color: 'var(--text-primary)', lineHeight: 1.6 }}>{aiQuestions[selectedQuestionIdx].summary}</p>
              <div className="home-rel-list">
                {aiQuestions[selectedQuestionIdx].refs.map((refNode) => (
                  <button
                    key={refNode.id}
                    type="button"
                    className="home-rel-row"
                    onClick={() => navigate(`/projects/${activeId}/graph?nodeId=${encodeURIComponent(refNode.id)}`)}
                  >
                    <span className="home-rel-type">{refNode.type}</span>
                    <strong>{refNode.name}</strong>
                    <small>Open →</small>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 09 — PRODUCT ARCHITECTURE */}
      <section id="architecture-demo" className="home-section">
        <div className="home-section-inner">
          <div className="home-kicker">09 · PRODUCT ARCHITECTURE</div>
          <h2>Built for explainable software intelligence.</h2>
          <div className="home-arch-grid">
            {ARCH_COMPONENTS.map((comp) => (
              <button
                key={comp.id}
                type="button"
                className={`alpine-panel home-arch-card ${hoveredArch.id === comp.id ? 'active' : ''}`}
                onMouseEnter={() => setHoveredArch(comp)}
                onClick={() => setHoveredArch(comp)}
              >
                <small>{comp.status}</small>
                <strong>{comp.label}</strong>
              </button>
            ))}
          </div>
          <div className="alpine-panel" style={{ marginTop: 12 }}>
            <strong>{hoveredArch.label}</strong>
            <span style={{ color: 'var(--text-secondary)', fontSize: 13.5 }}>{hoveredArch.desc}</span>
          </div>
        </div>
      </section>

      {/* SECTION 10 — FAQ */}
      <section id="faq" className="home-section">
        <div className="home-section-inner">
          <div className="home-kicker">10 · FREQUENTLY ASKED QUESTIONS</div>
          <h2>Technical answers, straight from the implementation.</h2>
          <div className="home-faq-list">
            {FAQ_ITEMS.map((item, idx) => (
              <div key={item.q} className="alpine-panel home-faq-item">
                <button
                  type="button"
                  aria-expanded={openFaq === idx}
                  className="home-faq-trigger"
                  onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                >
                  <span>{item.q}</span>
                  <Icon name={openFaq === idx ? 'minus' : 'plus'} size={15} />
                </button>
                {openFaq === idx && <p className="home-faq-answer">{item.a}</p>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 11 — FINAL CTA AND FOOTER */}
      <section className="home-section home-final-cta">
        <div className="home-section-inner" style={{ textAlign: 'center', alignItems: 'center', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <h2>Explore your codebase with confidence.</h2>
          <div className="alpine-story-actions" style={{ justifyContent: 'center' }}>
            <button type="button" className="alpine-enter" onClick={() => onNavigateWithTransition(`/projects/${activeId}/graph`)}>
              Explore sample project <Icon name="arrowRight" size={16} />
            </button>
            <button type="button" className="alpine-secondary-cta" onClick={openUpload}>
              Upload repository
            </button>
            <button type="button" className="alpine-secondary-cta" onClick={() => onNavigateWithTransition('/projects')}>
              View existing projects
            </button>
          </div>
        </div>
      </section>

      <footer className="home-footer">
        <div className="home-footer-inner">
          <GraphTraceBrand />
          <div className="home-footer-links">
            <button type="button" onClick={() => navigate('/projects')}>Projects</button>
            <button type="button" onClick={() => navigate(`/projects/${activeId}/graph`)}>Knowledge Graph</button>
            <button type="button" onClick={() => navigate(`/projects/${activeId}/editor`)}>Code Editor</button>
            <button type="button" onClick={() => navigate(`/projects/${activeId}/change-impact`)}>Change Impact</button>
            <a href="https://github.com/omkardeshmukh123/GraphTrace-AI" target="_blank" rel="noreferrer">GitHub</a>
          </div>
          <span className="home-footer-meta">GraphTrace Studio · Software Intelligence Platform</span>
        </div>
      </footer>
    </div>
  );
}
