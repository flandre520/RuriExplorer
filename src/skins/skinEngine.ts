import type { SkinConfig } from "@/types/skin";
import { BUILTIN_SKINS, DEFAULT_SKIN_ID } from "./presets";

const STORAGE_KEY = "ruri-explorer.active-skin.v1";
const CUSTOM_CSS_STYLE_ID = "ruri-user-custom-skin-css";

function hexToRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, "");
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return Number.isNaN(r) ? null : [r, g, b];
  }
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return Number.isNaN(r) ? null : [r, g, b];
  }
  return null;
}

function withAlpha(color: string, alpha: number): string {
  const rgb = hexToRgb(color);
  if (!rgb) return color;
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped.toFixed(3)})`;
}

export function deriveAccentTokens(accentHex: string, mode: "dark" | "light") {
  const rgb = hexToRgb(accentHex);
  if (!rgb) {
    return {
      accent: accentHex,
      accentSoft: mode === "dark" ? "rgba(56, 189, 248, 0.18)" : "rgba(37, 99, 235, 0.14)",
      selectedBg: mode === "dark" ? "rgba(56, 189, 248, 0.16)" : "rgba(37, 99, 235, 0.11)",
      selectedBorder: mode === "dark" ? "rgba(56, 189, 248, 0.44)" : "rgba(37, 99, 235, 0.36)",
      accentText: mode === "dark" ? "#061523" : "#ffffff",
    };
  }
  const [r, g, b] = rgb;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return {
    accent: accentHex,
    accentSoft: `rgba(${r}, ${g}, ${b}, ${mode === "dark" ? 0.2 : 0.14})`,
    selectedBg: `rgba(${r}, ${g}, ${b}, ${mode === "dark" ? 0.17 : 0.12})`,
    selectedBorder: `rgba(${r}, ${g}, ${b}, ${mode === "dark" ? 0.46 : 0.38})`,
    accentText: luminance > 0.62 ? "#0b1220" : "#ffffff",
  };
}

export function applySkinToDocument(skin: SkinConfig): void {
  const root = document.documentElement;
  const { palette } = skin;

  const radiusMap = {
    sharp: { sm: "3px", md: "5px", lg: "7px", xl: "10px" },
    balanced: { sm: "6px", md: "9px", lg: "12px", xl: "16px" },
    rounded: { sm: "9px", md: "13px", lg: "18px", xl: "22px" },
  }[skin.radiusStyle];

  const densityMap = {
    compact: { rowHeight: "30px", cellPadY: "4px", sidebarRow: "30px" },
    standard: { rowHeight: "36px", cellPadY: "6px", sidebarRow: "34px" },
    comfortable: { rowHeight: "42px", cellPadY: "8px", sidebarRow: "38px" },
  }[skin.density];

  const hasWallpaper = skin.wallpaperMode !== "none" && Boolean(skin.wallpaperValue);
  const surfaceAlpha = hasWallpaper ? skin.panelOpacity : Math.max(skin.panelOpacity, 0.92);
  const sidebarAlpha = hasWallpaper
    ? Math.max(0.32, skin.panelOpacity - 0.08)
    : Math.max(skin.panelOpacity, 0.94);

  root.dataset.themeMode = skin.mode;
  root.style.setProperty("--ruri-window-bg", palette.windowBg);
  root.style.setProperty("--ruri-sidebar-bg", withAlpha(palette.sidebarBg, sidebarAlpha));
  root.style.setProperty("--ruri-surface-bg", withAlpha(palette.surfaceBg, surfaceAlpha));
  root.style.setProperty(
    "--ruri-elevated-bg",
    withAlpha(palette.elevatedBg, Math.min(0.96, surfaceAlpha + 0.12)),
  );
  root.style.setProperty("--ruri-hover-bg", palette.hoverBg);
  root.style.setProperty("--ruri-selected-bg", palette.selectedBg);
  root.style.setProperty("--ruri-selected-border", palette.selectedBorder);
  root.style.setProperty("--ruri-border-subtle", palette.borderSubtle);
  root.style.setProperty("--ruri-border-strong", palette.borderStrong);
  root.style.setProperty("--ruri-text-primary", palette.textPrimary);
  root.style.setProperty("--ruri-text-secondary", palette.textSecondary);
  root.style.setProperty("--ruri-text-muted", palette.textMuted);
  root.style.setProperty("--ruri-accent", palette.accent);
  root.style.setProperty("--ruri-accent-soft", palette.accentSoft);
  root.style.setProperty("--ruri-accent-text", palette.accentText);
  root.style.setProperty("--ruri-danger", palette.danger);
  root.style.setProperty("--ruri-success", palette.success);
  root.style.setProperty("--ruri-warning", palette.warning);

  root.style.setProperty("--ruri-blur", `${skin.blurPx}px`);
  root.style.setProperty("--ruri-wallpaper-dim", String(skin.wallpaperDim));
  root.style.setProperty("--ruri-radius-sm", radiusMap.sm);
  root.style.setProperty("--ruri-radius-md", radiusMap.md);
  root.style.setProperty("--ruri-radius-lg", radiusMap.lg);
  root.style.setProperty("--ruri-radius-xl", radiusMap.xl);
  root.style.setProperty("--ruri-row-height", densityMap.rowHeight);
  root.style.setProperty("--ruri-cell-pad-y", densityMap.cellPadY);
  root.style.setProperty("--ruri-sidebar-row", densityMap.sidebarRow);
  root.style.setProperty("--ruri-font-size", `${skin.fontSizePx}px`);

  // Optional custom CSS injection for user skin packs
  let styleEl = document.getElementById(CUSTOM_CSS_STYLE_ID) as HTMLStyleElement | null;
  if (skin.customCss && skin.customCss.trim()) {
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = CUSTOM_CSS_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = skin.customCss;
  } else if (styleEl) {
    styleEl.remove();
  }
}

export function normalizeSkin(value: unknown): SkinConfig | null {
  if (!value || typeof value !== "object") return null;
  const config = value as Partial<SkinConfig>;
  if (typeof config.name !== "string" || !config.name.trim() || !config.palette) return null;
  const id = typeof config.id === "string" && config.id ? config.id : "imported-" + config.name;
  const fallback = BUILTIN_SKINS.find(s => s.id === id) ?? BUILTIN_SKINS[0];
  const skin = { ...fallback, ...config, id, palette: { ...fallback.palette, ...config.palette } };
  if (typeof skin.subtitle !== "string" || typeof skin.wallpaperValue !== "string" ||
      (skin.customCss !== undefined && typeof skin.customCss !== "string") ||
      Object.values(skin.palette).some(v => typeof v !== "string") ||
      !["sharp", "balanced", "rounded"].includes(skin.radiusStyle) ||
      !["compact", "standard", "comfortable"].includes(skin.density) ||
      !["mica", "acrylic", "tabbed", "none"].includes(skin.windowMaterial) ||
      !["none", "preset", "custom"].includes(skin.wallpaperMode) ||
      !["light", "dark"].includes(skin.mode)) return null;
  for (const [key, min, max] of [
    ["panelOpacity", 0.35, 1], ["blurPx", 0, 32], ["wallpaperDim", 0, 0.85], ["fontSizePx", 12, 15],
  ] as const) {
    if (!Number.isFinite(skin[key])) return null;
    skin[key] = Math.max(min, Math.min(max, skin[key]));
  }
  return skin;
}

export function loadSavedSkin(): SkinConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const skin = raw && normalizeSkin(JSON.parse(raw));
    if (skin) return skin;
  } catch {
    // Ignore corrupted storage and fall back to default preset
  }
  return BUILTIN_SKINS.find((s) => s.id === DEFAULT_SKIN_ID) ?? BUILTIN_SKINS[0];
}

export function getWallpaperBackgroundStyle(skin: SkinConfig): string {
  if (skin.wallpaperMode === "none" || !skin.wallpaperValue) {
    return skin.palette.windowBg;
  }
  if (
    skin.wallpaperValue.startsWith("data:image") ||
    skin.wallpaperValue.startsWith("http") ||
    skin.wallpaperValue.startsWith("asset:") ||
    skin.wallpaperValue.startsWith("blob:")
  ) {
    return `url("${skin.wallpaperValue}") center / cover no-repeat`;
  }
  return skin.wallpaperValue;
}
