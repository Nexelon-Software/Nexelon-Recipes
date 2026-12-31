"use client";

import { useEffect, useState } from "react";

import useTranslation from "~/language/useTranslation";
import { consumeRecipeSave } from "./recipeSave";

export function RecipeSaveNotice({ recipeId }: { recipeId: number }) {
  const { t, lang } = useTranslation();
  const [confirmedId, setConfirmedId] = useState<number>();

  useEffect(() => {
    if (consumeRecipeSave(recipeId)) {
      setConfirmedId(recipeId);
    }
  }, [recipeId]);

  return (
    <p
      role="status"
      className={confirmedId === recipeId ? "text-sm" : "sr-only"}
    >
      {confirmedId === recipeId ? t(lang.recipes.actions.saveSuccess) : null}
    </p>
  );
}
