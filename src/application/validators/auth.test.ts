import { describe, it, expect } from "vitest";
import { loginSchema, registerSchema } from "./auth";

describe("loginSchema", () => {
  it("should validate correct input", () => {
    const result = loginSchema.safeParse({
      email: "test@obec.cz",
      password: "heslo12345",
    });
    expect(result.success).toBe(true);
  });

  it("should reject invalid email", () => {
    const result = loginSchema.safeParse({
      email: "invalid",
      password: "heslo12345",
    });
    expect(result.success).toBe(false);
  });

  it("should reject short password", () => {
    const result = loginSchema.safeParse({
      email: "test@obec.cz",
      password: "short",
    });
    expect(result.success).toBe(false);
  });
});

describe("registerSchema", () => {
  it("should validate correct input", () => {
    const result = registerSchema.safeParse({
      name: "Jan Novák",
      email: "jan@obec.cz",
      password: "heslo12345",
      confirmPassword: "heslo12345",
    });
    expect(result.success).toBe(true);
  });

  it("should reject mismatched passwords", () => {
    const result = registerSchema.safeParse({
      name: "Jan Novák",
      email: "jan@obec.cz",
      password: "heslo12345",
      confirmPassword: "jiné_heslo",
    });
    expect(result.success).toBe(false);
  });
});
