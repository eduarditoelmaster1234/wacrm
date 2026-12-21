/**
 * Deterministic vibrant avatar tones drawn from the WACRM identity
 * palette. Purely presentational — the same contact/name always gets
 * the same tone across inbox, contacts, pipelines and dashboards so
 * people stay recognisable while the list keeps its colour rhythm.
 */
export const AVATAR_TONES = [
  { bg: "#00B4D8", fg: "#032128" }, // cyan
  { bg: "#FF2E93", fg: "#2A0414" }, // magenta
  { bg: "#9D4EDD", fg: "#FFFFFF" }, // violet
  { bg: "#FF8800", fg: "#2A1500" }, // orange
  { bg: "#00D68F", fg: "#032019" }, // neon green
  { bg: "#FFD166", fg: "#2A1F00" }, // gold
  { bg: "#0A7A43", fg: "#F2FBFA" }, // emerald
  { bg: "#FF5C7A", fg: "#2A0710" }, // coral
] as const;

export function avatarTone(seed: string | null | undefined) {
  const value = (seed ?? "").trim();
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

export function initialsOfName(value: string | null | undefined): string {
  const parts = (value ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
