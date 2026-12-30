export interface EndpointModelSelection {
  endpointId: string;
  model: string;
}

/**
 * When no active model has been chosen yet, select a newly added or tested
 * model so the choice survives closing the AI settings screen.
 */
export function resolveManualModelSelection(
  activeModel: string | undefined,
  endpointId: string,
  model: string | undefined,
): EndpointModelSelection | null {
  const trimmedModel = model?.trim();
  if (activeModel?.trim() || !trimmedModel || !endpointId) {
    return null;
  }
  return { endpointId, model: trimmedModel };
}
