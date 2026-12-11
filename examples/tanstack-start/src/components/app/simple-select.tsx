import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

/**
 * A single-value select driven by an options array. Labels are passed as `items` too, so the
 * trigger shows the right text before the popup has ever opened (including on the server).
 */
export function SimpleSelect<T extends string>({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
  id,
  className,
  size = 'default',
  disabled,
  invalid,
}: {
  value: T | null;
  onChange: (value: T | null) => void;
  options: readonly SelectOption<T>[];
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  className?: string;
  size?: 'sm' | 'default';
  disabled?: boolean;
  invalid?: boolean;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next ?? null)}
      items={options.map((o) => ({ value: o.value, label: o.label }))}
      placeholder={placeholder}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        size={size}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        className={className}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
