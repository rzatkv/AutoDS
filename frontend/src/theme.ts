import { apiGet, apiPut, getToken, isMockMode } from './api'
import { isDemoMode } from './config'

/**
 * AutoDS theme system.
 *
 * Same 40 presets (same ids and values), same light/dark/auto modes,
 * same custom-theme support ({accent, accent2, bg, surface}), same
 * CSS variables (--accent, --accent-2, --accent-soft,
 * --accent-gradient, --hero-gradient) applied from the active preset,
 * default preset = "default" (magenta/violet glass look).
 *
 * Differences (deliberate):
 * - Persistence is localStorage only. There is no per-admin server
 *   sync: AutoDS has no such endpoint, so there is no server sync here.
 * - No React context of its own: the existing AppProvider in
 *   context.tsx (which this file must stay compatible with) owns the
 *   resolved light/dark state. This module keeps the legacy exports
 *   `Theme`, `initialTheme` and `applyTheme` with their exact old
 *   signatures so context.tsx needs no change; the picker in
 *   components/ThemePicker.tsx drives mode/preset/custom through
 *   `applyThemeFull`, and both sides stay in sync via the
 *   `autods-theme-change` window event.
 * - The legacy localStorage key `autods.theme` keeps holding the
 *   *resolved* theme ("light" | "dark") so existing behaviour/tests
 *   keep working; the mode/preset/custom live under their own keys.
 */

export type Theme = 'light' | 'dark' // resolved theme (legacy, context.tsx)
export type ThemeMode = 'light' | 'dark' | 'auto'

/** Per-admin theme preferences, stored server-side (GET/PUT
 * /users/me/preferences) in real mode. Demo mode stays localStorage-only
 * (§17: the demo has no backend to sync with). */
export interface ThemePreferences {
  theme_mode: ThemeMode
  theme_preset: string
  theme_custom: CustomTheme
}

export interface ThemeVariant {
  accent: string
  accent2: string
  accentSoft: string
  gradient: string
  hero: string
}

export interface ThemePreset {
  id: string
  light: ThemeVariant
  dark: ThemeVariant
}

export interface CustomTheme {
  accent: string
  accent2: string
  bg: string
  surface: string
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "default",
    light: {accent: "#6D5DF6", accent2: "#5A48E8", accentSoft: "#EDEBFF", gradient: "linear-gradient(135deg, #C1165E, #E56B8F, #6D5DF6, #7B6CFF)", hero: "linear-gradient(135deg, #FFB3E2, #C4A8FF, #8ED8FF, #9FF0E4)"},
    dark: {accent: "#7B6CFF", accent2: "#6D5DF6", accentSoft: "#2B3054", gradient: "linear-gradient(135deg, #C1165E, #E56B8F, #6D5DF6, #7B6CFF)", hero: "linear-gradient(135deg, #3A2B4D, #2C2A55, #1E3A55, #173F3A)"},
  },
  {
    id: "ocean",
    light: {accent: "#0284C7", accent2: "#0369A1", accentSoft: "#E0F2FE", gradient: "linear-gradient(135deg, #0EA5E9, #0284C7, #2563EB, #1D4ED8)", hero: "linear-gradient(135deg, #BAE6FD, #7DD3FC, #93C5FD, #BFDBFE)"},
    dark: {accent: "#38BDF8", accent2: "#0284C7", accentSoft: "#0C2D48", gradient: "linear-gradient(135deg, #0EA5E9, #0284C7, #2563EB, #1D4ED8)", hero: "linear-gradient(135deg, #0C2436, #0F2F4A, #12294D, #0E2A3F)"},
  },
  {
    id: "forest",
    light: {accent: "#16A34A", accent2: "#15803D", accentSoft: "#DCFCE7", gradient: "linear-gradient(135deg, #22C55E, #16A34A, #059669, #0D9488)", hero: "linear-gradient(135deg, #BBF7D0, #86EFAC, #6EE7B7, #99F6E4)"},
    dark: {accent: "#4ADE80", accent2: "#16A34A", accentSoft: "#0F2E1D", gradient: "linear-gradient(135deg, #22C55E, #16A34A, #059669, #0D9488)", hero: "linear-gradient(135deg, #10291A, #0F2E22, #0C2B25, #0F2A24)"},
  },
  {
    id: "sunset",
    light: {accent: "#EA580C", accent2: "#DC2626", accentSoft: "#FFEDD5", gradient: "linear-gradient(135deg, #F97316, #EA580C, #DC2626, #DB2777)", hero: "linear-gradient(135deg, #FED7AA, #FDBA74, #FCA5A5, #F9A8D4)"},
    dark: {accent: "#FB923C", accent2: "#EA580C", accentSoft: "#3A1D0D", gradient: "linear-gradient(135deg, #F97316, #EA580C, #DC2626, #DB2777)", hero: "linear-gradient(135deg, #2E1A0E, #331A10, #2E1414, #2A1420)"},
  },
  {
    id: "graphite",
    light: {accent: "#475569", accent2: "#334155", accentSoft: "#E2E8F0", gradient: "linear-gradient(135deg, #64748B, #475569, #334155, #1E293B)", hero: "linear-gradient(135deg, #E2E8F0, #CBD5E1, #C7D2FE, #E0E7FF)"},
    dark: {accent: "#94A3B8", accent2: "#64748B", accentSoft: "#1E293B", gradient: "linear-gradient(135deg, #64748B, #475569, #334155, #1E293B)", hero: "linear-gradient(135deg, #1E293B, #1A2433, #1B2536, #1C2331)"},
  },
  {
    id: "rose",
    light: {accent: "#F43F5E", accent2: "#E11D48", accentSoft: "#FFF1F2", gradient: "linear-gradient(135deg, #FB7185, #F43F5E, #E11D48, #DB2777)", hero: "linear-gradient(135deg, #FFE4E6, #FECDD3, #FBCFE8, #F5D0FE)"},
    dark: {accent: "#FB7185", accent2: "#F43F5E", accentSoft: "#3B1220", gradient: "linear-gradient(135deg, #FB7185, #F43F5E, #E11D48, #DB2777)", hero: "linear-gradient(135deg, #2E1218, #33121C, #2A1226, #2E1226)"},
  },
  {
    id: "teal",
    light: {accent: "#0D9488", accent2: "#0F766E", accentSoft: "#CCFBF1", gradient: "linear-gradient(135deg, #2DD4BF, #0D9488, #0F766E, #0369A1)", hero: "linear-gradient(135deg, #CCFBF1, #99F6E4, #A7F3D0, #BAE6FD)"},
    dark: {accent: "#2DD4BF", accent2: "#0D9488", accentSoft: "#0B2E2A", gradient: "linear-gradient(135deg, #2DD4BF, #0D9488, #0F766E, #0369A1)", hero: "linear-gradient(135deg, #0B2622, #0C2E2A, #0B2B28, #0C2436)"},
  },
  {
    id: "amber",
    light: {accent: "#D97706", accent2: "#B45309", accentSoft: "#FEF3C7", gradient: "linear-gradient(135deg, #FBBF24, #D97706, #B45309, #92400E)", hero: "linear-gradient(135deg, #FEF3C7, #FDE68A, #FCD34D, #FDBA74)"},
    dark: {accent: "#FBBF24", accent2: "#D97706", accentSoft: "#33230B", gradient: "linear-gradient(135deg, #FBBF24, #D97706, #B45309, #92400E)", hero: "linear-gradient(135deg, #2E2110, #33230B, #2E2410, #2A1E10)"},
  },
  {
    id: "lime",
    light: {accent: "#65A30D", accent2: "#4D7C0F", accentSoft: "#ECFCCB", gradient: "linear-gradient(135deg, #A3E635, #65A30D, #4D7C0F, #166534)", hero: "linear-gradient(135deg, #ECFCCB, #D9F99D, #BEF264, #86EFAC)"},
    dark: {accent: "#A3E635", accent2: "#65A30D", accentSoft: "#1E2E0C", gradient: "linear-gradient(135deg, #A3E635, #65A30D, #4D7C0F, #166534)", hero: "linear-gradient(135deg, #1A240C, #1E2E0C, #16240E, #10291A)"},
  },
  {
    id: "ruby",
    light: {accent: "#BE123C", accent2: "#9F1239", accentSoft: "#FFE4E6", gradient: "linear-gradient(135deg, #F43F5E, #BE123C, #9F1239, #881337)", hero: "linear-gradient(135deg, #FFE4E6, #FECDD3, #FDA4AF, #F9A8D4)"},
    dark: {accent: "#F87171", accent2: "#BE123C", accentSoft: "#3A0E16", gradient: "linear-gradient(135deg, #F43F5E, #BE123C, #9F1239, #881337)", hero: "linear-gradient(135deg, #2E0E14, #331016, #2A0E18, #2E1218)"},
  },
  // v3.0.5: 10 more presets (20 total) — every hue distinct from the
  // first 10 and from each other.
  {
    id: "midnight",
    light: {accent: "#4338CA", accent2: "#3730A3", accentSoft: "#E0E7FF", gradient: "linear-gradient(135deg, #6366F1, #4338CA, #3730A3, #1E1B4B)", hero: "linear-gradient(135deg, #E0E7FF, #C7D2FE, #A5B4FC, #C4B5FD)"},
    dark: {accent: "#818CF8", accent2: "#4338CA", accentSoft: "#1A1B3A", gradient: "linear-gradient(135deg, #6366F1, #4338CA, #3730A3, #1E1B4B)", hero: "linear-gradient(135deg, #14142E, #1A1B3A, #16173A, #1B1736)"},
  },
  {
    id: "coral",
    light: {accent: "#F4503C", accent2: "#E11D48", accentSoft: "#FFEBE8", gradient: "linear-gradient(135deg, #FF8A70, #F4503C, #E11D48, #DB2777)", hero: "linear-gradient(135deg, #FFEBE8, #FED7D7, #FECACA, #FBCFE8)"},
    dark: {accent: "#FF8A70", accent2: "#F4503C", accentSoft: "#3A1712", gradient: "linear-gradient(135deg, #FF8A70, #F4503C, #E11D48, #DB2777)", hero: "linear-gradient(135deg, #2E1410, #3A1712, #2E1220, #33121E)"},
  },
  {
    id: "mint",
    light: {accent: "#10B981", accent2: "#047857", accentSoft: "#D1FAE5", gradient: "linear-gradient(135deg, #6EE7B7, #10B981, #047857, #0D9488)", hero: "linear-gradient(135deg, #D1FAE5, #A7F3D0, #6EE7B7, #99F6E4)"},
    dark: {accent: "#34D399", accent2: "#10B981", accentSoft: "#0B2E24", gradient: "linear-gradient(135deg, #6EE7B7, #10B981, #047857, #0D9488)", hero: "linear-gradient(135deg, #0B241C, #0B2E24, #0C2A26, #0B2622)"},
  },
  {
    id: "sky",
    light: {accent: "#38BDF8", accent2: "#0284C7", accentSoft: "#E0F2FE", gradient: "linear-gradient(135deg, #7DD3FC, #38BDF8, #0284C7, #0369A1)", hero: "linear-gradient(135deg, #E0F2FE, #BAE6FD, #7DD3FC, #BFDBFE)"},
    dark: {accent: "#7DD3FC", accent2: "#38BDF8", accentSoft: "#0C2D48", gradient: "linear-gradient(135deg, #7DD3FC, #38BDF8, #0284C7, #0369A1)", hero: "linear-gradient(135deg, #0C2436, #0C2D48, #0E2A3F, #12294D)"},
  },
  {
    id: "plum",
    light: {accent: "#A21CAF", accent2: "#86198F", accentSoft: "#FAE8FF", gradient: "linear-gradient(135deg, #E879F9, #A21CAF, #86198F, #701A75)", hero: "linear-gradient(135deg, #FAE8FF, #F5D0FE, #F0ABFC, #E9D5FF)"},
    dark: {accent: "#E879F9", accent2: "#A21CAF", accentSoft: "#2E0E33", gradient: "linear-gradient(135deg, #E879F9, #A21CAF, #86198F, #701A75)", hero: "linear-gradient(135deg, #2A0E2E, #2E0E33, #2A1230, #2E1233)"},
  },
  {
    id: "gold",
    light: {accent: "#CA8A04", accent2: "#A16207", accentSoft: "#FEF9C3", gradient: "linear-gradient(135deg, #FDE047, #EAB308, #CA8A04, #A16207)", hero: "linear-gradient(135deg, #FEF9C3, #FEF08A, #FDE047, #FCD34D)"},
    dark: {accent: "#FACC15", accent2: "#CA8A04", accentSoft: "#2E250B", gradient: "linear-gradient(135deg, #FDE047, #EAB308, #CA8A04, #A16207)", hero: "linear-gradient(135deg, #2A220E, #2E250B, #2A2110, #2E2410)"},
  },
  {
    id: "crimson",
    light: {accent: "#DC2626", accent2: "#991B1B", accentSoft: "#FEE2E2", gradient: "linear-gradient(135deg, #F87171, #DC2626, #991B1B, #7F1D1D)", hero: "linear-gradient(135deg, #FEE2E2, #FECACA, #FCA5A5, #FDA4AF)"},
    dark: {accent: "#EF4444", accent2: "#DC2626", accentSoft: "#3A0E0E", gradient: "linear-gradient(135deg, #F87171, #DC2626, #991B1B, #7F1D1D)", hero: "linear-gradient(135deg, #2E0E0E, #3A0E0E, #2E1414, #331016)"},
  },
  {
    id: "azure",
    light: {accent: "#2563EB", accent2: "#1D4ED8", accentSoft: "#DBEAFE", gradient: "linear-gradient(135deg, #60A5FA, #2563EB, #1D4ED8, #1E40AF)", hero: "linear-gradient(135deg, #DBEAFE, #BFDBFE, #93C5FD, #C7D2FE)"},
    dark: {accent: "#60A5FA", accent2: "#2563EB", accentSoft: "#0E1E3A", gradient: "linear-gradient(135deg, #60A5FA, #2563EB, #1D4ED8, #1E40AF)", hero: "linear-gradient(135deg, #0E1A2E, #0E1E3A, #101E38, #12294D)"},
  },
  {
    id: "lavender",
    light: {accent: "#8B5CF6", accent2: "#7C3AED", accentSoft: "#EDE9FE", gradient: "linear-gradient(135deg, #C4B5FD, #8B5CF6, #7C3AED, #6D28D9)", hero: "linear-gradient(135deg, #EDE9FE, #DDD6FE, #C4B5FD, #E9D5FF)"},
    dark: {accent: "#A78BFA", accent2: "#8B5CF6", accentSoft: "#1E1733", gradient: "linear-gradient(135deg, #C4B5FD, #8B5CF6, #7C3AED, #6D28D9)", hero: "linear-gradient(135deg, #1A142E, #1E1733, #191430, #201836)"},
  },
  {
    id: "slate",
    light: {accent: "#64748B", accent2: "#475569", accentSoft: "#F1F5F9", gradient: "linear-gradient(135deg, #94A3B8, #64748B, #475569, #334155)", hero: "linear-gradient(135deg, #F1F5F9, #E2E8F0, #CBD5E1, #C7D2FE)"},
    dark: {accent: "#E2E8F0", accent2: "#64748B", accentSoft: "#1E293B", gradient: "linear-gradient(135deg, #94A3B8, #64748B, #475569, #334155)", hero: "linear-gradient(135deg, #1A2433, #1E293B, #1B2536, #1E293B)"},
  },
  // v3.0.5 (40-preset correction): 20 more presets (40 total). Every
  // light accent is distinct from the other 39; dark accents are
  // distinct within this group of 20.
  {
    id: "citrine",
    light: {accent: "#EAB308", accent2: "#CA8A04", accentSoft: "#FEF9C3", gradient: "linear-gradient(135deg, #FDE047, #EAB308, #CA8A04, #A16207)", hero: "linear-gradient(135deg, #FEF9C3, #FEF08A, #FDE047, #FACC15)"},
    dark: {accent: "#FDE047", accent2: "#EAB308", accentSoft: "#33270B", gradient: "linear-gradient(135deg, #FDE047, #EAB308, #CA8A04, #A16207)", hero: "linear-gradient(135deg, #2E250B, #33270B, #2A2210, #241E0B)"},
  },
  {
    id: "cyan",
    light: {accent: "#0891B2", accent2: "#0E7490", accentSoft: "#CFFAFE", gradient: "linear-gradient(135deg, #22D3EE, #0891B2, #0E7490, #155E75)", hero: "linear-gradient(135deg, #CFFAFE, #A5F3FC, #67E8F9, #BAE6FD)"},
    dark: {accent: "#22D3EE", accent2: "#0891B2", accentSoft: "#0B2E33", gradient: "linear-gradient(135deg, #22D3EE, #0891B2, #0E7490, #155E75)", hero: "linear-gradient(135deg, #082A30, #0B2E33, #0A2A30, #0C2436)"},
  },
  {
    id: "pink",
    light: {accent: "#EC4899", accent2: "#DB2777", accentSoft: "#FCE7F3", gradient: "linear-gradient(135deg, #F9A8D4, #EC4899, #DB2777, #BE185D)", hero: "linear-gradient(135deg, #FCE7F3, #FBCFE8, #F9A8D4, #F5D0FE)"},
    dark: {accent: "#F472B6", accent2: "#EC4899", accentSoft: "#33122A", gradient: "linear-gradient(135deg, #F9A8D4, #EC4899, #DB2777, #BE185D)", hero: "linear-gradient(135deg, #2E1226, #33122A, #2A1226, #2E1226)"},
  },
  {
    id: "fuchsia",
    light: {accent: "#C026D3", accent2: "#A21CAF", accentSoft: "#FAE8FF", gradient: "linear-gradient(135deg, #E879F9, #C026D3, #A21CAF, #86198F)", hero: "linear-gradient(135deg, #FAE8FF, #F5D0FE, #E9D5FF, #DDD6FE)"},
    dark: {accent: "#D8B4FE", accent2: "#C026D3", accentSoft: "#2E1233", gradient: "linear-gradient(135deg, #E879F9, #C026D3, #A21CAF, #86198F)", hero: "linear-gradient(135deg, #26122E, #2E1233, #241230, #2A1230)"},
  },
  {
    id: "iris",
    light: {accent: "#6366F1", accent2: "#4F46E5", accentSoft: "#E0E7FF", gradient: "linear-gradient(135deg, #A5B4FC, #6366F1, #4F46E5, #4338CA)", hero: "linear-gradient(135deg, #E0E7FF, #C7D2FE, #A5B4FC, #C4B5FD)"},
    dark: {accent: "#A5B4FC", accent2: "#6366F1", accentSoft: "#1A1B3A", gradient: "linear-gradient(135deg, #A5B4FC, #6366F1, #4F46E5, #4338CA)", hero: "linear-gradient(135deg, #14142E, #1A1B3A, #16173A, #1B1736)"},
  },
  {
    id: "tangerine",
    light: {accent: "#F97316", accent2: "#EA580C", accentSoft: "#FFEDD5", gradient: "linear-gradient(135deg, #FDBA74, #F97316, #EA580C, #C2410C)", hero: "linear-gradient(135deg, #FFEDD5, #FED7AA, #FDBA74, #FCA5A5)"},
    dark: {accent: "#FDBA74", accent2: "#F97316", accentSoft: "#331A10", gradient: "linear-gradient(135deg, #FDBA74, #F97316, #EA580C, #C2410C)", hero: "linear-gradient(135deg, #2E1A0E, #331A10, #2A1A0E, #2E1414)"},
  },
  {
    id: "olive",
    light: {accent: "#84CC16", accent2: "#65A30D", accentSoft: "#ECFCCB", gradient: "linear-gradient(135deg, #BEF264, #84CC16, #65A30D, #4D7C0F)", hero: "linear-gradient(135deg, #ECFCCB, #D9F99D, #BEF264, #A7F3D0)"},
    dark: {accent: "#BEF264", accent2: "#84CC16", accentSoft: "#1E2E0C", gradient: "linear-gradient(135deg, #BEF264, #84CC16, #65A30D, #4D7C0F)", hero: "linear-gradient(135deg, #1A240C, #1E2E0C, #16240E, #10291A)"},
  },
  {
    id: "berry",
    light: {accent: "#BE185D", accent2: "#9D174D", accentSoft: "#FCE7F3", gradient: "linear-gradient(135deg, #F472B6, #BE185D, #9D174D, #831843)", hero: "linear-gradient(135deg, #FCE7F3, #FBCFE8, #F9A8D4, #FECDD3)"},
    dark: {accent: "#EC4899", accent2: "#BE185D", accentSoft: "#2E1226", gradient: "linear-gradient(135deg, #F472B6, #BE185D, #9D174D, #831843)", hero: "linear-gradient(135deg, #2E1226, #33122A, #2A1226, #2E1226)"},
  },
  {
    id: "navy",
    light: {accent: "#1E3A8A", accent2: "#1E40AF", accentSoft: "#DBEAFE", gradient: "linear-gradient(135deg, #60A5FA, #2563EB, #1E40AF, #1E3A8A)", hero: "linear-gradient(135deg, #DBEAFE, #BFDBFE, #93C5FD, #C7D2FE)"},
    dark: {accent: "#BFDBFE", accent2: "#2563EB", accentSoft: "#0F1F3D", gradient: "linear-gradient(135deg, #60A5FA, #2563EB, #1E40AF, #1E3A8A)", hero: "linear-gradient(135deg, #0B1526, #0F1F3D, #0C1A33, #101A2E)"},
  },
  {
    id: "wine",
    light: {accent: "#881337", accent2: "#9F1239", accentSoft: "#FFE4E6", gradient: "linear-gradient(135deg, #F43F5E, #881337, #9F1239, #4C0519)", hero: "linear-gradient(135deg, #FFE4E6, #FECDD3, #FDA4AF, #F9A8D4)"},
    dark: {accent: "#F9A8D4", accent2: "#881337", accentSoft: "#2E0E14", gradient: "linear-gradient(135deg, #F43F5E, #881337, #9F1239, #4C0519)", hero: "linear-gradient(135deg, #2E0E14, #331016, #2A0E18, #2E1218)"},
  },
  {
    id: "jade",
    light: {accent: "#047857", accent2: "#065F46", accentSoft: "#D1FAE5", gradient: "linear-gradient(135deg, #34D399, #047857, #065F46, #064E3B)", hero: "linear-gradient(135deg, #D1FAE5, #A7F3D0, #6EE7B7, #99F6E4)"},
    dark: {accent: "#6EE7B7", accent2: "#047857", accentSoft: "#0B2E26", gradient: "linear-gradient(135deg, #34D399, #047857, #065F46, #064E3B)", hero: "linear-gradient(135deg, #0B2622, #0B2E26, #0A2A24, #0C2B25)"},
  },
  {
    id: "aqua",
    light: {accent: "#06B6D4", accent2: "#0891B2", accentSoft: "#CFFAFE", gradient: "linear-gradient(135deg, #67E8F9, #06B6D4, #0891B2, #0E7490)", hero: "linear-gradient(135deg, #CFFAFE, #A5F3FC, #67E8F9, #BAE6FD)"},
    dark: {accent: "#67E8F9", accent2: "#06B6D4", accentSoft: "#0A2A30", gradient: "linear-gradient(135deg, #67E8F9, #06B6D4, #0891B2, #0E7490)", hero: "linear-gradient(135deg, #082A30, #0B2E33, #0A2A30, #0C2436)"},
  },
  {
    id: "magenta",
    light: {accent: "#D946EF", accent2: "#C026D3", accentSoft: "#FAE8FF", gradient: "linear-gradient(135deg, #F0ABFC, #D946EF, #C026D3, #A21CAF)", hero: "linear-gradient(135deg, #FAE8FF, #F5D0FE, #E9D5FF, #FBCFE8)"},
    dark: {accent: "#F0ABFC", accent2: "#D946EF", accentSoft: "#2E1233", gradient: "linear-gradient(135deg, #F0ABFC, #D946EF, #C026D3, #A21CAF)", hero: "linear-gradient(135deg, #26122E, #2E1233, #241230, #2A1230)"},
  },
  {
    id: "brick",
    light: {accent: "#B91C1C", accent2: "#991B1B", accentSoft: "#FEE2E2", gradient: "linear-gradient(135deg, #F87171, #B91C1C, #991B1B, #7F1D1D)", hero: "linear-gradient(135deg, #FEE2E2, #FECACA, #FDA4AF, #FCA5A5)"},
    dark: {accent: "#FDA4AF", accent2: "#B91C1C", accentSoft: "#2E0E0E", gradient: "linear-gradient(135deg, #F87171, #B91C1C, #991B1B, #7F1D1D)", hero: "linear-gradient(135deg, #2E0E0E, #331010, #2A0E0E, #2E1212)"},
  },
  {
    id: "bronze",
    light: {accent: "#92400E", accent2: "#78350F", accentSoft: "#FEF3C7", gradient: "linear-gradient(135deg, #FBBF24, #92400E, #78350F, #451A03)", hero: "linear-gradient(135deg, #FEF3C7, #FDE68A, #FCD34D, #FDBA74)"},
    dark: {accent: "#FDE68A", accent2: "#92400E", accentSoft: "#2E2110", gradient: "linear-gradient(135deg, #FBBF24, #92400E, #78350F, #451A03)", hero: "linear-gradient(135deg, #2E2110, #33230B, #2E2410, #2A1E10)"},
  },
  {
    id: "steel",
    light: {accent: "#334155", accent2: "#1E293B", accentSoft: "#F1F5F9", gradient: "linear-gradient(135deg, #94A3B8, #475569, #334155, #1E293B)", hero: "linear-gradient(135deg, #F1F5F9, #E2E8F0, #CBD5E1, #C7D2FE)"},
    dark: {accent: "#CBD5E1", accent2: "#64748B", accentSoft: "#1E293B", gradient: "linear-gradient(135deg, #94A3B8, #475569, #334155, #1E293B)", hero: "linear-gradient(135deg, #1A2433, #1E293B, #1B2536, #1C2331)"},
  },
  {
    id: "blush",
    light: {accent: "#F472B6", accent2: "#EC4899", accentSoft: "#FCE7F3", gradient: "linear-gradient(135deg, #FBCFE8, #F472B6, #EC4899, #DB2777)", hero: "linear-gradient(135deg, #FCE7F3, #FBCFE8, #F9A8D4, #F5D0FE)"},
    dark: {accent: "#FBCFE8", accent2: "#F472B6", accentSoft: "#33122A", gradient: "linear-gradient(135deg, #FBCFE8, #F472B6, #EC4899, #DB2777)", hero: "linear-gradient(135deg, #2E1226, #33122A, #2A1226, #2E1226)"},
  },
  {
    id: "moss",
    light: {accent: "#3F6212", accent2: "#365314", accentSoft: "#ECFCCB", gradient: "linear-gradient(135deg, #A3E635, #65A30D, #3F6212, #365314)", hero: "linear-gradient(135deg, #ECFCCB, #D9F99D, #BEF264, #A7F3D0)"},
    dark: {accent: "#D9F99D", accent2: "#65A30D", accentSoft: "#1E2E0C", gradient: "linear-gradient(135deg, #A3E635, #65A30D, #3F6212, #365314)", hero: "linear-gradient(135deg, #1A240C, #1E2E0C, #16240E, #10291A)"},
  },
  {
    id: "apricot",
    light: {accent: "#FB923C", accent2: "#F97316", accentSoft: "#FFEDD5", gradient: "linear-gradient(135deg, #FED7AA, #FB923C, #F97316, #EA580C)", hero: "linear-gradient(135deg, #FFEDD5, #FED7AA, #FDBA74, #FCA5A5)"},
    dark: {accent: "#FED7AA", accent2: "#FB923C", accentSoft: "#331A10", gradient: "linear-gradient(135deg, #FED7AA, #FB923C, #F97316, #EA580C)", hero: "linear-gradient(135deg, #2E1A0E, #331A10, #2A1A0E, #2E1414)"},
  },
  {
    id: "cobalt",
    light: {accent: "#1E40AF", accent2: "#1D4ED8", accentSoft: "#DBEAFE", gradient: "linear-gradient(135deg, #60A5FA, #2563EB, #1E40AF, #1E3A8A)", hero: "linear-gradient(135deg, #DBEAFE, #BFDBFE, #93C5FD, #C7D2FE)"},
    dark: {accent: "#93C5FD", accent2: "#1E40AF", accentSoft: "#0F1F3D", gradient: "linear-gradient(135deg, #60A5FA, #2563EB, #1E40AF, #1E3A8A)", hero: "linear-gradient(135deg, #0B1526, #0F1F3D, #0C1A33, #101A2E)"},
  },
];

/** Valid preset ids, derived from THEME_PRESETS (single source of
 * truth) plus "custom" — a hand-written list drifted before and
 * dropped stored presets after reload. */
export const THEME_PRESET_IDS: string[] = [...THEME_PRESETS.map((p) => p.id), 'custom']

export const THEME_MODES: ThemeMode[] = ['light', 'dark', 'auto']
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const CUSTOM_FIELDS: Array<keyof CustomTheme> = ['accent', 'accent2', 'bg', 'surface']

const MODE_KEY = 'autods.theme.mode'
const PRESET_KEY = 'autods.theme.preset'
const CUSTOM_KEY = 'autods.theme.custom'
/** Legacy key: holds the *resolved* theme ("light" | "dark"). */
const STORAGE_KEY = 'autods.theme'

export const THEME_CHANGE_EVENT = 'autods-theme-change'

export const DEFAULT_CUSTOM: CustomTheme = {accent: "#6D5DF6", accent2: "#5A48E8", bg: "#F6F6FB", surface: "#FFFFFF"};

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

/** Stored mode, falling back to the legacy resolved value (a user who
 * only ever used the old light/dark toggle has no mode key) and then
 * to "dark" — the default is dark. A stored choice is
 * never overridden: this fallback only applies when nothing is stored. */
export function initialMode(): ThemeMode {
  if (typeof window === 'undefined') return 'dark'
  try {
    const saved = window.localStorage.getItem(MODE_KEY)
    if (saved === 'light' || saved === 'dark' || saved === 'auto') return saved
    const legacy = window.localStorage.getItem(STORAGE_KEY)
    if (legacy === 'light' || legacy === 'dark') return legacy
  } catch {
    /* storage unavailable — fall through to dark */
  }
  return 'dark'
}

export function initialPreset(): string {
  if (typeof window === 'undefined') return 'default'
  try {
    const saved = window.localStorage.getItem(PRESET_KEY)
    if (saved && THEME_PRESET_IDS.includes(saved)) return saved
  } catch {
    /* storage unavailable */
  }
  return 'default'
}

export function initialCustom(): CustomTheme {
  const saved = readJSON<Partial<CustomTheme>>(CUSTOM_KEY, {})
  const out: CustomTheme = { ...DEFAULT_CUSTOM }
  for (const k of CUSTOM_FIELDS) {
    if (typeof saved[k] === 'string' && HEX_RE.test(saved[k] as string)) {
      out[k] = saved[k] as string
    }
  }
  return out
}

/** The currently applied theme preferences, for callers that PUT the
 * full preferences object (the calendar-system save reuses the theme
 * fields so the server-side PUT validation — theme_mode + theme_preset
 * required — stays satisfied). */
export function getCurrentThemePrefs(): ThemePreferences {
  return { theme_mode: initialMode(), theme_preset: initialPreset(), theme_custom: initialCustom() }
}

export function resolveMode(mode: ThemeMode): Theme {
  if (mode === 'dark') return 'dark'
  if (mode === 'light') return 'light'
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'light'
}

/** Legacy entry point (context.tsx): the resolved theme on first
 * paint, from the stored mode (or the legacy stored value). */
export function initialTheme(): Theme {
  return resolveMode(initialMode())
}

/**
 * Apply one preset's brand variables to <html> as INLINE styles —
 * the single source of truth for named presets.
 * --bg/--surface are NOT set for named presets: they come from the
 * [data-theme] rules in styles.css. Switching away from "custom"
 * removes the inline --bg/--surface the custom preset had set.
 */
export function applyPresetVars(
  root: HTMLElement,
  presetId: string,
  resolvedMode: Theme,
  customVals: CustomTheme,
): void {
  if (presetId === 'custom') {
    root.style.setProperty('--accent', customVals.accent)
    root.style.setProperty('--accent-2', customVals.accent2)
    root.style.setProperty(
      '--accent-gradient',
      `linear-gradient(135deg, ${customVals.accent}, ${customVals.accent2})`,
    )
    root.style.setProperty(
      '--accent-soft',
      `color-mix(in srgb, ${customVals.accent} 14%, ${customVals.surface})`,
    )
    root.style.setProperty(
      '--hero-gradient',
      `linear-gradient(135deg, ${customVals.accent}, ${customVals.accent2})`,
    )
    root.style.setProperty('--bg', customVals.bg)
    root.style.setProperty('--surface', customVals.surface)
    return
  }
  const p = THEME_PRESETS.find((x) => x.id === presetId)
  const v = p ? p[resolvedMode] : null
  if (v) {
    root.style.setProperty('--accent', v.accent)
    root.style.setProperty('--accent-2', v.accent2)
    root.style.setProperty('--accent-gradient', v.gradient)
    root.style.setProperty('--accent-soft', v.accentSoft)
    root.style.setProperty('--hero-gradient', v.hero)
  } else {
    // Unknown preset (e.g. a stale stored id): fall back to the
    // :root defaults by removing the inline overrides.
    root.style.removeProperty('--accent')
    root.style.removeProperty('--accent-2')
    root.style.removeProperty('--accent-gradient')
    root.style.removeProperty('--accent-soft')
    root.style.removeProperty('--hero-gradient')
  }
  root.style.removeProperty('--bg')
  root.style.removeProperty('--surface')
}

function dispatchThemeChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT))
  }
}

/**
 * Server-side theme sync (§17, 2026-11-30): the user's report was that
 * the admin theme did not survive logout/login. Reproduction showed the
 * localStorage path itself works on one device (mode + preset + custom
 * survive logout, re-login and reload), so the gap is cross-device:
 * localStorage never leaves the device. Real mode therefore syncs the
 * theme per-admin to the backend (GET/PUT /users/me/preferences); demo mode stays
 * localStorage-only — the demo has no backend and the brief requires
 * demo changes to stay session-local.
 *
 * Ordering rules (do not "simplify" these — each one prevents a
 * clobber):
 * - The server is the source of truth AFTER login: syncThemeFromServer
 *   runs on sign-in and on boot with a stored token, and overwrites
 *   the local theme with the server values.
 * - The legacy applyTheme() path never pushes: on boot it applies the
 *   local theme first, and pushing there would overwrite the server
 *   prefs with stale local defaults on a second device. Only
 *   applyThemeFull() (an explicit user change via the picker or the
 *   header toggle) pushes.
 * - Pushes are deduplicated against the last synced snapshot, so a
 *   server pull never echoes back as a push.
 */
function prefsSnapshot(mode: ThemeMode, preset: string, custom: CustomTheme): string {
  return JSON.stringify({ theme_mode: mode, theme_preset: preset, theme_custom: custom })
}

/** Last snapshot known to be on the server (null = unknown). */
let lastSyncedSnapshot: string | null = null

function serverSyncAllowed(): boolean {
  if (typeof window === 'undefined') return false
  if (isDemoMode() || isMockMode()) return false
  return getToken() !== null
}

function validMode(value: unknown): ThemeMode | null {
  return value === 'light' || value === 'dark' || value === 'auto' ? value : null
}

function validPreset(value: unknown): string | null {
  return typeof value === 'string' && THEME_PRESET_IDS.includes(value) ? value : null
}

function validCustom(value: unknown): CustomTheme | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<CustomTheme>
  const out: CustomTheme = { ...DEFAULT_CUSTOM }
  for (const k of CUSTOM_FIELDS) {
    if (typeof v[k] === 'string' && HEX_RE.test(v[k] as string)) out[k] = v[k] as string
    else return null
  }
  return out
}

/** Pull the admin's saved theme from the server and apply it. Returns
 * true when server prefs were applied, false when sync is unavailable
 * (demo/mock mode, no token) or the fetch failed — the local theme
 * stays untouched in every false case. */
export async function syncThemeFromServer(): Promise<boolean> {
  if (!serverSyncAllowed()) return false
  try {
    const { data } = await apiGet<Partial<ThemePreferences>>('/users/me/preferences')
    const mode = validMode(data?.theme_mode) ?? initialMode()
    const preset = validPreset(data?.theme_preset) ?? initialPreset()
    const custom = validCustom(data?.theme_custom) ?? initialCustom()
    lastSyncedSnapshot = prefsSnapshot(mode, preset, custom)
    applyThemeFull(mode, preset, custom)
    return true
  } catch {
    return false
  }
}

/** Push the current local theme to the server when it differs from the
 * last synced snapshot. Fire-and-forget; a failed push clears the
 * snapshot so the next change retries. No-op in demo/mock mode or
 * without a token. */
export function syncThemeToServer(): void {
  if (!serverSyncAllowed()) return
  const snapshot = prefsSnapshot(initialMode(), initialPreset(), initialCustom())
  if (snapshot === lastSyncedSnapshot) return
  lastSyncedSnapshot = snapshot
  const prefs = JSON.parse(snapshot) as ThemePreferences
  apiPut('/users/me/preferences', prefs).catch(() => {
    lastSyncedSnapshot = null
  })
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** Apply mode + preset + custom to <html> and persist all of it.
 * Used by the theme picker. */
export function applyThemeFull(mode: ThemeMode, preset: string, custom: CustomTheme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (!prefersReducedMotion()) {
    root.classList.add('theme-animating')
    void root.offsetWidth // force reflow: transition is live before the values change
    window.setTimeout(() => root.classList.remove('theme-animating'), 450)
  }
  const resolved = resolveMode(mode)
  root.classList.toggle('dark', resolved === 'dark')
  root.dataset.theme = resolved
  root.dataset.preset = preset
  applyPresetVars(root, preset, resolved, custom)
  try {
    window.localStorage.setItem(MODE_KEY, mode)
    window.localStorage.setItem(PRESET_KEY, preset)
    window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(custom))
    window.localStorage.setItem(STORAGE_KEY, resolved)
  } catch {
    /* storage unavailable (private mode, etc.) — theme still applies */
  }
  dispatchThemeChange()
  // Explicit user change: push to the server in real mode (§17).
  syncThemeToServer()
}

/**
 * Apply a *resolved* theme to the DOM only — no localStorage writes,
 * no server push. Used by the AppProvider effect, which re-applies
 * the resolved theme on mount and whenever the resolved value
 * changes. It MUST NOT persist: applyTheme() writes the resolved
 * value into `autods.theme.mode`, and on mount that silently
 * converts a stored 'auto' mode into 'light'/'dark' — destroying the
 * admin's auto choice on every boot (random-theme-change report,
 * user 2026-12-01). The stored mode is only ever changed by an
 * explicit picker/toggle action (applyThemeFull).
 */
export function applyResolvedTheme(theme: Theme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (!prefersReducedMotion()) {
    root.classList.add('theme-animating')
    void root.offsetWidth
    window.setTimeout(() => root.classList.remove('theme-animating'), 450)
  }
  root.classList.toggle('dark', theme === 'dark')
  root.dataset.theme = theme
  const preset = initialPreset()
  root.dataset.preset = preset
  applyPresetVars(root, preset, theme, initialCustom())
  dispatchThemeChange()
}

/**
 * Legacy entry point (context.tsx): apply a *resolved* theme. The
 * header toggle flips light/dark, so it also becomes the stored mode
 * (an explicit light/dark choice), the stored preset's variant for
 * the new resolved mode is re-applied, and the picker is notified so
 * it can sync. Keeps the old contract: class + dataset.theme +
 * `autods.theme` in localStorage.
 *
 * NOTE: do NOT call this from a mount/boot effect with a resolved
 * value — it would overwrite a stored 'auto' mode (see
 * applyResolvedTheme above). Only call it for an explicit
 * light/dark choice.
 */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (!prefersReducedMotion()) {
    root.classList.add('theme-animating')
    void root.offsetWidth
    window.setTimeout(() => root.classList.remove('theme-animating'), 450)
  }
  root.classList.toggle('dark', theme === 'dark')
  root.dataset.theme = theme
  const preset = initialPreset()
  root.dataset.preset = preset
  applyPresetVars(root, preset, theme, initialCustom())
  try {
    window.localStorage.setItem(MODE_KEY, theme)
    window.localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    /* storage unavailable */
  }
  dispatchThemeChange()
}
