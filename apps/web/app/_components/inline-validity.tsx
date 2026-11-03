'use client';

import { useEffect } from 'react';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const MARK = 'data-inline-error';

/** The message for the browser's own verdict on a field: the field's rules, said in plain words. */
function messageFor(control: Control): string {
  const v = control.validity;
  const type = control instanceof HTMLInputElement ? control.type : control.tagName.toLowerCase();
  if (v.valueMissing) {
    if (type === 'checkbox') return 'Tick this box to continue.';
    if (type === 'radio' || type === 'select' || type === 'select-one') return 'Choose one.';
    if (type === 'file') return 'Choose a file.';
    return 'Fill in this field.';
  }
  if (v.typeMismatch && type === 'email') return 'Enter a valid email address.';
  if (v.typeMismatch && type === 'url') return 'Enter a full web address (https://…).';
  return control.validationMessage;
}

/**
 * Where a field's message goes: its kit Label (`.flbl`); for a radio, after its whole group (a segmented
 * control or fieldset), never between its options; else right after the field or its label.
 */
function anchorFor(control: Control): Element {
  const label = control.closest('.flbl');
  if (label) return label;
  if (control instanceof HTMLInputElement && control.type === 'radio') {
    const group = control.closest('fieldset, [role="radiogroup"], .seg');
    if (group) return group;
  }
  return control.closest('label') ?? control;
}

function clear(control: Control): void {
  const id = control.getAttribute(MARK);
  if (!id) return;
  document.getElementById(id)?.remove();
  control.removeAttribute(MARK);
  control.removeAttribute('aria-invalid');
  const rest = (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((part) => part && part !== id)
    .join(' ');
  if (rest) control.setAttribute('aria-describedby', rest);
  else control.removeAttribute('aria-describedby');
}

/**
 * Field errors next to the field instead of the browser's bubble (DECISIONS UI4). The rules stay the
 * fields' own (`required`, `type`, `min`…): the browser still decides what is invalid; this only cancels
 * its bubble and writes the same verdict under the field, then removes it as soon as the field is fixed.
 * Forms with `noValidate` handle their errors themselves and are untouched.
 */
export function InlineValidity() {
  useEffect(() => {
    let focused = false;
    let seq = 0;
    const onInvalid = (event: Event) => {
      const control = event.target as Control;
      if (!(control instanceof HTMLElement) || !('validity' in control)) return;
      event.preventDefault();
      // One message for a radio group: on its first radio.
      if (control instanceof HTMLInputElement && control.type === 'radio' && control.form && control.name) {
        const first = control.form.querySelector<HTMLInputElement>(
          `input[type="radio"][name="${CSS.escape(control.name)}"]`,
        );
        if (first && first !== control) return;
      }
      clear(control);
      const id = `inline-error-${++seq}`;
      const note = document.createElement('span');
      note.className = 'err';
      note.id = id;
      note.setAttribute('role', 'alert');
      note.textContent = messageFor(control);
      const anchor = anchorFor(control);
      if (anchor.classList.contains('flbl')) anchor.append(note);
      else anchor.after(note);
      control.setAttribute(MARK, id);
      control.setAttribute('aria-invalid', 'true');
      control.setAttribute(
        'aria-describedby',
        `${control.getAttribute('aria-describedby') ?? ''} ${id}`.trim(),
      );
      // The browser would focus the first invalid field; with its bubble cancelled, do it here.
      if (!focused) {
        focused = true;
        control.focus({ preventScroll: true });
        control.scrollIntoView({ block: 'center' });
        // The browser fires every field's invalid event in one task, with microtasks run between them.
        window.setTimeout(() => {
          focused = false;
        });
      }
    };
    const onEdit = (event: Event) => {
      const control = event.target as Control;
      if (!(control instanceof HTMLElement) || !control.hasAttribute?.(MARK)) {
        // A radio group's message sits on its first radio; any choice in the group clears it.
        if (control instanceof HTMLInputElement && control.type === 'radio' && control.form && control.name) {
          const first = control.form.querySelector<HTMLInputElement>(
            `input[type="radio"][name="${CSS.escape(control.name)}"]`,
          );
          if (first?.hasAttribute(MARK) && first.validity.valid) clear(first);
        }
        return;
      }
      if (control.validity.valid) clear(control);
    };
    document.addEventListener('invalid', onInvalid, true);
    document.addEventListener('input', onEdit, true);
    document.addEventListener('change', onEdit, true);
    return () => {
      document.removeEventListener('invalid', onInvalid, true);
      document.removeEventListener('input', onEdit, true);
      document.removeEventListener('change', onEdit, true);
    };
  }, []);
  return null;
}
