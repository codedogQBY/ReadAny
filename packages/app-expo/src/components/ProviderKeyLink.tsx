import { useColors } from "@/styles/theme";
import type { AIProviderType } from "@readany/core/types";
import { getProviderConfig } from "@readany/core/utils";
import { useTranslation } from "react-i18next";
import { Linking, Pressable, Text } from "react-native";

export function ProviderKeyLink({ provider }: { provider: AIProviderType }) {
  const { t } = useTranslation();
  const colors = useColors();
  const { apiKeyUrl } = getProviderConfig(provider);
  if (!apiKeyUrl) return null;

  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={8}
      onPress={() => Linking.openURL(apiKeyUrl)}
      style={{ alignSelf: "flex-start", paddingVertical: 4 }}
    >
      <Text style={{ color: colors.primary, fontSize: 13, textDecorationLine: "underline" }}>
        {t("tts.getApiKey")}
      </Text>
    </Pressable>
  );
}
