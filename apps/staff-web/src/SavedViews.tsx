import { useId, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, PanelsTopLeft, Trash2 } from 'lucide-react';
import type { SavedView } from '../shared/contracts';
import { invoiceStates } from '../shared/billing';
import { billingRange, isBillingDate } from '../shared/billing-period';
import { consultationTypes } from '../shared/consultations';
import { isCalendarDay } from './calendarDays';
import { Field } from './FormControls';
import { StaffPopover } from './StaffPopover';
import { api, send, useResource } from './api';
import type { Navigate, Route } from './navigation';

function listSettings(route: Route): Record<string, string> {
  switch (route.area) {
    case 'students': return { q: route.q };
    case 'attendance': return { day: route.day };
    case 'consultations': return { q: route.q, ...route.consult };
    case 'billing': return {
      q: route.q, status: route.status, period: route.billingPeriod,
      dateBy: route.billingDate, billingStudent: route.billingStudent,
    };
    default: return {};
  }
}

function applySettings(route: Route, { query }: SavedView): Route {
  const read = (key: string) => {
    const value = query[key];
    return typeof value === 'string' && value.length <= 200 && !value.includes('\0') ? value : '';
  };
  const next = { ...route, selected: '', record: '', tab: '', full: false, page: 1 };
  if (route.area === 'attendance') {
    const day = read('day');
    return { ...next, day: isCalendarDay(day) ? day : '' };
  }
  next.q = read('q');
  if (route.area === 'billing') {
    const period = read('period'), dateBy = read('dateBy'), status = read('status');
    return {
      ...next,
      status: status === 'overdue' || Object.hasOwn(invoiceStates, status) ? status : '',
      billingPeriod: billingRange(period) ? period : '',
      billingDate: isBillingDate(dateBy) ? dateBy : 'issued',
      billingStudent: read('billingStudent'),
    };
  }
  if (route.area === 'consultations') {
    const period = read('period'), category = read('category'), follow = read('follow');
    return {
      ...next,
      consult: {
        period: period === 'month' || period === 'last' ? period : '',
        category: Object.hasOwn(consultationTypes, category) ? category : '',
        follow: ['pending', 'contact', 'share', 'done', 'none'].includes(follow) ? follow : '',
        view: read('view') === 'missing' ? 'missing' : '',
        counselor: read('counselor'), owner: read('owner'),
      },
    };
  }
  return next;
}

export function SavedViews({ prefix, version, route, go, operator }: {
  prefix: string; version: string; route: Route; go: Navigate; operator: boolean;
}) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(false);
  const [name, setName] = useState('');
  const [share, setShare] = useState(false);
  const [removing, setRemoving] = useState<SavedView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const base = prefix + '/views';
  const path = base + '?area=' + route.area;
  const views = useResource<SavedView[]>(open ? path : null, version);

  function close(restore = true) {
    if (busy) return;
    setOpen(false);
    setDraft(false);
    setName('');
    setShare(false);
    setRemoving(null);
    setError('');
    if (restore) anchor.current?.focus({ preventScroll: true });
  }
  async function change(run: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await run();
      await cache.invalidateQueries({ queryKey: ['staff', version, path] });
      setDraft(false);
      setRemoving(null);
      setName('');
      setShare(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : '보기를 변경하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const shared = share && operator;
    const query = listSettings(route);
    if (shared) {
      delete query.q;
      delete query.billingStudent;
    }
    void change(() => send(base, { area: route.area, name, scope: shared ? 'org' : 'private', query }));
  }

  return (
    <>
      <button type="button" className="button saved-view-trigger" ref={anchor} aria-label="저장한 보기"
        aria-expanded={open} aria-haspopup="dialog"
        aria-controls={open ? id : undefined} onClick={() => open ? close() : setOpen(true)}>
        <PanelsTopLeft size={14} aria-hidden />
        <span className="saved-view-label">저장한 보기 <ChevronDown size={14} aria-hidden /></span>
      </button>
      {open && (
        <StaffPopover id={id} anchor={anchor} label="저장한 보기" dismiss={close} className="saved-views">
          {views.error ? (
            <button type="button" className="text-button" onClick={() => void views.refetch()}>보기 목록 다시 조회</button>
          ) : !views.data ? (
            <p role="status">보기를 불러오는 중입니다.</p>
          ) : views.data.length ? (
            <ul className="saved-view-options">
              {views.data.map((view) => (
                <li key={view.id}>
                  <button type="button" className="text-button saved-view-option" disabled={busy}
                    onClick={() => { close(); go(applySettings(route, view), { edit: true }); }}>
                    <span>{view.name}</span><small>{view.scope === 'org' ? '학원 공유' : '개인'}</small>
                  </button>
                  {(view.scope === 'private' || operator) && (
                    <button type="button" className="icon-button" aria-label={view.name + ' 삭제'} disabled={busy}
                      onClick={() => { setDraft(false); setError(''); setRemoving(view); }}>
                      <Trash2 size={14} aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : <p>저장한 보기가 없습니다.</p>}
          {removing ? (
            <div className="saved-view-edit">
              <p>‘{removing.name}’ 보기를 삭제할까요?</p>
              <div className="settings-section-actions">
                <button type="button" className="button" disabled={busy} onClick={() => setRemoving(null)}>취소</button>
                <button type="button" className="primary" disabled={busy}
                  onClick={() => void change(() => api(base + '/' + encodeURIComponent(removing.id), { method: 'DELETE' }))}>삭제</button>
              </div>
            </div>
          ) : draft ? (
            <form className="saved-view-edit" onSubmit={save}>
              <Field label="보기 이름">{(input) => (
                <input {...input} value={name} required maxLength={60} disabled={busy} autoFocus
                  onChange={(event) => setName(event.currentTarget.value)} />
              )}</Field>
              {operator && (
                <label className="check">
                  <input type="checkbox" checked={share} disabled={busy} onChange={(event) => setShare(event.currentTarget.checked)} />
                  학원에 공유
                </label>
              )}
              {share && <small>학원 공유에는 기간·상태 등 업무 필터를 저장합니다.</small>}
              <div className="settings-section-actions">
                <button type="button" className="button" disabled={busy} onClick={() => setDraft(false)}>취소</button>
                <button type="submit" className="primary" disabled={busy || !name.trim()}>저장</button>
              </div>
            </form>
          ) : views.data && (
            <button type="button" className="button" onClick={() => { setError(''); setDraft(true); }}>현재 보기 저장</button>
          )}
          {error && <p role="alert" className="staff-field-message is-error">{error}</p>}
        </StaffPopover>
      )}
    </>
  );
}
