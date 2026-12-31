export interface StreamRequest {
  cancelled: boolean;
}

export interface AbortableStream {
  abort(): void;
}

/** Tracks pending and active chat streams per conversation key. */
export class ChatStreamRegistry {
  readonly activeStreams = new Map<string, AbortableStream>();
  readonly pendingRequests = new Map<string, StreamRequest>();

  begin(key: string): StreamRequest | null {
    if (this.pendingRequests.has(key)) return null;
    const request: StreamRequest = { cancelled: false };
    this.pendingRequests.set(key, request);
    return request;
  }

  stop(key: string) {
    const request = this.pendingRequests.get(key);
    if (request) request.cancelled = true;
    this.activeStreams.get(key)?.abort();
  }

  setActive(key: string, stream: AbortableStream) {
    this.activeStreams.set(key, stream);
  }

  isActive(key: string, stream: AbortableStream | null): boolean {
    return stream !== null && this.activeStreams.get(key) === stream;
  }

  releaseActive(key: string, stream: AbortableStream | null) {
    if (this.isActive(key, stream)) this.activeStreams.delete(key);
  }

  releaseRequest(key: string, request: StreamRequest): boolean {
    if (this.pendingRequests.get(key) !== request) return false;
    this.pendingRequests.delete(key);
    return true;
  }
}

/**
 * Only a request cancelled before its stream started is finalized in the
 * sendMessage finally block. Once started, onAbort persists the partial
 * message and owns session cleanup, avoiding a race with the next send.
 */
export const shouldFinalizeCancelledStream = (request: StreamRequest, streamStarted: boolean) =>
  request.cancelled && !streamStarted;
