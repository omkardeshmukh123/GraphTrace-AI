// Canvas APIs require resolved color values. Read the shared palette once per lazy bundle.
const root = getComputedStyle(document.documentElement);
const token = (name: string) => root.getPropertyValue('--' + name).trim();
export const canvasTheme = {
  base: token('bg-base'), panel: token('bg-surface'), ink: token('text-primary'),
  secondary: token('text-secondary'), muted: token('text-muted'), accent: token('primary-light'),
  violet: token('violet'), warning: token('warning'), success: token('success'),
};
