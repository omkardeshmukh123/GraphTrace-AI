import { useEffect, useState } from 'react';

export type ThemeId = 'chatgpt' | 'alpine' | 'emerald-midnight' | 'cyber-blue' | 'violet-night' | 'amber-core';

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  accent: string;
  canvasBg: string;
  panelBg: string;
  border: string;
  textPrimary: string;
  textMuted: string;
  monacoBase: 'vs-dark';
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  chatgpt: {
    id: 'chatgpt',
    label: 'ChatGPT Monochrome (Default)',
    accent: '#FFFFFF',
    canvasBg: '#0D0D0D',
    panelBg: '#171717',
    border: '#2F2F2F',
    textPrimary: '#ECECEC',
    textMuted: '#8E8E8E',
    monacoBase: 'vs-dark',
  },
  alpine: {
    id: 'alpine',
    label: 'Alpine',
    accent: '#ff9857',
    canvasBg: '#0a1621',
    panelBg: '#152839',
    border: '#395163',
    textPrimary: '#f2f7fb',
    textMuted: '#a4bbcd',
    monacoBase: 'vs-dark',
  },
  'emerald-midnight': {
    id: 'emerald-midnight',
    label: 'Atlas (Emerald Midnight)',
    accent: '#2DDFC1',
    canvasBg: '#060B0E',
    panelBg: '#0B1115',
    border: '#1B292E',
    textPrimary: '#EDF6F5',
    textMuted: '#647D82',
    monacoBase: 'vs-dark',
  },
  'cyber-blue': {
    id: 'cyber-blue',
    label: 'Cyber Blue',
    accent: '#38BDF8',
    canvasBg: '#060A12',
    panelBg: '#0B111E',
    border: '#1D2C46',
    textPrimary: '#EBF4FF',
    textMuted: '#647B99',
    monacoBase: 'vs-dark',
  },
  'violet-night': {
    id: 'violet-night',
    label: 'Violet Night',
    accent: '#A78BFA',
    canvasBg: '#090710',
    panelBg: '#110E1D',
    border: '#282142',
    textPrimary: '#F3EEFF',
    textMuted: '#786D96',
    monacoBase: 'vs-dark',
  },
  'amber-core': {
    id: 'amber-core',
    label: 'Amber Core',
    accent: '#F5B84B',
    canvasBg: '#0C0A07',
    panelBg: '#15110B',
    border: '#33291B',
    textPrimary: '#FDF7ED',
    textMuted: '#8B7960',
    monacoBase: 'vs-dark',
  },
};

export const THEME_LIST: ThemeDefinition[] = Object.values(THEMES);
const STORAGE_KEY = 'graphtrace.theme.v3';

const listeners = new Set<(theme: ThemeId) => void>();

export function getSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) as ThemeId | null;
    if (raw && raw in THEMES) return raw;
  } catch {
    // Ignore storage unavailability
  }
  return 'chatgpt';
}

export function applyTheme(theme: ThemeId): void {
  const resolved = theme in THEMES ? theme : 'chatgpt';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
  }
  try {
    localStorage.setItem(STORAGE_KEY, resolved);
  } catch {
    // Ignore storage errors
  }
  for (const fn of listeners) fn(resolved);
}

export function useTheme(): [ThemeId, (theme: ThemeId) => void, ThemeDefinition] {
  const [theme, setTheme] = useState<ThemeId>(() => {
    const initial = getSavedTheme();
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = initial;
    }
    return initial;
  });

  useEffect(() => {
    const handler = (next: ThemeId) => setTheme(next);
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, []);

  const updateTheme = (next: ThemeId) => {
    applyTheme(next);
  };

  return [theme, updateTheme, THEMES[theme]];
}
