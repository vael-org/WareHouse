import { PageHeader } from "../../components/ui";
import { SalesHistory } from "../../components/SalesHistory";

export default function MySales() {
  return (
    <div>
      <PageHeader title="My sales" subtitle="Receipts you have issued. Click one to reprint, or to void a sale from your current shift." />
      <SalesHistory showFinancials={false} />
    </div>
  );
}
