import { pgTable, text, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createId } from "../utils";
import type { MunicipalityContext } from "@/domain/value-objects/municipality-context";

export const municipalities = pgTable("municipalities", {
  id: text("id").primaryKey().$defaultFn(createId),
  name: text("name").notNull(),
  region: text("region"),
  district: text("district"),
  ico: text("ico"),
  cisObce: text("cis_obce"),
  nutsOkres: text("nuts_okres"),
  websiteUrl: text("website_url"),
  aiModelId: text("ai_model_id"),
  aiConfig: jsonb("ai_config").$type<Record<string, unknown>>(),
  chronicleStyleText: text("chronicle_style_text"),
  styleProcessingStep: text("style_processing_step", {
    enum: ["extracting", "sections", "analyzing", "merging", "saving", "error"],
  }),
  styleProcessingDetail: text("style_processing_detail"),
  context: jsonb("context").$type<MunicipalityContext>(),
  contextDiscoveryStep: text("context_discovery_step", {
    enum: ["fetching", "analyzing", "saving", "error"],
  }),
  contextDiscoveryDetail: text("context_discovery_detail"),
  munipolisSlug: text("munipolis_slug"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
