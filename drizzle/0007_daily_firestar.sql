CREATE TABLE "drizzle_recipe_favorites" (
	"userId" text NOT NULL,
	"recipeId" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drizzle_recipe_favorites_userId_recipeId_pk" PRIMARY KEY("userId","recipeId")
);
--> statement-breakpoint
ALTER TABLE "drizzle_recipe_favorites" ADD CONSTRAINT "drizzle_recipe_favorites_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drizzle_recipe_favorites" ADD CONSTRAINT "drizzle_recipe_favorites_recipeId_drizzle_recipe_id_fk" FOREIGN KEY ("recipeId") REFERENCES "public"."drizzle_recipe"("id") ON DELETE cascade ON UPDATE no action;