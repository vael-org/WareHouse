import { PageHeader } from "../../components/ui";
import { SalesHistory } from "../../components/SalesHistory";

export default function SalesPage() {
  return (
    <div>
      <PageHeader title="Sales" subtitle="All transactions with cost and profit" />
      <SalesHistory showFinancials />
    </div>
  );
}
