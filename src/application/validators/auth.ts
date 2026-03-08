import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Neplatný email"),
  password: z.string().min(8, "Heslo musí mít alespoň 8 znaků"),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const registerSchema = z
  .object({
    name: z.string().min(2, "Jméno musí mít alespoň 2 znaky"),
    email: z.string().email("Neplatný email"),
    password: z.string().min(8, "Heslo musí mít alespoň 8 znaků"),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Hesla se neshodují",
    path: ["confirmPassword"],
  });
export type RegisterInput = z.infer<typeof registerSchema>;
