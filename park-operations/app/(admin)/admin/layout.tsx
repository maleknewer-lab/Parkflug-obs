import "./admin-ui.css";
import { AppShell } from "@/components/app-shell";
import { logoutAction, switchUserAction } from "@/app/actions/auth";
import { navFor } from "@/lib/permissions";
import { ROLE_LABEL } from "@/lib/roles";
import { requireUser } from "@/lib/session";
import { shellExtras } from "@/lib/shell";

// Header + menu for the admin pages in this folder (bookings, customers, rates, payment accounts).
// Same shell as app/(staff)/layout.tsx. Each page still checks its own permission on the server.
// admin-ui.css is the shared UI kit of the approved design: every admin page uses its `ui-*` classes.
export default async function AdminPagesLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const extras = await shellExtras(user.id);
  return (
    <AppShell user={{ name: user.name, roleLabel: ROLE_LABEL[user.role] }} nav={navFor(user.role)} logout={logoutAction} switchUser={switchUserAction} extras={extras}>
      {children}
    </AppShell>
  );
}
