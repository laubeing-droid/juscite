/** One watchdog per BrowserWindow. A recovery or close invalidates its prompt. */
export function createRendererUnresponsiveWatch(options: {
  isCurrent: () => boolean;
  prompt: (signal: AbortSignal) => Promise<'reload' | 'wait'>;
  reload: () => void;
  reportError: () => void;
}) {
  const graceMs = 240_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let incident: AbortController | undefined;
  let waiting = false;

  function recovered(): void {
    clearTimeout(timer);
    timer = undefined;
    incident?.abort();
    incident = undefined;
    waiting = false;
  }

  function unresponsive(): void {
    if (incident || !options.isCurrent()) return;
    const active = new AbortController();
    incident = active;
    const arm = (): void => {
      timer = setTimeout(() => {
        if (active.signal.aborted || !options.isCurrent() || waiting) return;
        void options.prompt(active.signal).then(choice => {
          if (active.signal.aborted || !options.isCurrent()) return;
          if (choice === 'reload') {
            recovered();
            options.reload();
          } else {
            waiting = true;
            arm();
          }
        }).catch(() => {
          if (!active.signal.aborted) options.reportError();
        });
      }, graceMs);
    };
    arm();
  }

  return { unresponsive, recovered };
}
