import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { CalendarDays } from 'lucide-react';

// The value stays ISO (2026-10-11) like a native date input; the field always shows and accepts
// dd.mm.yyyy, whatever the browser's language (a native date input follows the system locale).
type DateFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max'> & {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
};

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DOTTED = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/;

export function toDisplayDate(value: string) {
  const match = String(value || '').match(ISO);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : '';
}

/** "11.10.2026" or "2026-10-11" -> "2026-10-11"; "" -> ""; anything else -> null (not a date yet). */
export function parseDateInput(text: string): string | null {
  const value = text.trim();
  if (!value) return '';
  let year: number;
  let month: number;
  let day: number;
  const iso = value.match(ISO);
  const dotted = value.match(DOTTED);
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dotted) [day, month, year] = [Number(dotted[1]), Number(dotted[2]), Number(dotted[3])];
  else return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function DateField({ value, onChange, min, max, className = '', disabled, ...rest }: DateFieldProps) {
  const [text, setText] = useState(toDisplayDate(value));
  const pickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setText(toDisplayDate(value));
  }, [value]);

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker || disabled) return;
    try {
      picker.showPicker();
    } catch {
      picker.focus();
    }
  };

  return (
    <div className="relative">
      <input
        {...rest}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={rest.placeholder ?? 'gg.aa.iiii'}
        disabled={disabled}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          const parsed = parseDateInput(event.target.value);
          if (parsed !== null && parsed !== value) onChange(parsed);
        }}
        onBlur={(event) => {
          setText(toDisplayDate(value));
          rest.onBlur?.(event);
        }}
        className={`${className} pr-10`}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="Təqvimi aç"
        disabled={disabled}
        onClick={openPicker}
        className="absolute right-2 top-1/2 z-[1] -translate-y-1/2 rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
      >
        <CalendarDays className="h-4 w-4" />
      </button>
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value || ''}
        min={min}
        max={max}
        onChange={(event) => onChange(event.target.value)}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
      />
    </div>
  );
}
