import { radius, useColors } from "@/styles/theme";
import {
  type ReactNode,
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Animated,
  Dimensions,
  type LayoutChangeEvent,
  Modal,
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export interface SheetShellProps {
  visible: boolean;
  onClose: () => void;
  placement: "bottom" | "center";
  children: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  maxWidth?: number;
  maxHeight?: number;
  keyboardAware?: boolean;
  backdropColor?: string;
  surfaceStyle?: StyleProp<ViewStyle>;
  bodyStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

export interface SheetShellHandle {
  dismiss: (afterClose?: () => void) => void;
}

export const SheetShell = forwardRef<SheetShellHandle, SheetShellProps>(function SheetShell(
  {
    visible,
    onClose,
    placement,
    children,
    header,
    footer,
    maxWidth = 600,
    maxHeight,
    keyboardAware = false,
    backdropColor = "rgba(0,0,0,0.35)",
    surfaceStyle,
    bodyStyle,
    testID,
  },
  ref,
) {
  const colors = useColors();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const bottom = placement === "bottom";
  const [modalVisible, setModalVisible] = useState(bottom && visible);
  const [closing, setClosing] = useState(false);
  const [backdropOpacity] = useState(() => new Animated.Value(0));
  const [sheetTranslateY] = useState(
    () => new Animated.Value(maxHeight ?? Dimensions.get("window").height),
  );
  const mountedRef = useRef(false);
  const shownRef = useRef(false);
  const closingRef = useRef(!visible);
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const surfaceHeightRef = useRef(0);
  const maxHeightRef = useRef(maxHeight);

  const slideDistance = useCallback(
    () => surfaceHeightRef.current || (maxHeightRef.current ?? Dimensions.get("window").height),
    [],
  );

  const stopAnimation = useCallback(() => {
    const active = activeAnimRef.current;
    activeAnimRef.current = null;
    active?.stop();
  }, []);

  useLayoutEffect(() => {
    maxHeightRef.current = maxHeight;
  }, [maxHeight]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopAnimation();
    };
  }, [stopAnimation]);

  const animate = useCallback(
    (opening: boolean, afterClose?: () => void) => {
      stopAnimation();
      const animation = Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: opening ? 1 : 0,
          duration: opening ? 200 : 160,
          useNativeDriver: true,
        }),
        Animated.timing(sheetTranslateY, {
          toValue: opening ? 0 : slideDistance(),
          duration: opening ? 240 : 190,
          useNativeDriver: true,
        }),
      ]);
      activeAnimRef.current = animation;
      animation.start(({ finished }) => {
        if (activeAnimRef.current !== animation) return;
        activeAnimRef.current = null;
        if (!finished || !mountedRef.current || opening || !closingRef.current) return;
        shownRef.current = false;
        surfaceHeightRef.current = 0;
        setModalVisible(false);
        setClosing(false);
        afterClose?.();
      });
    },
    [backdropOpacity, sheetTranslateY, slideDistance, stopAnimation],
  );

  const dismiss = useCallback(
    (afterClose?: () => void) => {
      if (!mountedRef.current || closingRef.current) return;
      closingRef.current = true;
      setClosing(true);
      animate(false, afterClose);
    },
    [animate],
  );

  useLayoutEffect(() => {
    if (!bottom) return;
    if (!visible) {
      dismiss();
      return;
    }
    closingRef.current = false;
    setClosing(false);
    if (shownRef.current) {
      animate(true);
    } else {
      stopAnimation();
      backdropOpacity.setValue(0);
      sheetTranslateY.setValue(slideDistance());
      setModalVisible(true);
    }
  }, [
    animate,
    backdropOpacity,
    bottom,
    dismiss,
    sheetTranslateY,
    slideDistance,
    stopAnimation,
    visible,
  ]);

  const onShow = () => {
    if (!mountedRef.current || shownRef.current || (closingRef.current && !activeAnimRef.current))
      return;
    shownRef.current = true;
    if (!closingRef.current) animate(true);
  };

  const requestDismiss = useCallback(
    (afterClose = onClose) => {
      if (bottom) dismiss(afterClose);
      else afterClose();
    },
    [bottom, dismiss, onClose],
  );
  useImperativeHandle(ref, () => ({ dismiss: requestDismiss }), [requestDismiss]);
  const onRequestClose = bottom ? () => dismiss(onClose) : onClose;

  const onSurfaceLayout = useCallback(
    ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      if (layout.height > 0) {
        surfaceHeightRef.current = layout.height;
        if (!shownRef.current && !closingRef.current && !activeAnimRef.current) {
          sheetTranslateY.setValue(layout.height);
        }
      }
    },
    [sheetTranslateY],
  );
  const [available, setAvailable] = useState<{ width: number; height: number } | null>(null);
  const onPositionLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    if (!Number.isFinite(layout.width) || !Number.isFinite(layout.height)) return;
    const width = Math.max(0, layout.width);
    const height = Math.max(0, layout.height);
    setAvailable((previous) =>
      previous?.width === width && previous.height === height ? previous : { width, height },
    );
  }, []);
  const hidden = available !== null && (available.width === 0 || available.height === 0);
  const heightLimit = hidden
    ? 0
    : maxHeight !== undefined && (available !== null || bottom)
      ? Math.max(0, Math.min(maxHeight, available?.height ?? maxHeight))
      : "100%";
  const Surface = bottom ? Animated.View : View;
  const backdropButtonProps = {
    onPress: onRequestClose,
    accessibilityRole: "button" as const,
    accessibilityLabel: t("common.close"),
  };

  return (
    <Modal
      visible={bottom ? modalVisible : visible}
      transparent
      animationType={bottom ? "none" : "fade"}
      onRequestClose={onRequestClose}
      onShow={bottom ? onShow : undefined}
      {...(Platform.OS === "android"
        ? { statusBarTranslucent: true, navigationBarTranslucent: true }
        : {})}
    >
      <KeyboardAvoidingView
        style={styles.fill}
        enabled={keyboardAware}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        {bottom ? (
          <Animated.View
            pointerEvents={closing ? "none" : "auto"}
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: backdropColor, opacity: backdropOpacity },
            ]}
          >
            <Pressable style={StyleSheet.absoluteFill} {...backdropButtonProps} />
          </Animated.View>
        ) : (
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: backdropColor }]}
            {...backdropButtonProps}
          />
        )}
        <View
          pointerEvents="box-none"
          style={[
            styles.fill,
            {
              paddingTop: insets.top + (bottom ? 12 : 16),
              paddingBottom: bottom ? 0 : insets.bottom + 16,
              paddingLeft: insets.left + (bottom ? 0 : 16),
              paddingRight: insets.right + (bottom ? 0 : 16),
            },
          ]}
        >
          <View
            pointerEvents="box-none"
            onLayout={onPositionLayout}
            style={[styles.position, { justifyContent: bottom ? "flex-end" : "center" }]}
          >
            <Surface
              testID={testID}
              onLayout={bottom ? onSurfaceLayout : undefined}
              pointerEvents={hidden || closing ? "none" : "auto"}
              accessibilityViewIsModal
              accessibilityElementsHidden={hidden}
              importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
              style={[
                {
                  backgroundColor: colors.background,
                  ...(bottom
                    ? {
                        borderTopLeftRadius: radius.xxl,
                        borderTopRightRadius: radius.xxl,
                        paddingTop: 8,
                        paddingHorizontal: 20,
                        paddingBottom: Math.max(16, insets.bottom),
                      }
                    : { borderRadius: radius.xxl, padding: 16 }),
                },
                surfaceStyle,
                styles.surface,
                { maxWidth, maxHeight: heightLimit, opacity: hidden ? 0 : 1 },
                bottom ? { transform: [{ translateY: sheetTranslateY }] } : null,
              ]}
            >
              {header != null && <View style={styles.fixed}>{header}</View>}
              <View style={[styles.body, bodyStyle]}>{children}</View>
              {footer != null && <View style={styles.fixed}>{footer}</View>}
            </Surface>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  position: { flex: 1, minHeight: 0, alignItems: "center" },
  surface: { width: "100%", flexShrink: 1, minHeight: 0 },
  body: { flexShrink: 1, minHeight: 0 },
  fixed: { flexShrink: 0 },
});
