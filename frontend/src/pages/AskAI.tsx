import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDown, Copy, Download, Ellipsis, FileSearch, GitFork, Maximize2, Minimize2, Pencil, RefreshCw, SquarePen, ThumbsDown, ThumbsUp } from 'lucide-react';
import { lexer, type Token } from 'marked';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, isDemoMode } from '../api';
import type { EvidenceCitation, GraphNode } from '../api';
import './AskAI.css';

import { restoreChats, type Chat, citedEntity, contextualQuestion, type Turn, type Reply, type Feedback } from '../conversation';

const STARTERS = [
  { label: 'Project overview', question: 'Summarize this project.' },
  { label: 'Trace a requirement', question: 'Which tests and docs support REQ-001?' },
];

export default function AskAI() {
  const { projectId } = useParams();
  const [params] = useSearchParams();
  const initialQuestion = params.get('query') ?? '';
  return projectId ? <EvidenceSearch key={JSON.stringify([projectId, initialQuestion])}
    projectId={projectId} initialQuestion={initialQuestion} /> : null;
}

const readingPanels = '.ask-source-panel, .ask-excerpt, .ask-call-details';

function readingPosition(pane: HTMLElement | null) {
  const panels = Array.from(pane?.querySelectorAll<HTMLDetailsElement>(readingPanels) ?? []);
  const source = pane?.querySelector<HTMLElement>('.ask-drawer[open] [data-selected=true][data-source]');
  const turn = source?.closest<HTMLElement>('.ask-turn')?.dataset.turn;
  return { scroll: pane?.scrollTop, expanded: panels.flatMap((panel, index) => panel.open ? [index] : []),
    citation: turn && source?.dataset.source ? { turn: Number(turn), source: source.dataset.source } : undefined };
}

function EvidenceSearch({ projectId, initialQuestion }: { projectId: string; initialQuestion: string }) {
  const storageKey = `${isDemoMode ? 'graphtrace.demo.ask.v1:' : 'graphtrace.ask.v1:'}${projectId}`;
  const [saved] = useState(() => {
    try { return restoreChats(sessionStorage.getItem(storageKey) ?? '[]'); }
    catch { return []; }
  });
  const [input, setInput] = useState(initialQuestion || saved[0]?.draft || '');
  const [style, setStyle] = useState('');
  const [focusMode, setFocusMode] = useState(() => {
    try { return sessionStorage.getItem('graphtrace.ask.focus') === 'true'; }
    catch { return false; }
  });
  const [paper, setPaper] = useState(() => {
    try { return sessionStorage.getItem('graphtrace.ask.light') === 'true'; }
    catch { return false; }
  });
  const [project, setProject] = useState<Awaited<ReturnType<typeof api.getProject>>>();
  useEffect(() => {
    const closeEvidence = () => document.querySelector<HTMLDialogElement>('.ask-drawer[open]:not(:modal)')?.close();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) closeEvidence();
    };
    const wide = window.matchMedia('(min-width: 1280px)');
    wide.addEventListener('change', closeEvidence);
    document.addEventListener('keydown', onKey);
    return () => {
      wide.removeEventListener('change', closeEvidence);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    api.getProject(projectId, controller.signal).then(setProject).catch(() => setProject(undefined));
    return () => controller.abort();
  }, [projectId]);
  const [turns, setTurns] = useState<Turn[]>(() => saved[0]?.turns ?? []);
  const [title, setTitle] = useState(saved[0]?.title);
  const [others, setOthers] = useState(() => saved.slice(1));
  const [search, setSearch] = useState('');
  const [storageError, setStorageError] = useState(false);

  function switchChat(chat?: Chat, discard = false) {
    setChatVersion(current => current + 1);
    setRevision(undefined);
    stop();
    const current = turns.map(turn => turn.reply || turn.error ? turn : { ...turn, stopped: true });
    const rest = others.filter(item => item !== chat);
    if ((current.length || input.trim()) && !discard) rest.unshift({ title, turns: current, draft: input, ...readingPosition(transcript.current) });
    setOthers(rest);
    setTitle(chat?.title);
    setTurns(chat?.turns ?? []);
    setInput(chat?.draft ?? '');
    selectedRefs.current.clear();
    setStyle('');
    setSearch('');
    restorePosition.current = chat?.scroll;
    restorePanels.current = chat?.expanded;
    restoreCitation.current = chat?.citation;
    followLatest.current = chat?.scroll === undefined;
    editor.current?.focus();
  }
  const activeRequest = useRef<AbortController | null>(null);
  const [chatVersion, setChatVersion] = useState(0);
  const [revision, setRevision] = useState<{ index: number; question: string }>();
  const transcript = useRef<HTMLDivElement>(null);
  const [showJump, setShowJump] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<{ start: number; end: number; term: string }>();
  const [options, setOptions] = useState<GraphNode[]>([]);
  const selectedRefs = useRef(new Map<string, { id: string; term: string }>());
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState('');

  function detectMention(field: HTMLTextAreaElement) {
    const end = field.selectionStart;
    const match = /(?:^|\s)@([\w./:-]{1,200})$/.exec(field.value.slice(0, end));
    setOptions([]);
    setActive(0);
    setNotice('');
    setMention(match && field.selectionEnd === end && !/[\w./:-]/.test(field.value.charAt(end))
      ? { start: end - match[1].length, end, term: match[1] } : undefined);
  }

  useEffect(() => {
    if (!mention || input.slice(mention.start, mention.end) !== mention.term) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.searchEntities(projectId, mention.term, controller.signal);
        if (controller.signal.aborted) return;
        const matches = result.entities.filter(node => {
          const ref = node.properties.reference ?? node.name;
          return typeof ref === 'string' && /^[\w./-]+(?:::[\w.]+)?$/.test(ref)
            && input.length - mention.term.length + ref.length <= 2000;
        }).slice(0, 6);
        setOptions(matches);
        setNotice(matches.length ? '' : 'No matching references');
      } catch {
        if (!controller.signal.aborted) setNotice('Reference search unavailable');
      }
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [mention, input, projectId]);

  function insertReference(node: GraphNode) {
    if (!mention) return;
    const value = String(node.properties.reference ?? node.name);
    selectedRefs.current.set(value, { id: node.id, term: mention.term });
    setInput(input.slice(0, mention.start) + value + input.slice(mention.end));
    setMention(undefined);
    editor.current?.focus();
    const caret = mention.start + value.length;
    requestAnimationFrame(() => editor.current?.setSelectionRange(caret, caret));
  }

  useEffect(() => {
    if (mention && options.length) {
      document.getElementById('ask-option-' + active)?.scrollIntoView({ block: 'nearest' });
    }
  }, [mention, active, options]);
  const restorePosition = useRef(initialQuestion ? undefined : saved[0]?.scroll);
  const restorePanels = useRef(initialQuestion ? undefined : saved[0]?.expanded);
  const restoreCitation = useRef(initialQuestion ? undefined : saved[0]?.citation);
  const followLatest = useRef(Boolean(initialQuestion) || saved[0]?.scroll === undefined);
  const latest = turns.at(-1);
  const loading = Boolean(latest && !latest.reply && !latest.error && !latest.stopped);

  function updateTurn(id: number, change: Partial<Turn>) {
    setTurns(previous => previous.map(turn => turn.id === id ? { ...turn, ...change } : turn));
  }

  async function ask(question: string, retryId?: number, branchAt?: number) {
    question = question.trim();
    if (!question || question.length > 2000 || activeRequest.current || (revision && branchAt === undefined)) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    followLatest.current = true;
    restorePosition.current = undefined;
    const history = turns.slice(0, branchAt);
    const id = retryId ?? (history.at(-1)?.id ?? 0) + 1;
    const contextual = retryId === undefined
      ? contextualQuestion(question, history)
      : contextualQuestion(question, history.filter(turn => turn.id !== retryId));
    const retry = retryId === undefined ? undefined : turns.find(turn => turn.id === retryId);
    const resolvedQuestion = retry && !retry.stale ? retry.resolvedQuestion ?? question
      : style && contextual.length + style.length <= 2000 ? contextual.replace(/[.?!]+$/, '') + style : contextual;
    if (retryId !== undefined) updateTurn(id, { error: undefined, stopped: false, stale: false, resolvedQuestion });
    else {
      if (branchAt !== undefined) {
        setOthers(previous => [{ title, turns }, ...previous]);
        setTitle('Revision · ' + question.slice(0, 64));
        setRevision(undefined);
      } else setInput('');
      setTurns([...history, { id, question, resolvedQuestion }]);
    }
    try {
      for (const [ref, selected] of selectedRefs.current) {
        if (!resolvedQuestion.includes('@' + ref)) continue;
        const snapshot = await api.searchEntities(projectId, selected.term, controller.signal);
        if (controller.signal.aborted) return;
        const matches = snapshot.entities.filter(node => (node.properties.reference ?? node.name) === ref);
        if (matches.length !== 1 || matches[0].id !== selected.id) {
          throw new Error('This selection no longer matches the snapshot. Edit the question and select the reference again.');
        }
      }
      const reply = await api.askProject(projectId, resolvedQuestion, controller.signal);
      if (!controller.signal.aborted) updateTurn(id, { reply });
    } catch (reason) {
      if (!controller.signal.aborted) {
        updateTurn(id, { error: reason instanceof Error ? reason.message : 'Could not load evidence.' });
      }
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  }

  function stop() {
    activeRequest.current?.abort();
    activeRequest.current = null;
    if (latest && loading) updateTurn(latest.id, { stopped: true });
  }

  useEffect(() => () => activeRequest.current?.abort(), []);
  useLayoutEffect(() => {
    const pane = transcript.current;
    const expanded = restorePanels.current;
    if (pane && expanded) {
      const open = new Set(expanded);
      pane.querySelectorAll<HTMLDetailsElement>(readingPanels).forEach((panel, i) => { panel.open = open.has(i); });
      restorePanels.current = undefined;
    }
    const citation = restoreCitation.current;
    if (pane && citation) {
      // Resolve only an existing source button. Never navigate to a stored URL.
      const button = Array.from(pane.querySelectorAll<HTMLButtonElement>('button.ask-citation')).find(item =>
        item.dataset.citation === citation.source && item.closest<HTMLElement>('.ask-turn')?.dataset.turn === String(citation.turn));
      if (!button) return;
      const frame = requestAnimationFrame(() => {
        restoreCitation.current = undefined;
        button.focus({preventScroll:true});
        button.click();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [chatVersion]);
  useEffect(() => {
    try {
      const chats = [{ title, turns, draft: input, ...readingPosition(transcript.current) }, ...others];
      if (turns.length || others.length || input) sessionStorage.setItem(storageKey, JSON.stringify(chats));
      else sessionStorage.removeItem(storageKey);
    } catch {
      const timer = window.setTimeout(() => setStorageError(true), 0);
      return () => window.clearTimeout(timer);
    }
  }, [storageKey, turns, title, others, input]);
  useEffect(() => {
    const pane = transcript.current;
    if (pane && restorePosition.current !== undefined) {
      pane.scrollTo({top: restorePosition.current});
    } else if (pane && followLatest.current) {
      // Long answers open at their question instead of skipping straight to the sources.
      const latestTurn = pane.querySelector<HTMLElement>('.ask-turn:last-child');
      if (latestTurn) pane.scrollTo({top: Math.max(0, latestTurn.offsetTop - 24)});
    }
    function trackScroll() {
      if (!pane) return;
      restorePosition.current = undefined;
      followLatest.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 100;
    }
    if (!pane) return;
    const updateJump = () => setShowJump(turns.length > 0 && pane.scrollHeight - pane.scrollTop - pane.clientHeight > 32);
    const resize = new ResizeObserver(updateJump);
    resize.observe(pane);
    if (pane.firstElementChild) resize.observe(pane.firstElementChild);
    pane.addEventListener('scroll', trackScroll);
    pane.addEventListener('scroll', updateJump);
    return () => {
      resize.disconnect();
      pane.removeEventListener('scroll', trackScroll);
      pane.removeEventListener('scroll', updateJump);
    };
  }, [turns]);

  useLayoutEffect(() => {
    const pane = transcript.current;
    function remember() {
      try {
        const chats = restoreChats(sessionStorage.getItem(storageKey) ?? '[]');
        if (chats.length) {
          Object.assign(chats[0], readingPosition(pane));
          sessionStorage.setItem(storageKey, JSON.stringify(chats));
        }
      } catch { /* The regular draft writer reports storage failures. */ }
    }
    window.addEventListener('pagehide', remember);
    return () => {
      window.removeEventListener('pagehide', remember);
      remember();
    };
  }, [storageKey]);

  return <section className="ask-workspace" data-focus={focusMode} data-paper={paper} aria-labelledby="ask-title">
    <header className="ask-toolbar">
      <div className="ask-identity">
        <h1 id="ask-title"><GitFork aria-hidden="true" size={17} />GraphTrace Assistant</h1>
        <small title={project?.git_revision?.commit ?? projectId}>
          <span>{project?.name ?? projectId}</span>
          <code>{project?.git_revision?.commit.slice(0, 9) ?? 'Snapshot ' + projectId.slice(0, 8)}</code>
        </small>
      </div>
      {project && <small className="ask-connection">{isDemoMode ? 'Demo' : 'Project connected'}</small>}
      <button className="ask-new ask-focus" type="button" aria-label="Focus mode" aria-pressed={focusMode}
        title={focusMode ? 'Restore navigation' : 'Focus mode'} onClick={() => {
          setFocusMode(!focusMode);
          try { sessionStorage.setItem('graphtrace.ask.focus', String(!focusMode)); }
          catch { setStorageError(true); }
        }}>
        {focusMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </button>
      <button className="ask-new ask-palette" type="button" aria-pressed={paper} aria-label="Light reading mode"
        title={paper ? 'Use project theme' : 'Light reading mode'} onClick={() => {
          setPaper(!paper);
          try { sessionStorage.setItem('graphtrace.ask.light', String(!paper)); }
          catch { setStorageError(true); }
        }}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
          <circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" />
        </svg>
      </button>
      <details className="ask-history" onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}>
        <summary aria-label="History" title="History"><Ellipsis aria-hidden="true" size={20} /></summary>
        <div>
          <small>Saved in this tab for this project until the session ends.</small>
          <input type="search" aria-label="Search conversations" placeholder="Search questions" value={search}
            onChange={event => setSearch(event.target.value)} />
          {turns.length > 0 && <form onSubmit={event => {
            event.preventDefault();
            setTitle(String(new FormData(event.currentTarget).get('title')).trim() || undefined);
          }}>
            <input name="title" key={String(latest?.id) + String(title)} aria-label="Conversation title"
              defaultValue={title ?? turns[0].question.slice(0, 64)} maxLength={100} />
            <button type="submit">Rename</button>
          </form>}
          {others.map((chat, index) => {
            const label = chat.title ?? (chat.turns[0]?.question ?? chat.draft ?? 'Draft').slice(0, 64);
            if (![label, chat.draft ?? '', ...chat.turns.map(turn => turn.question), ...chat.turns.map(turn => turn.feedback?.note ?? ''),
                ...chat.turns.flatMap(turn => turn.reply?.answer.status === 'generated'
                  ? turn.reply.answer.claims.map(claim => claim.text) : [])].some(value =>
              value.toLowerCase().includes(search.trim().toLowerCase()))) return null;
            return <div key={index}>
              <button onClick={event => {
                event.currentTarget.closest('details')!.open = false;
                switchChat(chat);
              }}>{label}</button>
              <button aria-label={'Delete ' + label} onClick={() => {
                if (window.confirm('Delete this conversation?')) setOthers(others.filter(item => item !== chat));
              }}>Delete</button>
            </div>;
          })}
          {turns.length > 0 && <button onClick={() => {
            if (window.confirm('Delete this conversation?')) switchChat(undefined, true);
          }}>Delete current conversation</button>}
        </div>
      </details>
      {(turns.length > 0 || input.trim().length > 0) && <button type="button" className="ask-new ask-create" aria-label="New conversation" title="New conversation" onClick={event => {
        event.currentTarget.parentElement?.querySelector('details')?.removeAttribute('open');
        switchChat();
      }}><SquarePen size={17} aria-hidden="true" /></button>}
    </header>
    <div className="ask-transcript" ref={transcript}>
      {turns.length === 0 ? <div className="ask-welcome">
        <div className="ask-mark" aria-hidden="true"><SparkIcon /></div>
        <h2>Ask GraphTrace</h2>
        <p>Explore this project’s architecture, requirements, tests, and documentation.</p>
        <div className="ask-starters">
          {STARTERS.map(starter => <button type="button" key={starter.label} onClick={() => {
            setInput(starter.question);
            editor.current?.focus();
          }}>{starter.label}<span aria-hidden="true">↗</span></button>)}
        </div>
      </div> : <ol className="ask-turns" key={chatVersion} aria-label="Questions and answers">
        {turns.map((turn, index) => <li className="ask-turn" data-turn={turn.id} key={turn.id}>
          <div className="ask-question"><span className="ask-sr-only">You</span>{turn.question}</div>
          {revision?.index === index ? <form className="ask-revision" onSubmit={event => {
            event.preventDefault();
            void ask(revision.question, undefined, index);
          }}>
            <textarea autoFocus aria-label="Revised question" maxLength={2000} value={revision.question}
              onChange={event => setRevision({ index, question: event.target.value })} />
            <small>Sending starts a separate chat. Find the original in History.</small>
            <button type="button" onClick={() => setRevision(undefined)}>Cancel</button>
            <button disabled={loading || !revision.question.trim()}>Send revision</button>
          </form> : !loading && <button className="ask-action ask-edit" aria-label="Edit question" title="Edit question" disabled={Boolean(input || revision)}
            onClick={() => setRevision({ index, question: turn.question })}><Pencil size={15} aria-hidden="true" /></button>}
          <div className="ask-reply">
            <div className="ask-reply-body" role="group" aria-label="Assistant response">
              {turn.stale && <p role="status">Earlier mapping version. Ask again to check current evidence.</p>}
              {turn.resolvedQuestion && turn.resolvedQuestion !== turn.question &&
                <p role="status">Using context: {turn.resolvedQuestion}</p>}
              {turn.reply ? <EvidenceReply projectId={projectId} submitted={turn.resolvedQuestion ?? turn.question}
                onClarify={!turn.stale && turn.id === latest?.id && !input.trim() && !revision ? draft => {
                  setInput(draft);
                  editor.current?.focus();
                } : undefined} {...turn.reply}>
                {!turn.stale && <AnswerFeedback key={chatVersion} value={turn.feedback}
                  save={feedback => {
                    const evidence = turn.reply?.evidence;
                    const category = evidence?.status === 'resolved'
                      ? evidence.highlight_title ?? evidence.inventory ?? evidence.entity.type
                      : evidence?.status;
                    updateTurn(turn.id, { feedback: feedback && { ...feedback, category,
                      snapshot: project?.git_revision?.commit ?? projectId } });
                  }} />}
                {!loading && !revision && !input && <button className="ask-action" aria-label="Regenerate" title="Regenerate"
                  onClick={() => void ask(turn.question, undefined, index)}><RefreshCw /></button>}
              </EvidenceReply>
                : turn.error ? <p role="alert" className="ask-status">{turn.error}</p>
                  : turn.stopped ? <p className="ask-status">Stopped waiting for this answer.</p>
                    : <p role="status" className="ask-status">Looking for project evidence…</p>}
              {turn.id === latest?.id && !revision && (turn.error || turn.stopped) && <button
                className="ask-new" type="button" onClick={() => void ask(turn.question, turn.id)}>Retry</button>}
            </div>
          </div>
        </li>)}
      </ol>}
    </div>
    <footer className="ask-footer">
      {showJump && <button type="button" className="ask-jump" aria-label="Jump to latest" title="Jump to latest"
        onClick={() => {
          const pane = transcript.current;
          if (pane) pane.scrollTo({top:pane.scrollHeight});
          editor.current?.focus({preventScroll:true});
        }}><ArrowDown size={17} /></button>}
      <form className="ask-composer" onSubmit={event => {
        event.preventDefault();
        void ask(input);
      }}>
        <label className="ask-sr-only" htmlFor="evidence-question">Ask about this project</label>
        {mention && <div className="ask-mentions">
          {notice && <small role="status">{notice}</small>}
          <div id="ask-options" role="listbox" aria-label="Project references">
            {options.map((node, index) => <button key={node.id} type="button" role="option"
              aria-selected={active === index} id={'ask-option-' + index} tabIndex={-1}
              onMouseDown={event => event.preventDefault()} onClick={() => insertReference(node)}>
              {node.name} <small>{node.type} · {String(node.properties.reference ?? node.properties.path ?? node.name)}</small>
              {node.properties.path && !String(node.properties.reference ?? '').includes(String(node.properties.path))
                ? <small>{String(node.properties.path)}</small> : null}
            </button>)}
          </div>
        </div>}
        <textarea id="evidence-question" disabled={Boolean(revision)} ref={editor} rows={1} maxLength={2000}
          aria-autocomplete="list" aria-controls={mention ? 'ask-options' : undefined}
          aria-activedescendant={mention && options.length ? 'ask-option-' + active : undefined}
          onBlur={() => setMention(undefined)}
          onClick={event => detectMention(event.currentTarget)}
          placeholder="Ask anything about your project…" value={input} onChange={event => {
            setInput(event.target.value);
            detectMention(event.currentTarget);
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) setMention(undefined);
            if (mention && event.key === 'Escape') {
              event.preventDefault();
              setMention(undefined);
              return;
            }
            if (mention && options.length && ['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key) && !event.shiftKey) {
              event.preventDefault();
              if (event.key === 'Enter') insertReference(options[active]);
              else setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
              return;
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void ask(input);
            }
          }} />
        <div className="ask-tools">
          <details onKeyDown={event => {
            if (event.key === 'Escape') {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
            <summary aria-label="Question starters" title="Question starters">+</summary>
            <div>{STARTERS.map(starter => <button key={starter.label} type="button" onClick={event => {
              event.currentTarget.closest('details')!.open = false;
              setInput(starter.question);
              editor.current?.focus();
            }}>{starter.label}</button>)}</div>
          </details>
          <button type="button" aria-label="Mention project entity" title="Mention project entity"
            disabled={input.length > 1998 || Boolean(revision)} onClick={() => {
              const field = editor.current;
              if (!field) return;
              const at = field.selectionStart;
              const prefix = at && !/\s/.test(input[at - 1]) ? ' @' : '@';
              setInput(input.slice(0, at) + prefix + input.slice(field.selectionEnd));
              field.focus();
              requestAnimationFrame(() => field.setSelectionRange(at + prefix.length, at + prefix.length));
            }}>@</button>
          <label><span className="ask-sr-only">Explanation style</span>
            <select value={style} onChange={event => setStyle(event.target.value)} disabled={loading || Boolean(revision)}>
              <option value="">Auto mode</option>
              <option value=" in simple terms">Simple</option>
              <option value=" in detail">Technical</option>
            </select>
          </label>
        </div>
        {loading ? <button className="ask-send" type="button" aria-label="Stop waiting" title="Stop waiting" onClick={stop}>
          <svg aria-hidden="true" viewBox="0 0 20 20"><rect x="6" y="6" width="8" height="8" rx="1" fill="currentColor" /></svg>
        </button> : <button className="ask-send" type="submit" aria-label="Send question" title="Send question" disabled={!input.trim()}>
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round"><path d="M10 15V5m-4 4 4-4 4 4" /></svg>
        </button>}
      </form>
      {storageError && <p role="alert">Chat storage unavailable. New changes may be lost on reload.</p>}
    </footer>
  </section>;
}

const relationshipLabels: Record<string, string> = {
  CALLS: 'calls', DEPENDS_ON: 'handled by', CONTAINS: 'contains',
  IMPORTS: 'imports', USES: 'uses', EXPOSES: 'exposes', COMMUNICATES_WITH: 'communicates with',
}

function ProjectDiagram({ projectId, title, rows }: {
  projectId: string; title: string; rows: EvidenceCitation[]
}) {
  const layout = title === 'Project architecture';
  const paths = rows.filter(row => row.edge_types?.length &&
    row.graph_path.length === row.edge_types.length + 1);
  const lines = layout ? paths : paths.slice(-1);
  if (!lines.length) return <p role="status">No connected path was indexed for this diagram.</p>;
  return <figure className="ask-workflow ask-diagram" aria-label={title}>
    <figcaption>{layout ? 'Architecture' : 'Example workflow'}
      <span>{layout ? 'Indexed relationships' : 'Static call path'}</span>
    </figcaption>
    {lines.map(row => <ol className={layout ? 'ask-relation' : 'ask-sequence'} key={row.id}>
      {row.graph_path.map((node, index) => {
        const kind = row.edge_types?.[index];
        const source = rows.find(item => item.id === node.id);
        return <li key={node.id}>
          <Link state={{project:projectId, nodes:row.graph_path, types:row.edge_types}}
            to={'/projects/' + projectId + '/graph?nodeId=' + encodeURIComponent(node.id)}>{node.name}</Link>
          {!layout && source?.path && <small>{source.path}{source.line_start ? ':' + source.line_start : ''}</small>}
          {kind && <small className="ask-connector">{relationshipLabels[kind] ?? kind}</small>}
        </li>;
      })}
    </ol>)}
  </figure>;
}

function ImplementationPath({ projectId, rows }: { projectId: string; rows: EvidenceCitation[] }) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const paths = rows.filter(row => row.edge_types?.[0] === 'DEPENDS_ON'
    && row.graph_path.length === row.edge_types.length + 1
    && row.graph_path.every(step => byId.has(step.id)));
  const submission = paths.find(row => /\b(?:submit|enqueue|delay)\(/.test(row.excerpt));
  const chosen = submission ?? paths.find(row => /\.(save|persist|commit)\(/.test(row.excerpt))
    ?? paths.at(-1);
  if (!chosen) return null;
  const handler = chosen.graph_path[1];
  const graphUrl = (id: string) => '/projects/' + projectId + '/graph?nodeId=' + encodeURIComponent(id);
  return <section className="ask-workflow" aria-label="Implementation path">
    <h3>Implementation path</h3>
    <ol>
      {chosen.graph_path.map((step, index) => {
        const source = byId.get(step.id)!;
        const query = new URLSearchParams({nodeId: step.id});
        if (source.line_start) query.set('line', String(source.line_start));
        return <li key={step.id}>
          <Link state={{project:projectId, nodes:chosen.graph_path, types:chosen.edge_types}} to={graphUrl(step.id)}>{step.name}</Link>
          {source.path && source.excerpt && <Link className="ask-location" to={'/projects/' + projectId + '/editor?' + query}>
            {source.path}{source.line_start ? ':' + source.line_start : ''}
          </Link>}
          {index < chosen.graph_path.length - 1 && <small>↓ {index === 0 ? 'handled by' : 'calls'}</small>}
        </li>;
      })}
    </ol>
    {submission && <p>Callback submission appears in the source. The stored path ends here.</p>}
    <Link className="ask-path-link" state={{project:projectId, nodes:chosen.graph_path, types:chosen.edge_types}} to={graphUrl(handler.id)}>Explore graph path <span aria-hidden="true">→</span></Link>
  </section>;
}

function SparkIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2.5 14.2 9.8 21.5 12l-7.3 2.2L12 21.5l-2.2-7.3L2.5 12l7.3-2.2L12 2.5Z" />
    <path d="M19 3v4m-2-2h4" />
  </svg>;
}

function EvidenceReply({ children, projectId, submitted, evidence: result, answer, onClarify }: Reply & {
  children: React.ReactNode; projectId: string; submitted: string; onClarify?: (draft: string) => void;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const graphLink = (id: string) => `/projects/${projectId}/graph?nodeId=${encodeURIComponent(id)}`;
  const overview = result?.status === 'resolved' ? result.overview : undefined;
  const claims = answer?.status === 'generated' ? answer.claims : [];
  const sources: (GraphNode | EvidenceCitation)[] = [];
  if (result?.status === 'resolved') {
    const related = [...result.implementations, ...result.tests, ...result.documents, ...(result.highlights ?? [])];
    // Preserve a more specific retained passage (for example a storage handoff).
    const needsSource = claims.some(claim => claim.citations.includes(result.entity.id)) &&
      !related.some(item => item.id === result.entity.id);
    sources.push((needsSource && citedEntity(result.entity)) || result.entity, ...related);
  }
  const rows = [...new Map(sources.filter((item): item is EvidenceCitation => 'graph_path' in item)
    .map(item => [item.id, item])).values()];
  const workflow = result?.status === 'resolved' && result.highlight_title === 'Upload route and static calls';
  // Only collapse repeated static call chains. Keep handoff warnings and evidence limits in view.
  const supporting = new Set<number>();
  if (workflow && answer?.status === 'generated' && answer.model === 'Static graph') {
    claims.forEach((claim, index) => {
      const row = result.highlights?.find(item => item.id === claim.citations[0]);
      if (row?.edge_types?.at(-1) !== 'CALLS' || claim.citations.length !== 1) return;
      const route = row.graph_path.slice(1).map(step => step.name).join(' \u2192 ') + '.';
      if (claim.text === route || claim.text.startsWith(route + ' The excerpt contains ')) supporting.add(index);
    });
  }

  const renderClaim = (claim: typeof claims[number], index: number) =>
    <div key={index}>
      <AnswerText text={claim.text} />
      {' '}{[...new Set(claim.citations)].map(id => {
        const title = sources.find(item => item.id === id)?.name ?? 'Evidence';
        return <button key={id} type="button" className="ask-citation" data-citation={id} onClick={() => inspectCitation(id)} title={title}
          aria-label={`Source ${citationNumbers.get(id)} · ${title}`}>[{citationNumbers.get(id)}]</button>;
      })}
    </div>;

  const opener = useRef<HTMLElement | null>(null);
  const [filter, setFilter] = useState('');
  const [selectedSource, setSelectedSource] = useState<string>();
  const query = filter.trim().toLowerCase();
  const matches = (name: string, path = '') => !query || (name + ' ' + path).toLowerCase().includes(query);
  const matchingRows = rows.filter(item => matches(item.name, item.path ?? ''));
  function openEvidence() {
    const panel = drawer.current;
    if (!panel) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (panel.open) return;
    panel.closest('.ask-workspace')?.querySelector<HTMLDialogElement>('.ask-drawer[open]')?.close();
    if (window.matchMedia('(min-width: 1280px)').matches) panel.show();
    else panel.showModal();
    panel.scrollTo({top:0});
  }

  function inspectCitation(id: string) {
    const panel = drawer.current;
    if (!panel) return;
    openEvidence();
    // Reveal the cited row before moving keyboard focus, even after a search.
    flushSync(() => {
      setFilter('');
      setSelectedSource(id);
    });
    const article = Array.from(panel.querySelectorAll('article')).find(item => item.dataset.source === id);
    if (!article) return;
    const details = article.querySelector('details');
    if (details) details.open = true;
    article.focus({preventScroll:true});
    article.scrollIntoView({block:'center'});
  }
  const citationNumbers = new Map(
    [...new Set(answer?.status === 'generated' ? answer.claims.flatMap(claim => claim.citations) : [])]
      .map((id, index) => [id, index + 1]),
  );
  const entityOnly = result?.status === 'resolved' && citationNumbers.has(result.entity.id)
    && !rows.some(row => row.id === result.entity.id);
  const showEntity = entityOnly && matches(result.entity.name);
  const matchCount = matchingRows.length + Number(showEntity);
  const download = (content: string, name: string, type: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const responseMarkdown = () => {
    const lines = ['# GraphTrace Studio response', '', '## Question', '', submitted, '', '## Answer', ''];
    if (answer.status === 'generated') {
      lines.push(...answer.claims.map(claim => {
        const references = [...new Set(claim.citations)].map(id => `[${citationNumbers.get(id)}]`).join(' ');
        return [claim.text, references].filter(Boolean).join(' ');
      }));
    } else {
      lines.push(`Answer status: ${answer.status.replaceAll('_', ' ')}`);
      if (result.status === 'resolved') {
        lines.push('', `Matched entity: ${result.entity.name}`);
        if (overview) lines.push(`Snapshot: ${overview.node_count} entities, ${overview.relationship_count} relationships.`);
      } else if (result.status === 'ambiguous') {
        lines.push('', 'Matching entities:', ...result.candidates.map(node => `- ${node.name}`));
      } else {
        lines.push('', 'No matching entity.');
      }
    }
    if (sources.length) {
      lines.push('', '## Sources');
      for (const item of new Map(sources.map(source => [source.id, source])).values()) {
        const number = citationNumbers.get(item.id);
        lines.push('', `### ${number === undefined ? '' : `[${number}] `}${item.name}`);
        if ('graph_path' in item) {
          if (item.path) {
            const range = [item.line_start, item.line_end].filter(line => line != null).join('–');
            lines.push(`Source: ${item.path}${range ? `:${range}` : ''}`);
          }
          if (item.graph_path.length > 1) lines.push(pathLabel(item));
          if (item.excerpt) lines.push('', ...item.excerpt.split('\n').map(line => `> ${line}`));
        }
      }
    }
    return lines.join('\n') + '\n';
  };
  const overviewStats = overview ? [
    ['Components', overview.counts.COMPONENT ?? 0],
    ['Requirements', overview.counts.REQUIREMENT ?? 0],
    ['Static test definitions', overview.counts.TEST_CASE ?? 0],
    ['Documents', overview.counts.DOCUMENT ?? 0],
  ].filter(([, count]) => Number(count) > 0) : [];
  const pathLabel = (item: EvidenceCitation) => item.graph_path.map((step, index) => {
    if (!index) return step.name;
    const edge = item.edge_types?.[index - 1];
    return (edge ? ' -[' + edge + ']\u2192 ' : ' \u2192 ') + step.name;
  }).join('');
  const evidenceGroup = (title: string, evidence: EvidenceCitation[], empty: string) =>
    <section className="ask-evidence-group">
      <h3>{title}</h3>
      {evidence.length === 0 && <p>{empty}</p>}
      {evidence.map(item => <article key={item.id}>
        <Link to={graphLink(item.id)}>{item.name}</Link>
        {item.path && <p><code>{item.path}{item.line_start ? `:${item.line_start}` : ''}
          {item.line_end && item.line_end !== item.line_start ? `–${item.line_end}` : ''}</code></p>}
        {item.graph_path.length > 1 && <p>{pathLabel(item)}</p>}
        {item.excerpt && <details className="ask-excerpt">
          <summary>View excerpt</summary>
          {item.path && <Link className="ask-location" to={'/projects/' + projectId + '/editor?' +
            new URLSearchParams({nodeId: item.id, line: String(item.line_start ?? 1)})}>Open in editor</Link>}
          <pre>{item.excerpt}</pre>
          <CopyText label="Copy excerpt" content={() => item.excerpt} />
        </details>}
      </article>)}
    </section>;

  return <>
    {result?.status === 'no_entity' && (/\bcompare\b/i.test(submitted)
      ? <section className="ask-evidence-group">
          <p role="status">I couldn't match every subject. Use two or three distinct technology names from this snapshot.</p>
          {onClarify && <button type="button" className="ask-new"
            onClick={() => onClarify('List the technologies in this project')}>Draft technology lookup</button>}
        </section>
      : <p role="status">I could not find evidence for that in this snapshot. Which feature or part of the project should I check?</p>)}
    {result?.status === 'ambiguous' && <section className="ask-evidence-group">
      <h2>Which one do you mean?</h2>
      <p>I found several matches. Use a name and its file path to narrow the question.</p>
      <ul>{result.candidates.map(node => {
        const reference = String(node.properties.reference ?? node.name);
        const route = node.type === 'API_ENDPOINT' && /^(?:PUT|POST) \/[\w./{}-]+$/.test(node.name);
        const symbol = ['FUNCTION', 'METHOD'].includes(node.type) && /^[\w./-]+::[\w.]+$/.test(reference);
        const choice = route ? 'upload handler on ' + node.name : '@' + reference;
        const draft = submitted.replace(/\b(?:the |this |that )?(?:zip )?upload handler\b/i, () => choice);
        return <li key={node.id}>
          <Link to={graphLink(node.id)}>{reference}</Link>
          {onClarify && (route || symbol) && draft !== submitted && draft.length <= 2000 &&
            <button type="button" className="ask-new" aria-label={'Use ' + reference}
              onClick={() => onClarify(draft)}>Use {node.name}</button>}
        </li>;
      })}</ul>
    </section>}
    {result?.status === 'resolved' && <section className="ask-evidence" aria-label="Graph evidence">
      {answer?.status !== 'generated' && <h2><Link to={graphLink(result.entity.id)}>{result.entity.name}</Link></h2>}
      {answer?.status === 'generated' && <section aria-label="AI answer">
        <div className="ask-answer">
          {claims.map((claim, index) => supporting.has(index) ? null : renderClaim(claim, index))}
        </div>
      </section>}
      {answer?.status === 'missing_key' && <p role="status">Set GRAPHTRACE_OPENAI_API_KEY on the backend to use OpenAI.</p>}
      {answer?.status === 'provider_unavailable' && <p role="status">The selected AI provider could not return an answer. You can still open the project evidence.</p>}
      {answer?.status === 'provider_busy' && <p role="status">The AI provider queue is full. Try again shortly.</p>}
      {answer?.status === 'provider_timeout' && <p role="status">The AI provider timed out. You can still open the project evidence.</p>}
      {answer?.status === 'provider_rejected' && <p role="status">The AI provider rejected the request. Check the configured model and credentials.</p>}
      {answer?.status === 'invalid_output' && <p role="status">The AI provider returned an invalid answer. You can still open the project evidence.</p>}
      {answer?.status === 'invalid_citations' && <p role="status">The answer cited evidence outside these results. Open Sources and graph details to review the retrieved evidence.</p>}
      {answer?.status === 'insufficient_evidence' && <p role="status">The retrieved evidence was insufficient to answer this question.</p>}
      {workflow && <ImplementationPath projectId={projectId} rows={result.highlights ?? []} />}
      {(result.highlight_title === 'Project workflow' || result.highlight_title === 'Project architecture') &&
        <ProjectDiagram projectId={projectId} title={result.highlight_title}
          rows={result.highlight_title === 'Project workflow' ? result.implementations : result.highlights ?? []} />}
      {supporting.size > 0 && <details className="ask-call-details">
        <summary>View {supporting.size} cited {supporting.size === 1 ? 'call' : 'calls'}</summary>
        <div className="ask-answer">
          {claims.map((claim, index) => supporting.has(index) ? renderClaim(claim, index) : null)}
        </div>
      </details>}
      <dialog ref={drawer} className="ask-drawer" aria-label="Project evidence" onClose={() => {
        setFilter('');
        setSelectedSource(undefined);
        if (!document.querySelector('.ask-drawer[open]')) opener.current?.focus({preventScroll:true});
      }}>
        <header>
          <strong>Project evidence</strong>
          <button className="ask-action" onClick={() => {
            drawer.current?.close();
            opener.current?.closest('.ask-turn')?.scrollIntoView({block:'start'});
          }}>Back to answer</button>
          <button className="ask-new" onClick={() => drawer.current?.close()}>Close</button>
          <div className="ask-filter">
            <FileSearch size={16} aria-hidden="true" />
            <input type="search" aria-label="Filter evidence" placeholder="Find a file or symbol" value={filter}
              onChange={event => {
                setFilter(event.target.value);
                drawer.current?.scrollTo({top:0});
              }} />
            {filter && <button className="ask-action" onClick={() => setFilter('')}>Clear filter</button>}
          </div>
        </header>
        <p>{submitted}</p>
        <Link to={graphLink(result.entity.id)}>Explore {result.entity.name} in the graph</Link>
        <p>{rows.length} retained results · {result.retrieval_mode ?? 'Graph lookup'}</p>
        {result.truncated && <p>Some evidence was omitted to fit the request budget.</p>}
        {result.test_status && <p>Test mapping: {result.test_status.replaceAll('_',' ')}</p>}
        {result.documentation_status && <p>Documentation mapping: {result.documentation_status.replaceAll('_',' ')}</p>}
        {answer?.usage && <details><summary>Reported token usage</summary>
          {Object.entries(answer.usage).map(([label,count]) =>
            <p key={label}>{label.replaceAll('_',' ')}: {count ?? 'unknown'}</p>)}
        </details>}
        <button className="ask-action" type="button"
          onClick={() => download(JSON.stringify(result, null, 2),'graphtrace-snapshot.json','application/json')}>
          Save displayed evidence
        </button>
        {query && <p role="status">{matchCount ? `${matchCount} of ${rows.length + Number(entityOnly)} sources` : 'No matching sources'}</p>}
        {showEntity &&
          <article tabIndex={-1} data-source={result.entity.id} data-selected={selectedSource === result.entity.id}>
            <small className="ask-source-number">[{citationNumbers.get(result.entity.id)}] </small>
            <strong>{result.entity.name}</strong>
            <p>This citation identifies a graph entity. No retained excerpt accompanies it.</p>
          </article>}
        {matchingRows.map(item =>
          <article key={item.id} tabIndex={-1} data-source={item.id} data-selected={selectedSource === item.id}>
            {citationNumbers.has(item.id) && <small className="ask-source-number">[{citationNumbers.get(item.id)}] </small>}
            <Link to={graphLink(item.id)}>{item.name}</Link>
            {item.graph_path.length > 1 && item.edge_types?.length === item.graph_path.length - 1 &&
              <div className="ask-hops"><small>Stored graph direction · {item.type ?? 'Entity'}</small>
                {item.graph_path.map((step, index) => <span key={index}>
                {index > 0 && <small> → {item.edge_types?.[index - 1]} → </small>}
                <Link state={{project:projectId, nodes:item.graph_path, types:item.edge_types}} to={graphLink(step.id)}>{step.name}</Link>
              </span>)}</div>}
            {item.path && <p>{item.path}{item.line_start ? ':' + item.line_start : ''}
              {item.line_end && item.line_end !== item.line_start ? '–' + item.line_end : ''}</p>}
            {item.excerpt && <details><summary>Inspect source</summary><pre>{item.excerpt}</pre>
              {item.path && <Link to={'/projects/' + projectId + '/editor?' +
                new URLSearchParams({nodeId: item.id, line: String(item.line_start ?? 1)})}>Open in editor</Link>}
              <CopyText label="Copy source" content={() => item.excerpt} /></details>}
            {!item.excerpt && <p>No excerpt retained for this result. Open the graph to inspect its metadata.</p>}
          </article>)}
      </dialog>
      <details className="ask-source-panel" open={answer?.status !== 'generated'}>
        <summary>Sources and graph details</summary>
        {citationNumbers.size > 0 && <ol>{[...citationNumbers.keys()].map(id => <li key={id}>
          <Link to={graphLink(id)}>{sources.find(item => item.id === id)?.name ?? 'Evidence'}</Link>
        </li>)}</ol>}
        {result.status === 'resolved' && result.retrieval_mode === 'hybrid' ? (
          <div className="ask-exports">
            <button type="button" onClick={() => download(JSON.stringify(result, null, 2),
              'graphtrace-evidence.json', 'application/json')}>Download JSON</button>
          </div>
        ) : submitted.length <= 500 && <div className="ask-exports">
          {(['markdown', 'json'] as const).map(format => <a key={format}
            href={`/api/projects/${projectId}/evidence-report?${new URLSearchParams({ question: submitted, format })}`}
            download={`graphtrace-evidence.${format === 'markdown' ? 'md' : 'json'}`}>
            Download {format === 'markdown' ? 'Markdown' : 'JSON'}
          </a>)}
        </div>}
        {result.truncated && <p>Some evidence or excerpt text was omitted to fit the request budget.</p>}
      {answer?.usage && <details>
        <summary>OpenAI token usage</summary>
        <ul>
          {answer.usage.input_tokens !== undefined && <li>Input tokens {answer.usage.input_tokens.toLocaleString()}</li>}
          {answer.usage.cached_input_tokens !== undefined && <li>Cached input tokens {answer.usage.cached_input_tokens.toLocaleString()}</li>}
          {answer.usage.cache_write_tokens !== undefined && <li>Cache write tokens {answer.usage.cache_write_tokens.toLocaleString()}</li>}
          {answer.usage.output_tokens !== undefined && <li>Output tokens {answer.usage.output_tokens.toLocaleString()}</li>}
        </ul>
      </details>}
      {overview ? <>
        <section className="ask-evidence-group">
          <h3>Project overview</h3>
          <p>{overview.node_count.toLocaleString()} entities and {overview.relationship_count.toLocaleString()} relationships in this snapshot.</p>
          {overviewStats.length > 0 && <ul>{overviewStats.map(([label, count]) =>
            <li key={label}>{label} {count.toLocaleString()}</li>)}</ul>}
        </section>
        {evidenceGroup(result.inventory
          ? `Project ${result.inventory} (${result.highlights?.length ?? 0} of ${result.inventory_total ?? 0})`
          : 'Project entities', result.highlights ?? [], 'No matching project entities in this snapshot.')}
        {result.implementations.length > 0 && evidenceGroup('Source code evidence', result.implementations, '')}
        {evidenceGroup('Project documentation', result.documents, 'No document sections in this snapshot.')}
      </> : <>
        {result.retrieval_mode === 'keyword_fallback' && <p role="status">Embedding search unavailable. Showing keyword matches.</p>}
        {result.highlights && evidenceGroup(result.highlight_title ?? 'Matched source', result.highlights,
          'No stored paths found within the search depth.')}
        {result.entity.type === 'REQUIREMENT' && evidenceGroup('Implementations', result.implementations, 'No implementation mapping found.')}
        {evidenceGroup('Mapped tests', result.tests, result.test_status === 'not_evaluated'
          ? 'Test mapping has not been evaluated for this snapshot.' : 'No mapped tests found.')}
        {evidenceGroup('Mapped documentation', result.documents, result.documentation_status === 'not_evaluated'
          ? 'Documentation mapping has not been evaluated for this snapshot.' : 'No mapped documentation found.')}
      </>}
      </details>
    </section>}
    <div className="ask-actions ask-response-tools" role="group" aria-label="Answer actions">
      <CopyText label="Copy response" content={responseMarkdown} />
      {children}
      <button type="button" className="ask-action ask-save" aria-label="Save response" title="Save response" onClick={() =>
        download(responseMarkdown(), 'graphtrace-response.md', 'text/markdown;charset=utf-8')}><Download /></button>
      {result?.status === 'resolved' && <button type="button" className="ask-action ask-explore" aria-label="Explore evidence"
        onClick={openEvidence}><FileSearch />Evidence</button>}
    </div>
    {result?.status === 'resolved' && onClarify && ['FUNCTION','METHOD'].includes(result.entity.type) &&
      typeof result.entity.properties.reference === 'string' && /^[\w./-]+::[\w.]+$/.test(result.entity.properties.reference) &&
      <div className="ask-actions ask-suggestions" aria-label="Suggested questions">
        <button className="ask-action" type="button"
          onClick={() => onClarify('Who calls @' + result.entity.properties.reference + '?')}>Show callers</button>
        <button className="ask-action" type="button"
          onClick={() => onClarify('Which functions does @' + result.entity.properties.reference + ' call?')}>Show callees</button>
      </div>}
  </>;
}

function AnswerFeedback({value, save}: {value?: Feedback; save: (feedback?: Feedback) => void}) {
  const [editing, setEditing] = useState(false);
  return <section aria-label="Answer feedback">
    <div className="ask-actions">
      {value?.category && <small>{value.category} · {value.snapshot?.slice(0, 9)}</small>}
      <button type="button" className="ask-action" aria-pressed={value?.rating === 'helpful'} aria-label="Helpful" title="Helpful"
        onClick={() => { save({rating:'helpful', note:''}); setEditing(false); }}><ThumbsUp /></button>
      <button type="button" className="ask-action" aria-pressed={value?.rating === 'correct'} aria-label="Needs correction" title="Needs correction"
        onClick={() => setEditing(true)}><ThumbsDown /></button>
      {value && <button type="button" className="ask-action"
        onClick={() => { save(); setEditing(false); }}>Clear feedback</button>}
    </div>
    {editing ? <form className="ask-revision" onSubmit={event => {
      event.preventDefault();
      const note = String(new FormData(event.currentTarget).get('note') ?? '').trim();
      save({rating:'correct', note});
      setEditing(false);
    }}>
      <textarea name="note" aria-label="Correction note" autoFocus maxLength={500}
        defaultValue={value?.note} placeholder="Which claim or reference needs review?" />
      <small>Private note for this chat in this tab.</small>
      <button type="button" onClick={() => setEditing(false)}>Cancel</button>
      <button type="submit">Save note</button>
    </form> : value && <small role="status">{value.note || (value.rating === 'helpful' ? 'Marked helpful' : 'Flagged for review')}</small>}
  </section>;
}

// Render only the allowed structure. Repository HTML and images stay inert.
function renderTokens(tokens: Token[], depth = 0): React.ReactNode {
  if (depth > 8) return tokens.map(token => token.raw).join('');
  return tokens.map((token, i) => {
    const children = () => renderTokens(('tokens' in token && token.tokens) || [], depth + 1);
    switch (token.type) {
      case 'space': return null;
      case 'br': return <br key={i} />;
      case 'heading': return <h3 key={i}>{children()}</h3>;
      case 'paragraph': return <p key={i}>{children()}</p>;
      case 'strong': return <strong key={i}>{children()}</strong>;
      case 'em': return <em key={i}>{children()}</em>;
      case 'codespan': return <code key={i}>{token.text}</code>;
      case 'code': return <div className="ask-code" key={i}>
        <CopyText label="Copy code" content={() => token.text} />
        <pre tabIndex={0} aria-label="Code block"><code>{token.text}</code></pre>
      </div>;
      case 'list': {
        const List = token.ordered ? 'ol' : 'ul';
        return <List key={i}>{token.items.map((item: {tokens: Token[]}, j: number) =>
          <li key={j}>{renderTokens(item.tokens, depth + 1)}</li>)}</List>;
      }
      case 'table': {
        const cells = (row: {tokens: Token[]}[], Cell: 'th' | 'td') => row.map((cell,j) =>
          <Cell key={j}>{renderTokens(cell.tokens, depth + 1)}</Cell>);
        return <div className="ask-table" tabIndex={0} role="region" aria-label="Answer table" key={i}>
          <table><thead><tr>{cells(token.header,'th')}</tr></thead>
            <tbody>{token.rows.map((row: {tokens: Token[]}[],j: number) =>
              <tr key={j}>{cells(row,'td')}</tr>)}</tbody></table>
        </div>;
      }
      case 'link':
        return /^https?:\/\/[^\s]+$/i.test(token.href)
          ? <a key={i} href={token.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{children()}</a>
          : <span key={i}>{children()}</span>;
      case 'text': return 'tokens' in token && token.tokens ? <span key={i}>{children()}</span> : token.text;
      default: return token.raw;
    }
  });
}

function AnswerText({text}: {text: string}) {
  return renderTokens(lexer(text));
}

function CopyText({label, content}: {label: string; content: () => string}) {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);
  return <span className="ask-actions">
    <button type="button" className="ask-action" aria-label={label} title={label} onClick={async () => {
      try {
        await navigator.clipboard.writeText(content());
        setMessage('Copied');
      } catch {
        setMessage('Clipboard unavailable. Select the text to copy it.');
      }
    }}>{label === 'Copy response' ? <Copy /> : label}</button>
    <small role="status">{message}</small>
  </span>;
}
