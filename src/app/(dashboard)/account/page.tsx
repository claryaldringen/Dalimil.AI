import { Header } from "@/components/layout/header";
import { ChangePasswordForm } from "@/components/account/change-password-form";
import { requireUser } from "../current-user";

export default async function AccountPage() {
  await requireUser();
  return (
    <div>
      <Header title="Změna hesla" />
      <div className="mx-auto max-w-md px-4 py-6 sm:px-6">
        <ChangePasswordForm />
      </div>
    </div>
  );
}
