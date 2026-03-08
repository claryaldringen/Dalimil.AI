import { describe, it, expect } from "vitest";
import {
  DomainError,
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ValidationError,
} from "./domain-error";

describe("DomainError", () => {
  it("should create a domain error with code", () => {
    const error = new DomainError("test", "TEST_CODE");
    expect(error.message).toBe("test");
    expect(error.code).toBe("TEST_CODE");
    expect(error.name).toBe("DomainError");
  });
});

describe("NotFoundError", () => {
  it("should format entity not found message", () => {
    const error = new NotFoundError("User", "123");
    expect(error.message).toBe("User with id 123 not found");
    expect(error.code).toBe("NOT_FOUND");
  });
});

describe("UnauthorizedError", () => {
  it("should have default message", () => {
    const error = new UnauthorizedError();
    expect(error.message).toBe("Unauthorized");
    expect(error.code).toBe("UNAUTHORIZED");
  });
});

describe("ForbiddenError", () => {
  it("should have default message", () => {
    const error = new ForbiddenError();
    expect(error.message).toBe("Forbidden");
    expect(error.code).toBe("FORBIDDEN");
  });
});

describe("ValidationError", () => {
  it("should create with custom message", () => {
    const error = new ValidationError("Invalid input");
    expect(error.message).toBe("Invalid input");
    expect(error.code).toBe("VALIDATION_ERROR");
  });
});
