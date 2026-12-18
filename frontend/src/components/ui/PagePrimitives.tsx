import type { ReactNode } from 'react';

export function AlpinePageHeader({
  kicker,
  title,
  subtitle,
  actions,
}: {
  kicker?: string;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header alpine-page-header">
      <div>
        {kicker && <div className="alpine-kicker">{kicker}</div>}
        <h1 className="page-title alpine-heading">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export function AlpineSurfacePanel({
  title,
  subtitle,
  right,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`glass-card alpine-panel ${className}`.trim()}>
      {(title || right) && (
        <div className="alpine-panel-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function AlpineMetricStrip({
  items,
}: {
  items: Array<{ label: string; value: string | number; hint?: string }>;
}) {
  return (
    <dl className="stat-grid alpine-metric-strip">
      {items.map((item) => (
        <div className="stat-card alpine-stat-card" key={item.label}>
          <dt className="stat-label">{item.label}</dt>
          <dd className="stat-value">{item.value}</dd>
          {item.hint && <dd className="stat-desc">{item.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}
