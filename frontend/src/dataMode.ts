// The static demo is selected at build time. Live requests never fall back to it.
export const isDemoMode = import.meta.env?.VITE_DEMO_MODE === '1';
