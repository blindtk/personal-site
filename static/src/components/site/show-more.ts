// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Long lists filled by a script (Radar items, attack pairs, certificates):
// the first `step` rows and a button for the next ones. The last press hides
// the button, so the focus moves to the first new row instead of being lost.
export function showMore(list: HTMLElement, button: HTMLButtonElement, step: number, label: string, all = false) {
  const rows = [...list.children] as HTMLElement[];
  let shown = step;
  const update = () => {
    rows.forEach((row, i) => { row.hidden = i >= shown; });
    button.hidden = shown >= rows.length;
    button.textContent = label.replace('{n}', String(rows.length - shown));
  };
  button.addEventListener('click', () => {
    const next = rows[shown];
    shown = all ? rows.length : shown + step;
    update();
    const target = next.querySelector<HTMLElement>('a') ?? next;
    if (target === next) next.tabIndex = -1;
    target.focus({ preventScroll: true });
  });
  update();
}
