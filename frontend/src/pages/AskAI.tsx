import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, isDemoMode } from '../api';
import type { EvidenceCitation, GraphNode } from '../api';
import './AskAI.css';

import { restoreChats, type Chat, contextualQuestion, type Turn, type Reply, type Feedback } from '../conversation';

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

function EvidenceSearch({ projectId, initialQuestion }: { projectId: string; initialQuestion: string }) {
  const storageKey = `${isDemoMode ? 'graphtrace.demo.ask.v1:' : 'graphtrace.ask.v1:'}${projectId}`;
  const [input, setInput] = useState(initialQuestion);
  const [saved] = useState(() => {
    try { return restoreChats(sessionStorage.getItem(storageKey) ?? '[]'); }
    catch { return []; }
  });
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
    if (current.length && !discard) rest.unshift({ title, turns: current });
    setOthers(rest);
    setTitle(chat?.title);
    setTurns(chat?.turns ?? []);
    setInput('');
    setSearch('');
    followLatest.current = true;
    editor.current?.focus();
  }
  const activeRequest = useRef<AbortController | null>(null);
  const [chatVersion, setChatVersion] = useState(0);
  const [revision, setRevision] = useState<{ index: number; question: string }>();
  const transcript = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<{ start: number; end: number; term: string }>();
  const [options, setOptions] = useState<GraphNode[]>([]);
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
  const followLatest = useRef(true);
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
    const history = turns.slice(0, branchAt);
    const id = retryId ?? (history.at(-1)?.id ?? 0) + 1;
    const resolvedQuestion = retryId === undefined
      ? contextualQuestion(question, history)
      : turns.find(turn => turn.id === retryId)?.resolvedQuestion ?? question;
    if (retryId !== undefined) updateTurn(id, { error: undefined, stopped: false });
    else {
      if (branchAt !== undefined) {
        setOthers(previous => [{ title, turns }, ...previous]);
        setTitle('Revision · ' + question.slice(0, 64));
        setRevision(undefined);
      } else setInput('');
      setTurns([...history, { id, question, resolvedQuestion }]);
    }
    try {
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
  useEffect(() => {
    try {
      const chats = turns.length ? [{ title, turns }, ...others] : [{ turns: [] }, ...others];
      if (turns.length || others.length) sessionStorage.setItem(storageKey, JSON.stringify(chats));
      else sessionStorage.removeItem(storageKey);
    } catch {
      const timer = window.setTimeout(() => setStorageError(true), 0);
      return () => window.clearTimeout(timer);
    }
  }, [storageKey, turns, title, others]);
  useEffect(() => {
    const pane = transcript.current;
    if (pane && followLatest.current) pane.scrollTop = pane.scrollHeight;
    function trackScroll() {
      if (pane) followLatest.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 100;
    }
    pane?.addEventListener('scroll', trackScroll);
    return () => pane?.removeEventListener('scroll', trackScroll);
  }, [turns]);

  return <section className="ask-workspace" aria-labelledby="ask-title">
    <header className="ask-toolbar">
      <h1 id="ask-title">AI assistant</h1>
      <details className="ask-history" onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}>
        <summary>History</summary>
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
            const label = chat.title ?? chat.turns[0].question.slice(0, 64);
            if (![label, ...chat.turns.map(turn => turn.question), ...chat.turns.map(turn => turn.feedback?.note ?? '')].some(value =>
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
      {turns.length > 0 && <button type="button" className="ask-new" onClick={event => {
        event.currentTarget.parentElement?.querySelector('details')?.removeAttribute('open');
        switchChat();
      }}>New conversation</button>}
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
      </div> : <ol className="ask-turns" aria-label="Questions and answers">
        {turns.map((turn, index) => <li className="ask-turn" key={turn.id}>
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
          </form> : !loading && <button className="ask-action" disabled={Boolean(input || revision)}
            onClick={() => setRevision({ index, question: turn.question })}>Edit question</button>}
          <div className="ask-reply">
            <span className="ask-mark ask-mark-small" aria-hidden="true"><SparkIcon /></span>
            <div className="ask-reply-body">
              <div className="ask-reply-label">GraphTrace Studio</div>
              {turn.resolvedQuestion && turn.resolvedQuestion !== turn.question &&
                <p role="status">Using context: {turn.resolvedQuestion}</p>}
              {turn.reply ? <EvidenceReply projectId={projectId} submitted={turn.resolvedQuestion ?? turn.question}
                onClarify={turn.id === latest?.id && !input.trim() && !revision ? draft => {
                  setInput(draft);
                  editor.current?.focus();
                } : undefined} {...turn.reply} />
                : turn.error ? <p role="alert" className="ask-status">{turn.error}</p>
                  : turn.stopped ? <p className="ask-status">Stopped waiting for this answer.</p>
                    : <p role="status" className="ask-status">Looking for project evidence…</p>}
              {turn.reply && <AnswerFeedback key={chatVersion} value={turn.feedback}
                save={feedback => updateTurn(turn.id, { feedback })} />}
              {turn.reply && !loading && !revision && !input && <button className="ask-action"
                onClick={() => void ask(turn.question, undefined, index)}>Regenerate</button>}
              {turn.id === latest?.id && !revision && (turn.error || turn.stopped) && <button
                className="ask-new" type="button" onClick={() => void ask(turn.question, turn.id)}>Retry</button>}
            </div>
          </div>
        </li>)}
      </ol>}
    </div>
    <footer className="ask-footer">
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
              {node.name} <small>{String(node.properties.reference ?? node.properties.path ?? node.type)}</small>
            </button>)}
          </div>
        </div>}
        <textarea id="evidence-question" disabled={Boolean(revision)} ref={editor} rows={2} maxLength={2000}
          aria-autocomplete="list" aria-controls={mention ? 'ask-options' : undefined}
          aria-activedescendant={mention && options.length ? 'ask-option-' + active : undefined}
          onBlur={() => setMention(undefined)}
          onClick={event => detectMention(event.currentTarget)}
          placeholder="Ask about your project or type @ to find a symbol" value={input} onChange={event => {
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
        {loading ? <button className="ask-send" type="button" aria-label="Stop waiting" title="Stop waiting" onClick={stop}>
          <svg aria-hidden="true" viewBox="0 0 20 20"><rect x="6" y="6" width="8" height="8" rx="1" fill="currentColor" /></svg>
        </button> : <button className="ask-send" type="submit" aria-label="Send question" title="Send question" disabled={!input.trim()}>
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round"><path d="M10 15V5m-4 4 4-4 4 4" /></svg>
        </button>}
      </form>
      {storageError && <p role="alert">Chat storage unavailable. New changes may be lost on reload.</p>}<p className="ask-composer-note">Follow up on the last question or start a new conversation. Answers use this project’s evidence.</p>
    </footer>
  </section>;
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
          <Link to={graphUrl(step.id)}>{step.name}</Link>
          {source.path && source.excerpt && <Link className="ask-location" to={'/projects/' + projectId + '/editor?' + query}>
            {source.path}{source.line_start ? ':' + source.line_start : ''}
          </Link>}
          {index < chosen.graph_path.length - 1 && <small>↓ {index === 0 ? 'handled by' : 'calls'}</small>}
        </li>;
      })}
    </ol>
    {submission && <p>Callback submission appears in the source. The stored path ends here.</p>}
    <Link className="ask-path-link" to={graphUrl(handler.id)}>Explore graph path <span aria-hidden="true">→</span></Link>
  </section>;
}

function SparkIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2.5 14.2 9.8 21.5 12l-7.3 2.2L12 21.5l-2.2-7.3L2.5 12l7.3-2.2L12 2.5Z" />
    <path d="M19 3v4m-2-2h4" />
  </svg>;
}

function EvidenceReply({ projectId, submitted, evidence: result, answer, onClarify }: Reply & {
  projectId: string; submitted: string; onClarify?: (draft: string) => void;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const graphLink = (id: string) => `/projects/${projectId}/graph?nodeId=${encodeURIComponent(id)}`;
  const overview = result?.status === 'resolved' ? result.overview : undefined;
  const sources = result?.status === 'resolved' ? [
    result.entity, ...result.implementations, ...result.tests, ...result.documents, ...(result.highlights ?? []),
  ] : [];
  const citationNumbers = new Map(
    [...new Set(answer?.status === 'generated' ? answer.claims.flatMap(claim => claim.citations) : [])]
      .map((id, index) => [id, index + 1]),
  );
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
    {result?.status === 'no_entity' && <p role="status">I could not find evidence for that in this snapshot. Which feature or part of the project should I check?</p>}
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
        <p className="ask-answer">
          {answer.claims.map((claim, index) => <span key={index}>
            {index > 0 && ' '}{claim.text}
            {' '}{[...new Set(claim.citations)].map(id => {
              const title = sources.find(item => item.id === id)?.name ?? 'Evidence';
              return <Link key={id} className="ask-citation" to={graphLink(id)} title={title}
                aria-label={`Source ${citationNumbers.get(id)} · ${title}`}>[{citationNumbers.get(id)}]</Link>;
            })}
          </span>)}
        </p>
      </section>}
      {answer?.status === 'missing_key' && <p role="status">Set GRAPHTRACE_OPENAI_API_KEY on the backend to use OpenAI.</p>}
      {answer?.status === 'provider_unavailable' && <p role="status">The selected AI provider could not return an answer. You can still open the project evidence.</p>}
      {answer?.status === 'provider_busy' && <p role="status">The AI provider queue is full. Try again shortly.</p>}
      {answer?.status === 'provider_timeout' && <p role="status">The AI provider timed out. You can still open the project evidence.</p>}
      {answer?.status === 'provider_rejected' && <p role="status">The AI provider rejected the request. Check the configured model and credentials.</p>}
      {answer?.status === 'invalid_output' && <p role="status">The AI provider returned an invalid answer. You can still open the project evidence.</p>}
      {answer?.status === 'invalid_citations' && <p role="status">The answer cited evidence outside these results. Open Sources and graph details to review the retrieved evidence.</p>}
      {answer?.status === 'insufficient_evidence' && <p role="status">The retrieved evidence was insufficient to answer this question.</p>}
      {result.highlight_title === 'Upload route and static calls' &&
        <ImplementationPath projectId={projectId} rows={result.highlights ?? []} />}
      <button type="button" className="ask-action" onClick={() => drawer.current?.showModal()}>Explore evidence</button>
      <dialog ref={drawer} className="ask-drawer" aria-label="Project evidence">
        <header><strong>Project evidence</strong><button className="ask-new" onClick={() => drawer.current?.close()}>Close</button></header>
        <p>{submitted}</p>
        <Link to={graphLink(result.entity.id)}>Explore {result.entity.name} in the graph</Link>
        {result.truncated && <p>Some evidence was omitted to fit the request budget.</p>}
        {Array.from(new Map([...result.implementations, ...result.tests, ...result.documents,
          ...(result.highlights ?? [])].map(item => [item.id, item])).values()).map(item =>
          <article key={item.id}>
            <Link to={graphLink(item.id)}>{item.name}</Link>
            {item.graph_path.length > 1 && item.edge_types?.length === item.graph_path.length - 1 &&
              <div className="ask-hops">{item.graph_path.map((step, index) => <span key={index}>
                {index > 0 && <small> → {item.edge_types?.[index - 1]} → </small>}
                <Link to={graphLink(step.id)}>{step.name}</Link>
              </span>)}</div>}
            {item.path && <p>{item.path}{item.line_start ? ':' + item.line_start : ''}
              {item.line_end && item.line_end !== item.line_start ? '–' + item.line_end : ''}</p>}
            {item.excerpt && <details><summary>Inspect source</summary><pre>{item.excerpt}</pre>
              {item.path && <Link to={'/projects/' + projectId + '/editor?' +
                new URLSearchParams({nodeId: item.id, line: String(item.line_start ?? 1)})}>Open in editor</Link>}
              <CopyText label="Copy source" content={() => item.excerpt} /></details>}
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
    <div className="ask-actions">
      <button type="button" className="ask-new ask-save" onClick={() =>
        download(responseMarkdown(), 'graphtrace-response.md', 'text/markdown;charset=utf-8')}>Save response</button>
      <CopyText label="Copy response" content={responseMarkdown} />
    </div>
  </>;
}

function AnswerFeedback({value, save}: {value?: Feedback; save: (feedback?: Feedback) => void}) {
  const [editing, setEditing] = useState(false);
  return <section aria-label="Answer feedback">
    <div className="ask-actions">
      <button type="button" className="ask-action" aria-pressed={value?.rating === 'helpful'}
        onClick={() => { save({rating:'helpful', note:''}); setEditing(false); }}>Helpful</button>
      <button type="button" className="ask-action" aria-pressed={value?.rating === 'correct'}
        onClick={() => setEditing(true)}>Needs correction</button>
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

function CopyText({label, content}: {label: string; content: () => string}) {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);
  return <span className="ask-actions">
    <button type="button" className="ask-action" onClick={async () => {
      try {
        await navigator.clipboard.writeText(content());
        setMessage('Copied');
      } catch {
        setMessage('Clipboard unavailable. Select the text to copy it.');
      }
    }}>{label}</button>
    <small role="status">{message}</small>
  </span>;
}
