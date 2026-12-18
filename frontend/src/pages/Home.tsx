import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { ProjectSummary } from '../api';
import { Icon } from '../components/Icon';

export default function Home({ openUpload, projectRevision }: { openUpload: () => void; projectRevision: number }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    api.listProjects()
      .then(result => {
        if (active) setProjects(result);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [projectRevision]);

  const sampleProjectId = projects.find(p => p.id === 'ecommerce-platform')?.id ?? projects.find(p => p.id === 'demo')?.id;

  return (
    <div className="page-container projects-page concept-home">
      {/* 1. Hero Section */}
      <section className="gt-hero">
        <div className="gt-hero-copy">
          <div className="gt-kicker">SOFTWARE INTELLIGENCE, WITH EVIDENCE</div>
          <h1>
            Your system is a graph.
            <span>Now you can see it.</span>
          </h1>
          <p>
            GraphTrace connects requirements, code, tests, and documentation—then gives you a clear path from a question to the evidence in your project.
          </p>
          <div className="actions">
            {sampleProjectId ? (
              <button className="btn gt-btn-primary" onClick={() => navigate(`/projects/${sampleProjectId}/graph`)}>
                Explore the sample project ↗
              </button>
            ) : (
              <button className="btn gt-btn-primary" onClick={openUpload}>
                <Icon name="upload" size={16} />Import project
              </button>
            )}
            <button className="btn btn-secondary" onClick={() => navigate('/projects')}>
              <Icon name="projects" size={16} />View projects
            </button>
            <a className="btn btn-ghost" href="#method">See how it works</a>
          </div>
          <div className="gt-proofline">
            <span><b>01</b> Map artifacts</span>
            <span><b>02</b> Follow relationships</span>
            <span><b>03</b> Verify evidence</span>
          </div>
        </div>

        <div className="gt-hero-visual">
          <div className="gt-product-frame">
            <div className="gt-framebar">
              <div className="gt-dots" aria-hidden="true">
                <i /><i /><i />
                <span>GRAPHTRACE / AUTH SERVICE</span>
              </div>
              <span>SAMPLE GRAPH · 126 NODES</span>
            </div>

            <div className="gt-hero-app">
              <div className="gt-mini-rail" aria-hidden="true">
                <div className="gt-mini-brand">G</div>
                <span className="gt-rail-icon">⌂</span>
                <span className="gt-rail-icon active">◉</span>
                <span className="gt-rail-icon">⤳</span>
                <span className="gt-rail-icon">⌁</span>
                <span className="gt-rail-icon">✳</span>
              </div>

              <div className="gt-hero-map">
                <div className="gt-map-top">
                  <span>TRACE PATH / REQ-014</span>
                  <span className="gt-ready">● GRAPH READY</span>
                </div>
                <div className="gt-map-canvas">
                  <svg viewBox="0 0 570 270" aria-label="Sample requirement trace graph">
                    <defs>
                      <marker id="gt-arrow-hot" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                        <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#58a6ff" />
                      </marker>
                      <marker id="gt-arrow-dim" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                        <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#6e7681" />
                      </marker>
                    </defs>

                    <path d="M 116 92 C 150 92, 165 72, 198 72" fill="none" stroke="#58a6ff" strokeWidth="1.8" markerEnd="url(#gt-arrow-hot)" />
                    <path d="M 294 72 C 330 72, 342 122, 376 122" fill="none" stroke="#58a6ff" strokeWidth="1.8" markerEnd="url(#gt-arrow-hot)" />
                    <path d="M 468 122 C 492 122, 496 68, 480 56" fill="none" stroke="#58a6ff" strokeWidth="1.6" markerEnd="url(#gt-arrow-hot)" />
                    <path d="M 246 96 C 246 138, 222 168, 196 186" fill="none" stroke="#d29922" strokeWidth="1.3" strokeDasharray="4 4" />
                    <path d="M 294 84 C 335 128, 348 188, 376 196" fill="none" stroke="#6e7681" strokeWidth="1.2" markerEnd="url(#gt-arrow-dim)" />
                    <path d="M 422 146 C 422 162, 422 168, 422 176" fill="none" stroke="#6e7681" strokeWidth="1.2" markerEnd="url(#gt-arrow-dim)" />

                    <g transform="translate(22,68)">
                      <rect width="94" height="48" rx="6" fill="#172332" stroke="#6485b1" />
                      <text x="10" y="21" fill="#e6edf3" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight="600">REQ-014</text>
                      <text x="10" y="36" fill="#58a6ff" fontSize="7.5" fontFamily="var(--font-mono)">REQUIREMENT</text>
                    </g>

                    <g transform="translate(198,48)">
                      <rect width="98" height="48" rx="6" fill="#1d2a23" stroke="#5ea889" />
                      <text x="10" y="21" fill="#e6edf3" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight="600">ResetController</text>
                      <text x="10" y="36" fill="#3fb950" fontSize="7.5" fontFamily="var(--font-mono)">API ENDPOINT</text>
                    </g>

                    <g transform="translate(376,98)">
                      <rect width="98" height="48" rx="6" fill="#172332" stroke="#58a6ff" strokeWidth="1.8" />
                      <text x="10" y="21" fill="#e6edf3" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight="600">TokenService</text>
                      <text x="10" y="36" fill="#58a6ff" fontSize="7.5" fontFamily="var(--font-mono)">FUNCTION</text>
                    </g>

                    <g transform="translate(454,18)">
                      <rect width="96" height="44" rx="6" fill="#2b2419" stroke="#a38350" />
                      <text x="10" y="20" fill="#e6edf3" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight="600">test_expiry</text>
                      <text x="10" y="34" fill="#d29922" fontSize="7.5" fontFamily="var(--font-mono)">TEST</text>
                    </g>

                    <g transform="translate(114,186)">
                      <rect width="94" height="46" rx="6" fill="#292132" stroke="#9271a8" />
                      <text x="10" y="20" fill="#e6edf3" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight="600">Auth Guide</text>
                      <text x="10" y="35" fill="#bc8cff" fontSize="7.5" fontFamily="var(--font-mono)">DOCUMENT</text>
                    </g>

                    <g transform="translate(376,176)">
                      <rect width="98" height="46" rx="6" fill="#161b22" stroke="#6e7681" />
                      <text x="10" y="20" fill="#e6edf3" fontSize="9.5" fontFamily="var(--font-mono)" fontWeight="600">TokenStore</text>
                      <text x="10" y="35" fill="#8b949e" fontSize="7.5" fontFamily="var(--font-mono)">CLASS</text>
                    </g>
                  </svg>
                  <div className="gt-map-caption">SELECTED PATH · 3 HOPS · 1 LINK NEEDS REVIEW</div>
                </div>
              </div>

              <aside className="gt-mini-inspector">
                <div className="gt-insp-kicker">SELECTED ENTITY / FUNCTION</div>
                <strong>TokenService</strong>
                <code>src/auth/token_service.py · lines 42–58</code>
                <span className="gt-status-pill">● CANDIDATE LINK</span>
                <div className="gt-insp-block">
                  <span>CONNECTED EVIDENCE</span>
                  <p><b>IMPLEMENTS</b> REQ-014 · Reset token expiry</p>
                  <p><b>TESTED BY</b> test_expiry · line 88</p>
                </div>
                <div className="gt-insp-block">
                  <span>RELATIONSHIP BASIS</span>
                  <p>Static call + matching token flow</p>
                </div>
              </aside>
            </div>
          </div>

          <div className="gt-signal">
            <b>PATH FOUND</b>
            <span>REQ → FUNCTION → TEST</span>
          </div>

          <div className="gt-hero-caption">
            <span>Trace a requirement across your project</span>
            <span>Every line leads somewhere ↗</span>
          </div>
        </div>
      </section>

      {/* 2. 4-Column Value-Prop Metrics Band */}
      <section className="gt-metrics-band" aria-label="Platform pillars">
        <div>
          <strong>One connected model</strong>
          <span>REQUIREMENTS · CODE · TESTS · DOCS</span>
        </div>
        <div>
          <strong>Evidence first</strong>
          <span>PATHS AND SOURCE LOCATIONS</span>
        </div>
        <div>
          <strong>Graph powered</strong>
          <span>EXPLORE BEYOND FILE BOUNDARIES</span>
        </div>
        <div>
          <strong>Honest by design</strong>
          <span>INFERRED LINKS NEED REVIEW</span>
        </div>
      </section>

      {/* 3. How It Works Bento Section */}
      <section id="method" className="gt-section">
        <div className="gt-section-top">
          <div>
            <div className="gt-kicker">A CLEARER WAY TO UNDERSTAND SOFTWARE</div>
            <h2>From scattered artifacts to a traceable system.</h2>
          </div>
          <p>
            Start with the repository. GraphTrace maps the relationships across it, so teams can investigate a requirement or change without losing the path back to source.
          </p>
        </div>

        <div className="gt-story-grid">
          <article className="gt-story-card">
            <div className="gt-card-meta">
              <span>LIVE PRODUCT FLOW / 01</span>
              <span>REQUIREMENT TRACE</span>
            </div>
            <h3>Follow one requirement. See the whole story.</h3>
            <p>
              Move from the original requirement through the implementation and its tests. Inspect each relationship and the source location behind it.
            </p>
            <div className="gt-trace-strip">
              <span className="gt-chip req">REQ-014</span>
              <i>→</i>
              <span className="gt-chip">ResetController</span>
              <i>→</i>
              <span className="gt-chip">TokenService</span>
              <i>→</i>
              <span className="gt-chip test">test_expiry</span>
            </div>
          </article>

          <div className="gt-side-stack">
            <article className="gt-mini-card">
              <div className="gt-card-meta">
                <span>CHANGE REVIEW / 02</span>
                <span>↗</span>
              </div>
              <h3>See what may be connected.</h3>
              <p>
                Use graph paths to find components worth reviewing after a change. Distinguish direct links from inferred candidates.
              </p>
            </article>

            <article className="gt-mini-card">
              <div className="gt-card-meta">
                <span>ASK WITH CONTEXT / 03</span>
                <span>⌘</span>
              </div>
              <h3>Ask a project question. Inspect the answer.</h3>
              <p>
                Retrieve relevant graph evidence, then show the paths and source references used to form an explanation.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* 4. Product Principle Banner */}
      <section id="why" className="gt-principle">
        <p>“The graph is the source of project context. The AI helps explain what the graph and source can support.”</p>
        <span>GRAPHTRACE PRODUCT PRINCIPLE</span>
      </section>
    </div>
  );
}
