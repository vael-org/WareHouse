import { useEffect, useState, type FormEvent } from "react";
import { Save } from "lucide-react";
import { api, errorMessage } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { Button, Card, ErrorBanner, Field, Input, PageHeader } from "../../components/ui";

export default function SettingsPage() {
  const { settings, reloadSettings } = useAuth();
  const [shopName, setShopName] = useState(settings.shopName);
  const [maxDiscount, setMaxDiscount] = useState(String(settings.shopkeeperMaxDiscountPercent));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setShopName(settings.shopName); setMaxDiscount(String(settings.shopkeeperMaxDiscountPercent)); }, [settings]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/settings", { method: "PUT", body: { shopName, shopkeeperMaxDiscountPercent: Number(maxDiscount) } });
      await reloadSettings();
      setError(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="max-w-2xl">
      <PageHeader title="Settings" subtitle="Shop-wide options" />
      <Card className="p-6">
        <form onSubmit={submit} className="space-y-5">
          <ErrorBanner message={error} />
          <Field label="Shop name" hint="Printed on receipts, Z-reports, purchase orders and labels">
            <Input required maxLength={100} value={shopName} onChange={(e) => setShopName(e.target.value)} />
          </Field>
          <Field label="Shopkeeper discount limit (% of subtotal)" hint="Shopkeepers cannot give a bigger discount on one sale; the server refuses it. Admins have no limit. Use 0 to stop shopkeepers giving discounts.">
            <Input type="number" min="0" max="100" step="0.5" required className="w-32" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} />
          </Field>
          <div className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
            Tax rate ({new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 }).format(settings.taxRate)}) and currency ({settings.currency}) are set on the server
            with the TAX_RATE and CURRENCY environment variables.
          </div>
          <div className="flex items-center justify-end gap-3">
            {saved && <span className="text-sm text-emerald-700">Saved</span>}
            <Button type="submit"><Save size={16} /> Save settings</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
