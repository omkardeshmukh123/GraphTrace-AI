import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, isDemoMode } from '../api';
import type { EvidenceCitation, ProjectAnswer, ProjectEvidence } from '../api';
import './AskAI.css';

type Reply = { evidence: ProjectEvidence; answer: ProjectAnswer };
type Turn = { id: number; question: string; resolvedQuestion?: string; reply?: Reply; error?: string; stopped?: boolean };

function readTranscript(key: string): Turn[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? '[]') as Turn[];
    if (!Array.isArray(saved)) return [];
    return saved.map(turn => turn.reply || turn.error ? turn : { ...turn, stopped: true });
  } catch {
    return [];
  }
}

const STARTERS = [
  { label: 'Project overview', question: 'Summarize this project.' },
  { label: 'Trace a requirement', question: 'Which tests and docs support REQ-001?' },
];

function contextualQuestion(question: string, previous?: Turn) {
  const prior = previous?.reply?.evidence;
  if (prior?.status !== 'resolved') return question;
  const follow = question.replace(/^(?:and|also|ok|okay|so|then)[, ]+/i, '').trim();
  if (prior.scope === 'project') {
    const nextTech = follow.match(/^(?:(?:tell|show)(?: me)? |do )?(?:the same (?:for|about)|same (?:for|about)|what about|how about)(?: the)? ([\w+#-]+(?:\.[\w-]+)*|fast api)[.!?]*$/i);
    if (nextTech && prior.inventory === 'technologies' && prior.inventory_total === 1) {
      const previousQuestion = previous?.resolvedQuestion ?? previous?.question ?? '';
      const subject = nextTech[1];
      if (/^how (?:does|do)\b/i.test(previousQuestion)) {
        const why = /\bwhy\b/i.test(previousQuestion) ? ', and why did we choose ' + subject : '';
        return 'How does ' + subject + ' work in this project' + why + '?';
      }
      if (/^why\b/i.test(previousQuestion)) return 'Why did we choose ' + subject + '?';
      return 'How is ' + subject + ' used in this project?';
    }
    const revisit = /^(?:please )?(?:go (?:through|throught|thru)|review|check|inspect|look at) (?:the )?architecture(?: and (?:find|check|try) again)?[.!?]*$/i;
    if (prior.inventory && revisit.test(follow)) {
      return 'List all the ' + prior.inventory + ' in the project based on architecture and source code';
    }
    if (/^(?:what about|how about|and)?\s*(?:the )?(?:stack|tech stack|technologies|modules|components|services|architecture)[.!?]*$/i.test(follow)) {
      if (/architecture/i.test(follow)) return 'Explain the architecture of this project';
      if (/stack/i.test(follow)) return 'List the technologies in this project';
      return 'List the ' + follow.split(/[.!?]/)[0].split(' ').at(-1) + ' in this project';
    }
  }
  // Keep only the last resolved subject. Never include model output or code excerpts.
  const focus = prior.scope === 'project'
    ? (prior.inventory === 'technologies' && prior.inventory_total === 1 ? prior.highlights?.[0]?.name : undefined)
    : prior.entity.properties.reference || prior.entity.name;
  if (typeof focus !== 'string' || !focus.trim() || /[\r\n]/.test(focus)) return question;
  if (prior.highlight_title === 'Upload route and static calls' && /\b(?:impact|break|change|affected|tests?)\b/i.test(follow)) {
    const scoped = follow.replace(/\b(?:the |this |that )?(?:zip )?upload handler\b/i, () => focus);
    if (scoped !== follow && scoped.length <= 2000) return scoped;
  }
  const pronoun = /\b(it|this (?:method|function|class|service|file|route)|that (?:method|function|class|service|file|route))\b/i;
  if (/^(?:tell me more|explain (?:that|more)|go deeper|more details|why does that matter)[.!?]*$/i.test(follow)) {
    return 'Explain ' + focus + ' in more detail with an example';
  }
  const expanded = follow.replace(pronoun, () => focus);
  if (expanded !== follow && expanded.length <= 2000) return expanded;
  if (/^(?:explain|describe|tell me|show me)(?: it| that| more)? (?:in (?:detail|simple terms|plain english)|about it|like i.m five)[.!?]*$/i.test(follow)) {
    return 'Explain ' + focus + ' in plain language with an example';
  }
  return question;
}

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
  const [turns, setTurns] = useState(() => readTranscript(storageKey));
  const activeRequest = useRef<AbortController | null>(null);
  const sequence = useRef(turns.at(-1)?.id ?? 0);
  const transcript = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const followLatest = useRef(true);
  const latest = turns.at(-1);
  const loading = Boolean(latest && !latest.reply && !latest.error && !latest.stopped);

  function updateTurn(id: number, change: Partial<Turn>) {
    setTurns(previous => previous.map(turn => turn.id === id ? { ...turn, ...change } : turn));
  }

  async function ask(question: string, retryId?: number) {
    question = question.trim();
    if (!question || question.length > 2000 || activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    followLatest.current = true;
    const id = retryId ?? ++sequence.current;
    const resolvedQuestion = retryId === undefined
      ? contextualQuestion(question, turns.at(-1))
      : turns.find(turn => turn.id === retryId)?.resolvedQuestion ?? question;
    if (retryId !== undefined) updateTurn(id, { error: undefined, stopped: false });
    else {
      setInput('');
      setTurns(previous => [...previous, { id, question, resolvedQuestion }]);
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
      if (turns.length) sessionStorage.setItem(storageKey, JSON.stringify(turns));
      else sessionStorage.removeItem(storageKey);
    } catch {
      // Limited or disabled browser storage should not interrupt the current conversation.
    }
  }, [storageKey, turns]);
  useEffect(() => {
    if (transcript.current && followLatest.current) {
      transcript.current.scrollTop = transcript.current.scrollHeight;
    }
  }, [turns]);

  return <section className="ask-workspace" aria-labelledby="ask-title">
    <header className="ask-toolbar">
      <h1 id="ask-title">AI assistant</h1>
      {turns.length > 0 && <button type="button" className="ask-new" onClick={() => {
        stop();
        setTurns([]);
        setInput('');
        editor.current?.focus();
      }}>New conversation</button>}
    </header>
    <div className="ask-transcript" ref={transcript} onScroll={event => {
      const pane = event.currentTarget;
      followLatest.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 100;
    }}>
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
        {turns.map(turn => <li className="ask-turn" key={turn.id}>
          <div className="ask-question"><span className="ask-sr-only">You</span>{turn.question}</div>
          <div className="ask-reply">
            <span className="ask-mark ask-mark-small" aria-hidden="true"><SparkIcon /></span>
            <div className="ask-reply-body">
              <div className="ask-reply-label">GraphTrace Studio</div>
              {turn.resolvedQuestion && turn.resolvedQuestion !== turn.question &&
                <p role="status">Using context: {turn.resolvedQuestion}</p>}
              {turn.reply ? <EvidenceReply projectId={projectId} submitted={turn.resolvedQuestion ?? turn.question}
                onClarify={turn.id === latest?.id && !input.trim() ? draft => {
                  setInput(draft);
                  editor.current?.focus();
                } : undefined} {...turn.reply} />
                : turn.error ? <p role="alert" className="ask-status">{turn.error}</p>
                  : turn.stopped ? <p className="ask-status">Stopped waiting for this answer.</p>
                    : <p role="status" className="ask-status">Looking for project evidence…</p>}
              {turn.id === latest?.id && (turn.error || turn.stopped) && <button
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
        <textarea id="evidence-question" ref={editor} rows={2} maxLength={2000}
          placeholder="Ask anything about your project…" value={input} onChange={event => setInput(event.target.value)}
          onKeyDown={event => {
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
      <p className="ask-composer-note">Follow up on the last question or start a new conversation. Answers use this project’s evidence.</p>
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
  const saveResponse = () => {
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
    download(lines.join('\n') + '\n', 'graphtrace-response.md', 'text/markdown;charset=utf-8');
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
          <pre>{item.excerpt}</pre>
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
    <button type="button" className="ask-new ask-save" onClick={saveResponse}>Save response</button>
  </>;
}
