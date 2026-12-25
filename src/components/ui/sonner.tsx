"use client";

import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

import useTranslation from "~/language/useTranslation";

function Toaster() {
  const { resolvedTheme } = useTheme();
  const { t, lang } = useTranslation();

  return (
    <Sonner
      theme={
        resolvedTheme === "light" || resolvedTheme === "dark"
          ? resolvedTheme
          : "system"
      }
      position="bottom-right"
      mobileOffset={{
        bottom: "calc(env(safe-area-inset-bottom) + 1.5rem)",
        left: "calc(env(safe-area-inset-left) + 1rem)",
        right: "calc(env(safe-area-inset-right) + 1rem)",
      }}
      closeButton
      containerAriaLabel={t(lang.notifications.title)}
      toastOptions={{
        closeButtonAriaLabel: t(lang.notifications.close),
        classNames: {
          closeButton: "focus-visible:ring-2 focus-visible:ring-ring",
          actionButton: "focus-visible:ring-2 focus-visible:ring-ring",
        },
      }}
      className="toaster group"
      style={
        {
          zIndex: 40,
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as ToasterProps["style"]
      }
    />
  );
}

export { Toaster };
