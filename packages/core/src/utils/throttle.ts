/**
 * Throttle utility — limits function execution to at most once per `interval` ms.
 * Supports emitLast option to ensure the final call is always executed with the latest args.
 */
// biome-ignore lint: generic function signature needs any for flexibility
export type ThrottledFunction<T extends (...args: any[]) => any> = ((
  ...args: Parameters<T>
) => void) & {
  cancel: () => void;
  flush: () => void;
};

// biome-ignore lint: generic function signature needs any for flexibility
export function throttle<T extends (...args: any[]) => any>(
  fn: T,
  interval: number,
  options?: { emitLast?: boolean },
): ThrottledFunction<T> {
  let lastTime = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastArgs: Parameters<T> | null = null;
  const emitLast = options?.emitLast ?? true;

  const invokePending = () => {
    if (!lastArgs) return;
    const argsToUse = lastArgs;
    lastArgs = null;
    lastTime = Date.now();
    fn(...argsToUse);
  };

  const throttled: ThrottledFunction<T> = (...args: Parameters<T>) => {
    const now = Date.now();
    const remaining = interval - (now - lastTime);

    // Always save the latest args
    lastArgs = args;

    if (remaining <= 0) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      lastTime = now;
      lastArgs = null;
      fn(...args);
    } else if (emitLast && !timer) {
      timer = setTimeout(() => {
        timer = null;
        invokePending();
      }, remaining);
    }
  };

  throttled.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    lastArgs = null;
  };

  throttled.flush = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    invokePending();
  };

  return throttled;
}
