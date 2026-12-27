// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// One step at a time. The steps are copied from the list on the page, so they
// already fit the visitor's devices and keep their links.

interface Next { id: string; title: string }
interface Options {
  calm: () => boolean;
  mark: (id: string) => void;
  /** After marking: how far the visitor is, and what comes next. */
  summary: () => { done: number; total: number; text: string; next: Next | null };
}

export function setupWalk({ calm, mark, summary }: Options): void {
  const box = document.getElementById('walk') as HTMLDialogElement;
  const S = JSON.parse(box.dataset.strings!);
  const part = <T extends HTMLElement>(q: string) => box.querySelector<T>(q)!;
  const [title, bar, body, count, text, map] = ['#walk-title', '.walk-bar', '.walk-body', '.walk-count', '.walk-text', '.walk-map'].map((q) => part(q));
  const act = (name: string) => part<HTMLButtonElement>(`[data-act="${name}"]`);

  let id = '';
  let steps: HTMLElement[] = [];
  let check: HTMLElement | null = null; // a playbook has no test
  let at = 0;
  let finished = false;

  const copy = (from: Element) => [...from.childNodes].map((n) => n.cloneNode(true));

  function show(direction: number) {
    const isEnd = at === steps.length;
    [...bar.children].forEach((b, i) => b.classList.toggle('on', finished || i <= at));
    map.hidden = !finished;
    if (finished) {
      const p = summary();
      count.textContent = p.text;
      text.replaceChildren(S.done);
      map.replaceChildren(...Array.from({ length: p.total }, (_, i) => {
        const tile = document.createElement('i');
        tile.classList.toggle('on', i < p.done);
        return tile;
      }));
      const last = map.children[p.done - 1];
      if (last && !calm()) last.animate([{ transform: 'scale(0)' }, { transform: 'scale(2)', offset: 0.55 }, { transform: 'none' }], { duration: 650, easing: 'ease-out' });
      act('following').hidden = !p.next;
      if (p.next) {
        act('following').textContent = `${S.following.replace('{title}', p.next.title)} →`;
        act('following').dataset.id = p.next.id;
      }
    } else if (isEnd) {
      count.textContent = check ? S.test : S.end;
      text.replaceChildren(...(check ? copy(check) : [S.endText]));
    } else {
      count.textContent = S.step.replace('{n}', at + 1).replace('{total}', steps.length);
      text.replaceChildren(...copy(steps[at]));
    }
    act('back').hidden = finished;
    act('back').disabled = at === 0;
    act('next').hidden = finished || isEnd;
    act('worked').hidden = finished || !isEnd || !check;
    act('later').hidden = finished || !isEnd || !check;
    if (!finished) act('following').hidden = true;
    body.scrollTop = 0;
    if (direction !== 0 && !calm()) {
      for (const el of [count, text]) {
        el.animate([{ opacity: 0, transform: `translateX(${direction * 36}px)` }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'ease-out' });
      }
    }
    // The button just pressed may be gone: the keyboard goes on with the words.
    if (!box.contains(document.activeElement) || (document.activeElement as HTMLElement).hidden || (document.activeElement as HTMLButtonElement).disabled) body.focus();
  }

  // Pressing Next fast must not reach the button that takes its place at the
  // end: that one saves a tick for something nobody read.
  let changed = 0;

  function go(to: number) {
    if (finished || to < 0 || to > steps.length) return;
    const direction = Math.sign(to - at);
    at = to;
    changed = performance.now();
    show(direction);
  }

  function open(target: string) {
    const from = document.getElementById(target);
    if (!from) return;
    id = target;
    steps = [...from.querySelectorAll<HTMLElement>('.steps li:not([hidden])')];
    check = from.querySelector<HTMLElement>('.check-text');
    at = 0;
    finished = false;
    box.dataset.kind = check ? 'measure' : 'playbook';
    title.textContent = from.querySelector('[data-title]')!.textContent;
    bar.replaceChildren(...Array.from({ length: steps.length + 1 }, () => document.createElement('i')));
    if (!box.open) box.showModal();
    show(0);
    body.focus();
  }

  document.addEventListener('click', (e) => {
    const start = (e.target as Element).closest<HTMLElement>('[data-walk]');
    if (start?.dataset.walk) open(start.dataset.walk);
  });
  box.addEventListener('click', (e) => {
    const name = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
    const slip = e.detail > 0 && performance.now() - changed < 400;
    if (slip && (name === 'worked' || name === 'following' || name === 'later')) return;
    if (name === 'next') go(at + 1);
    else if (name === 'back') go(at - 1);
    else if (name === 'close' || name === 'later') box.close();
    else if (name === 'following') open(act('following').dataset.id!);
    else if (name === 'worked') { mark(id); finished = true; changed = performance.now(); show(1); }
  });
  box.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight') go(at + 1);
    else if (e.key === 'ArrowLeft') go(at - 1);
  });
  box.addEventListener('close', () => {
    if (!document.activeElement || document.activeElement === document.body) document.getElementById('plan-status')?.focus({ preventScroll: true });
  });
  window.addEventListener('hashchange', () => box.close());
  // A swipe turns the page, unless it was a scroll.
  let from: { x: number; y: number } | null = null;
  box.addEventListener('touchstart', (e) => { from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
  box.addEventListener('touchend', (e) => {
    if (!from) return;
    const dx = e.changedTouches[0].clientX - from.x;
    const dy = e.changedTouches[0].clientY - from.y;
    from = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) go(at - Math.sign(dx));
  });
}
