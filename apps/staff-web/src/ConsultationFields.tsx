import {
  consultationTypes,
  followupKinds,
  type ConsultationList,
  type ConsultationDetails,
  type Followup,
  type FollowupKind,
} from '../shared/consultations';
import { StaffSelect } from './StaffSelect';
import { StaffCalendar } from './StaffCalendar';

export const typeOptions = Object.entries(consultationTypes).map(([value, label]) => ({ value, label }));
export const taskKinds = Object.keys(followupKinds) as FollowupKind[];
export function sameTask(a?: Followup, b?: Followup) {
  return a?.kind === b?.kind && a?.owner === b?.owner && a?.due === b?.due && a?.done === b?.done;
}
export function mergeFollowups(base: Followup[], mine: Followup[], latest: Followup[]) {
  return taskKinds.flatMap((kind) => {
    const before = base.find((f) => f.kind === kind),
      local = mine.find((f) => f.kind === kind),
      other = latest.find((f) => f.kind === kind);
    if (sameTask(before, local)) return other ? [other] : [];
    if (!local || !before || !other) return local ? [local] : [];
    return [
      {
        kind,
        owner: local.owner === before.owner ? other.owner : local.owner,
        due: local.due === before.due ? other.due : local.due,
        done: local.done === before.done ? other.done : local.done,
      },
    ];
  });
}
export function FollowupFields({
  items,
  list,
  disabled,
  change,
}: {
  items: Followup[];
  list: ConsultationList;
  disabled: boolean;
  change: (items: Followup[]) => void;
}) {
  function replace(kind: FollowupKind, next?: Followup) {
    change(taskKinds.flatMap((k) => (k === kind ? next : items.find((f) => f.kind === k)) ?? []));
  }
  return (
    <fieldset className="followup-fields" disabled={disabled}>
      <legend>후속 조치</legend>
      {taskKinds.map((kind) => {
        const label = followupKinds[kind],
          item = items.find((f) => f.kind === kind);
        const options =
          item && !list.owners.some((o) => o.value === item.owner)
            ? [
                ...list.owners,
                {
                  value: item.owner,
                  label: list.counselors.find((o) => o.value === item.owner)?.label ?? item.owner,
                },
              ]
            : list.owners;
        return (
          <div className="followup-field" key={kind}>
            <label className="check-label">
              <input
                type="checkbox"
                checked={!!item}
                onChange={(e) =>
                  replace(
                    kind,
                    e.target.checked ? { kind, owner: list.currentActor, due: '', done: false } : undefined,
                  )
                }
              />
              {label} 필요
            </label>
            {item && (
              <div className="followup-controls">
                <div className="consult-label">
                  담당자
                  <StaffSelect
                    label={label + ' 담당자'}
                    name={kind + '-owner'}
                    options={options}
                    value={item.owner}
                    disabled={disabled}
                    onChange={(owner) => replace(kind, { ...item, owner })}
                  />
                </div>
                <div className="consult-label">
                  기한
                  <StaffCalendar
                    optional
                    label={label + ' 기한'}
                    value={item.due}
                    onChange={(due) => replace(kind, { ...item, due })}
                  />
                </div>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={(e) => replace(kind, { ...item, done: e.target.checked })}
                  />
                  {label} 완료
                </label>
              </div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
export function TypeBadge({ category }: { category: ConsultationDetails['category'] }) {
  return (
    <span className="consult-type-badge" data-category={category}>
      {consultationTypes[category]}
    </span>
  );
}
