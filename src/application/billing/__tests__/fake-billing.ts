import { vi } from "vitest";
import type {
  ChronicleEntry,
  ChroniclePurchase,
  Municipality,
  NewChroniclePurchase,
} from "@/domain/entities";
import type { PurchaseState } from "@/domain/repositories";
import type { RemotePayment } from "@/domain/services";
import { FREE_ALLOWANCE_HALER, PAID_ALLOWANCE_HALER } from "@/lib/pricing";
import type { AccessState } from "../chronicle-access";

export function purchase(
  overrides: Partial<ChroniclePurchase> = {},
): ChroniclePurchase {
  return {
    id: "p1",
    chronicleEntryId: "e1",
    userId: "u1",
    reference: "chronicle-e1-1",
    paymentRequestId: "pr1",
    variableSymbol: "1000001",
    amountHaler: 19900,
    paidAmountHaler: 19900,
    refundedAmountHaler: 0,
    allowanceHaler: PAID_ALLOWANCE_HALER,
    status: "paid",
    test: false,
    createdAt: new Date(),
    paidAt: new Date(),
    continuedAt: null,
    ...overrides,
  };
}

/** What the gate reads when payments are off: no other lookup is needed. */
export const PAYMENTS_OFF = { paymentGateway: { enabled: false } };

/**
 * Payments on, and a chronicle in `state`: unpaid, or with one paid
 * purchase; nothing spent, or everything it may spend.
 */
export function billingIn(state: AccessState) {
  const paid = state === "paid" || state === "exhausted";
  const cap = FREE_ALLOWANCE_HALER + (paid ? PAID_ALLOWANCE_HALER : 0);
  const spent = state === "free" || state === "paid" ? 0 : cap;
  return {
    paymentGateway: { enabled: true },
    chroniclePurchaseRepository: {
      listByChronicle: vi.fn(async () => (paid ? [purchase()] : [])),
    },
    aiUsageRepository: { spentHaler: vi.fn(async () => spent) },
  };
}

/**
 * Purchases kept in memory, with the table's unique `reference`: storing a
 * reference twice throws as Postgres does. Every answer is a copy, as rows
 * read from the database are.
 */
export function memoryPurchases(initial: ChroniclePurchase[] = []) {
  const rows = initial.map((row) => ({ ...row }));
  let created = rows.length;
  const copy = (row: ChroniclePurchase | undefined) =>
    row ? { ...row } : null;
  const of = (chronicleEntryId: string) =>
    rows.filter((row) => row.chronicleEntryId === chronicleEntryId);
  return {
    rows,
    create: vi.fn(async (row: NewChroniclePurchase) => {
      await Promise.resolve();
      if (rows.some((r) => r.reference === row.reference)) {
        throw new Error(
          'duplicate key value violates unique constraint "chronicle_purchases_reference_idx"',
        );
      }
      created += 1;
      const stored: ChroniclePurchase = {
        ...row,
        id: `p${created}`,
        createdAt: new Date(),
        paidAt: null,
        continuedAt: null,
      };
      rows.push(stored);
      return { ...stored };
    }),
    findPending: vi.fn(async (chronicleEntryId: string) =>
      copy(of(chronicleEntryId).find((row) => row.status === "pending")),
    ),
    findByReference: vi.fn(async (reference: string) =>
      copy(rows.find((row) => row.reference === reference)),
    ),
    listByChronicle: vi.fn(async (chronicleEntryId: string) =>
      of(chronicleEntryId).map((row) => ({ ...row })),
    ),
    countByChronicle: vi.fn(
      async (chronicleEntryId: string) => of(chronicleEntryId).length,
    ),
    apply: vi.fn(async (id: string, state: PurchaseState) => {
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error(`Purchase ${id} does not exist.`);
      Object.assign(row, state);
      return { ...row };
    }),
    markContinued: vi.fn(async (id: string) => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.continuedAt) return false;
      row.continuedAt = new Date();
      return true;
    }),
  };
}

/** The QR image the gateway in memory serves (the start of a PNG). */
export const QR_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

/**
 * Účtárna in memory: `create` is idempotent on `reference` as the real one
 * is; `pay` and `refund` are what happens on its side.
 */
export function memoryGateway() {
  const requests: RemotePayment[] = [];
  const find = (id: string) => requests.find((r) => r.id === id);
  return {
    enabled: true,
    requests,
    create: vi.fn(
      async (input: {
        reference: string;
        amountHaler: number;
        description: string;
        expiresAt: Date;
        returnUrl: string;
        metadata: Record<string, string>;
      }): Promise<RemotePayment> => {
        const existing = requests.find((r) => r.reference === input.reference);
        if (existing) return { ...existing };
        const n = requests.length + 1;
        const request: RemotePayment = {
          id: `pr${n}`,
          reference: input.reference,
          status: "pending",
          amountHaler: input.amountHaler,
          paidAmountHaler: null,
          refundedAmountHaler: 0,
          variableSymbol: `110000000${n}`,
          test: false,
          account: "2000000000/2010",
          iban: "CZ6520100000002000000000",
          spayd: `SPD*1.0*X-VS:110000000${n}`,
          qrUrl: `https://uctarna.test/api/v1/payment-requests/pr${n}/qr.png`,
          cardUrl: `https://uctarna.test/platba/pr${n}/karta`,
          pageUrl: `https://uctarna.test/platba/pr${n}`,
        };
        requests.push(request);
        return { ...request };
      },
    ),
    get: vi.fn(async (id: string): Promise<RemotePayment | null> => {
      const request = find(id);
      return request ? { ...request } : null;
    }),
    check: vi.fn(async (id: string): Promise<RemotePayment> => {
      const request = find(id);
      if (!request) throw new Error("Účtárna answered 404.");
      return { ...request, retryAfterSeconds: 31 };
    }),
    qr: vi.fn(
      async (
        id: string,
      ): Promise<{ body: ArrayBuffer; contentType: string } | null> =>
        find(id)
          ? { body: QR_PNG.slice().buffer, contentType: "image/png" }
          : null,
    ),
    webhookConfigured: true,
    verifySignature: vi.fn((_rawBody: string, _header: string | null) => true),
    pay(id: string, change: Partial<RemotePayment> = {}) {
      const request = find(id)!;
      Object.assign(request, {
        status: "paid",
        paidAmountHaler: request.amountHaler,
        ...change,
      });
    },
    refund(id: string, refundedAmountHaler: number) {
      find(id)!.refundedAmountHaler = refundedAmountHaler;
    },
  };
}

function chronicle(id: string, municipalityId: string): ChronicleEntry {
  return {
    id,
    municipalityId,
    title: "Kronika 2024",
    content: null,
    year: 2024,
    period: null,
    status: "draft",
    createdBy: "u1",
    approvedBy: null,
    generatingStatus: null,
    grandfathered: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

/**
 * Payments on: chronicle "e1" of Obec Kaliště for 2024, whose municipality
 * "m1" has the member "u1", and "e2" of a municipality "u1" is not in.
 */
export function purchaseWorld(
  init: { purchases?: ChroniclePurchase[]; spentHaler?: number } = {},
) {
  const entries: Record<string, ChronicleEntry> = {
    e1: chronicle("e1", "m1"),
    e2: chronicle("e2", "m2"),
  };
  return {
    paymentGateway: memoryGateway(),
    chroniclePurchaseRepository: memoryPurchases(init.purchases),
    chronicleEntryRepository: {
      findById: vi.fn(async (id: string) => entries[id] ?? null),
    },
    municipalityMemberRepository: {
      isMember: vi.fn(
        async (userId: string, municipalityId: string) =>
          userId === "u1" && municipalityId === "m1",
      ),
    },
    municipalityRepository: {
      findById: vi.fn(async (id: string) =>
        id === "m1" ? ({ id, name: "Obec Kaliště" } as Municipality) : null,
      ),
    },
    aiUsageRepository: {
      spentHaler: vi.fn(async () => init.spentHaler ?? 0),
    },
  };
}
