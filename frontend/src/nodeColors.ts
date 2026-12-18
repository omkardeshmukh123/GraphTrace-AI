/* Phase 15 Alpine Entity Colour System (restrained ice-blue/slate + warm orange active) */
export const ALPINE_NODE_COLORS: Record<string, string> = {
  PROJECT:      '#FF9857', // Repository
  SYSTEM:       '#FF9857', // Repository / System
  DIRECTORY:    '#B9D0E3', // Directory
  PACKAGE:      '#B9D0E3', // Package
  MODULE:       '#8CB8D4', // Module
  COMPONENT:    '#8CB8D4', // Component
  FILE:         '#87A6C1', // File
  FUNCTION:     '#A8D5DA', // Function
  METHOD:       '#A8D5DA', // Method
  CLASS:        '#B5C8DB', // Class
  INTERFACE:    '#B5C8DB', // Interface
  REQUIREMENT:  '#E6BDD0', // Requirement
  TEST_CASE:    '#8BC5B0', // Test
  TEST_FILE:    '#8BC5B0', // Test
  TEST_CLASS:   '#8BC5B0', // Test
  DOCUMENT:     '#C8D8E5', // Documentation
  SECTION:      '#C8D8E5', // Documentation
  SERVICE:      '#E7B47D', // API / Service
  API:          '#E7B47D', // API
  API_ENDPOINT: '#E7B47D', // API
  TECHNOLOGY:   '#9BB3C7', // Technology
  DATABASE:     '#9BB3C7', // Database
  EXTERNAL:     '#8299AD', // External
};

export const NODE_COLORS: Record<string, string> = {
  ...ALPINE_NODE_COLORS,
};

export const NODE_COLOR_DEFAULT = '#8299AD';

export function nodeColor(type: string): string {
  const key = type?.toUpperCase();
  if (typeof document !== 'undefined' && document.documentElement.dataset.theme !== 'alpine') {
    const atlasMap: Record<string, string> = {
      PROJECT: '#36E5A7',
      SYSTEM: '#36E5A7',
      PACKAGE: '#2DDFC1',
      MODULE: '#3B82F6',
      COMPONENT: '#3B82F6',
      FILE: '#47D7F5',
      CLASS: '#A78BFA',
      INTERFACE: '#C084FC',
      FUNCTION: '#34D399',
      METHOD: '#34D399',
      SERVICE: '#FB923C',
      TECHNOLOGY: '#F5B84B',
      REQUIREMENT: '#F472B6',
      TEST_CASE: '#FACC15',
      TEST_FILE: '#FACC15',
      DOCUMENT: '#7DD3FC',
    };
    return atlasMap[key] ?? NODE_COLOR_DEFAULT;
  }
  return ALPINE_NODE_COLORS[key] ?? NODE_COLOR_DEFAULT;
}

export function nodeGlow(type: string): string {
  const c = nodeColor(type);
  return `${c}44`;
}

export const NODE_ICONS: Record<string, string> = {
  SYSTEM: 'S', COMPONENT: 'M', SERVICE: 'A', TECHNOLOGY: 'D',
  PROJECT: 'R', PACKAGE: 'P', FILE: 'F', CLASS: 'C', FUNCTION: 'ƒ',
  METHOD: 'ƒ', REQUIREMENT: 'Q', DOCUMENT: 'D', MODULE: 'M',
  TEST_CASE: 'T', TEST_FILE: 'T', TEST_CLASS: 'T', SECTION: '§', INTERFACE: 'I',
};

export function nodeIcon(type: string): string {
  return NODE_ICONS[type?.toUpperCase()] ?? '●';
}

export const NODE_SIZES: Record<string, number> = {
  SYSTEM: 13,
  PROJECT: 12,
  COMPONENT: 10,
  REQUIREMENT: 8.5,
  PACKAGE: 8,
  SERVICE: 8,
  CLASS: 7,
  TECHNOLOGY: 7,
  FILE: 6,
  FUNCTION: 5,
  DOCUMENT: 5.5,
  METHOD: 4.5,
  MODULE: 8,
};

export function nodeSize(type: string): number {
  return NODE_SIZES[type?.toUpperCase()] ?? 5;
}
