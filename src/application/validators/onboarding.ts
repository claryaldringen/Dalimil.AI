import { z } from "zod";

export const selectMunicipalitySchema = z.object({
  ico: z.string().min(1, "IČO je povinné"),
  name: z.string().min(1, "Název obce je povinný"),
  region: z.string().nullable(),
  district: z.string().nullable(),
  address: z.string().nullable(),
});
export type SelectMunicipalityInput = z.infer<typeof selectMunicipalitySchema>;

export const setWebsiteSchema = z.object({
  websiteUrl: z.string().url("Neplatná URL adresa").nullable(),
});
export type SetWebsiteInput = z.infer<typeof setWebsiteSchema>;

export const completeOnboardingSchema = z.object({
  municipality: selectMunicipalitySchema,
  websiteUrl: z.string().url().nullable(),
  scrapedDescription: z.string().nullable().optional(),
  contactEmail: z.string().nullable().optional(),
  contactPhone: z.string().nullable().optional(),
  selectedNews: z
    .array(
      z.object({
        title: z.string(),
        description: z.string().nullable(),
        date: z.coerce.date().nullable(),
      }),
    )
    .default([]),
});
export type CompleteOnboardingInput = z.infer<typeof completeOnboardingSchema>;
