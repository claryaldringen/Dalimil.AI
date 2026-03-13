# AI Curator Agent — Design

## Problem

The current chronicle generation pipeline uses rule-based `mapItemsToSections()` to assign knowledge items to sections. This is fragile:

1. **Misassignment** — budget data ends up in wrong section (or child section steals from parent)
2. **Irrelevant items** — decrees/announcements appear in "Obecní úřad" (should only have address/hours)
3. **Boilerplate pollution** — crawled web pages include footers, menus, copyright notices
4. **Missing data undetected** — no mechanism to flag that budget data exists but wasn't included

## Solution

Replace `mapItemsToSections()` with an AI curator that runs per-section before the writing AI. The curator semantically selects relevant items, cleans their content, and flags missing information.

```
Current:  items → rule-based mapItemsToSections() → raw items in prompt → AI writes
New:      items → AI curator (per section) → curated items in prompt → AI writes
```

## Design Decisions

| Decision          | Choice                                                  | Rationale                                             |
| ----------------- | ------------------------------------------------------- | ----------------------------------------------------- |
| Granularity       | Per-section (one AI call per section)                   | Better focus, parallelizable, fault-isolated          |
| Pipeline position | During generation (in generate route)                   | Uses freshest item state, simplest integration        |
| Output format     | JSON with cleaned content + missing data warnings       | Traceability, actionable warnings                     |
| Caching           | In `chroniclePreparation.curatedData`, hash-invalidated | Fast re-generation, auto-invalidation on item changes |

## Architecture

### Curator Input (per section)

The curator receives:

- Section name and description
- ALL knowledge items for the municipality+year (compact format: id, title, content, type, category, tags, date)
- Instructions to select, clean, and report

### Curator Output (per section)

```typescript
interface CuratedSection {
  sectionId: string;
  selectedItems: {
    itemId: string;
    cleanedContent: string;
    relevanceNote: string;
  }[];
  missingDataWarnings: string[];
}
```

### Cache Structure

```typescript
interface CuratedData {
  sections: CuratedSection[];
  curatedAt: string; // ISO timestamp
  itemsHash: string; // SHA-256 of item IDs + updatedAt
}
```

Stored in `chroniclePreparation.curatedData` (new JSONB column). Cache is valid when `itemsHash` matches current state.

### Generate Route Flow

```
1. Load items from DB
2. Compute itemsHash
3. Check preparation.curatedData:
   - Hash matches → use cache
   - Hash differs or no cache → run curator per section → save cache
4. For each section:
   - Use curated items (cleanedContent) instead of raw items
   - Pass missingDataWarnings to client via SSE
5. Writing AI receives cleaned, relevant items only
```

### Uvod Section

The curator selects items for Uvod as a whole. The existing per-category/per-month logic continues to operate on the curated items (filtering by category, grouping by month, etc.).

### Progress UI

Two phases in progress bar:

1. "Kurátorství: {sectionName}" — while curator runs
2. "Generuji: {sectionName}" — while writing AI runs

Missing data warnings displayed as yellow alerts before generated text.

## DB Changes

- Add `curatedData` JSONB column to `chronicle_preparations` table
- Update entity, repository interface, and implementation
