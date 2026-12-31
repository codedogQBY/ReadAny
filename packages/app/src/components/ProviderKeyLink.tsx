import type { AIProviderType } from "@readany/core/types";
import { getProviderConfig } from "@readany/core/utils";
import { useTranslation } from "react-i18next";

export function ProviderKeyLink({ provider }: { provider: AIProviderType }) {
  const { t } = useTranslation();
  const { apiKeyUrl } = getProviderConfig(provider);
  if (!apiKeyUrl) return null;

  return (
    <a
      href={apiKeyUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-1 inline-block text-xs text-primary underline hover:text-primary/80"
    >
      {t("tts.getApiKey")}
    </a>
  );
}
