import { Show, onCleanup, onMount, type JSX } from 'solid-js';

export interface DialogProps {
  title: string;
  description?: string;
  onClose: () => void;
  children: JSX.Element;
}

let dialogCounter = 0;

export function Dialog(props: DialogProps): JSX.Element {
  const titleId = `nightward-dialog-title-${++dialogCounter}`;
  let dialogRef: HTMLDialogElement | undefined;
  let panelRef: HTMLDivElement | undefined;
  let mounted = true;

  const close = (): void => {
    const element = dialogRef;
    if (element && element.open && typeof element.close === 'function') {
      element.close();
      return;
    }
    props.onClose();
  };

  onMount(() => {
    const element = dialogRef;
    if (element) {
      if (typeof element.showModal === 'function' && !element.open) element.showModal();
      else element.setAttribute('open', '');
    }
    queueMicrotask(() => {
      const panel = panelRef;
      if (!panel) return;
      const preferred = panel.querySelector<HTMLElement>('[autofocus]');
      const first =
        preferred ?? panel.querySelector<HTMLElement>('input, select, textarea, button');
      first?.focus();
    });
  });

  onCleanup(() => {
    mounted = false;
    const element = dialogRef;
    if (element && element.open && typeof element.close === 'function') element.close();
  });

  return (
    <dialog
      ref={dialogRef}
      class="dialog"
      aria-labelledby={titleId}
      onClose={() => {
        if (mounted) props.onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === dialogRef) close();
      }}
    >
      <div class="dialog__panel" ref={panelRef}>
        <header class="dialog__header">
          <div class="dialog__heading">
            <h2 class="dialog__title" id={titleId}>
              {props.title}
            </h2>
            <Show when={props.description}>
              {(description) => <p class="dialog__description">{description()}</p>}
            </Show>
          </div>
          <button type="button" class="icon-button" onClick={close} aria-label="Close dialog">
            <span aria-hidden="true">✕</span>
          </button>
        </header>
        <div class="dialog__body">{props.children}</div>
      </div>
    </dialog>
  );
}
