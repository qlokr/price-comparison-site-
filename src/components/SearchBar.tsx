"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

interface SearchBarProps {
  initialQuery?: string;
  /** Larger styling for the home page hero. */
  size?: "hero" | "compact";
  autoFocus?: boolean;
}

/** Where a search lands. Kept here so every entry point agrees on the shape. */
export function resultsHref(term: string): string {
  return `/results/${encodeURIComponent(term.trim())}`;
}

const RECENT_KEY = "qaran:recent";
const RECENT_MAX = 5;

/**
 * The last few things this person searched for.
 *
 * Written here rather than in a store or a cookie because it is the one piece
 * of state that is genuinely per-browser and worth nothing on the server — and
 * because `submit()` is the only place a search is known to have happened.
 * `localStorage` can throw (private mode, storage disabled), and a search box
 * that cannot search because its history failed to save would be a poor trade.
 */
export function readRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

function rememberSearch(term: string) {
  try {
    const next = [term, ...readRecentSearches().filter((t) => t !== term)].slice(0, RECENT_MAX);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable — history is a convenience, never a requirement */
  }
}

export function SearchBar({ initialQuery = "", size = "compact", autoFocus }: SearchBarProps) {
  const router = useRouter();
  const [value, setValue] = useState(initialQuery);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [isPending, startTransition] = useTransition();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setValue(initialQuery);
  }, [initialQuery]);

  // Debounced suggestions. The controller cancels in-flight requests so a slow
  // response can never overwrite a newer one.
  useEffect(() => {
    const term = value.trim();
    if (term.length < 2) {
      setSuggestions([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/suggest?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { suggestions: [] }))
        .then((data: { suggestions?: string[] }) => setSuggestions(data.suggestions ?? []))
        .catch(() => {
          /* aborted or offline — suggestions are optional */
        });
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  function submit(term: string) {
    const trimmed = term.trim();
    if (!trimmed) return;
    rememberSearch(trimmed);
    setOpen(false);
    startTransition(() => {
      router.push(resultsHref(trimmed));
    });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || suggestions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlighted((i) => (i + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (event.key === "Enter" && highlighted >= 0) {
      event.preventDefault();
      submit(suggestions[highlighted]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const hero = size === "hero";

  return (
    <div ref={containerRef} className="relative w-full">
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          submit(value);
        }}
        /* The hero field is the product, so it carries real weight: a thicker
           resting border and a deeper shadow, not just more padding. Below `sm`
           the button drops to its own line rather than squeezing the input to
           half the width — on a 320px screen an inline button left room for
           about four characters. */
        className={`flex w-full rounded-2xl border surface transition focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-500/15 ${
          hero
            ? "flex-col gap-2 border-2 p-2.5 shadow-lg sm:flex-row sm:items-center"
            : "items-center gap-2 p-1.5 shadow-sm"
        }`}
      >
        <div className={hero ? "flex min-w-0 flex-1 items-center gap-2" : "contents"}>
          <span
            className={`grid shrink-0 place-items-center text-muted ${hero ? "ps-2" : "pr-2"}`}
            aria-hidden
          >
            <SearchIcon className={hero ? "h-5 w-5" : "h-4 w-4"} />
          </span>

        <input
          type="search"
          name="q"
          value={value}
          autoFocus={autoFocus}
          autoComplete="off"
          onChange={(event) => {
            setValue(event.target.value);
            setOpen(true);
            setHighlighted(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="ابحث عن منتج"
          aria-label="ابحث عن منتج"
          className={`min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-400 ${
            hero ? "py-3.5 text-lg sm:text-xl" : "py-2 text-sm"
          }`}
        />
        </div>

        <button
          type="submit"
          disabled={isPending || !value.trim()}
          className={`shrink-0 rounded-xl bg-brand-700 font-bold text-white transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-50 ${
            hero ? "min-h-12 px-7 text-base" : "min-h-9 px-4 text-sm"
          }`}
        >
          {isPending ? "جاري البحث..." : "بحث"}
        </button>
      </form>

      {open && suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-30 mt-2 w-full overflow-hidden rounded-2xl border surface shadow-xl"
        >
          {suggestions.map((suggestion, index) => (
            <li key={suggestion}>
              <button
                type="button"
                role="option"
                aria-selected={index === highlighted}
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => submit(suggestion)}
                className={`flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm transition ${
                  index === highlighted
                    ? "bg-brand-50 text-brand-800 dark:bg-ink-800 dark:text-brand-200"
                    : ""
                }`}
              >
                <SearchIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
                <span className="truncate">{suggestion}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className} aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" strokeLinecap="round" />
    </svg>
  );
}
