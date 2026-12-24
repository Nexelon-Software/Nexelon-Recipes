"use client";

import { Button } from "~/components/ui/button";
import useTranslation from "~/language/useTranslation";
import { authClient } from "~/server/better-auth/client";

import { markRecipeSessionSignedOut } from "../../recipes/_components/recipeViewerState";

export function SettingsSignOutButton({
  loginPath,
  sessionId,
}: {
  loginPath: string;
  sessionId: string;
}) {
  const { t, lang } = useTranslation();
  const session = authClient.useSession();

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      disabled={session.isRefetching || session.data?.session.id !== sessionId}
      onClick={async () => {
        const { error } = await authClient.signOut({
          fetchOptions: { onSuccess: () => markRecipeSessionSignedOut(sessionId) },
        });
        // Let Better Auth finish notifying the other tabs before leaving.
        if (!error) window.location.href = loginPath;
      }}
    >
      {t(lang.auth.settings.signOut)}
    </Button>
  );
}
