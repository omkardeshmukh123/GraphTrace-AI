import type { ImpactAssessment as Assessment } from '../impactEngine';

export default function ImpactAssessment({ assessment }: { assessment: Assessment }) {
  return <div className="inspector-card-box" aria-label="Impact risk assessment">
    <div className="inspector-box-title">Review priority</div>
    <div className="inspector-kv">
      <span>Risk level</span><strong>{assessment.level.replaceAll('_', ' ')}</strong>
    </div>
    <div className="inspector-kv">
      <span>Impact score{assessment.level === 'incomplete' ? ' (lower bound)' : ''}</span>
      <strong>{assessment.score}</strong>
    </div>
    {assessment.reasons.map(reason => <p key={reason} className="inspector-note">{reason}</p>)}
    <details><summary>Score and limitations</summary>
      <p className="inspector-note">Direct dependents × 3, indirect dependents × 1, requirements × 2, tests and documentation × 1. Low 1–3, moderate 4–9, high 10 or more.</p>
      <p className="inspector-note">{assessment.limitations}</p>
    </details>
  </div>;
}
