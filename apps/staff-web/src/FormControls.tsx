import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { maxInvoiceAmount } from '../shared/billing';

export function stripWonDigits(raw: string, maxDigits = String(maxInvoiceAmount).length): string {
  let digits = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (maxDigits > 0 && digits.length > maxDigits) digits = digits.slice(0, maxDigits);
  return digits;
}

export function formatWonDigits(digits: string): string {
  if (!digits) return '';
  if (digits === '0') return '0';
  const num = Number(digits);
  if (!Number.isFinite(num)) return '';
  return num.toLocaleString('ko-KR');
}

export function koreanWonReading(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  const n = Math.floor(amount);
  const eok = Math.floor(n / 100_000_000);
  const man = Math.floor((n % 100_000_000) / 10_000);
  const rest = n % 10_000;
  const parts: string[] = [];
  if (eok > 0) parts.push(eok.toLocaleString('ko-KR') + '억');
  if (man > 0) parts.push(man.toLocaleString('ko-KR') + '만');
  if (rest > 0) {
    if (rest >= 1000 && rest % 1000 === 0) parts.push(rest / 1000 + '천');
    else parts.push(rest.toLocaleString('ko-KR'));
  }
  const sep = parts.length && /[억만천]$/.test(parts[parts.length - 1]) ? ' ' : '';
  return parts.join(' ') + sep + '원';
}

export function Spinner({ className = '' }: { className?: string }) {
  return <span className={'staff-spinner ' + className} aria-hidden="true" />;
}

export interface FieldControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

export function Field({
  label,
  htmlFor,
  description,
  error,
  reserveSlot = false,
  className = '',
  children,
}: {
  label: string;
  htmlFor?: string;
  description?: string;
  error?: string;
  reserveSlot?: boolean;
  className?: string;
  children: ReactNode | ((props: FieldControlProps) => ReactNode);
}) {
  const autoId = useId();
  const id = htmlFor ?? autoId;
  const msgId = id + '-msg';
  const hasMessage = Boolean(error || description);
  const invalid = Boolean(error);
  const controlProps: FieldControlProps = {
    id,
    ...(invalid ? { 'aria-invalid': true as const } : {}),
    ...(hasMessage ? { 'aria-describedby': msgId } : {}),
  };
  return (
    <div className={'staff-field ' + className}>
      <label className="staff-field-label" htmlFor={id}>
        {label}
      </label>
      {typeof children === 'function' ? children(controlProps) : children}
      {(hasMessage || reserveSlot) && (
        <p
          id={hasMessage ? msgId : undefined}
          role={invalid ? 'alert' : undefined}
          className={
            'staff-field-message' +
            (invalid ? ' is-error' : description ? ' is-desc' : '') +
            (reserveSlot ? ' is-reserved' : '')
          }
        >
          {error || description || '\u00a0'}
        </p>
      )}
    </div>
  );
}

export function AmountInput({
  id,
  name,
  value,
  onChange,
  onBlur,
  max = maxInvoiceAmount,
  readOnly = false,
  disabled = false,
  required = false,
  placeholder,
  autoFocus = false,
  dataInitial = false,
  'aria-invalid': ariaInvalidProp,
  'aria-describedby': ariaDescribedByProp,
  ariaInvalid,
  ariaDescribedBy,
  inputRef,
  showReading = true,
  className = '',
}: {
  id?: string;
  name?: string;
  value: string;
  onChange: (digits: string) => void;
  onBlur?: () => void;
  max?: number;
  readOnly?: boolean;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  dataInitial?: boolean;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  showReading?: boolean;
  className?: string;
}) {
  const innerRef = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? innerRef;
  const maxDigits = String(max).length;
  const [composing, setComposing] = useState<string | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const normalizedDigits = stripWonDigits(value, maxDigits);
  const formatted = composing !== null ? composing : formatWonDigits(normalizedDigits);
  const numeric = normalizedDigits ? Number(normalizedDigits) : 0;
  const reading = showReading && numeric > 0 ? koreanWonReading(numeric) : '';
  const invalid = ariaInvalid ?? ariaInvalidProp;
  const describedBy = ariaDescribedBy ?? ariaDescribedByProp;

  useLayoutEffect(() => {
    const el = ref.current;
    const targetDigits = pendingCaret.current;
    pendingCaret.current = null;
    if (!el || targetDigits === null || document.activeElement !== el || composing !== null) return;
    let seen = 0;
    let pos = 0;
    while (pos < formatted.length && seen < targetDigits) {
      if (/\d/.test(formatted[pos])) seen++;
      pos++;
    }
    el.setSelectionRange(pos, pos);
  }, [formatted, composing, ref]);

  return (
    <div className={'amount-input-wrap ' + className}>
      <input
        ref={ref}
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        autoFocus={autoFocus}
        data-initial={dataInitial || undefined}
        required={required}
        readOnly={readOnly}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="amount-input"
        value={formatted}
        onCompositionStart={() => setComposing(formatted)}
        onCompositionEnd={(e) => {
          const digits = stripWonDigits(e.currentTarget.value, maxDigits);
          setComposing(null);
          onChange(digits);
        }}
        onChange={(e) => {
          if (readOnly) return;
          const native = e.nativeEvent as InputEvent;
          if (native.isComposing || composing !== null) {
            setComposing(e.currentTarget.value);
            return;
          }
          const raw = e.currentTarget.value;
          const caret = e.currentTarget.selectionStart ?? raw.length;
          pendingCaret.current = raw.slice(0, caret).replace(/\D/g, '').length;
          onChange(stripWonDigits(raw, maxDigits));
        }}
        onBlur={() => {
          if (composing !== null) {
            const digits = stripWonDigits(composing, maxDigits);
            setComposing(null);
            onChange(digits);
          }
          onBlur?.();
        }}
      />
      {showReading && (
        <span className="amount-reading" aria-live="polite">
          {reading || '\u00a0'}
        </span>
      )}
    </div>
  );
}

export function Switch({
  label,
  showLabel = true,
  description,
  checked,
  disabled = false,
  onChange,
  id,
  name,
}: {
  label: string;
  showLabel?: boolean;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
  name?: string;
}) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <label className="staff-switch" htmlFor={inputId}>
      <input
        id={inputId}
        name={name}
        type="checkbox"
        role="switch"
        aria-label={showLabel ? undefined : label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="staff-switch-track" aria-hidden="true">
        <span className="staff-switch-thumb" />
      </span>
      {(showLabel || description) && (
        <span className="staff-switch-copy">
          {showLabel && <span className="staff-switch-label">{label}</span>}
          {description && <small className="staff-switch-desc">{description}</small>}
        </span>
      )}
    </label>
  );
}

export function SettingsSection({
  id,
  title,
  description,
  footer,
  children,
  className = '',
}: {
  id?: string;
  title: string;
  description?: string;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const headingId = useId();
  return (
    <section id={id} className={'settings-section ' + className} aria-labelledby={headingId}>
      <header className="settings-section-head">
        <h2 id={headingId}>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      <div className="settings-group">{children}</div>
      {footer && <div className="settings-section-actions">{footer}</div>}
    </section>
  );
}

export function SettingsRow({
  label,
  description,
  htmlFor,
  control,
  className = '',
}: {
  label: string;
  description?: string;
  htmlFor?: string;
  control: ReactNode;
  className?: string;
}) {
  return (
    <div className={'settings-row ' + className}>
      <div className="settings-row-info">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="settings-row-title">
            {label}
          </label>
        ) : (
          <span className="settings-row-title">{label}</span>
        )}
        {description && <small className="settings-row-desc">{description}</small>}
      </div>
      <div className="settings-row-control">{control}</div>
    </div>
  );
}
