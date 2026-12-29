import { afterAll, beforeAll } from 'vitest';

// jsdom has dialog elements, but no native modal stack. Browser checks cover the actual focus trap.
export function mockGameDialogs() {
  const prototype = HTMLDialogElement.prototype;
  const originals = { showModal: prototype.showModal, close: prototype.close };
  beforeAll(() => {
    prototype.showModal = function () { this.open = true; };
    prototype.close = function () { this.open = false; };
  });
  afterAll(() => { Object.assign(prototype, originals); });
}
