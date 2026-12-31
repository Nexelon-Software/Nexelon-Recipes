// Lock synchronously, including the time between a confirmed write and navigation.
export async function submitRecipeSave(
  submitting: { current: boolean },
  save: () => Promise<{ id: number }>,
  onPending: () => void,
  onFailure: () => void,
  onSaved: (id: number) => void,
) {
  if (submitting.current) return;
  submitting.current = true;
  onPending();
  let saved: { id: number };
  try {
    saved = await save();
  } catch {
    submitting.current = false;
    onFailure();
    return;
  }
  onSaved(saved.id);
}

// Keep the acknowledgement in this tab's memory and consume it on the detail.
let savedRecipeId: number | undefined;

export function acknowledgeRecipeSave(recipeId: number) {
  savedRecipeId = recipeId;
}

export function consumeRecipeSave(recipeId: number) {
  if (savedRecipeId !== recipeId) return false;
  savedRecipeId = undefined;
  return true;
}
