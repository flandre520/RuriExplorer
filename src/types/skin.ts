export type WindowMaterial = "mica" | "acrylic" | "tabbed" | "none";
export type DensityMode = "compact" | "standard" | "comfortable";
export type RadiusStyle = "sharp" | "balanced" | "rounded";
export type WallpaperMode = "none" | "preset" | "custom";

export interface SkinPalette {
  windowBg: string;
  sidebarBg: string;
  surfaceBg: string;
  elevatedBg: string;
  hoverBg: string;
  selectedBg: string;
  selectedBorder: string;
  borderSubtle: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  danger: string;
  success: string;
  warning: string;
}

export interface SkinConfig {
  id: string;
  name: string;
  subtitle: string;
  mode: "dark" | "light";
  windowMaterial: WindowMaterial;
  palette: SkinPalette;
  wallpaperMode: WallpaperMode;
  /** CSS gradient or data URL / asset URL used behind glass panels */
  wallpaperValue: string;
  /** 0.35 - 1.0: controls panel surface opacity over wallpaper/desktop */
  panelOpacity: number;
  /** 0 - 32 (px): backdrop-filter blur strength */
  blurPx: number;
  /** 0 - 0.85: dim/tint veil over wallpaper to preserve text legibility */
  wallpaperDim: number;
  radiusStyle: RadiusStyle;
  density: DensityMode;
  fontSizePx: number;
  /** Optional raw CSS injected for advanced user skin packs */
  customCss?: string;
}
