import { useId } from 'react';

export function PeriodChoices<T extends string>({
  options,
  value,
  onChange,
  focusSelected = false,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  focusSelected?: boolean;
}) {
  const name = useId();
  return (
    <div className="period-choices">
      {options.map((option) => (
        <label key={option.value}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            data-initial={focusSelected && value === option.value ? '' : undefined}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}
