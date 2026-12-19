import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { GraphNode, GraphView, ProjectSummary } from '../api';
import { GraphTraceBrand } from '../components/GraphTraceBrand';
import { Icon } from '../components/Icon';
import HomeInteractiveSections from '../components/home/HomeInteractiveSections';
import { nodeColor } from '../nodeColors';
import { useTheme } from '../themeStore';
import './Home.css';

interface HeroNodePos {
  node: GraphNode;
  x: number;
  y: number;
  r: number;
  degree: number;
}

const NAV_SECTIONS = [
  ['problem', 'Problem'],
  ['pipeline', 'Pipeline'],
  ['graph-demo', 'Graph'],
  ['code-demo', 'Code'],
  ['impact-demo', 'Impact'],
  ['faq', 'FAQ'],
] as const;

export default function Home({ openUpload, projectRevision }: { openUpload: () => void; projectRevision: number }) {
  const [theme] = useTheme();
  const isChatGpt = theme === 'chatgpt';
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [sampleGraph, setSampleGraph] = useState<GraphView | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [transitioning, setTransitioning] = useState(false);
  const [activeNav, setActiveNav] = useState<string>('');
  const [scrollY, setScrollY] = useState(0);

  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [snowPaused, setSnowPaused] = useState(reduced);
  const snowRef = useRef<HTMLCanvasElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    api.listProjects()
      .then((result) => {
        if (!active) return;
        setProjects(result);
        const preferred = result.find((p) => p.id === 'ecommerce-platform') ?? result.find((p) => p.id === 'demo') ?? result[0];
        if (preferred) {
          void api.getGraph(preferred.id).then((g) => {
            if (active) setSampleGraph(g);
          }).catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [projectRevision]);

  // Parallax + active section tracking
  useEffect(() => {
    const onScroll = () => setScrollY(window.scrollY);
    window.addEventListener('scroll', onScroll, { passive: true });
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActiveNav(e.target.id);
        }
      },
      { threshold: 0.3 }
    );
    for (const [id] of NAV_SECTIONS) {
      const el = document.getElementById(id);
      if (el) obs.observe(el);
    }
    return () => {
      window.removeEventListener('scroll', onScroll);
      obs.disconnect();
    };
  }, []);

  const sampleProject = projects.find((p) => p.id === 'ecommerce-platform') ?? projects.find((p) => p.id === 'demo') ?? projects[0];
  const activeId = sampleProject?.id ?? 'ecommerce-platform';
  const nodeCount = sampleProject?.node_count ?? 144;
  const relCount = sampleProject?.relationship_count ?? 260;

  // Curated interactive subset from real sample repository relationships
  const heroGraph = useMemo(() => {
    const nodes = sampleGraph?.nodes ?? [];
    const rels = sampleGraph?.relationships ?? [];
    if (!nodes.length) return { nodes: [] as HeroNodePos[], edges: [] as Array<{ from: HeroNodePos; to: HeroNodePos; type: string }> };

    const degree = new Map<string, number>();
    for (const r of rels) {
      degree.set(r.source, (degree.get(r.source) ?? 0) + 1);
      degree.set(r.target, (degree.get(r.target) ?? 0) + 1);
    }

    const pickByTypes = (types: string[], limit: number) =>
      nodes
        .filter((n) => types.includes(n.type))
        .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))
        .slice(0, limit);

    const core = pickByTypes(['PROJECT', 'SYSTEM', 'SERVICE'], 2);
    const modules = pickByTypes(['COMPONENT', 'FILE', 'CLASS'], 5);
    const funcs = pickByTypes(['FUNCTION', 'METHOD'], 4);
    const reqs = pickByTypes(['REQUIREMENT'], 3);
    const testsDocs = pickByTypes(['TEST_CASE', 'TEST_FILE', 'DOCUMENT'], 3);

    const chosenMap = new Map<string, GraphNode>();
    for (const n of [...core, ...modules, ...funcs, ...reqs, ...testsDocs]) {
      chosenMap.set(n.id, n);
    }
    const chosen = [...chosenMap.values()];
    const cx = 360;
    const cy = 270;

    const positioned: HeroNodePos[] = chosen.map((node, idx) => {
      if (idx === 0) {
        return { node, x: cx, y: cy, r: 16, degree: degree.get(node.id) ?? 0 };
      }
      const ring = idx <= 6 ? 1 : 2;
      const ringCount = ring === 1 ? Math.min(6, chosen.length - 1) : Math.max(1, chosen.length - 7);
      const idxInRing = ring === 1 ? idx - 1 : idx - 7;
      const angle = (idxInRing * 2 * Math.PI) / ringCount - Math.PI / 2 + (ring === 2 ? 0.25 : 0);
      const rx = ring === 1 ? 158 : 268;
      const ry = ring === 1 ? 118 : 198;
      return {
        node,
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle),
        r: ring === 1 ? 10.5 : 8,
        degree: degree.get(node.id) ?? 0,
      };
    });

    const posMap = new Map(positioned.map((p) => [p.node.id, p]));
    const edges = rels
      .filter((r) => posMap.has(r.source) && posMap.has(r.target) && r.source !== r.target)
      .slice(0, 26)
      .map((r) => ({ from: posMap.get(r.source)!, to: posMap.get(r.target)!, type: r.type }));

    if (edges.length < 4 && positioned.length > 1) {
      for (let i = 1; i < positioned.length; i += 1) {
        edges.push({ from: positioned[0], to: positioned[i], type: 'CONTAINS' });
      }
    }

    return { nodes: positioned, edges };
  }, [sampleGraph]);

  const activeHeroId = hoveredNodeId ?? heroGraph.nodes[0]?.node.id ?? null;
  const hoveredHero = heroGraph.nodes.find((p) => p.node.id === hoveredNodeId) ?? null;

  const navigateWithTransition = (to: string) => {
    if (transitioning) return;
    if (reduced) {
      navigate(to);
      return;
    }
    const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
    setTransitioning(true);
    window.setTimeout(() => {
      if (typeof doc.startViewTransition === 'function') {
        doc.startViewTransition(() => navigate(to));
      } else {
        navigate(to);
      }
    }, 280);
  };

  // Subtle ambient snowfall canvas (pauses when offscreen, hidden, or in ChatGPT monochrome mode)
  useEffect(() => {
    const canvas = snowRef.current;
    if (!canvas || snowPaused || isChatGpt) return;
    const pen = canvas.getContext('2d');
    if (!pen) return;

    let raf = 0;
    let tick = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || window.scrollY > window.innerHeight) return;
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      pen.clearRect(0, 0, w, h);
      pen.fillStyle = '#EDF5FA';
      tick += 0.4;
      for (let i = 1; i < 95; i += 1) {
        pen.globalAlpha = 0.2 + (i % 5) * 0.1;
        pen.beginPath();
        const x = (w * 1.618 * i + tick * 0.25 + 16 * Math.sin(tick * 0.006 + i)) % w;
        const y = (h * 0.75487 * i + tick * (0.38 + (i % 5) * 0.16)) % h;
        pen.arc(x, y, 0.5 + (i % 4) * 0.3, 0, Math.PI * 2);
        pen.fill();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [snowPaused, isChatGpt]);

  return (
    <div className="home-product-page">
      {/* STICKY SINGLE HOMEPAGE NAVIGATION BAR */}
      <header className="alpine-bar">
        <div className="alpine-bar-brand">
          <GraphTraceBrand />
        </div>
        <nav className="alpine-section-nav" aria-label="Homepage sections">
          {NAV_SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className={activeNav === id ? 'active' : ''}>
              {label}
            </a>
          ))}
        </nav>
        <button type="button" className="alpine-navbtn" onClick={() => navigateWithTransition('/projects')}>
          View projects
        </button>
        <button type="button" className="alpine-launch" onClick={() => navigateWithTransition(`/projects/${activeId}`)}>
          Open workspace <Icon name="arrowUpRight" size={15} />
        </button>
      </header>

      {/* SECTION 01 — FULL-VIEWPORT HERO */}
      <section className={`alpine-intro ${transitioning ? 'transitioning' : ''}`}>
        {!isChatGpt && (
          <>
            <div
              className="alpine-scenery"
              style={{
                backgroundImage: `url(${import.meta.env.BASE_URL}alpine-bg.png)`,
                transform: reduced ? 'none' : `translateY(${Math.min(80, scrollY * 0.18)}px) scale(1.04)`,
              }}
            />
            <div className="alpine-shade" />
            <div className="alpine-frost" />
            <canvas ref={snowRef} className="alpine-snow" aria-hidden="true" />
          </>
        )}

        <div className="alpine-stage">
          {/* LEFT ~42%: FROSTED GLASS INTRODUCTION */}
          <div className="alpine-left-pane">
            <div className="alpine-topic">SOFTWARE INTELLIGENCE</div>
            <h1 className="alpine-title" aria-label="GraphTrace">
              <span className="one">GRAPH</span>
              <span className="two">TRACE</span>
            </h1>
            <div className="alpine-copy-block">
              <h2>See how your software connects.</h2>
              <p>
                GraphTrace Studio transforms source code, requirements, tests and documentation into an interactive software knowledge graph.
              </p>
              <div className="alpine-story-actions">
                <button
                  type="button"
                  className="alpine-enter"
                  onClick={() => navigateWithTransition(`/projects/${activeId}/graph`)}
                >
                  <span>Explore sample project</span> <Icon name="arrowRight" size={16} />
                </button>
                <button type="button" className="alpine-secondary-cta" onClick={openUpload}>
                  Upload repository
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT ~58%: INTERACTIVE KNOWLEDGE GRAPH HERO */}
          <div className="alpine-right-graph" aria-label="Interactive repository knowledge graph preview">
            <svg className="alpine-hero-svg" viewBox="0 0 720 540" role="img" aria-label="Sample repository topology">
              {heroGraph.edges.map((e, i) => {
                const isActive = activeHeroId === e.from.node.id || activeHeroId === e.to.node.id;
                return (
                  <line
                    key={`${e.from.node.id}-${e.to.node.id}-${i}`}
                    x1={e.from.x}
                    y1={e.from.y}
                    x2={e.to.x}
                    y2={e.to.y}
                    className={`alpine-hero-edge ${isActive ? 'active' : ''}`}
                  />
                );
              })}
              {heroGraph.nodes.map((item) => {
                const isActive = activeHeroId === item.node.id;
                const fill = isChatGpt
                  ? (isActive ? '#FFFFFF' : item.node.type === 'MODULE' ? '#A3A3A3' : '#525252')
                  : (isActive ? '#FF9857' : nodeColor(item.node.type));
                const shortLabel = item.node.name.includes(':') ? item.node.name.split(':')[0] : item.node.name;
                return (
                  <g
                    key={item.node.id}
                    className="alpine-hero-node"
                    onMouseEnter={() => setHoveredNodeId(item.node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    onClick={() => navigateWithTransition(`/projects/${activeId}/graph?nodeId=${encodeURIComponent(item.node.id)}`)}
                  >
                    {isActive && (
                      <circle cx={item.x} cy={item.y} r={item.r + 7} fill="none" stroke={isChatGpt ? 'rgba(255, 255, 255, 0.45)' : 'rgba(255, 152, 87, 0.45)'} strokeWidth="1.5" />
                    )}
                    <circle
                      cx={item.x}
                      cy={item.y}
                      r={item.r}
                      fill={fill}
                      stroke={isChatGpt ? '#ECECEC' : '#EDF5FA'}
                      strokeOpacity={isActive ? 0.95 : 0.45}
                      strokeWidth={isActive ? 2 : 1}
                    />
                    <text
                      x={item.x}
                      y={item.y + item.r + 15}
                      textAnchor="middle"
                      fill={isActive ? '#FFFFFF' : (isChatGpt ? '#B4B4B4' : '#B9D0E3')}
                      fontSize="11.5"
                      fontFamily="var(--font-mono)"
                    >
                      {shortLabel.length > 22 ? `${shortLabel.slice(0, 21)}…` : shortLabel}
                    </text>
                  </g>
                );
              })}
            </svg>

            {hoveredHero && (
              <div className="alpine-hero-tooltip" role="status">
                <small>{hoveredHero.node.type}</small>
                <strong>{hoveredHero.node.name}</strong> · {hoveredHero.degree} connections (click to inspect)
              </div>
            )}
          </div>
        </div>

        <div className="alpine-base">
          <span>{(sampleProject?.name ?? 'CLOUDSCALE').toUpperCase()} &nbsp; / &nbsp; {nodeCount} ENTITIES · {relCount} LINKS</span>
          <a href="#problem" className="alpine-scroll-cue">Scroll to explore ↓</a>
          {!isChatGpt ? (
            <button type="button" onClick={() => setSnowPaused((p) => !p)}>
              <Icon name={snowPaused ? 'play' : 'pause'} size={13} /> {snowPaused ? 'Resume snow' : 'Pause snow'}
            </button>
          ) : (
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>MONOCHROME MODE</span>
          )}
        </div>
      </section>

      {/* SECTIONS 02–11 */}
      <HomeInteractiveSections
        activeId={activeId}
        sampleProject={sampleProject}
        sampleGraph={sampleGraph}
        openUpload={openUpload}
        onNavigateWithTransition={navigateWithTransition}
      />
    </div>
  );
}
