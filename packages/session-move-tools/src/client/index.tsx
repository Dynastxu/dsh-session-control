/**
 * Browser half of `@dynastxu/dsh-session-move-tools`: the component row's
 * settings form. The only setting is `autoCreateWorkspace`, stored in the
 * component's Host Config and edited through the Plugins page config form.
 */
import type { CSSProperties, ReactElement } from "react";

interface ConfigFormSnapshotLike {
  readonly status?: string;
  readonly value?: unknown;
  readonly revision?: number;
  readonly writable?: boolean;
}

interface ConfigFormLike {
  readonly state: ConfigFormSnapshotLike;
  mutate(
    ops: readonly {
      readonly op: "set";
      readonly path: readonly string[];
      readonly value: unknown;
    }[],
    revision?: number,
  ): Promise<boolean>;
}

interface SettingProps {
  readonly view?: "summary" | "page";
  readonly form?: ConfigFormLike;
}

interface SlotsLike {
  inject(name: string, factory: () => unknown): unknown;
  register(spec: Record<string, unknown>, component: unknown): unknown;
}

interface ClientContextLike {
  readonly slots: SlotsLike;
}

interface LoaderGlobal {
  readonly __ModuleLoader__: {
    load(spec: {
      readonly id: string;
      readonly factory: (require: (id: string) => unknown) => unknown;
    }): void;
  };
}

function currentLanguage(): string {
  if (typeof document !== "undefined" && document.documentElement !== null) {
    const lang = document.documentElement.lang;
    if (typeof lang === "string" && lang.length > 0) return lang.toLowerCase();
  }
  if (typeof navigator !== "undefined") return String(navigator.language || "").toLowerCase();
  return "en";
}

(window as unknown as LoaderGlobal).__ModuleLoader__.load({
  id: "@dynastxu/dsh-session-move-tools",
  factory(require) {
    const React = require("react") as typeof import("react");
    const zh = {
      title: "允许自动创建工作区",
      description: "目标文件夹尚未加入工作区时，自动将其创建并注册为新工作区。",
      failed: "保存失败",
    };
    const en = {
      title: "Automatically create workspaces",
      description:
        "When the target folder is not a workspace yet, create and register it automatically.",
      failed: "Could not save",
    };
    const text = (): typeof zh => (currentLanguage().startsWith("zh") ? zh : en);
    const styles: Record<string, CSSProperties> = {
      card: {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        margin: "12px 0",
        padding: "12px 14px",
        border: "1px solid var(--dsw-alias-border-l3, rgba(128,128,128,.35))",
        borderRadius: 10,
      },
      copy: { minWidth: 0, flex: 1 },
      title: { fontSize: 13, fontWeight: 600, color: "var(--dsw-alias-label-primary, inherit)" },
      description: {
        marginTop: 4,
        fontSize: 12,
        color: "var(--dsw-alias-label-secondary, inherit)",
      },
      failed: {
        marginTop: 4,
        fontSize: 12,
        color: "var(--dsw-alias-state-error-primary, #d93025)",
      },
      switch: {
        position: "relative",
        flex: "0 0 auto",
        width: 36,
        height: 20,
        padding: 0,
        border: 0,
        borderRadius: 999,
        background: "var(--dsw-alias-border-l3, #888)",
        cursor: "pointer",
        transition: "background-color 120ms ease",
      },
      switchOn: { background: "var(--dsw-alias-state-business-primary, #4c6ef5)" },
      knob: {
        position: "absolute",
        top: 2,
        left: 2,
        width: 16,
        height: 16,
        borderRadius: 999,
        background: "var(--dsw-alias-label-on-color, #fff)",
        transition: "transform 120ms ease",
      },
      knobOn: { transform: "translateX(16px)" },
    };

    function AutoCreateWorkspaceSetting(props: SettingProps): ReactElement | null {
      const [pending, setPending] = React.useState(false);
      const [failed, setFailed] = React.useState(false);
      const form = props.form;
      if (props.view !== "page" || form === undefined) return null;
      const snapshot = form.state;
      if (snapshot === undefined || snapshot.status !== "ready" || snapshot.value === undefined)
        return null;
      const value = snapshot.value as { readonly autoCreateWorkspace?: unknown };
      const enabled = value.autoCreateWorkspace !== false;
      const disabled = pending || snapshot.writable === false;
      const strings = text();
      const toggle = (): void => {
        if (pending) return;
        setPending(true);
        setFailed(false);
        void form
          .mutate(
            [{ op: "set", path: ["autoCreateWorkspace"], value: !enabled }],
            snapshot.revision,
          )
          .then(
            (accepted: boolean) => {
              setPending(false);
              if (!accepted) setFailed(true);
            },
            () => {
              setPending(false);
              setFailed(true);
            },
          );
      };
      return (
        <div style={styles.card} data-plugin-setting="session-move-tools-auto-create-workspace">
          <div style={styles.copy}>
            <div style={styles.title}>{strings.title}</div>
            <div style={styles.description}>{strings.description}</div>
            {failed ? <div style={styles.failed}>{strings.failed}</div> : null}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={strings.title}
            disabled={disabled}
            onClick={toggle}
            style={enabled ? { ...styles.switch, ...styles.switchOn } : styles.switch}
          >
            <span style={enabled ? { ...styles.knob, ...styles.knobOn } : styles.knob} />
          </button>
        </div>
      );
    }

    const inject = ["slots"] as const;

    function apply(ctx: ClientContextLike): void {
      ctx.slots.inject("plugins.row.config", () =>
        ctx.slots.register(
          {
            name: "plugins.row.config",
            key: "@dynastxu/dsh-session-control#session-move-tools",
            id: "session-move-tools-auto-workspace",
            order: 100,
          },
          AutoCreateWorkspaceSetting,
        ),
      );
    }

    return { inject, apply };
  },
});
