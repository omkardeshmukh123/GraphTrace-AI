const strokes = {
  projects: 'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18',
  graph: 'M9 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M2 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M16 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0M10.5 8l-4 6m7-6 4 6M8 17h8',
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  architecture: 'M12 3 2 8l10 5 10-5z M2 12l10 5 10-5M2 16l10 5 10-5',
  dependencies: 'M6 4v12M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M18 9q0 6-6 6H6',
  traceability: 'M8 6h13M8 12h13M8 18h13M2 5.5l1.5 1.6L6 4M2 11.5l1.5 1.6L6 10M2 17.5l1.5 1.6L6 16',
  tests: 'M8 3h8M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M8 14h8',
  documentation: 'M4 3h11l5 5v13H4zM14 3v6h6M8 13h8M8 17h6',
  ask: 'M10 4Q9 12 2 13q7 1 8 9 1-8 8-9-7-1-8-9M19 2v6M16 5h6',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M9 4v16',
  plus: 'M12 5v14M5 12h14', search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  upload: 'M12 15V3M7 8l5-5 5 5M4 14v6h16v-6', check:'M4 12l5 5L20 6',
  fit:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6', label:'M5 8V5h14v3M12 5v14M9 19h6',
  close:'M6 6l12 12M18 6 6 18', minus:'M5 12h14', pause:'M8 5v14M16 5v14', play:'M6 4v16l14-8z',
  next:'M9 5l7 7-7 7', download:'M12 3v12M7 10l5 5 5-5M4 16v4h16v-4',
};
export type IconName = keyof typeof strokes;
export function Icon({ name, size=18 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={strokes[name]} />
  </svg>;
}
