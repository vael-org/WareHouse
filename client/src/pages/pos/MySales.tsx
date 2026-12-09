import { PageHeader } from "../../components/ui";
import { SalesHistory } from "../../components/SalesHistory";

export default function MySales() {
  return (
    <div>
      <PageHeader title="My sales" subtitle="Receipts you have issued - click one to reprint" />
      <SalesHistory showFinancials={false} />
    </div>
  );
}
