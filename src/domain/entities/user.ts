export interface User {
  id: string;
  email: string;
  name: string | null;
  hashedPassword: string | null;
  municipalityId: string | null;
  onboardingCompleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}
