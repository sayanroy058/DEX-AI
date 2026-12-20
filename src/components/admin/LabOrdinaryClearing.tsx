import { LabTreasuryAllocation } from "@/components/admin/LabTreasuryAllocation";
import { OrdinaryClearingSnapshotPanel } from "@/components/admin/OrdinaryClearingSnapshotPanel";
import { canViewOrdinaryClearing, getLabOrdinaryClearing } from "@/lib/labOrdinaryClearingApi";

export function LabOrdinaryClearing() {
  if (!canViewOrdinaryClearing()) return null;
  return (
    <OrdinaryClearingSnapshotPanel label="Isolated lab · Read-only" load={getLabOrdinaryClearing}
      afterSnapshot={import.meta.env.DEV ? (rows, refresh) => <LabTreasuryAllocation rows={rows} refresh={refresh} /> : undefined} />
  );
}
