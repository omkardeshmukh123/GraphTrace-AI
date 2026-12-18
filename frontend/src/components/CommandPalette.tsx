import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { GraphNode, ProjectSummary } from '../api';
import { sections } from '../navigation';
import { formatTypeLabel } from '../graphLayout';
import { Icon } from './Icon';
import type { IconName } from './Icon';

interface PaletteItem {
  id: string;
  group: 'Navigation' | 'Actions' | 'Entities' | 'Projects';
  label: string;
  meta: string;
  icon: IconName;
  run: () => void;
}

interface Props {
  open: boolean;
  onClose: () => void;
  currentProjectId: string | null;
  projects: ProjectSummary[];
  onOpenUpload: () => void;
}

export default function CommandPalette(props: Props) {
  if (!props.open) return null;
  return <CommandPaletteInner {...props} />;
}

function CommandPaletteInner({ open, onClose, currentProjectId, projects, onOpenUpload }: Props) {
  const [query, setQuery] = useState('');
  const [entities, setEntities] = useState<GraphNode[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const searchProjectId = currentProjectId ?? projects.find((p) => p.id === 'ecommerce-platform')?.id ?? projects[0]?.id ?? null;

  useEffect(() => {
    if (!open || !searchProjectId || !query.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api
        .searchEntities(searchProjectId, query.trim(), controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setEntities(res.entities.slice(0, 14));
        })
        .catch(() => {
          if (!controller.signal.aborted) setEntities([]);
        });
    }, 150);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, searchProjectId, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    // Navigation pages
    list.push({
      id: 'nav-home',
      group: 'Navigation',
      label: 'Home',
      meta: 'Product overview',
      icon: 'overview',
      run: () => navigate('/'),
    });
    list.push({
      id: 'nav-projects',
      group: 'Navigation',
      label: 'Projects',
      meta: 'All analyzed repositories',
      icon: 'projects',
      run: () => navigate('/projects'),
    });

    if (currentProjectId) {
      for (const [icon, title, path] of sections) {
        list.push({
          id: `sec-${icon}`,
          group: 'Navigation',
          label: title,
          meta: currentProjectId,
          icon,
          run: () => navigate(`/projects/${currentProjectId}${path}`),
        });
      }
    }

    // Actions
    list.push({
      id: 'act-upload',
      group: 'Actions',
      label: 'Upload / Import Project',
      meta: 'ZIP archive or ArtifactGraph JSON',
      icon: 'upload',
      run: onOpenUpload,
    });

    // Projects
    for (const p of projects) {
      list.push({
        id: `proj-${p.id}`,
        group: 'Projects',
        label: p.name,
        meta: `${p.node_count} entities · ${p.relationship_count} links`,
        icon: 'graph',
        run: () => navigate(`/projects/${p.id}/graph`),
      });
    }

    // Entities from project search
    if (q) {
      for (const n of entities) {
        list.push({
          id: `ent-${n.id}`,
          group: 'Entities',
          label: n.name,
          meta: `${formatTypeLabel(n.type)}${n.properties?.path ? ` · ${String(n.properties.path)}` : ''}`,
          icon: n.type === 'REQUIREMENT' ? 'traceability' : n.type.startsWith('TEST') ? 'tests' : 'file',
          run: () => navigate(`/projects/${searchProjectId}/graph?nodeId=${encodeURIComponent(n.id)}`),
        });
      }
    }

    if (!q) return list;
    return list.filter(
      (item) =>
        item.group === 'Entities' ||
        item.label.toLowerCase().includes(q) ||
        item.meta.toLowerCase().includes(q)
    );
  }, [query, currentProjectId, searchProjectId, projects, entities, navigate, onOpenUpload]);

  const clampedIdx = Math.min(activeIdx, Math.max(0, items.length - 1));

  const execute = (item?: PaletteItem) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      className="cmd-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx((i) => Math.min(items.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            execute(items[clampedIdx]);
          }
        }}
      >
        <div className="cmd-input-row">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            placeholder="Search files, functions, requirements, tests, pages…"
            aria-label="Command palette search"
          />
          <kbd>ESC</kbd>
        </div>
        <div className="cmd-list" role="listbox">
          {items.length ? (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === clampedIdx}
                className={`cmd-item ${idx === clampedIdx ? 'active' : ''}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => execute(item)}
              >
                <Icon name={item.icon} size={15} />
                <span className="cmd-label">{item.label}</span>
                <span className="cmd-meta">{item.meta}</span>
                <span className="cmd-group">{item.group}</span>
              </button>
            ))
          ) : (
            <div className="cmd-empty">No matching commands or entities.</div>
          )}
        </div>
      </div>
    </div>
  );
}
