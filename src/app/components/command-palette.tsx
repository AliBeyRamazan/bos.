// Quick search (Ctrl+K): one field that finds a section, a platoon, a teacher or a cadet and opens it.
// The items come from the frame (App.tsx); this is the window, the matching and the keyboard.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CornerDownLeft, History, Search, type LucideIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/app/components/ui/dialog';
import { cn } from '@/app/components/ui/utils';

export type PaletteItem = {
  // Stable across visits: the recently opened items are remembered by it.
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  // Further words that find the item (a section's group, a teacher's subjects).
  keywords?: string;
  run: () => void;
};

// Case and the Azerbaijani letters typed without their marks do not matter: "eliyev" finds "Əliyev".
export function foldText(text: string) {
  return text.toLocaleLowerCase('az').replace(/ə/g, 'e').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '');
}

const RECENT_KEY = 'academy-palette-recent';
const RECENT_LIMIT = 5;
// A long group (130 teachers) shows its best matches; the rest come with more letters typed.
const GROUP_LIMIT = 6;

function readRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function rememberRecent(id: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((item) => item !== id)].slice(0, RECENT_LIMIT)));
  } catch {
    // Storage unavailable: nothing is remembered.
  }
}

type Indexed = PaletteItem & { foldedLabel: string; foldedAll: string };

// Every typed word has to be found; a label that starts with the text, or has a word that does,
// comes before one that merely contains it.
function score(item: Indexed, words: string[], whole: string) {
  if (!words.every((word) => item.foldedAll.includes(word))) return -1;
  if (item.foldedLabel.startsWith(whole)) return 3;
  if (item.foldedLabel.split(/[\s,./()-]+/).some((part) => part.startsWith(words[0]))) return 2;
  return item.foldedLabel.includes(whole) ? 1 : 0;
}

// The label with the typed text in bold, where it is found as one piece.
function Highlight({ text, query }: { text: string; query: string }) {
  const folded = foldText(text);
  const needle = foldText(query.trim());
  const at = needle ? folded.indexOf(needle) : -1;
  // Folding keeps the length of Azerbaijani text, so the position carries over to the label.
  if (at < 0 || folded.length !== text.length) return <>{text}</>;
  return <>{text.slice(0, at)}<mark className="bg-transparent font-bold text-inherit underline decoration-2 underline-offset-2">{text.slice(at, at + needle.length)}</mark>{text.slice(at + needle.length)}</>;
}

export function CommandPalette({ open, onOpenChange, items, extraFor, placeholder = 'Bölmə, taqım, müəllim və ya kursant...' }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: PaletteItem[];
  // Items made of the typed text itself ("«Abbasov» üzrə kursant axtar").
  extraFor?: (query: string) => PaletteItem[];
  placeholder?: string;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  // Every opening starts with an empty field and the latest list of recent items.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    setRecent(readRecent());
  }, [open]);

  const indexed = useMemo<Indexed[]>(() => items.map((item) => ({
    ...item,
    foldedLabel: foldText(item.label),
    foldedAll: foldText([item.label, item.group, item.hint || '', item.keywords || ''].join(' ')),
  })), [items]);

  const groups = useMemo(() => {
    const text = foldText(query.trim());
    const result: Array<{ name: string; icon?: LucideIcon; items: PaletteItem[] }> = [];
    if (!text) {
      const byId = new Map(indexed.map((item) => [item.id, item]));
      const recentItems = recent.map((id) => byId.get(id)).filter((item): item is Indexed => Boolean(item));
      if (recentItems.length) result.push({ name: 'Son açılanlar', icon: History, items: recentItems });
      const shown = new Set(recentItems.map((item) => item.id));
      // Without a query: the quick actions and the sections, which are few; the long lists wait for letters.
      for (const name of ['Tez keçid', 'Bölmələr']) {
        const list = indexed.filter((item) => item.group === name && !shown.has(item.id));
        if (list.length) result.push({ name, items: list });
      }
      return result;
    }
    const words = text.split(/\s+/).filter(Boolean);
    const order: string[] = [];
    const byGroup = new Map<string, Array<{ item: Indexed; value: number }>>();
    for (const item of indexed) {
      const value = score(item, words, text);
      if (value < 0) continue;
      if (!byGroup.has(item.group)) {
        byGroup.set(item.group, []);
        order.push(item.group);
      }
      byGroup.get(item.group)?.push({ item, value });
    }
    for (const name of order) {
      const ranked = (byGroup.get(name) || []).sort((left, right) => right.value - left.value);
      result.push({ name, items: ranked.slice(0, name === 'Bölmələr' ? ranked.length : GROUP_LIMIT).map(({ item }) => item) });
    }
    const extra = extraFor?.(query.trim()) || [];
    if (extra.length) result.push({ name: extra[0].group, items: extra });
    return result;
  }, [indexed, query, recent, extraFor]);

  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (item: PaletteItem) => {
    // Items made of the typed text are not remembered: they cannot be found again by their id.
    if (indexed.some((known) => known.id === item.id)) rememberRecent(item.id);
    onOpenChange(false);
    item.run();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!flat.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + flat.length) % flat.length);
    } else if (event.key === 'Home' && event.ctrlKey) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End' && event.ctrlKey) {
      event.preventDefault();
      setActive(flat.length - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const item = flat[active];
      if (item) choose(item);
    }
  };

  let position = -1;
  let results: ReactNode;
  if (flat.length) {
    results = groups.map((group) => {
      const headingId = `${listId}-${foldText(group.name).replace(/[^a-z0-9]+/g, '-')}`;
      const GroupIcon = group.icon;
      return (
        <div key={group.name} role="group" aria-labelledby={headingId} className="py-1">
          <p id={headingId} className="flex items-center gap-1.5 px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-[0.14em] text-meta">
            {GroupIcon && <GroupIcon className="h-3 w-3" aria-hidden="true" />}
            {group.name}
          </p>
          {group.items.map((item) => {
            position += 1;
            const index = position;
            const selected = index === active;
            const Icon = item.icon;
            return (
                <div
                  key={`${group.name}-${item.id}`}
                  id={`${listId}-option-${index}`}
                  role="option"
                  aria-selected={selected}
                  data-index={index}
                  data-testid="palette-option"
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => index !== active && setActive(index)}
                  onClick={() => choose(item)}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors duration-100 pointer-coarse:py-3',
                    selected ? 'bg-brand text-white' : 'text-slate-800',
                  )}
                >
                  <span aria-hidden="true" className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border', selected ? 'border-white/20 bg-white/10 text-white' : 'border-brand-muted bg-brand-soft text-brand')}>
                    <Icon className="h-4 w-4" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium"><Highlight text={item.label} query={query} /></span>
                  {item.hint && <span className={cn('max-w-[45%] truncate text-xs max-sm:hidden', selected ? 'text-slate-200' : 'text-meta')}>{item.hint}</span>}
                  {selected && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-slate-200" aria-hidden="true" />}
                </div>
            );
          })}
        </div>
      );
    });
  } else {
    results = <p role="status" className="px-4 py-10 text-center text-sm text-slate-600">«{query.trim()}» üzrə heç nə tapılmadı</p>;
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        data-testid="command-palette"
        className="palette-panel top-[10vh] flex max-h-[80dvh] translate-y-0 flex-col gap-0 overflow-hidden rounded-2xl border-white/60 p-0 shadow-2xl ring-1 ring-slate-900/5 sm:max-w-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.querySelector<HTMLInputElement>('input')?.focus();
        }}
      >
        <DialogTitle className="sr-only">Sürətli axtarış</DialogTitle>
        <DialogDescription className="sr-only">Bölməni, taqımı, müəllimi və ya kursantı yazın, oxlarla seçib Enter ilə açın.</DialogDescription>
        <div className="flex shrink-0 items-center gap-3 border-b border-slate-200/80 px-4">
          <Search className="h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
          <input
            role="combobox"
            aria-expanded={flat.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={flat[active] ? `${listId}-option-${active}` : undefined}
            aria-label="Sürətli axtarış"
            data-testid="palette-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-slate-900 outline-none placeholder:text-meta"
          />
          <kbd className="key max-sm:hidden">Esc</kbd>
        </div>
        <div ref={listRef} id={listId} role="listbox" aria-label="Nəticələr" className="min-h-0 overflow-y-auto overscroll-contain p-2">
          {results}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-600 max-sm:hidden">
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1"><kbd className="key">↑</kbd><kbd className="key">↓</kbd> seçmək</span>
            <span className="flex items-center gap-1"><kbd className="key">↵</kbd> açmaq</span>
          </span>
          <span className="flex items-center gap-1"><kbd className="key">Ctrl</kbd><kbd className="key">K</kbd> istənilən yerdən</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
