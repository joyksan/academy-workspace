import type { Ref } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from 'react-aria-components/Button';
import { Input } from 'react-aria-components/Input';
import { Label } from 'react-aria-components/Label';
import { SearchField } from 'react-aria-components/SearchField';

interface Props {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  name?: string;
  focusKey?: string;
  inputRef?: Ref<HTMLInputElement>;
  initial?: boolean;
  variant?: 'list' | 'files';
}

export function StaffSearchField({
  label,
  placeholder,
  value,
  onChange,
  name,
  focusKey,
  inputRef,
  initial,
  variant = 'list',
}: Props) {
  return (
    <SearchField
      name={name}
      value={value}
      onChange={onChange}
      className={'staff-search ' + (variant === 'files' ? 'search-field' : 'school-search')}
    >
      <Label className="search-field-label">
        <span className="sr-only">{label}</span>
      </Label>
      <Search className="search-glyph" size={16} aria-hidden />
      <Input
        ref={inputRef}
        placeholder={placeholder}
        title={label}
        data-focus={focusKey}
        data-initial={initial || undefined}
        onKeyDownCapture={(event) => {
          if (
            (event.key === 'Escape' || event.key === 'Enter') &&
            (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
          )
            event.stopPropagation();
        }}
      />
      <Button className="search-clear" aria-label="검색어 지우기">
        <X size={14} aria-hidden />
      </Button>
    </SearchField>
  );
}
