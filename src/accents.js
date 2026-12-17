// Theme colour presets. Every tinted colour in styles.css keeps its own lightness
// and strength, and takes its hue from --hue. Green sets nothing, so the
// stylesheet's own hues apply.
export const ACCENTS = [
  { id: 'green', label: 'Green' },
  { id: 'blue', label: 'Blue', hue: 250, chroma: 1.2 },
  { id: 'purple', label: 'Purple', hue: 300, chroma: 1.2 },
  { id: 'rose', label: 'Rose', hue: 10, chroma: 1.3 },
  { id: 'orange', label: 'Orange', hue: 50, chroma: 1.2 },
  // Near-neutral greys; links keep their colour so they stay easy to spot.
  { id: 'graphite', label: 'Graphite', hue: 250, chroma: 0.12, linkChroma: 1 }
];

export const accentSwatch = ({ hue = 169, chroma = 1 }) => `oklch(0.6 ${(0.095 * chroma).toFixed(3)} ${hue})`;

const PROPERTIES = { '--hue': 'hue', '--chroma': 'chroma', '--link-chroma': 'linkChroma' };

// Sets the preset's properties on a CSSStyleDeclaration and returns its id.
export function applyAccent(style, id) {
  const accent = ACCENTS.find((candidate) => candidate.id === id) ?? ACCENTS[0];
  for (const [property, key] of Object.entries(PROPERTIES)) {
    if (accent[key] === undefined) style.removeProperty(property);
    else style.setProperty(property, String(accent[key]));
  }
  return accent.id;
}
