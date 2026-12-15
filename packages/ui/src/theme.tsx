// Appearance: Classic (the original sea-chart look) or Clean (neutral greys, thin lines, small corners).
// The choice is kept on this device and applied before the first render, so the page never flashes the other look.
import { useState } from 'react';
import './theme-clean.css';
import { PageHead } from './shared.tsx';

export type Theme = 'classic' | 'clean';
export const THEMES: [Theme, string, string][] = [
  ['classic', 'Classic', 'Warm paper, navy header, rounded cards. The look SpecKeel has always had.'],
  ['clean', 'Clean', 'Neutral greys, few lines, small corners, system fonts. Quiet in light and dark.'],
];
const KEY = 'speckeel.theme';
export const loadTheme = (): Theme => (localStorage.getItem(KEY) === 'clean' ? 'clean' : 'classic');

// The browser's toolbar colour follows the header of each look.
const BAR: Record<Theme, [light: string, dark: string]> = { classic: ['#233d5d', '#0a121d'], clean: ['#ffffff', '#111112'] };
export function applyTheme(t: Theme) {
  if (t === 'classic') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    m.content = BAR[t][m.media.includes('dark') ? 1 : 0];
  });
}
export function saveTheme(t: Theme) {
  localStorage.setItem(KEY, t);
  applyTheme(t);
}

/** A small picture of each look, drawn with its own colours, so the choice is visible before picking. */
function Preview({ t }: { t: Theme }) {
  return (
    <span className={`theme-preview tp-${t}`} aria-hidden="true">
      <span className="tp-bar"><i /><i /></span>
      <span className="tp-card"><b /><i /><i /></span>
      <span className="tp-row"><em /><em /></span>
    </span>
  );
}

export function Appearance() {
  const [theme, setTheme] = useState<Theme>(loadTheme);
  return (
    <>
      <PageHead title="Appearance" lede="How SpecKeel looks on this device. Light or dark follows your device setting." back={['#/', 'Home']} />
      <fieldset className="themes">
        <legend className="sr">Look</legend>
        {THEMES.map(([t, name, says]) => (
          <label key={t} className="theme-pick">
            <input type="radio" name="theme" checked={theme === t} onChange={() => { setTheme(t); saveTheme(t); }} />
            <Preview t={t} />
            <span className="theme-text"><b>{name}</b><small>{says}</small></span>
          </label>
        ))}
      </fieldset>
    </>
  );
}
