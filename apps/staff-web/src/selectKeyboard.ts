// A customizable HTML select sends key events from its focused option while the picker is open.
export function selectHandlesEscape(target: EventTarget | null, scope: ParentNode = document) {
  if (scope.querySelector('.select-trigger[role="combobox"][aria-expanded="true"], .select-menu[data-state="open"]'))
    return true;
  if (!(target instanceof Element)) return false;
  if (target.closest('option, .select-menu')) return true;
  return CSS.supports('selector(:open)') && !!target.closest('select')?.matches(':open');
}
