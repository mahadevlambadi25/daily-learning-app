import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/auth-forms";
import { emailDeliveryMode } from "@/server/email";

export const metadata: Metadata = { title: "Reset your password" };
export const dynamic = "force-dynamic";

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm emailMode={emailDeliveryMode()} />;
}
