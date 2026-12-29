/**
 * Resolve the temperature to send to a chat/translation model.
 *
 * Moonshot's Kimi K2.6+ and K3 family reject any temperature other than 1
 * with "invalid temperature: only 1 is allowed for this model". Other models
 * keep the caller's requested temperature (or the provider default).
 */
export function modelRequiresTemperatureOne(model: string | undefined): boolean {
  const normalized = (model || "").trim();
  const match = normalized.match(/kimi[-_ ]?k(\d+)(?:[._-](\d+))?/i);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = match[2] ? Number(match[2]) : 0;
  return major > 2 || (major === 2 && minor >= 6);
}

export function resolveModelTemperature(
  model: string | undefined,
  temperature: number | undefined,
): number | undefined {
  if (modelRequiresTemperatureOne(model)) return 1;
  return temperature;
}
