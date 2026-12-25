"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useId, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import useTranslation from "~/language/useTranslation";

export function CollectionNameForm({
  initialName = "",
  pending,
  onSubmit,
  onCancel,
  cancelDisabled = pending && onCancel !== undefined,
}: {
  initialName?: string;
  pending: boolean;
  onSubmit: (name: string) => void;
  onCancel?: () => void;
  cancelDisabled?: boolean;
}) {
  const { t, lang } = useTranslation();
  const id = useId();
  const [name, setName] = useState(initialName);
  const cancelButton = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={cancelDisabled}
      onClick={onCancel}
    >
      {t(lang.recipes.actions.cancel)}
    </Button>
  );

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && name.trim()) onSubmit(name.trim());
      }}
    >
      <Label htmlFor={id}>{t(lang.savedRecipes.collectionName)}</Label>
      <Input
        id={id}
        autoFocus={onCancel !== undefined}
        required
        maxLength={100}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending || !name.trim()}>
          {t(lang.savedRecipes.save)}
        </Button>
        {onCancel ? cancelButton : <Dialog.Close render={cancelButton} />}
      </div>
    </form>
  );
}
