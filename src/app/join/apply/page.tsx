// Server-rendered entry point for the multi-step application.
// Default step is 1 (Basic info). Subsequent steps are reached via
// step query param or push state — handled by the client wizard.
import { ApplicationWizard } from "@/components/join/ApplicationWizard";

export default function ApplyPage() {
  return <ApplicationWizard />;
}
