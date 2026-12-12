import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import type { EvidenceCitation, ProjectAnswer, ProjectEvidence } from '../api';

export default function AskAI() {
  const { projectId } = useParams();
  const [params] = useSearchParams();
  const initialQuestion = params.get('query') ?? '';
  return projectId ? <EvidenceSearch key={JSON.stringify([projectId, initialQuestion])}
    projectId={projectId} initialQuestion={initialQuestion} /> : null;
}

function EvidenceSearch({ projectId, initialQuestion }: { projectId: string; initialQuestion: string }) {
  const [input, setInput] = useState(initialQuestion);
  const [result, setResult] = useState<ProjectEvidence | null>(null);
  const [answer, setAnswer] = useState<ProjectAnswer | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const ask = useCallback(async (question: string) => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setError('');
    setResult(null);
    setAnswer(null);
    try {
      const response = await api.askProject(projectId, question, controller.signal);
      if (!controller.signal.aborted) {
        setResult(response.evidence);
        setAnswer(response.answer);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not load evidence.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => () => activeRequest.current?.abort(), []);

  const graphLink = (id: string) => `/projects/${projectId}/graph?nodeId=${encodeURIComponent(id)}`;
  const evidenceGroup = (title: string, evidence: EvidenceCitation[], empty: string) =>
    <section className="test-case">
      <h3>{title}</h3>
      {evidence.length === 0 && <p>{empty}</p>}
      {evidence.map(item => <article key={item.id}>
        <Link to={graphLink(item.id)}>{item.name}</Link>
        {item.path && <p><code>{item.path}{item.line_start ? `:${item.line_start}` : ''}
          {item.line_end && item.line_end !== item.line_start ? `–${item.line_end}` : ''}</code></p>}
        <p>{item.graph_path.map(step => step.name).join(' → ')}</p>
        {item.excerpt && <pre style={{ whiteSpace: 'pre-wrap' }}>{item.excerpt}</pre>}
      </article>)}
    </section>;

  return <main className="page-container test-page">
    <header className="page-header"><div>
      <h1 className="page-title">Ask AI</h1>
      <p className="page-subtitle">Find implementation, test, and documentation evidence for a requirement or code entity.</p>
    </div></header>
    <form className="chat-input-bar" onSubmit={event => { event.preventDefault(); void ask(input.trim()); }}>
      <label htmlFor="evidence-question">Question</label>
      <input id="evidence-question" className="chat-input" placeholder="Which tests and docs support REQ-001?"
        value={input} onChange={event => setInput(event.target.value)} />
      <button className="btn btn-primary" type="submit" disabled={loading || !input.trim()}>Ask</button>
    </form>
    {loading && <p role="status">Retrieving evidence and generating an answer…</p>}
    {error && <p role="alert">{error}</p>}
    {result?.status === 'no_entity' && <p role="status">No matching entity. Try a requirement ID or a code symbol.</p>}
    {result?.status === 'ambiguous' && <section className="test-case">
      <h2>Multiple matching entities</h2>
      <p>Try a requirement ID or the full code reference.</p>
      <ul>{result.candidates.map(node => <li key={node.id}><Link to={graphLink(node.id)}>
        {String(node.properties.reference ?? node.name)}
      </Link></li>)}</ul>
    </section>}
    {result?.status === 'resolved' && <section className="glass-card test-detail" aria-label="Graph evidence">
      <h2><Link to={graphLink(result.entity.id)}>{result.entity.name}</Link></h2>
      {answer?.status === 'generated' && <section className="test-case" aria-label="AI answer">
        <h3>Answer from {answer.model}</h3>
        <ul>{answer.claims.map((claim, index) => <li key={index}>
          {claim.text} {claim.citations.map(id => <Link key={id} to={graphLink(id)}>
            [{[...result.implementations, ...result.tests, ...result.documents, result.entity]
              .find(item => item.id === id)?.name ?? 'Evidence'}]
          </Link>)}
        </li>)}</ul>
      </section>}
      {answer?.status === 'missing_key' && <p role="status">Set GRAPHTRACE_OPENAI_API_KEY on the backend to use OpenAI.</p>}
      {answer?.status === 'provider_unavailable' && <p role="status">The selected AI provider could not return an answer. Retrieved evidence is shown below.</p>}
      {answer?.status === 'invalid_citations' && <p role="status">The answer cited evidence outside these results. Review the retrieved evidence below.</p>}
      {answer?.status === 'insufficient_evidence' && <p role="status">The retrieved evidence was insufficient to answer this question.</p>}
      {answer?.usage && <details>
        <summary>OpenAI token usage</summary>
        <ul>
          {answer.usage.input_tokens !== undefined && <li>Input tokens {answer.usage.input_tokens.toLocaleString()}</li>}
          {answer.usage.cached_input_tokens !== undefined && <li>Cached input tokens {answer.usage.cached_input_tokens.toLocaleString()}</li>}
          {answer.usage.cache_write_tokens !== undefined && <li>Cache write tokens {answer.usage.cache_write_tokens.toLocaleString()}</li>}
          {answer.usage.output_tokens !== undefined && <li>Output tokens {answer.usage.output_tokens.toLocaleString()}</li>}
        </ul>
      </details>}
      {result.entity.type === 'REQUIREMENT' && evidenceGroup('Implementations', result.implementations, 'No implementation mapping found.')}
      {evidenceGroup('Mapped tests', result.tests, result.test_status === 'not_evaluated'
        ? 'Test mapping has not been evaluated for this snapshot.' : 'No mapped tests found.')}
      {evidenceGroup('Mapped documentation', result.documents, result.documentation_status === 'not_evaluated'
        ? 'Documentation mapping has not been evaluated for this snapshot.' : 'No mapped documentation found.')}
    </section>}
  </main>;
}
