import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
}
export interface StaffSelectProps {
  id?: string;
  label: string;
  name: string;
  value: string;
  options: SelectOption[];
  placeholder?: string;
  leadingIcon?: ReactNode;
  required?: boolean;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}
const SelectFallback = lazy(() => import('./StaffSelectFallback'));

export function StaffSelect(props: StaffSelectProps) {
  const [needsFallback, setNeedsFallback] = useState(false);
  useEffect(() => {
    setNeedsFallback(!CSS.supports('(appearance: base-select) and selector(::picker(select))'));
  }, []);

  const native = (
    <span className="staff-select" data-native-select="" data-leading-icon={props.leadingIcon ? true : undefined}>
      {props.leadingIcon && <span aria-hidden="true" className="select-leading">{props.leadingIcon}</span>}
      <select
        id={props.id}
        className="select-trigger"
        aria-label={props.label}
        name={props.name}
        value={props.value}
        disabled={props.disabled}
        required={props.required}
        aria-invalid={props['aria-invalid']}
        aria-describedby={props['aria-describedby']}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {props.placeholder && <option value="" disabled>{props.placeholder}</option>}
        {props.options.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <span className="select-native-value" aria-hidden="true">
        {props.options.find((option) => option.value === props.value)?.label ?? props.placeholder}
      </span>
      <ChevronDown aria-hidden="true" className="select-chevron" size={16} />
    </span>
  );
  return needsFallback ? (
    <Suspense fallback={native}>
      <SelectFallback {...props} />
    </Suspense>
  ) : (
    native
  );
}
