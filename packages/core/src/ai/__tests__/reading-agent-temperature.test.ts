import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AIConfig } from "../../types";
import { streamReadingAgent } from "../agents/reading-agent";

const createChatModelMock = vi.hoisted(() => vi.fn());
const createReactAgentMock = vi.hoisted(() => vi.fn());

vi.mock("@langchain/langgraph/prebuilt", () => ({
  createReactAgent: createReactAgentMock,
}));

vi.mock("../llm-provider", () => ({
  createChatModel: createChatModelMock,
}));

vi.mock("../reading-context-service", () => ({
  getReadingContextSnapshot: vi.fn(() => null),
}));

function makeAIConfig(temperature: number): AIConfig {
  return {
    endpoints: [
      {
        id: "endpoint-1",
        name: "Mock",
        provider: "custom",
        apiKey: "",
        baseUrl: "https://example.com/v1",
        models: ["mock-model"],
        modelsFetched: true,
      },
    ],
    activeEndpointId: "endpoint-1",
    activeModel: "mock-model",
    temperature,
    maxTokens: 1000,
    slidingWindowSize: 8,
  };
}

async function drain(options: Parameters<typeof streamReadingAgent>[0]) {
  for await (const _event of streamReadingAgent(options, "介绍一下这本书")) {
    // drain
  }
}

beforeEach(() => {
  createChatModelMock.mockReset();
  createChatModelMock.mockResolvedValue({ stream: vi.fn() });
  createReactAgentMock.mockReset();
  createReactAgentMock.mockReturnValue({
    streamEvents: vi.fn(() => ({
      [Symbol.asyncIterator]: async function* () {
        // no-op stream
      },
    })),
  });
});

describe("reading agent model temperature", () => {
  it("passes the configured AI temperature to createChatModel", async () => {
    await drain({
      aiConfig: makeAIConfig(0.25),
      book: null,
      bookId: "book-1",
      semanticContext: null,
      enabledSkills: [],
      isVectorized: false,
      getAvailableTools: () => [],
    });

    expect(createChatModelMock).toHaveBeenCalledWith(
      expect.objectContaining({ temperature: 0.25 }),
      expect.objectContaining({ temperature: 0.25 }),
    );
  });

  it("forces temperature 1 when deep thinking is enabled", async () => {
    await drain({
      aiConfig: makeAIConfig(0.25),
      book: null,
      bookId: "book-1",
      semanticContext: null,
      enabledSkills: [],
      isVectorized: false,
      deepThinking: true,
      getAvailableTools: () => [],
    });

    expect(createChatModelMock).toHaveBeenCalledWith(
      expect.objectContaining({ temperature: 0.25 }),
      expect.objectContaining({ temperature: 1 }),
    );
  });
});
