export const workspaceSections = [
  ['overview', 'Overview', ''],
  ['graph', 'Knowledge Graph', '/graph'],
  ['editor', 'Code Editor', '/editor'],
  ['architecture', 'Architecture', '/architecture'],
  ['dependencies', 'Dependencies', '/dependencies'],
] as const;

export const intelligenceSections = [
  ['changeImpact', 'Change Impact', '/change-impact'],
  ['traceability', 'Traceability', '/traceability'],
  ['tests', 'Tests', '/tests'],
  ['documentation', 'Documentation', '/documentation'],
  ['ask', 'AI Assistant', '/ask'],
] as const;

export const sections = [...workspaceSections, ...intelligenceSections] as const;
