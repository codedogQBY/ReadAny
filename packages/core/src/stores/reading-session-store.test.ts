import { beforeEach, describe, expect, it } from "vitest";
import { useReadingSessionStore } from "./reading-session-store";

beforeEach(() => {
  useReadingSessionStore.setState({
    currentSession: {
      id: "session-1",
      bookId: "book-1",
      state: "ACTIVE",
      startedAt: 1000,
      totalActiveTime: 0,
      pagesRead: 0,
      charactersRead: 0,
    },
    sessionState: "ACTIVE",
    stats: null,
  });
});

describe("reading session store active time", () => {
  it("adds the elapsed duration supplied by the caller", () => {
    useReadingSessionStore.getState().updateActiveTime(2500);

    expect(useReadingSessionStore.getState().currentSession?.totalActiveTime).toBe(2500);
  });

  it("keeps one second as the default duration", () => {
    useReadingSessionStore.getState().updateActiveTime();

    expect(useReadingSessionStore.getState().currentSession?.totalActiveTime).toBe(1000);
  });
});
