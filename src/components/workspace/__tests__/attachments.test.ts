import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import { pluralPodklady, uploadsReadyTrigger } from "../attachments";

describe("pluralPodklady", () => {
  it.each([
    [0, "0 podkladů"],
    [1, "1 podklad"],
    [2, "2 podklady"],
    [4, "4 podklady"],
    [5, "5 podkladů"],
    [22, "22 podkladů"],
  ])("%i → %s", (n, expected) => {
    expect(pluralPodklady(n)).toBe(expected);
  });
});

const file = (uploadId: string) => ({
  uploadId,
  fileName: `${uploadId}.pdf`,
  mimeType: "application/pdf",
  fileSize: 1,
});

const withFiles = (id: string, ids: string[]): UIMessage =>
  ({
    id,
    role: "user",
    parts: [
      { type: "text", text: "Posílám" },
      { type: "data-attachments", data: { files: ids.map(file) } },
    ],
  }) as UIMessage;

const answer = (id: string): UIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text: "Díky, čtu." }],
});

const trigger = (id: string, uploadIds: string[]): UIMessage =>
  ({
    id,
    role: "user",
    parts: [
      { type: "data-trigger", data: { kind: "uploads-processed", uploadIds } },
    ],
  }) as UIMessage;

describe("uploadsReadyTrigger", () => {
  const awaiting = new Set(["a", "b"]);

  it("returns the ids when every file is done or failed", () => {
    const messages = [withFiles("m1", ["a", "b"]), answer("m2")];
    expect(
      uploadsReadyTrigger(messages, { a: "completed", b: "failed" }, awaiting),
    ).toEqual(["a", "b"]);
  });

  it("waits while Dalimil's question waits for the user's answer", () => {
    const question = {
      id: "m2",
      role: "assistant",
      parts: [
        {
          type: "tool-offerChoices",
          toolCallId: "c1",
          state: "input-available",
          input: { options: [{ id: "no", label: "Nemám" }] },
        },
      ],
    } as UIMessage;
    expect(
      uploadsReadyTrigger(
        [withFiles("m1", ["a", "b"]), question],
        { a: "completed", b: "completed" },
        awaiting,
      ),
    ).toBeNull();
  });

  it("waits while a file is still processing", () => {
    const messages = [withFiles("m1", ["a", "b"]), answer("m2")];
    expect(
      uploadsReadyTrigger(
        messages,
        { a: "completed", b: "processing" },
        awaiting,
      ),
    ).toBeNull();
  });

  it("waits while a status is not known yet", () => {
    const messages = [withFiles("m1", ["a", "b"]), answer("m2")];
    expect(
      uploadsReadyTrigger(messages, { a: "completed" }, awaiting),
    ).toBeNull();
  });

  it("does nothing when a later trigger already lists the files", () => {
    const messages = [
      withFiles("m1", ["a", "b"]),
      answer("m2"),
      trigger("m3", ["a", "b"]),
      answer("m4"),
    ];
    expect(
      uploadsReadyTrigger(messages, { a: "completed", b: "failed" }, awaiting),
    ).toBeNull();
  });

  it("does nothing for files that were already done when sent", () => {
    const messages = [withFiles("m1", ["a", "b"]), answer("m2")];
    expect(
      uploadsReadyTrigger(
        messages,
        { a: "completed", b: "completed" },
        new Set(),
      ),
    ).toBeNull();
  });

  it("waits until the answer to the message has arrived", () => {
    const messages = [withFiles("m1", ["a", "b"])];
    expect(
      uploadsReadyTrigger(messages, { a: "completed", b: "failed" }, awaiting),
    ).toBeNull();
  });
});
