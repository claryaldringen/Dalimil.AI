# Phase 4: Knowledge Item Management UI

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the placeholder events page with a full-featured Knowledge Item management UI — list, create, edit, delete, verify, and filter items.

**Architecture:** Client components fetch from `/api/knowledge-items` routes. CRUD operations via REST. Dialog-based create/edit forms using shadcn/ui. Filters for type, sourceType, date range.

**Tech Stack:** React client components, shadcn/ui (dialog, select, badge, checkbox), Zod validation, Next.js route handlers

---

### Task 1: Extend Knowledge Items API with POST, PATCH, DELETE

**Files:**

- Modify: `src/app/api/knowledge-items/route.ts` — add POST
- Create: `src/app/api/knowledge-items/[id]/route.ts` — GET, PATCH, DELETE

**Step 1: Add POST to /api/knowledge-items**

```typescript
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();
  const parsed = createKnowledgeItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const item = await container.knowledgeItemRepository.create({
    municipalityId: session.user.municipalityId,
    title: parsed.data.title,
    content: parsed.data.content ?? null,
    type: parsed.data.type,
    category: parsed.data.category ?? null,
    sourceType: "manual",
    sourceId: null,
    sourceUrl: null,
    contentHash: null,
    date: parsed.data.date ? new Date(parsed.data.date) : null,
    dateEnd: parsed.data.dateEnd ? new Date(parsed.data.dateEnd) : null,
    confidence: 1.0,
    verified: true,
    relevance: 0.5,
    tags: [],
    metadata: {},
    createdBy: session.user.id,
  });

  return NextResponse.json({ item }, { status: 201 });
}
```

**Step 2: Create [id] route with GET, PATCH, DELETE**

Follow existing `src/app/api/uploads/[id]/route.ts` pattern. PATCH accepts partial updates. DELETE removes the item.

**Step 3: Run `npx tsc --noEmit`**

**Step 4: Commit**

```bash
git commit -m "feat: add CRUD API routes for knowledge items"
```

---

### Task 2: Knowledge Item List Component

**Files:**

- Create: `src/components/knowledge/knowledge-item-list.tsx`

Client component that:

- Fetches items from `/api/knowledge-items` with filters
- Shows items in card list with: title, type badge, source badge, date, verified indicator
- Filter bar: type dropdown, source type dropdown
- Empty state when no items
- Click item to open edit dialog (Task 4)
- Delete button per item

**Step 1: Create the component**

**Step 2: Run `npx tsc --noEmit`**

**Step 3: Commit**

```bash
git commit -m "feat: add knowledge item list component with filtering"
```

---

### Task 3: Knowledge Item Create/Edit Dialog

**Files:**

- Create: `src/components/knowledge/knowledge-item-dialog.tsx`

Dialog component for creating and editing items:

- Title input (required)
- Content textarea (optional)
- Type select (dropdown with Czech labels from KNOWLEDGE_ITEM_TYPE_LABELS)
- Category input (optional)
- Date input (optional)
- Date end input (optional)
- On submit: POST for new, PATCH for edit
- Form validation via Zod schema

**Step 1: Create the component**

**Step 2: Run `npx tsc --noEmit`**

**Step 3: Commit**

```bash
git commit -m "feat: add knowledge item create/edit dialog"
```

---

### Task 4: Update Events Page

**Files:**

- Modify: `src/app/(dashboard)/events/page.tsx`

Replace placeholder with:

- Header with "Nový záznam" button that opens create dialog
- Title change: "Znalostní báze" instead of "Události"
- CrawlStatusCard + UploadCard in collapsible section or tabs
- KnowledgeItemList as main content

**Step 1: Update the page**

**Step 2: Run `npx tsc --noEmit`**

**Step 3: Commit**

```bash
git commit -m "feat: update events page with knowledge item management UI"
```

---

### Task 5: Build Verification

**Step 1:** `npx tsc --noEmit`
**Step 2:** `yarn test`
**Step 3:** `yarn build`
