/**
 * Helpers for desktop reader search/navigation lifetimes.
 *
 * - Navigation requests are serialized so an older in-flight `goTo` cannot
 *   finish after a newer restore request and leave the reader at the wrong CFI.
 * - Search generators are retired via `return()` and search highlights are
 *   cleared again once the generator has actually finished.
 */

export interface NavigationQueue {
  enqueue(task: () => Promise<void> | void): Promise<void>;
}

export function createNavigationQueue(): NavigationQueue {
  let tail: Promise<void> = Promise.resolve();
  return {
    enqueue(task) {
      const run = tail.then(async () => {
        try {
          await task();
        } catch {
          // Navigation failures are already logged by FoliateViewer/foliate-js.
        }
      });
      tail = run;
      return run;
    },
  };
}

export async function retireSearchGenerator(
  generator: Pick<AsyncGenerator, "return"> | null,
  isCurrent: () => boolean,
  clearSearch: () => void,
): Promise<void> {
  if (generator) {
    try {
      await generator.return(undefined);
    } catch {
      // A generator may already have completed or thrown while scanning.
    }
  }
  if (isCurrent()) clearSearch();
}
