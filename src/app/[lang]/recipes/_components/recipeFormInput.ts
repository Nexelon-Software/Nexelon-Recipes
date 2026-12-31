import {
  RecipeInputSchema,
  type RecipeInput,
} from "~/server/api/routers/recipe/schemas";

function optionalText(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function validateRecipeForm(form: RecipeInput) {
  const ingredients = form.ingredients.flatMap((ingredient, index) => {
    const name = ingredient.name.trim();
    const amount = optionalText(ingredient.amount);
    // Saved rows and partially filled new rows need a name. Ignore spare rows.
    return name ||
      amount ||
      ingredient.unit ||
      ingredient.sortOrder !== undefined
      ? [{ ...ingredient, name, amount, sortOrder: index }]
      : [];
  });
  const steps = form.steps.flatMap((step, index) =>
    step.instruction.trim() || step.sortOrder !== undefined
      ? [{ ...step, sortOrder: index }]
      : [],
  );
  const result = RecipeInputSchema.safeParse({
    ...form,
    description: optionalText(form.description),
    cuisine: optionalText(form.cuisine),
    notes: optionalText(form.notes),
    imageUrl: form.imageUrl?.trim(),
    sourceUrl: form.sourceUrl?.trim(),
    ingredients,
    steps,
  });
  const errors = new Set<string>();
  if (!result.success) {
    for (const { path } of result.error.issues) {
      const [field, index] = path;
      if (typeof field !== "string") continue;
      errors.add(field);
      if (typeof index !== "number") continue;
      const row = field === "ingredients" ? ingredients[index] : steps[index];
      if (row) errors.add(`${field}.${row.sortOrder}`);
    }
  }
  return { result, errors };
}
