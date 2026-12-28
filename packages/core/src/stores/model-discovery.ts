import type { AIConfig, AIEndpoint } from "../types";

// Object spread preserves the request across renames, but JSON persistence skips symbol keys.
const discovery = Symbol("model discovery");
type Endpoint = AIEndpoint & { [discovery]?: symbol };
type State = { aiConfig: AIConfig };

export function applyEndpointPatch(endpoint: Endpoint, patch: Partial<AIEndpoint>): AIEndpoint {
  const next = { ...endpoint, ...patch };
  if (
    endpoint[discovery] &&
    (next.provider !== endpoint.provider ||
      next.baseUrl !== endpoint.baseUrl ||
      next.apiKey !== endpoint.apiKey ||
      next.useExactRequestUrl !== endpoint.useExactRequestUrl)
  ) {
    delete next[discovery];
    next.modelsFetching = false;
  }
  return next;
}

export function createModelFetcher(
  get: () => State,
  set: (update: (state: State) => State) => void,
  fetchModels: (endpoint: AIEndpoint) => Promise<string[]>,
  loadKey?: (id: string) => Promise<string | null>,
) {
  return async (id: string): Promise<string[] | null> => {
    const current = (): Endpoint | undefined => get().aiConfig.endpoints.find((ep) => ep.id === id);
    const endpoint = current();
    if (!endpoint) return [];

    const request = Symbol();
    const update = (patch: Partial<Endpoint>) =>
      set(({ aiConfig }) => ({
        aiConfig: {
          ...aiConfig,
          endpoints: aiConfig.endpoints.map((ep) => (ep.id === id ? { ...ep, ...patch } : ep)),
        },
      }));

    update({ [discovery]: request, modelsFetching: true });
    try {
      let configured = endpoint;
      if (loadKey) {
        const apiKey = await loadKey(id);
        if (current()?.[discovery] !== request) return null;
        configured = { ...endpoint, apiKey: apiKey || "" };
      }
      const models = await fetchModels(configured);
      if (current()?.[discovery] !== request) return null;
      update({ [discovery]: undefined, models, modelsFetched: true, modelsFetching: false });
      return models;
    } catch (error) {
      if (current()?.[discovery] !== request) return null;
      update({ [discovery]: undefined, modelsFetching: false });
      throw error;
    }
  };
}
