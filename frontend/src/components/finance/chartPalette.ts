// Pulse OS chart series palette (docs/igt-os/PULSE_UI_SPEC.md). This is the ONE place raw hex
// is allowed in the UI: chart series need fixed, ordered, colour-blind-distinguishable fills.
// Always pair series with a text label/legend (never colour alone); grid/axis use tokens.
export const PULSE_SERIES = [
  '#8DBF2F',
  '#3FA7A0',
  '#E0A030',
  '#6B8FD6',
  '#D8644B',
  '#9A8CC9',
  '#4F9E6E',
  '#A3A19A',
] as const;

export const seriesColor = (i: number): string => PULSE_SERIES[((i % PULSE_SERIES.length) + PULSE_SERIES.length) % PULSE_SERIES.length];
