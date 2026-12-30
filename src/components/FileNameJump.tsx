import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { FileEntry } from "@/types/explorer";
import { isFileNavigationKey } from "@/utils/fileNavigation";
import { revealDetail, type DetailsLayout } from "@/utils/detailsLayout";

interface Props {
  inputRef: React.RefObject<HTMLInputElement | null>;
  listRef: React.RefObject<HTMLDivElement | null>;
  layout: DetailsLayout | null;
  entries: FileEntry[];
  selectedPaths: Set<string>;
  onJump: (entry: FileEntry) => void;
}

const normalize = (name: string) => name.normalize("NFKC").toLowerCase();

// An editable control lets Windows IMEs handle candidate selection and emit
// committed text. Keep the current prefix here, separate from the list filter.
export function FileNameJump({ inputRef, listRef, layout, entries, selectedPaths, onJump }: Props) {
  const timer = useRef<number | undefined>(undefined);
  const composing = useRef(false);
  const prefix = useRef("");
  const [miss, setMiss] = useState(false);
  const [above, setAbove] = useState(false);

  useLayoutEffect(() => {
    if (document.activeElement === document.body) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [inputRef]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function reset() {
    window.clearTimeout(timer.current);
    prefix.current = "";
    if (inputRef.current) inputRef.current.value = "";
    setMiss(false);
  }

  function locate(input: HTMLInputElement) {
    if (composing.current || document.activeElement !== input) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(reset, 1100);
    if (!input.value) return reset();
    const previous = prefix.current;
    let query = normalize(input.value);
    // Chromium can also send a final input event after compositionend.
    if (query === previous) return;
    const current = entries.findIndex(entry => selectedPaths.has(entry.path));
    function find(start: number) {
      for (let offset = 0; offset < entries.length; offset++) {
        const index = (start + offset) % entries.length;
        if (normalize(entries[index].name).startsWith(query)) return index;
      }
      return -1;
    }
    // Start just after the selection. Narrowing the prefix keeps a matching row.
    let index = find(previous ? Math.max(0, current) : current + 1);
    if (index < 0 && previous.length === 1 && query === previous + previous) {
      // Repeated initials cycle, but still allow real prefixes such as "00".
      input.value = input.value.slice(-1);
      query = previous;
      index = find(current + 1);
    }
    prefix.current = query;
    setMiss(index < 0);
    if (index < 0) return;
    const entry = entries[index];
    if (selectedPaths.size !== 1 || !selectedPaths.has(entry.path)) onJump(entry);
    // The flattened list follows the same group and sort order as the options.
    const list = listRef.current;
    if (list && layout) {
      setAbove(revealDetail(list, layout, index) > list.clientHeight / 2);
      return;
    }
    const row = list?.querySelectorAll<HTMLElement>('[role="option"]')[index];
    if (row && list) {
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
      setAbove(row.getBoundingClientRect().top > list.getBoundingClientRect().top + list.clientHeight / 2);
    }
  }

  return (
    <div className={"ruri-name-jump" + (above ? " is-above" : "") + (miss ? " is-miss" : "")}>
      <Search size={14} aria-hidden="true" />
      <input
        ref={inputRef}
        className="ruri-name-jump-input"
        aria-label="按名称快速定位"
        autoComplete="off"
        spellCheck={false}
        placeholder=" "
        onBlur={() => { composing.current = false; reset(); }}
        onCompositionStart={() => {
          window.clearTimeout(timer.current);
          composing.current = true;
          setMiss(false);
        }}
        onCompositionEnd={e => {
          composing.current = false;
          locate(e.currentTarget);
        }}
        onInput={e => locate(e.currentTarget)}
        onPaste={e => e.preventDefault()}
        onKeyDown={e => {
          if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) {
            e.stopPropagation();
            return;
          }
          if (!e.currentTarget.value) return;
          if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "Backspace" || e.key === " ")) {
            e.stopPropagation();
          } else if (e.key === "Escape" || e.key === "Enter" || e.key.startsWith("Arrow") ||
                     isFileNavigationKey(e.key) || e.ctrlKey || e.altKey || e.metaKey) {
            reset();
          }
        }}
      />
      {miss && <span>未匹配</span>}
    </div>
  );
}
