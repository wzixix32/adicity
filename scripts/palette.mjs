// Shared color-palette generator for both themes.
//
// Both themes run the same mixing steps. Only their role seeds and polarity
// differ. The light field is the icon yellow from icons/adicity-mark.svg; the
// dark accent is the icon green from the same mark. Both colors therefore
// appear in the derivation and in the resulting token set. The style tests
// assert that the committed CSS values match this output.

export const ICON_ANCHORS = Object.freeze({
  deepGreen: "#0f1a16",
  lightGreen: "#a6c0b2",
  yellow: "#f8e5a2",
});

const STEPS = Object.freeze({
  background: 0.6,
  surface: 0.435,
  surfaceHover: 0.06,
  border: 0.15,
  borderStrong: 0.32,
  accentBright: 0.25,
});

const SEEDS = {
  dark: {
    field: "#1e322d",
    paper: "#000000",
    contrast: "#ffffff",
    edge: "#758f82",
    ink: "#f4f7f1",
    muted: "#b8c9be",
    accent: ICON_ANCHORS.lightGreen,
    action: ICON_ANCHORS.yellow,
    actionInk: "#18231c",
    danger: "#e0a08f",
    teal: "#5d8680",
  },
  light: {
    field: ICON_ANCHORS.yellow,
    paper: "#ffffff",
    contrast: "#000000",
    edge: ICON_ANCHORS.deepGreen,
    ink: "#0c1412",
    muted: "#3e564b",
    accent: "#2f5b4e",
    action: "#1e4433",
    actionInk: ICON_ANCHORS.yellow,
    danger: "#8b4033",
    teal: "#4e7b73",
  },
};

/** @param {string} value */
function parseHex(value) {
  const match = /^#([0-9a-f]{6})$/i.exec(value);
  if (!match) throw new Error(`Expected a 6-digit hex color, got ${value}`);
  return [0, 2, 4].map((index) => Number.parseInt(match[1].slice(index, index + 2), 16));
}

/** @param {number[]} channels */
function toHex(channels) {
  return `#${channels
    .map((channel) =>
      Math.round(Math.min(255, Math.max(0, channel)))
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`;
}

/** @param {string} from @param {string} to @param {number} amount */
function mix(from, to, amount) {
  const a = parseHex(from);
  const b = parseHex(to);
  return toHex(a.map((channel, index) => channel + (b[index] - channel) * amount));
}

/** @param {string} color @param {number} alpha */
function alpha(color, value) {
  const [r, g, b] = parseHex(color);
  return `rgba(${r}, ${g}, ${b}, ${value})`;
}

/** @param {'dark' | 'light'} mode */
export function buildPalette(mode) {
  const seed = SEEDS[mode];
  if (!seed) throw new Error(`Unknown theme mode: ${mode}`);

  const bg = mix(seed.field, seed.paper, STEPS.background);
  const surface = mix(seed.field, seed.paper, STEPS.surface);
  const border = mix(seed.field, seed.edge, STEPS.border);
  const borderStrong = mix(seed.field, seed.edge, STEPS.borderStrong);
  const surfaceHover = mix(seed.field, seed.edge, STEPS.surfaceHover);
  const accentBright = mix(seed.accent, seed.contrast, STEPS.accentBright);

  return {
    bg,
    surface,
    "surface-2": seed.field,
    border,
    "border-strong": borderStrong,
    "surface-hover": surfaceHover,
    "header-bg": alpha(bg, 0.92),
    text: seed.ink,
    muted: seed.muted,
    accent: seed.accent,
    "accent-bright": accentBright,
    danger: seed.danger,
    "danger-bg": alpha(seed.danger, 0.12),
    "danger-border": alpha(seed.danger, 0.38),
    "danger-hover": alpha(seed.danger, 0.08),
    highlight: seed.action,
    teal: seed.teal,
    "primary-bg": seed.action,
    "primary-ink": seed.actionInk,
    "primary-hover-brightness": mode === "dark" ? 1.03 : 0.96,
  };
}
