import type { SkinConfig } from "@/types/skin";
import { BUILTIN_SKINS } from "./presets";
import { loadSavedSkin, normalizeSkin } from "./skinEngine";

export interface SkinLibrary {
  active: SkinConfig;
  presets: SkinConfig[];
}

export function withSkin(library: SkinLibrary, next: SkinConfig): SkinLibrary {
  const presets = library.presets.slice();
  const index = presets.findIndex(p => p.id === next.id);
  if (index === -1) presets.push(next);
  else presets[index] = next;
  return { active: next, presets };
}

let database: IDBDatabase | undefined;
const images = new Map<string, string>();

function finished(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export async function loadSkinLibrary(includeWallpapers = true): Promise<SkinLibrary> {
  const legacy = loadSavedSkin();
  const initial = withSkin({ active: legacy, presets: BUILTIN_SKINS }, legacy);
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("ruri-explorer.skins", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("profiles");
        request.result.createObjectStore("wallpapers");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(["profiles", "wallpapers"]);
    const active = tx.objectStore("profiles").get("active");
    const profiles = tx.objectStore("profiles").getAll(IDBKeyRange.lowerBound("skin:"));
    const wallpapers = includeWallpapers ? tx.objectStore("wallpapers").getAll() : null;
    await finished(tx);
    database = db;
    for (const { key, url } of wallpapers?.result ?? []) {
      if (typeof url === "string") images.set(key, url);
    }
    if (!profiles.result.length) return initial;
    const stored = new Map(BUILTIN_SKINS.map(skin => [skin.id, skin]));
    for (const value of profiles.result) {
      const skin = normalizeSkin(value);
      if (!skin) continue;
      skin.wallpaperValue = images.get(skin.id) ?? skin.wallpaperValue;
      stored.set(skin.id, skin);
    }
    return { active: stored.get(active.result) ?? legacy, presets: Array.from(stored.values()) };
  } catch {
    // Keep the window usable even when the WebView profile is unavailable.
    return initial;
  }
}

export async function persistSkin(skin: SkinConfig) {
  if (!database) throw new Error("皮肤存储不可用");
  const key = skin.id;
  const tx = database.transaction(["profiles", "wallpapers"], "readwrite");
  const profiles = tx.objectStore("profiles");
  const url = skin.wallpaperValue.startsWith("data:image") ? skin.wallpaperValue : undefined;
  profiles.put(key, "active");
  profiles.put(url ? { ...skin, wallpaperValue: "" } : skin, "skin:" + key);
  // Moving a slider should never rewrite a multi-megabyte uploaded image.
  if (images.get(key) !== url) {
    const wallpapers = tx.objectStore("wallpapers");
    if (url) {
      wallpapers.put({ key, url }, key);
      images.set(key, url);
    } else {
      wallpapers.delete(key);
      images.delete(key);
    }
  }
  try {
    await finished(tx);
  } catch (error) {
    // Force the next save to retry a failed wallpaper update.
    images.delete(key);
    throw error;
  }
}
