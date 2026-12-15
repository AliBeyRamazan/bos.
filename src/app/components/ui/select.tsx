import { Children, Fragment, isValidElement, useMemo, type ReactElement, type ReactNode } from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { cn } from './utils';

// The site's drop-down list: a Radix select that looks the same in every browser (rounded, animated,
// the chosen option checked), used like a native <select>: <option> children (in <optgroup>s when
// the list has sections) and an onChange that receives { target: { value } }. Short options in a
// long list (platoons) open as tiles with the "select-grid" class.

type OptionProps = { value?: string | number; disabled?: boolean; children?: ReactNode };
type Option = { value: string; label: string; disabled: boolean; group: string };
type ChangeEvent = { target: { value: string } };

export type SelectProps = {
  value?: string | number;
  onChange?: (event: ChangeEvent) => void;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  id?: string;
  title?: string;
  placeholder?: string;
  'aria-label'?: string;
  'data-testid'?: string;
};

// Radix keeps "" for "no value", so an option with an empty value (e.g. "All courses") gets a stand-in.
const EMPTY = '__empty__';
const toItem = (value: string) => (value === '' ? EMPTY : value);
const fromItem = (value: string) => (value === EMPTY ? '' : value);

const textOf = (node: ReactNode): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return '';
};

function collectOptions(children: ReactNode, into: Option[] = [], group = '') {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    if (child.type === Fragment) {
      collectOptions((child as ReactElement<{ children?: ReactNode }>).props.children, into, group);
      return;
    }
    if (child.type === 'optgroup') {
      const props = child.props as { label?: string; children?: ReactNode };
      collectOptions(props.children, into, String(props.label || ''));
      return;
    }
    if (child.type === 'option') {
      const props = child.props as OptionProps;
      const label = textOf(props.children);
      into.push({ value: props.value === undefined ? label : String(props.value), label, disabled: Boolean(props.disabled), group });
    }
  });
  return into;
}

// The options in their sections, in the order the sections first appear; options outside any come first.
function sectionsOf(options: Option[]) {
  const sections: Array<{ label: string; options: Option[] }> = [];
  for (const option of options) {
    const section = sections.find((item) => item.label === option.group);
    if (section) section.options.push(option);
    else sections.push({ label: option.group, options: [option] });
  }
  return sections.sort((left, right) => (left.label === '' ? -1 : right.label === '' ? 1 : 0));
}

export function Select({ value, onChange, children, className = '', disabled, id, title, placeholder, ...rest }: SelectProps) {
  const options = useMemo(() => collectOptions(children), [children]);
  const grid = className.split(/\s+/).includes('select-grid');
  const current = value === undefined || value === null ? '' : String(value);
  const known = options.some((option) => option.value === current);
  const emptyLabel = options.find((option) => option.value === '')?.label;

  return (
    <SelectPrimitive.Root
      value={known ? toItem(current) : undefined}
      onValueChange={(next) => onChange?.({ target: { value: fromItem(next) } })}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        id={id}
        title={title}
        aria-label={rest['aria-label']}
        data-testid={rest['data-testid']}
        data-value={current}
        className={cn(
          'group flex w-full items-center justify-between gap-2 rounded-xl border border-input bg-white px-3 py-2.5 text-left text-sm text-slate-900 outline-hidden hover:border-slate-600 focus-visible:border-ring focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-meta data-[placeholder]:text-meta',
          className.replace(/\bselect-grid\b/, '')
        )}
      >
        <span className="min-w-0 flex-1 truncate">
          <SelectPrimitive.Value placeholder={placeholder ?? emptyLabel ?? ''} />
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-600 transition-transform duration-200 group-data-[state=open]:rotate-180 group-data-[state=open]:text-brand" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          className={`relative z-[70] max-h-[min(24rem,var(--radix-select-content-available-height))] overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-[0_16px_40px_-12px_rgba(15,23,42,0.22),0_2px_6px_rgba(15,23,42,0.06)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 ${
            grid ? 'w-[21rem] max-w-[calc(100vw-2rem)]' : 'min-w-[var(--radix-select-trigger-width)]'
          }`}
        >
          <SelectPrimitive.ScrollUpButton className="flex items-center justify-center py-1 text-slate-600">
            <ChevronUp className="h-4 w-4" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className={`p-1 ${grid ? 'grid grid-cols-3 gap-0.5' : ''}`}>
            {sectionsOf(options).map((section) => {
              const items = section.options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={toItem(option.value)}
                disabled={option.disabled}
                data-value={option.value}
                // On touch screens the options are a finger tall (44 px), so a tap lands on the one meant.
                className={`relative flex cursor-pointer select-none items-center rounded-lg text-sm outline-hidden pointer-coarse:py-3 data-[disabled]:pointer-events-none data-[disabled]:text-meta data-[highlighted]:bg-slate-100 data-[state=checked]:bg-brand-soft data-[state=checked]:font-semibold data-[state=checked]:text-brand ${
                  grid ? `justify-center px-2 py-2 text-center ${option.value === '' ? 'col-span-3' : ''}` : 'py-2 pl-3 pr-9'
                }`}
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                {!grid && (
                  <SelectPrimitive.ItemIndicator className="absolute right-3 inline-flex items-center">
                    <Check className="h-4 w-4 text-brand" />
                  </SelectPrimitive.ItemIndicator>
                )}
              </SelectPrimitive.Item>
              ));
              if (!section.label) return <Fragment key="">{items}</Fragment>;
              return (
                <SelectPrimitive.Group key={section.label} className={grid ? 'col-span-3 grid grid-cols-3 gap-0.5' : ''}>
                  <SelectPrimitive.Label className={`px-3 pb-1 pt-2.5 text-[10px] font-bold uppercase tracking-[0.12em] text-meta ${grid ? 'col-span-3' : ''}`}>{section.label}</SelectPrimitive.Label>
                  {items}
                </SelectPrimitive.Group>
              );
            })}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex items-center justify-center py-1 text-slate-600">
            <ChevronDown className="h-4 w-4" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
