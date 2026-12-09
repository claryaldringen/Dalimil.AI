import { describe, it, expect, vi } from "vitest";
import type { Container } from "@/container";
import {
  discardNewChronicleDraft,
  findNewChronicleDraft,
} from "../new-chronicle-draft";

function fakeContainer(opts: {
  messages?: number;
  draftMunicipality?: string | null;
  memberOf?: string[];
}) {
  const fake = {
    setupMessageRepository: {
      findByUser: vi.fn(async () =>
        Array.from({ length: opts.messages ?? 0 }, (_, i) => ({ id: `s${i}` })),
      ),
      deleteByUser: vi.fn(async () => {}),
    },
    chronicleDraftRepository: {
      get: vi.fn(async () =>
        opts.draftMunicipality === undefined
          ? null
          : { municipalityId: opts.draftMunicipality },
      ),
      clear: vi.fn(async () => {}),
    },
    municipalityMemberRepository: {
      isMember: vi.fn(async (_u: string, id: string) =>
        (opts.memberOf ?? []).includes(id),
      ),
    },
    municipalityRepository: {
      findById: vi.fn(async (id: string) => ({ id, name: "Obec Račice" })),
    },
  };
  return { container: fake as unknown as Container, fake };
}

describe("findNewChronicleDraft", () => {
  it("finds none before the new-chronicle conversation starts", async () => {
    const { container } = fakeContainer({ messages: 0 });
    expect(await findNewChronicleDraft(container, "u1")).toBeNull();
  });

  it("finds the conversation without a name until the municipality is settled", async () => {
    const { container } = fakeContainer({ messages: 2 });
    expect(await findNewChronicleDraft(container, "u1")).toEqual({
      municipalityName: null,
    });
  });

  it("names the settled municipality", async () => {
    const { container } = fakeContainer({
      messages: 6,
      draftMunicipality: "m1",
      memberOf: ["m1"],
    });
    expect(await findNewChronicleDraft(container, "u1")).toEqual({
      municipalityName: "Obec Račice",
    });
  });

  it("does not name a municipality the user has left", async () => {
    const { container } = fakeContainer({
      messages: 6,
      draftMunicipality: "m1",
      memberOf: [],
    });
    expect(await findNewChronicleDraft(container, "u1")).toEqual({
      municipalityName: null,
    });
  });
});

describe("discardNewChronicleDraft", () => {
  it("deletes the conversation and the settled municipality", async () => {
    const { container, fake } = fakeContainer({ messages: 4 });
    await discardNewChronicleDraft(container, "u1");
    expect(fake.setupMessageRepository.deleteByUser).toHaveBeenCalledWith("u1");
    expect(fake.chronicleDraftRepository.clear).toHaveBeenCalledWith("u1");
  });
});
