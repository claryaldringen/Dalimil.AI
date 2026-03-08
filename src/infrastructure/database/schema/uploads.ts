import { pgTable, text, timestamp, integer } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const uploads = pgTable("uploads", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  fileName: text("file_name").notNull(),
  fileSize: integer("file_size").notNull(),
  mimeType: text("mime_type").notNull(),
  storagePath: text("storage_path").notNull(),
  status: text("status", {
    enum: ["processing", "completed", "failed"],
  })
    .notNull()
    .default("processing"),
  documentType: text("document_type"),
  extractedText: text("extracted_text"),
  itemsCreated: integer("items_created").notNull().default(0),
  processingStep: text("processing_step", {
    enum: ["extracting", "analyzing", "saving"],
  }),
  processingDetail: text("processing_detail"),
  errorMessage: text("error_message"),
  uploadedBy: text("uploaded_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
