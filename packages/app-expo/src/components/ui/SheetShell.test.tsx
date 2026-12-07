import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { transformSync } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import type { SheetShellHandle, SheetShellProps } from "./SheetShell";

type Cleanup = () => void;
type Deps = readonly unknown[];
interface HookSlot {
  value?: unknown;
  deps?: Deps;
  cleanup?: Cleanup;
}
interface Element {
  type: string;
  props: {
    children?: Element | Element[];
    visible?: boolean;
    animationType?: string;
    pointerEvents?: string;
    onShow?: () => void;
    onRequestClose?: () => void;
    onPress?: () => void;
    onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void;
  };
}

const source = transformSync(readFileSync(new URL("./SheetShell.tsx", import.meta.url), "utf8"), {
  loader: "tsx",
  format: "cjs",
  jsx: "automatic",
}).code;

function find(tree: Element, match: (node: Element) => boolean): Element | undefined {
  if (match(tree)) return tree;
  const children = tree.props.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    if (!child) continue;
    const result = find(child, match);
    if (result) return result;
  }
}

function expectSheetTouches(modal: Element, pointerEvents: "auto" | "none") {
  const backdrop = find(modal, (node) => node.type === "AnimatedView" && !node.props.onLayout);
  const surface = find(modal, (node) => node.type === "AnimatedView" && !!node.props.onLayout);
  expect(backdrop?.props.pointerEvents).toBe(pointerEvents);
  expect(surface?.props.pointerEvents).toBe(pointerEvents);
}

function setup(placement: SheetShellProps["placement"] = "bottom", visible = true) {
  const slots: HookSlot[] = [];
  const effects: Cleanup[] = [];
  let cursor = 0;
  let dirty = false;
  const ref = { current: null as SheetShellHandle | null };
  const onClose = vi.fn();
  const props: SheetShellProps = { placement, visible, onClose, maxHeight: 440, children: null };
  const sameDeps = (a: Deps | undefined, b: Deps) =>
    a?.length === b.length && a.every((value, i) => Object.is(value, b[i]));

  const hooks = {
    forwardRef: (component: unknown) => component,
    useRef(initial: unknown) {
      const index = cursor++;
      slots[index] ??= { value: { current: initial } };
      return slots[index].value;
    },
    useState(initial: unknown) {
      const index = cursor++;
      slots[index] ??= { value: typeof initial === "function" ? initial() : initial };
      return [
        slots[index].value,
        (next: unknown) => {
          const value = typeof next === "function" ? next(slots[index].value) : next;
          if (!Object.is(value, slots[index].value)) dirty = true;
          slots[index].value = value;
        },
      ];
    },
    useCallback(value: unknown, deps: Deps) {
      const index = cursor++;
      if (!sameDeps(slots[index]?.deps, deps)) slots[index] = { value, deps };
      return slots[index].value;
    },
    useLayoutEffect(effect: () => undefined | Cleanup, deps: Deps) {
      const index = cursor++;
      const previous = slots[index];
      if (sameDeps(previous?.deps, deps)) return;
      const slot: HookSlot = { deps };
      slots[index] = slot;
      effects.push(() => {
        previous?.cleanup?.();
        slot.cleanup = effect() || undefined;
      });
    },
    useImperativeHandle(handleRef: typeof ref, create: () => SheetShellHandle, deps: Deps) {
      hooks.useLayoutEffect(() => {
        handleRef.current = create();
        return () => {
          handleRef.current = null;
        };
      }, deps);
    },
  };

  interface Timing {
    toValue: number;
    duration: number;
    useNativeDriver: boolean;
  }
  function makeAnimation(timings: Timing[]) {
    let callback: ((result: { finished: boolean }) => void) | undefined;
    const finish = (finished = true) => callback?.({ finished });
    return {
      timings,
      finish,
      start: (done: typeof callback) => {
        callback = done;
      },
      stop: vi.fn(() => finish(false)),
    };
  }
  const animations: ReturnType<typeof makeAnimation>[] = [];
  class AnimatedValue {
    setValue = vi.fn<(value: number) => void>();

    constructor() {
      animatedValues.push(this);
    }
  }
  const animatedValues: AnimatedValue[] = [];
  const jsx = (type: Element["type"], elementProps: Element["props"]) => ({
    type,
    props: elementProps,
  });
  const modules: Record<string, unknown> = {
    react: hooks,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Animated: {
        Value: AnimatedValue,
        View: "AnimatedView",
        timing: (_value: unknown, timing: Timing) => timing,
        parallel: (timings: Timing[]) => {
          const animation = makeAnimation(timings);
          animations.push(animation);
          return animation;
        },
      },
      Dimensions: { get: () => ({ height: 800 }) },
      Modal: "Modal",
      Platform: { OS: "android" },
      Pressable: "Pressable",
      StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
      View: "View",
    },
    "@/styles/theme": { radius: { xxl: 24 }, useColors: () => ({ background: "white" }) },
    "react-i18next": { useTranslation: () => ({ t: (key: string) => key }) },
    "react-native-keyboard-controller": { KeyboardAvoidingView: "KeyboardAvoidingView" },
    "react-native-safe-area-context": {
      useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    },
  };
  const module = { exports: {} };
  new Function("require", "module", "exports", source)(
    (name: string) => {
      if (!(name in modules)) throw new Error(`Unexpected test import: ${name}`);
      return modules[name];
    },
    module,
    module.exports,
  );
  const { SheetShell } = module.exports as {
    SheetShell: (props: SheetShellProps, ref: { current: SheetShellHandle | null }) => Element;
  };

  function render(nextVisible = props.visible) {
    props.visible = nextVisible;
    let tree: Element;
    do {
      cursor = 0;
      dirty = false;
      tree = SheetShell(props, ref);
      for (const effect of effects.splice(0)) effect();
    } while (dirty);
    return tree;
  }

  return {
    render,
    onClose,
    animations,
    animatedValues,
    dismiss(afterClose: () => void) {
      ref.current?.dismiss(afterClose);
    },
    unmount() {
      for (const slot of [...slots].reverse()) slot.cleanup?.();
    },
  };
}

describe("SheetShell", () => {
  it("keeps center fade and closes it immediately", () => {
    const host = setup("center");
    const modal = host.render();
    expect(modal.props.animationType).toBe("fade");
    modal.props.onRequestClose?.();
    expect(host.onClose).toHaveBeenCalledTimes(1);
    expect(host.animations).toHaveLength(0);
  });

  it.each(["backdrop", "Android back", "action"] as const)(
    "runs split native animations and dismisses once via %s",
    (method) => {
      const host = setup();
      const modal = host.render();
      const backdrop = find(modal, (node) => node.type === "Pressable");
      const surface = find(modal, (node) => node.type === "AnimatedView" && !!node.props.onLayout);
      surface?.props.onLayout?.({ nativeEvent: { layout: { height: 275 } } });
      expect(modal.props.animationType).toBe("none");
      modal.props.onShow?.();
      expect(host.animations[0].timings).toEqual([
        { toValue: 1, duration: 200, useNativeDriver: true },
        { toValue: 0, duration: 240, useNativeDriver: true },
      ]);
      host.animations[0].finish();

      const action = vi.fn();
      const close =
        method === "backdrop"
          ? backdrop?.props.onPress
          : method === "Android back"
            ? modal.props.onRequestClose
            : () => host.dismiss(action);
      expect(close).toBeTypeOf("function");
      close?.();
      close?.();
      expect(host.animations).toHaveLength(2);
      expect(host.animations[1].timings).toEqual([
        { toValue: 0, duration: 160, useNativeDriver: true },
        { toValue: 275, duration: 190, useNativeDriver: true },
      ]);
      const callback = method === "action" ? action : host.onClose;
      expect(callback).not.toHaveBeenCalled();
      const closing = host.render();
      expect(closing.props.visible).toBe(true);
      expectSheetTouches(closing, "none");
      host.animations[1].finish();
      host.animations[1].finish();
      close?.();
      expect(callback).toHaveBeenCalledTimes(1);
      expect(host.render().props.visible).toBe(false);
      host.render(false);
      expectSheetTouches(host.render(true), "auto");
    },
  );

  it("keeps a controlled sheet visible until exit and cancels an exit when reopened", () => {
    const host = setup("bottom", false);
    expect(host.render().props.visible).toBe(false);
    host.render(true).props.onShow?.();
    const enter = host.animations[0];
    const closing = host.render(false);
    expect(closing.props.visible).toBe(true);
    expectSheetTouches(closing, "none");
    const firstExit = host.animations[1];
    expect(enter.stop).toHaveBeenCalledOnce();
    expect(firstExit.timings[1].toValue).toBe(440);
    expectSheetTouches(host.render(true), "auto");
    expect(firstExit.stop).toHaveBeenCalledOnce();
    firstExit.finish();
    expect(host.render().props.visible).toBe(true);

    host.render(false);
    host.animations[3].finish();
    expect(host.render().props.visible).toBe(false);
    expect(host.onClose).not.toHaveBeenCalled();
  });

  it("seeds the slide from layout before onShow and clears the measured height on close", () => {
    const host = setup("bottom", false);
    const modal = host.render(true);
    const [, translateY] = host.animatedValues;
    const surface = find(modal, (node) => node.type === "AnimatedView" && !!node.props.onLayout);
    expect(translateY.setValue).toHaveBeenLastCalledWith(440);
    surface?.props.onLayout?.({ nativeEvent: { layout: { height: 275 } } });
    expect(translateY.setValue).toHaveBeenLastCalledWith(275);
    expect(host.animations).toHaveLength(0);
    modal.props.onShow?.();
    expect(host.animations).toHaveLength(1);

    host.render(false);
    expect(host.animations[1].timings[1].toValue).toBe(275);
    host.animations[1].finish();
    expect(host.render().props.visible).toBe(false);
    expect(host.render(true).props.visible).toBe(true);
    expect(translateY.setValue).toHaveBeenLastCalledWith(440);
  });

  it("drops an unfinished dismiss action when unmounted", () => {
    const host = setup();
    host.render().props.onShow?.();
    const action = vi.fn();
    host.dismiss(action);
    const exit = host.animations[1];
    host.unmount();
    expect(exit.stop).toHaveBeenCalledOnce();
    exit.finish();
    expect(action).not.toHaveBeenCalled();
  });
});
