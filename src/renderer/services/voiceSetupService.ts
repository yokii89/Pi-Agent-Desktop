let open = false;
const listeners = new Set<() => void>();
function setOpen(value: boolean): void {
  if (open === value) return;
  open = value;
  for (const listener of listeners) listener();
}

/** Model setup belongs to the application, including across first-session composer remounts. */
export const voiceSetupService = {
  getSnapshot: () => open,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  open: () => setOpen(true),
  close: () => setOpen(false),
};
