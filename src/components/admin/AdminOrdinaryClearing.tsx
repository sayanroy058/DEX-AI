import { useEffect, useState } from "react";
import { OrdinaryClearingSnapshotPanel } from "@/components/admin/OrdinaryClearingSnapshotPanel";
import { canViewAdminOrdinaryClearing, readAdminOrdinaryClearing } from "@/lib/adminOrdinaryClearingApi";

export function AdminOrdinaryClearing() {
  // Invalidate restricted balances if an admin session changes in another tab.
  // Remounting clears the old snapshot and aborts any in-flight read.
  const [sessionRevision, revise] = useState(0);
  useEffect(() => {
    const refreshSession = () => revise((n) => n + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === "dex_session") refreshSession();
    };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) refreshSession(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  if (!canViewAdminOrdinaryClearing()) return null;
  // This renderer has no Treasury action, write transport, or lab behavior.
  return <OrdinaryClearingSnapshotPanel key={sessionRevision} label="Read-only" load={readAdminOrdinaryClearing} />;
}
