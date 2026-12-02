import { useCallback, useState } from 'react';
import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import type { StaffSelectProps } from './StaffSelect';

export default function StaffSelectFallback({
  id,
  label,
  name,
  value,
  options,
  placeholder,
  leadingIcon,
  required,
  'aria-invalid': invalid,
  'aria-describedby': describedBy,
  disabled,
  onChange,
}: StaffSelectProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const setTrigger = useCallback(
    (node: HTMLButtonElement | null) =>
      setHost(node?.closest<HTMLElement>('dialog, [data-staff-popover]') ?? null),
    [],
  );
  return (
    <Select.Root name={name} value={value} disabled={disabled} required={required} onValueChange={onChange}>
      <span className="staff-select" data-leading-icon={leadingIcon ? true : undefined}>
        {leadingIcon && <span aria-hidden="true" className="select-leading">{leadingIcon}</span>}
        <Select.Trigger id={id} aria-label={label} aria-invalid={invalid} aria-describedby={describedBy}
          ref={setTrigger} className="select-trigger">
          <Select.Value placeholder={placeholder} />
        </Select.Trigger>
        <ChevronDown aria-hidden="true" className="select-chevron" size={16} />
      </span>
      <Select.Portal container={host ?? undefined}>
        <Select.Content
          position="popper"
          align="start"
          sideOffset={5}
          collisionPadding={8}
          className="select-menu"
        >
          <Select.Viewport>
            {options.map((option) => (
              <Select.Item key={option.value} value={option.value} className="select-option">
                <Select.ItemText>{option.label}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check aria-hidden="true" size={14} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
